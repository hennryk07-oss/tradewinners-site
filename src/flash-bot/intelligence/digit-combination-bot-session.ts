import type { TickSample } from '../engine';
import { DEFAULT_MARKET_REGISTRY } from './market-registry';
import { StrategyMarketScanner } from './strategy-market-scanner';
import type { SharedMarketFeedClient } from '@/trading/shared-market-feed-client';
import { buildDigitComboProposalRequests, evaluateDigitComboStrategy, DIGIT_COMBO_LEGS, type DigitComboProposal, type DigitComboStrategyId, type DigitComboContractType, type DigitComboCandidate } from './digit-combination-engine';
import { CapitalEfficiencyGuardian } from './execution-controller';
import { TradeIntegrityGuard } from '@/trading/trade-integrity';
import { evaluateBackgroundLayers } from './background-analysis-layers';
import type { StrategyBotConfig, StrategyBotSnapshot } from './strategy-bot-session';

type Send = (payload: Record<string, unknown>) => boolean;
type Pending = {
    symbol: string;
    samples: TickSample[];
    requestIds: Map<number, DigitComboContractType>;
    received: Set<number>;
    quotes: Partial<Record<DigitComboContractType, DigitComboProposal>>;
    subscriptions: Set<string>;
    candidate?: DigitComboCandidate;
    buyRequestId?: number;
    signalDigit?: number;
    signalEpoch?: number;
    triggeredContractType?: DigitComboContractType;
    duration?: 1 | 2;
};
type Active = { id: string; symbol: string; contractType: string; subscriptionId?: string };
const PROPOSAL_TIMEOUT_MS = 5000;
const MAX_UNQUALIFIED_SCAN_MS = 60_000;
const SCAN_WATCHDOG_PULSE_MS = 1000;

/**
 * Account-scoped execution lifecycle for the five digit-combination strategies.
 * All entries require Deriv market/contract verification, fresh streamed
 * proposals, account reconciliation and risk gates. Evidence-based strategies
 * retain their holdout gate; Hybrid AI uses a fresh digit 0 for Over 1, then
 * switches to digit 8 Under 7 after a loss and returns after an Under 7 win.
 */
export class DigitComboBotSession {
    private readonly strategyId: DigitComboStrategyId;
    private readonly scanner: StrategyMarketScanner;
    private readonly send: Send;
    private readonly integrity = new TradeIntegrityGuard();
    private readonly onUpdate: (snapshot: StrategyBotSnapshot) => void;
    private readonly accountId: string;
    private readonly connectedAccountType: 'demo' | 'real';
    private readonly allowPurchases: boolean;
    private active = false;
    private connected = false;
    private portfolioReady = false;
    private balance: number | null = null;
    private currency = 'USD';
    private phase: StrategyBotSnapshot['phase'] = 'OFFLINE';
    private sequence = 92000;
    private pending: Pending | null = null;
    private proposalTimeout: ReturnType<typeof setTimeout> | null = null;
    private scanWatchdog: ReturnType<typeof setInterval> | null = null;
    private unqualifiedScanElapsedMs = 0;
    private contract: Active | null = null;
    private config: StrategyBotConfig | null = null;
    private risk = new CapitalEfficiencyGuardian();
    private selectedMarket: string | null = null;
    private lastProposalAt = 0;
    private lastCursorSignalKey: string | null = null;
    private completedTrades = 0;
    private consecutiveLosses = 0;
    private dailyNet = 0;
    private dailyResults: number[] = [];
    private history: StrategyBotSnapshot['history'] = [];
    private reason = 'Connect a Deriv account to begin.';
    private selectedAccountType: 'demo' | 'real' = 'demo';
    private hybridMode: 'over1' | 'under7' = 'over1';
    private riskDay = '';

    constructor(strategyId: DigitComboStrategyId, socket: WebSocket, onUpdate: (snapshot: StrategyBotSnapshot) => void, accountId: string, allowPurchases = false, connectedAccountType: 'demo' | 'real' = 'demo', options: { sharedFeed?: SharedMarketFeedClient | null } = {}) {
        this.strategyId = strategyId;
        this.accountId = accountId;
        this.connectedAccountType = connectedAccountType;
        this.selectedAccountType = connectedAccountType;
        this.allowPurchases = allowPurchases;
        this.onUpdate = onUpdate;
        this.send = payload => {
            if (socket.readyState !== 1) return false;
            socket.send(JSON.stringify(payload));
            return true;
        };
        const symbols = DEFAULT_MARKET_REGISTRY.filter(item => item.enabled).map(item => item.symbol);
        this.scanner = new StrategyMarketScanner(strategyId, symbols, strategyId === 'over2-under7' ? 2 : 1, { sharedFeed: options.sharedFeed ?? null });
        this.restoreRisk();
    }

    setConnected(value: boolean): void {
        this.connected = value;
        if (!value) {
            this.stop('Deriv connection lost. No new purchases will be submitted.');
            this.portfolioReady = false;
            this.phase = 'OFFLINE';
        }
        this.publish();
    }

    requestAccountSync(): void {
        this.send({ balance: 1, subscribe: 1, req_id: ++this.sequence });
        this.send({ portfolio: 1, req_id: ++this.sequence });
        this.phase = 'WAITING_FOR_PORTFOLIO';
        this.reason = 'Synchronizing account balance and checking for existing open contracts.';
        this.publish();
    }

    start(accountType: 'demo' | 'real', config: StrategyBotConfig): { started: boolean; reason: string } {
        if (accountType !== this.connectedAccountType) return this.reject('Selected account mode does not match the authenticated Deriv WebSocket. Reconnect to the correct account before starting.');
        if (!this.connected) return this.reject(`Connect a Deriv ${accountType} account first.`);
        if (!this.portfolioReady) { this.requestAccountSync(); return this.reject('Waiting for a fresh portfolio response confirming zero open contracts.'); }
        if (this.pending || this.contract) return this.reject('An order or open contract is already being processed.');
        if (!Number.isFinite(config.stake) || config.stake < 0.35 || this.balance === null || this.balance < config.stake) return this.reject('Fixed stake must be at least 0.35 in the account currency and within the available balance.');
        if (!Number.isFinite(config.maxDailyLoss) || config.maxDailyLoss <= 0) return this.reject('Daily loss limit must be a positive amount.');
        if (!Number.isInteger(config.maxConsecutiveLosses) || config.maxConsecutiveLosses < 1 || config.maxConsecutiveLosses > 3) return this.reject('Consecutive-loss limit must be between one and three.');
        this.selectedAccountType = accountType;
        this.config = { ...config };
        this.rollRiskDay();
        this.risk = new CapitalEfficiencyGuardian({ maxDailyLoss: config.maxDailyLoss, maxConsecutiveLosses: config.maxConsecutiveLosses, maxSimultaneousExposure: 1, minimumBalance: 0.01 });
        this.dailyResults.forEach(pnl => { this.risk.opened(); this.risk.settled(pnl); });
        this.dailyNet = this.dailyResults.reduce((sum, pnl) => sum + pnl, 0);
        this.consecutiveLosses = this.trailingLosses();
        const prior = this.risk.canOpen(config.stake, this.balance);
        if (!prior.allowed) return this.reject('Recorded account risk limit blocks restart: ' + prior.reason);
        this.active = true;
        this.selectedMarket = null;
        this.lastProposalAt = 0;
        this.phase = 'SCANNING';
        this.hybridMode = 'over1';
        this.reason = this.strategyId === 'over2-under7'
            ? 'Hybrid AI is in Over 1 mode: waiting for fresh live entry digit 0. After a loss it switches to Under 7 on digit 8; both contracts use 2 ticks.'
            : 'Background analysis is checking Deriv-verified markets and fresh strategy-specific proposals.';
        this.unqualifiedScanElapsedMs = 0;
        this.scanner.start(this.send);
        this.startScanWatchdog();
        this.publish();
        return { started: true, reason: this.reason };
    }

    stop(reason = 'Bot stopped. Any accepted contract will continue to settle normally.'): void {
        this.active = false;
        this.stopScanWatchdog();
        this.scanner.stop(this.send);
        if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
        if (this.pending?.buyRequestId) this.phase = 'BUYING';
        else if (this.pending) { this.forget(this.pending); this.pending = null; this.phase = this.contract ? 'OPEN_CONTRACT' : (this.connected ? 'STOPPED' : 'OFFLINE'); }
        else this.phase = this.contract ? 'OPEN_CONTRACT' : (this.connected ? 'STOPPED' : 'OFFLINE');
        this.reason = reason;
        this.publish();
    }

    handleMessage(data: any): void {
        if (!data) return;
        if (data.msg_type === 'balance' && data.balance) {
            const value = Number(data.balance.balance ?? data.balance.amount);
            if (Number.isFinite(value)) { this.balance = value; if (typeof data.balance.currency === 'string') this.currency = data.balance.currency; }
        }
        if (data.msg_type === 'portfolio') {
            const contracts = data.portfolio?.contracts;
            this.portfolioReady = Array.isArray(contracts) && contracts.length === 0;
            if (Array.isArray(contracts) && contracts.length) {
                this.active = false; if (this.pending) this.forget(this.pending); this.scanner.stop(this.send); this.pending = null;
                this.reason = 'Existing open contract(s) detected. Trading remains blocked until the portfolio is clear.';
                this.phase = 'WAITING_FOR_PORTFOLIO';
            } else if (this.portfolioReady) {
                this.reason = 'Deriv portfolio reconciled: zero open contracts.';
                if (this.phase === 'WAITING_FOR_PORTFOLIO') this.phase = 'STOPPED';
            } else {
                this.reason = 'Portfolio response was incomplete; trading remains blocked.';
            }
        }
        const scan = this.scanner.handleMessage(data, this.send);
        // Historical responses can warm diagnostics but must never authorize a cursor-triggered trade.
        if (data.msg_type === 'tick' && scan && this.active) {
            const tick = data.tick || {};
            const quote = Number(tick.quote), pip = Number(tick.pip_size);
            const digit = Number.isInteger(pip) && pip >= 0 && pip <= 10 && Number.isFinite(quote)
                ? Number(quote.toFixed(pip).replace('.', '').slice(-1)) : undefined;
            const integrity = this.integrity.observeTick({ symbol: String(tick.symbol || ''), quote, epoch: Number(tick.epoch), ...(digit !== undefined ? { digit } : {}) });
            if (!integrity.accepted) {
                this.reason = 'Trade Integrity rejected a duplicate, stale or invalid live tick: ' + integrity.reason;
                this.publish();
                return;
            }
            // Price jumps and repetition are recorded as background observations, not entry predictions.
            this.tryProposals(String(tick.symbol ?? ''));
        }

        if (data.error && this.pending) {
            const req = Number(data.req_id);
            if (req === this.pending.buyRequestId) {
                this.forget(this.pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED';
                this.reason = String(data.error.message || 'Deriv rejected the buy. No retry will be attempted.');
            } else if (this.pending.requestIds.has(req)) {
                this.pending.received.add(req);
                this.reason = String(data.error.message || 'Deriv rejected a digit-combination proposal.');
                if (this.allReceived()) this.finishEvaluation();
            }
        }

        if (data.msg_type === 'proposal' && this.pending && this.phase === 'REQUESTING_QUOTES') {
            const req = Number(data.req_id), type = this.pending.requestIds.get(req);
            if (type) {
                this.pending.received.add(req);
                if (data.subscription?.id) this.pending.subscriptions.add(String(data.subscription.id));
                if (data.proposal?.id) {
                    const echo = data.echo_req || {};
                    const receivedQuote = {
                        ...data.proposal, id: String(data.proposal.id), streamed: Boolean(data.subscription?.id),
                        contract_type: String(echo.contract_type || ''), underlying_symbol: String(echo.underlying_symbol || ''),
                        spot_time: data.proposal.spot_time, valid_to: data.proposal.valid_to,
                        ...(echo.barrier !== undefined ? { barrier: echo.barrier } : {}),
                        ...(echo.duration !== undefined ? { duration: echo.duration } : {}),
                        ...(echo.duration_unit !== undefined ? { duration_unit: echo.duration_unit } : {}),
                    };
                    const integrityCheck = this.integrity.validateProposal(receivedQuote, {
                        symbol: this.pending.symbol, contractType: type,
                        ...(this.pending.signalEpoch !== undefined ? { signalEpoch: this.pending.signalEpoch, maxSpotDriftSeconds: 2 } : {}),
                    });
                    if (integrityCheck.valid) this.pending.quotes[type] = receivedQuote;
                    else this.reason = 'Trade Integrity discarded the proposal: ' + integrityCheck.reason;
                } else this.reason = 'Deriv returned no proposal ID for ' + type + '.';
                if (this.allReceived()) this.finishEvaluation();
            }
        }

        if (data.msg_type === 'buy' && this.pending && this.phase === 'BUYING' && Number(data.req_id) === this.pending.buyRequestId) {
            if (!data.buy?.contract_id || !this.pending.candidate) {
                this.forget(this.pending); this.pending = null; this.active = false; this.portfolioReady = false; this.scanner.stop(this.send);
                this.phase = 'WAITING_FOR_PORTFOLIO'; this.send({ portfolio: 1, req_id: ++this.sequence });
                this.reason = 'Buy acknowledgement was incomplete. No retry; portfolio reconciliation is required.';
            } else {
                const candidate = this.pending.candidate, id = String(data.buy.contract_id);
                this.forget(this.pending);
                this.contract = { id, symbol: candidate.symbol, contractType: candidate.leg.contractType };
                this.risk.opened(); this.pending = null; this.phase = 'OPEN_CONTRACT';
                this.reason = 'One fixed-stake ' + this.selectedAccountType.toUpperCase() + ' contract opened. Waiting for Deriv settlement.';
                this.send({ proposal_open_contract: 1, contract_id: data.buy.contract_id, subscribe: 1 });
            }
        }

        if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract && this.contract &&
            String(data.proposal_open_contract.contract_id) === this.contract.id) {
            if (data.subscription?.id) this.contract.subscriptionId = String(data.subscription.id);
            if (data.proposal_open_contract.is_sold) this.settle(data.proposal_open_contract);
        }
        this.publish();
    }

    private startScanWatchdog(): void {
        this.stopScanWatchdog();
        this.scanWatchdog = setInterval(() => {
            if (!this.active) { this.stopScanWatchdog(); return; }
            // Proposal waits count toward the same absolute scan budget. Only an
            // accepted open contract resets it; phase changes cannot restart the clock.
            if (this.phase === 'BUYING' || this.phase === 'OPEN_CONTRACT') {
                this.unqualifiedScanElapsedMs = 0;
                return;
            }
            this.unqualifiedScanElapsedMs += SCAN_WATCHDOG_PULSE_MS;
            if (this.unqualifiedScanElapsedMs < MAX_UNQUALIFIED_SCAN_MS) return;
            this.active = false;
            this.scanner.stop(this.send);
            this.phase = this.contract ? 'OPEN_CONTRACT' : 'STOPPED';
            this.reason = 'No qualified, executable signal appeared within the 60-second scan window. Bot paused safely; no trade was forced. Review the market or restart to begin a fresh bounded scan.';
            this.stopScanWatchdog();
            this.publish();
        }, SCAN_WATCHDOG_PULSE_MS);
    }

    private stopScanWatchdog(): void {
        if (this.scanWatchdog) clearInterval(this.scanWatchdog);
        this.scanWatchdog = null;
    }

    private tryProposals(liveSymbol: string): void {
        const hybrid = this.strategyId === 'over2-under7';
        const cooldownMs = hybrid ? 500 : 12000;
        if (!this.active || !this.config || !this.portfolioReady || this.pending || this.contract || Date.now() - this.lastProposalAt < cooldownMs) return;
        const allMarkets = this.scanner.snapshot();
        const hybridLeg = hybrid
            ? DIGIT_COMBO_LEGS[this.strategyId].find(leg => leg.contractType === (this.hybridMode === 'over1' ? 'DIGITOVER' : 'DIGITUNDER'))
            : undefined;
        const requiredLegs = hybrid && hybridLeg ? [hybridLeg] : DIGIT_COMBO_LEGS[this.strategyId];
        const markets = allMarkets.filter(m =>
            m.connection === 'SUBSCRIBED' &&
            (hybrid ? m.symbol === liveSymbol && m.sampleCount >= 1 : m.sampleCount >= 100) &&
            requiredLegs.every(leg => m.availableContracts.includes(leg.contractType))
        ).sort((a, b) => b.sampleCount - a.sampleCount);
        const market = markets[0];
        if (!market) {
            const verified = allMarkets.filter(item => requiredLegs.every(leg => item.availableContracts.includes(leg.contractType)));
            const checked = allMarkets.filter(item => item.connection !== 'DISCOVERING' && item.connection !== 'OFFLINE').length;
            const bestSamples = allMarkets.reduce((best, item) => Math.max(best, item.sampleCount), 0);
            this.phase = 'SCANNING';
            if (!checked) this.reason = 'Discovering active Deriv markets and verifying this bot’s own contract legs.';
            else if (!verified.length) this.reason = hybrid ? 'Deriv has not verified the active Hybrid contract and 2-tick duration on a checked market.' : 'Deriv has not confirmed both contract legs on any checked market yet. Unsupported markets are being skipped.';
            else if (hybrid) this.reason = this.hybridMode === 'over1'
                ? 'Hybrid AI Over 1 mode is waiting for a fresh digit 0 entry on a verified market.'
                : 'Hybrid AI Under 7 recovery mode is waiting for a fresh digit 8 entry on a verified market.';
            else this.reason = `Both contract legs are verified on ${verified.length} market(s). Building the minimum 100-tick evidence window in the background; strongest current sample: ${bestSamples}.`;
            return;
        }
        const samples = this.scanner.getSamples(market.symbol);
        const latest = samples[samples.length - 1];
        const ageSeconds = latest ? Date.now() / 1000 - latest.epoch : Infinity;
        const requiredDigit = hybrid ? (this.hybridMode === 'over1' ? 0 : 8) : -1;
        const triggeredContractType: DigitComboContractType | undefined = hybrid && latest &&
            Number.isFinite(ageSeconds) && ageSeconds >= -2 && ageSeconds <= 2 && latest.digit === requiredDigit
                ? (this.hybridMode === 'over1' ? 'DIGITOVER' : 'DIGITUNDER') : undefined;
        if (hybrid && !triggeredContractType) {
            this.phase = 'SCANNING';
            this.reason = !latest || ageSeconds < -2 || ageSeconds > 2
                ? 'Hybrid AI is waiting for a fresh live tick; stale ticks cannot trigger execution.'
                : 'Hybrid AI ' + (this.hybridMode === 'over1' ? 'Over 1' : 'Under 7') + ' mode is waiting for entry digit ' + requiredDigit + '.';
            return;
        }
        const signalKey = hybrid && latest ? market.symbol + ':' + latest.epoch + ':' + latest.digit + ':' + this.hybridMode : null;
        if (signalKey && signalKey === this.lastCursorSignalKey) return;
        const duration: 1 | 2 = hybrid ? 2 : 1;
        const requests = buildDigitComboProposalRequests(this.strategyId, { symbol: market.symbol, stake: this.config.stake, currency: this.currency, duration })
            .filter(request => !triggeredContractType || request.contract_type === triggeredContractType);
        const expectedBarrier = this.hybridMode === 'over1' ? '1' : '7';
        if (hybrid && (requests.length !== 1 || requests[0].contract_type !== triggeredContractType ||
            String(requests[0].barrier) !== expectedBarrier || Number(requests[0].duration) !== 2)) {
            this.active = false; this.scanner.stop(this.send); this.phase = 'STOPPED';
            this.reason = 'Hybrid contract firewall blocked a proposal that does not match the active Over 1 / Under 7 two-tick mode.';
            return;
        }
        const ids = new Map<number, DigitComboContractType>();
        const sent: Record<string, unknown>[] = [];
        requests.forEach(request => {
            const type = String(request.contract_type) as DigitComboContractType, req_id = ++this.sequence;
            ids.set(req_id, type); sent.push({ ...request, req_id });
        });
        this.pending = {
            symbol: market.symbol, samples, requestIds: ids, received: new Set(), quotes: {}, subscriptions: new Set(),
            ...(triggeredContractType && latest ? { signalDigit: latest.digit, signalEpoch: latest.epoch, triggeredContractType, duration } : {}),
        };
        if (this.proposalTimeout) clearTimeout(this.proposalTimeout);
        this.proposalTimeout = setTimeout(() => this.expirePendingProposal(), PROPOSAL_TIMEOUT_MS);
        if (signalKey) this.lastCursorSignalKey = signalKey;
        this.selectedMarket = market.symbol; this.lastProposalAt = Date.now(); this.phase = 'REQUESTING_QUOTES';
        this.reason = triggeredContractType
            ? 'Hybrid ' + (triggeredContractType === 'DIGITOVER' ? 'Over 1' : 'Under 7') + ' entry digit ' + requiredDigit + ' confirmed; requesting its fresh 2-tick Deriv proposal.'
            : 'Requesting streamed quotes for both exact digit-combination contract legs.';
        if (!sent.every(request => this.send(request))) {
            if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
            this.forget(this.pending); this.pending = null; this.phase = 'SCANNING';
            this.reason = 'Proposal request could not be sent. No purchase was submitted.';
        }
    }

    private expirePendingProposal(): void {
        const pending = this.pending;
        if (!pending || this.phase !== 'REQUESTING_QUOTES') return;
        if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
        const missing = [...pending.requestIds.entries()].filter(([id]) => !pending.received.has(id)).map(([, type]) => type);
        this.forget(pending); this.pending = null;
        this.phase = this.active ? 'SCANNING' : 'STOPPED';
        this.reason = 'Deriv proposal timed out for ' + (missing.join(' and ') || 'an unknown contract') + '. No purchase was sent; waiting for a new live signal.';
        this.publish();
    }

    private allReceived(): boolean { return !!this.pending && [...this.pending.requestIds.keys()].every(id => this.pending!.received.has(id)); }

    private finishEvaluation(): void {
        if (!this.pending || !this.config) return;
        if (this.proposalTimeout) { clearTimeout(this.proposalTimeout); this.proposalTimeout = null; }
        const pending = this.pending;
        const evaluation = evaluateDigitComboStrategy(this.strategyId, this.scanner.getSamples(pending.symbol), pending.quotes, {
            symbol: pending.symbol, stake: this.config.stake, currency: this.currency,
            ...(pending.duration ? { duration: pending.duration } : {}),
            ...(pending.triggeredContractType ? { triggeredContractType: pending.triggeredContractType } : {}),
        });
        const candidate = evaluation.candidate;
        if (!candidate) {
            this.reason = evaluation.rejected.map(item => item.leg + ': ' + item.reason).join(' · ') || evaluation.reason;
            this.forget(pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED'; return;
        }
        if (pending.signalDigit !== undefined && pending.signalEpoch !== undefined && pending.triggeredContractType) {
            const liveSamples = this.scanner.getSamples(pending.symbol);
            const latest = liveSamples[liveSamples.length - 1];
            const proposalSpotTime = Number(pending.quotes[pending.triggeredContractType]?.spot_time);
            const ageSeconds = latest ? Date.now() / 1000 - latest.epoch : Infinity;
            const expectedDigit = pending.triggeredContractType === 'DIGITOVER' ? 0 : 8;
            const expectedBarrier = pending.triggeredContractType === 'DIGITOVER' ? '1' : '7';
            if (!latest || latest.digit !== expectedDigit || latest.epoch !== pending.signalEpoch ||
                ageSeconds < -2 || ageSeconds > 2 || !Number.isFinite(proposalSpotTime) ||
                proposalSpotTime !== pending.signalEpoch || candidate.leg.contractType !== pending.triggeredContractType ||
                candidate.leg.barrier !== expectedBarrier || pending.duration !== 2) {
                this.reason = 'Hybrid final check failed: the exact active-mode entry digit, tick-matched proposal, barrier or 2-tick duration changed. No purchase was sent.';
                this.forget(pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED'; return;
            }
            this.reason = 'Hybrid ' + (pending.triggeredContractType === 'DIGITOVER' ? 'Over 1' : 'Under 7') + ' entry signal and exact 2-tick proposal validated; checking account risk.';
        }
        if (!this.active || !this.portfolioReady || this.contract) {
            this.reason = 'Execution state changed before purchase; no contract was bought.';
            this.forget(pending); this.pending = null; this.phase = this.contract ? 'OPEN_CONTRACT' : 'STOPPED'; return;
        }
        if (!this.allowPurchases) {
            this.reason = 'A strategy leg passed the quote and holdout checks, but automated purchases are locked for this session pending external execution validation.';
            this.forget(pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED'; return;
        }
        const risk = this.risk.canOpen(candidate.stake, this.balance ?? 0);
        if (!risk.allowed || candidate.stake > (this.balance ?? 0)) {
            this.reason = 'Capital protection blocked entry: ' + (risk.allowed ? 'insufficient account balance.' : risk.reason);
            this.forget(pending); this.pending = null; this.phase = 'SCANNING'; return;
        }
        const claim = { accountId: this.accountId, accountType: this.selectedAccountType, botId: this.strategyId, symbol: candidate.symbol, contractType: candidate.leg.contractType, barrier: candidate.leg.barrier, duration: pending.duration ?? 1, ...(pending.signalEpoch !== undefined ? { signalEpoch: pending.signalEpoch } : { proposalId: candidate.proposalId }) };
        if (!this.integrity.claimPurchases([claim])) {
            this.forget(pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED';
            this.reason = 'Trade Integrity blocked a duplicate purchase claim for this signal.'; this.publish(); return;
        }
        const req_id = ++this.sequence;
        pending.candidate = candidate; pending.buyRequestId = req_id; this.phase = 'BUYING';
        this.reason = 'Fresh streamed proposal, account reconciliation and risk checks passed. Submitting one fixed-stake ' + this.selectedAccountType.toUpperCase() + ' buy.';
        if (!this.send({ buy: candidate.proposalId, price: candidate.stake, req_id })) {
            this.forget(pending); this.pending = null; this.phase = this.active ? 'SCANNING' : 'STOPPED';
            this.reason = 'Buy request could not be sent. No retry will be attempted.';
        }
    }

    private forget(pending: Pending): void { pending.subscriptions.forEach(id => this.send({ forget: id })); pending.subscriptions.clear(); }

    private settle(contract: any): void {
        if (!this.contract) return;
        const pnl = Number(contract.profit);
        if (!Number.isFinite(pnl)) { this.active = false; this.scanner.stop(this.send); this.phase = 'STOPPED'; this.reason = 'Settlement omitted valid profit. Bot halted for manual reconciliation.'; return; }
        this.rollRiskDay();
        const settledContractType = this.contract.contractType;
        if (this.contract.subscriptionId) this.send({ forget: this.contract.subscriptionId });
        this.risk.settled(pnl); this.dailyResults.push(pnl); this.persistRisk();
        this.dailyNet += pnl; this.consecutiveLosses = pnl < 0 ? this.consecutiveLosses + 1 : 0; this.completedTrades++;
        if (this.strategyId === 'over2-under7') {
            if (settledContractType === 'DIGITOVER' && pnl < 0) {
                this.hybridMode = 'under7';
            } else if (settledContractType === 'DIGITUNDER' && pnl > 0) {
                this.hybridMode = 'over1';
            }
        }
        this.history = [{ contractId: this.contract.id, contractType: settledContractType, pnl, status: String(contract.status || (pnl > 0 ? 'won' : pnl < 0 ? 'lost' : 'flat')), symbol: this.contract.symbol }, ...this.history].slice(0, 50);
        this.contract = null;
        if (this.consecutiveLosses >= (this.config?.maxConsecutiveLosses ?? 3)) { this.active = false; this.scanner.stop(this.send); this.reason = 'Consecutive-loss limit reached. New purchases are blocked.'; }
        else if (this.dailyNet <= -Math.abs(this.config?.maxDailyLoss ?? 5)) { this.active = false; this.scanner.stop(this.send); this.reason = 'Maximum daily loss reached. New purchases are blocked.'; }
        else if (this.strategyId === 'over2-under7') this.reason = 'Hybrid settled ' + (pnl > 0 ? 'WIN' : pnl < 0 ? 'LOSS' : 'EVEN') + '. Next mode: ' + (this.hybridMode === 'over1' ? 'Over 1 · entry digit 0' : 'Under 7 · entry digit 8') + ' · 2 ticks.';
        else this.reason = this.selectedAccountType.toUpperCase() + ' contract settled. Waiting for the next live cursor signal.';
        this.phase = this.active ? 'SCANNING' : 'STOPPED';
    }

    private reject(reason: string): { started: false; reason: string } { this.reason = reason; this.publish(); return { started: false, reason }; }
    private dayKey(): string { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); }
    private storageKey(): string { return 'seven7-digit-combo-risk:' + this.selectedAccountType + ':' + this.accountId + ':' + this.strategyId; }
    private legacyStorageKey(): string { return 'seven7-digit-combo-risk:' + this.accountId + ':' + this.strategyId; }
    private restoreRisk(): void {
        this.riskDay = this.dayKey();
        try {
            // Legacy counters were not account-type scoped. Reuse them conservatively
            // for either mode rather than silently resetting a prior loss lock.
            const raw = sessionStorage.getItem(this.storageKey()) || sessionStorage.getItem(this.legacyStorageKey());
            const saved = raw ? JSON.parse(raw) : null;
            if (saved?.day === this.dayKey() && Array.isArray(saved.results)) {
                this.dailyResults = saved.results.map(Number).filter(Number.isFinite);
                this.dailyNet = this.dailyResults.reduce((sum, pnl) => sum + pnl, 0);
                this.consecutiveLosses = this.trailingLosses();
            }
        } catch { this.dailyResults = []; }
    }
    private persistRisk(): void {
        try { sessionStorage.setItem(this.storageKey(), JSON.stringify({ day: this.riskDay || this.dayKey(), results: this.dailyResults })); } catch { this.reason = 'Risk counters active in memory; browser session storage is unavailable.'; }
    }
    private rollRiskDay(): void {
        const today = this.dayKey();
        if (!this.riskDay) this.riskDay = today;
        if (today === this.riskDay) return;
        this.riskDay = today;
        this.dailyResults = [];
        this.dailyNet = 0;
        this.consecutiveLosses = 0;
        if (this.config) {
            this.risk = new CapitalEfficiencyGuardian({ maxDailyLoss: this.config.maxDailyLoss, maxConsecutiveLosses: this.config.maxConsecutiveLosses, maxSimultaneousExposure: 1, minimumBalance: 0.01 });
            if (this.contract) this.risk.opened();
        }
        this.persistRisk();
    }
    private trailingLosses(): number { let n = 0; for (let i = this.dailyResults.length - 1; i >= 0 && this.dailyResults[i] < 0; i--) n++; return n; }

    private snapshot(): StrategyBotSnapshot {
        const markets = this.scanner.snapshot();
        const readyMarkets = markets.filter(m => m.connection === 'SUBSCRIBED' &&
            (this.strategyId === 'over2-under7' ? m.sampleCount >= 1 : m.sampleCount >= 100) &&
            (this.strategyId === 'over2-under7'
                ? DIGIT_COMBO_LEGS[this.strategyId].filter(leg => leg.contractType === 'DIGITOVER')
                : DIGIT_COMBO_LEGS[this.strategyId]).every(leg => m.availableContracts.includes(leg.contractType)));
        const diagnosticMarket = markets.find(item => item.symbol === this.selectedMarket)
            || markets.find(item => item.connection === 'SUBSCRIBED');
        const diagnosticSamples = diagnosticMarket ? this.scanner.getSamples(diagnosticMarket.symbol) : [];
        const backgroundLayers = evaluateBackgroundLayers({
            connected: this.connected, portfolioReady: this.portfolioReady,
            selectedMarket: diagnosticMarket?.symbol ?? null,
            availableContracts: diagnosticMarket?.availableContracts ?? [],
            requiredContracts: (this.strategyId === 'over2-under7'
                ? DIGIT_COMBO_LEGS[this.strategyId].filter(leg => leg.contractType === 'DIGITOVER')
                : DIGIT_COMBO_LEGS[this.strategyId]).map(leg => leg.contractType),
            latestEpoch: diagnosticMarket?.latestEpoch ?? null,
            samples: diagnosticSamples, minimumSamples: 100,
            includeSniperEngines: true,
            proposalFresh: Boolean(this.pending && Object.keys(this.pending.quotes).length),
            proposalEdgeCleared: Boolean(this.pending?.candidate),
            riskAllowed: Boolean(this.config && this.balance !== null && this.risk.canOpen(this.config.stake, this.balance).allowed),
        });
        return {
            active: this.active, connected: this.connected, portfolioReady: this.portfolioReady, balance: this.balance, currency: this.currency,
            phase: this.phase, sampleCount: markets.reduce((max, item) => Math.max(max, item.sampleCount), 0),
            eligibleMarkets: readyMarkets.length,
            marketScan: {
                candidates: markets.length,
                discovered: markets.filter(item => item.connection !== 'DISCOVERING' && item.connection !== 'OFFLINE').length,
                contractVerified: markets.filter(item => (this.strategyId === 'over2-under7'
                    ? DIGIT_COMBO_LEGS[this.strategyId].filter(leg => leg.contractType === 'DIGITOVER')
                    : DIGIT_COMBO_LEGS[this.strategyId]).every(leg => item.availableContracts.includes(leg.contractType))).length,
                dataReady: readyMarkets.length,
                unavailable: markets.filter(item => item.connection === 'UNAVAILABLE').length,
            },
            selectedMarket: this.selectedMarket, openContractId: this.contract?.id ?? null,
            completedTrades: this.completedTrades, consecutiveLosses: this.consecutiveLosses, dailyNet: this.dailyNet,
            lastReason: this.reason, history: [...this.history], backgroundLayers,
        };
    }
    private publish(): void { this.onUpdate(this.snapshot()); }
    getSnapshot(): StrategyBotSnapshot { return this.snapshot(); }
}
