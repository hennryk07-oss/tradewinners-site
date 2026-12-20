import asyncio
import secrets
from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from typing import Literal
from pydantic_settings import BaseSettings, SettingsConfigDict
from .order_ledger import OrderIntent, OrderLedger, IdempotencyConflict
from .integrations import framework_statuses
from .models import AccountSnapshot, RiskContext, RiskProfile, StakeDecision, StakeRequest
from .risk import evaluate_stake
from .deriv import DerivDemoRequest, fetch_deriv_reconciliation_preview, inspect_demo_account, inspect_deriv_account, monitor_deriv_contract, execute_deriv_order, DerivConnectionError
from .sniper_analysis import analyze_sniper_ticks
from .orchestrator import TradingOrchestrator
from .models import SessionState
from .strategy_policy import validate_execution_strategy
from .intelligence import analyze_digit_sequence, analyze_market_regime
from .intelligence.backtesting import walk_forward_over_barrier
from .intelligence.online_learning import RiverOnlineShadowModel

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TRADEWINNERS_", extra="ignore")
    engine_api_key: str = ""
    deriv_app_id: str = "351cxvdGd2hNjSeFppaO4"
    database_path: str = "./data/tradewinners.sqlite3"



class DerivSpeedBurstRequest(DerivDemoRequest):
    quantity: int = Field(ge=1, le=20)
    idempotency_prefix: str = Field(min_length=12, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")
    signal_prefix: str = Field(min_length=8, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")


class DerivReconciliationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    access_token: SecretStr = Field(min_length=8, max_length=4096)
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    date_from: int = Field(ge=0, le=4102444800)
    date_to: int = Field(ge=0, le=4102444800)


class DerivMonitorRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    access_token: SecretStr = Field(min_length=8, max_length=4096)

settings = Settings()
order_ledger = OrderLedger(settings.database_path)
app = FastAPI(
    title="TradeWinners Python Engine", version="0.1.0",
    description="Risk-first orchestration for explicitly selected demo and real accounts, with idempotent Deriv order execution.",
)

def require_api_key(authorization: str | None = Header(default=None)) -> None:
    expected = settings.engine_api_key
    if not expected:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail="Engine API is locked until TRADEWINNERS_ENGINE_API_KEY is configured.")
    supplied = authorization[len("Bearer "):].strip() if authorization and authorization.startswith("Bearer ") else ""
    if not secrets.compare_digest(supplied, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")


def require_demo_execution_account(account_type: str) -> None:
    """Hard backend boundary: this rollout permits broker BUYs on Demo accounts only."""
    if account_type != "demo":
        raise HTTPException(status_code=403, detail="Real-account execution is disabled during the SEVEN 7 Demo-only rollout.")

@app.get("/health")
def health() -> dict[str, str | bool]:
    return {
        "service": "tradewinners-python-engine",
        "status": "healthy",
        "python_buy_endpoint": True,
        "execution_unlocked": bool(settings.engine_api_key),
        "execution_mode": "risk_gated_deriv_buy" if settings.engine_api_key else "locked",
    }

from .parity_analysis import analyze_parity_history

class ParityTick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quote: float = Field(gt=0, allow_inf_nan=False)
    digit: int = Field(ge=0, le=9)
    epoch: int = Field(ge=0, le=4102444800)


class ParityAnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    strategy: str = Field(pattern=r"^(even|odd)$")
    account_type: str = Field(pattern=r"^(demo|real)$")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    ticks: list[ParityTick] = Field(max_length=600)


@app.post("/v1/parity/analyze", dependencies=[Depends(require_api_key)])
def analyze_parity(request: ParityAnalysisRequest):
    """Read-only Python parity diagnostics; never creates or submits an order."""
    return analyze_parity_history({
        "strategy": request.strategy,
        "account_type": request.account_type,
        "account_id": request.account_id,
        "symbol": request.symbol,
        "ticks": [tick.model_dump() for tick in request.ticks],
    })


@app.get("/v1/engines", dependencies=[Depends(require_api_key)])
def engines():
    return {"engines": [item.model_dump() for item in framework_statuses()]}

class IntelligenceTick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sequence: int = Field(ge=0)
    epoch: int = Field(ge=0, le=4102444800)
    digit: int = Field(ge=0, le=9)


class IntelligenceShadowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    barrier: int = Field(default=4, ge=0, le=8)
    ticks: list[IntelligenceTick] = Field(min_length=1, max_length=10000)


@app.post("/v1/intelligence/shadow", dependencies=[Depends(require_api_key)])
def intelligence_shadow(request: IntelligenceShadowRequest):
    """Bounded statistical/ML diagnostics only. Never authorizes or submits trades."""
    sequences = [tick.sequence for tick in request.ticks]
    if any(current <= previous for previous, current in zip(sequences, sequences[1:])):
        raise HTTPException(status_code=422, detail="Tick sequence must be strictly increasing.")
    epochs = [tick.epoch for tick in request.ticks]
    if any(current < previous for previous, current in zip(epochs, epochs[1:])):
        raise HTTPException(status_code=422, detail="Tick epochs must be non-decreasing.")
    digits = [tick.digit for tick in request.ticks]
    statistics = analyze_digit_sequence(digits, barrier=request.barrier)
    regime = analyze_market_regime(digits)
    online = RiverOnlineShadowModel()
    # Prequential replay: each outcome is revealed only after its preceding feature window.
    for index in range(30, len(digits)):
        history = digits[max(0, index - 100):index]
        recent = history[-30:]
        features = {
            "previous_digit": float(digits[index - 1]),
            "recent_over_rate": sum(value > request.barrier for value in recent) / max(1, len(recent)),
            "recent_entropy": analyze_digit_sequence(history, barrier=request.barrier)["normalized_shannon_entropy"],
            "window_size": float(len(history)),
        }
        online.observe(features, digits[index] > request.barrier)
    return {
        "status": "shadow_analysis_complete",
        "symbol": request.symbol,
        "statistics": statistics,
        "regime": regime,
        "online_model": online.snapshot(),
        "walk_forward_backtest": walk_forward_over_barrier(digits, barrier=request.barrier),
        "execution_authority": "none",
        "trade_decision": "not_authorized",
        "critical_path": False,
    }


@app.post("/v1/risk/preview", response_model=StakeDecision, dependencies=[Depends(require_api_key)])
def risk_preview(request: StakeRequest) -> StakeDecision:
    return evaluate_stake(request)


@app.post("/v1/orders/intents", dependencies=[Depends(require_api_key)])
def create_order_intent(request: OrderIntent):
    try:
        order, created = order_ledger.prepare(request)
        return {**order, "created": created, "execution_enabled": False,
                "message": "Order intent persisted. No broker purchase was submitted."}
    except IdempotencyConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/v1/orders/{order_id}", dependencies=[Depends(require_api_key)])
def get_order(order_id: str):
    order = order_ledger.get(order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


@app.post("/v1/deriv/{account_type}/contracts/{order_id}/refresh", dependencies=[Depends(require_api_key)])
async def refresh_deriv_contract(account_type: str, order_id: str, request: DerivMonitorRequest):
    """Refresh an open contract only after verifying the explicitly selected account type."""
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    order = order_ledger.get(order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.get("account_type", "demo") != account_type:
        raise HTTPException(status_code=409, detail="Order account type does not match the explicitly selected account.")
    if order["status"] != "OPEN" or not order.get("contract_id"):
        raise HTTPException(status_code=409, detail="Only a confirmed open contract can be refreshed.")
    try:
        snapshot = await monitor_deriv_contract(
            access_token=request.access_token.get_secret_value(),
            account_id=order["account_id"], app_id=settings.deriv_app_id,
            contract_id=order["contract_id"], account_type=account_type,
        )
        if snapshot["is_sold"]:
            order_ledger.record_settled(order_id, snapshot)
            return {**snapshot, "order_status": "SETTLED"}
        return {**snapshot, "order_status": "OPEN"}
    except DerivConnectionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/v1/deriv/demo/contracts/{order_id}/refresh", dependencies=[Depends(require_api_key)])
async def refresh_demo_contract(order_id: str, request: DerivMonitorRequest):
    """Backward-compatible demo monitoring route."""
    return await refresh_deriv_contract("demo", order_id, request)


@app.post("/v1/deriv/demo/inspect", dependencies=[Depends(require_api_key)])
async def inspect_deriv_demo(request: DerivDemoRequest):
    """Verify a demo account and fetch live balance plus a price proposal; never buys."""
    try:
        return await inspect_demo_account(
            access_token=request.access_token.get_secret_value(),
            account_id=request.account_id,
            app_id=settings.deriv_app_id,
            symbol=request.symbol,
            contract_type=request.contract_type,
            stake=request.stake,
            duration=request.duration,
            duration_unit=request.duration_unit,
            barrier=request.barrier,
        )
    except DerivConnectionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/v1/deriv/demo/preflight", dependencies=[Depends(require_api_key)])
async def preflight_deriv_demo_trade(request: DerivDemoRequest):
    """Verify a demo account, fetch a fresh proposal, and evaluate risk without placing an order."""
    try:
        snapshot = await inspect_demo_account(
            access_token=request.access_token.get_secret_value(),
            account_id=request.account_id,
            app_id=settings.deriv_app_id,
            symbol=request.symbol,
            contract_type=request.contract_type,
            stake=request.stake,
            duration=request.duration,
            duration_unit=request.duration_unit,
            barrier=request.barrier,
        )
    except DerivConnectionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    context = order_ledger.risk_context(request.account_id, account_type="demo")
    broker_context = order_ledger.broker_risk_context(request.account_id, account_type="demo")
    if broker_context.get("eligible"):
        context = broker_context
    context["trades_today"] = max(context["trades_today"], request.d1_trades_today)
    context["open_trades"] = max(context["open_trades"], request.d1_open_trades)
    context["realized_daily_pnl"] = min(context["realized_daily_pnl"], request.d1_realized_daily_loss)
    decision = evaluate_stake(StakeRequest(
        account=AccountSnapshot(
            account_id=request.account_id,
            account_type="demo",
            currency=snapshot["currency"],
            balance=snapshot["balance"],
            available_balance=snapshot["balance"],
        ),
        profile=RiskProfile(),
        context=RiskContext(
            realized_daily_pnl=context["realized_daily_pnl"],
            trades_today=context["trades_today"],
            open_trades=context["open_trades"],
        ),
        requested_stake=request.stake,
    ))
    return {
        **snapshot,
        "risk": decision.model_dump(),
        "order_submitted": False,
        "risk_context_sources": (["python_sqlite_ledger"] +
                                  (["fresh_complete_deriv_reconciliation"] if broker_context.get("eligible") else []) +
                                  ["cloudflare_d1_client_reported_journal"]),
        "broker_risk_context": {
            "eligible": bool(broker_context.get("eligible")),
            "reason": broker_context.get("reason"),
            "snapshot_age_seconds": broker_context.get("snapshot_age_seconds"),
        },
        "risk_context_note": "A broker snapshot contributes only when it is complete, covers the full current UTC day, and is no more than five minutes old. Matching contract IDs are deduplicated against the Python ledger. D1 trade events remain authenticated client reports; counts use the larger source and realized P/L uses the more negative source, so reported profits never offset losses.",
        "message": "Demo account and proposal checked. Risk limits evaluated. No order was submitted.",
    }

@app.post("/v1/deriv/preflight/{account_type}", dependencies=[Depends(require_api_key)])
async def preflight_deriv_account(account_type: str, request: DerivDemoRequest):
    """Verify the explicitly selected demo or real account and evaluate risk; never buys."""
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    try:
        snapshot = await inspect_deriv_account(
            access_token=request.access_token.get_secret_value(),
            account_id=request.account_id,
            app_id=settings.deriv_app_id,
            symbol=request.symbol,
            contract_type=request.contract_type,
            stake=request.stake,
            duration=request.duration,
            duration_unit=request.duration_unit,
            barrier=request.barrier,
            account_type=account_type,
        )
    except DerivConnectionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    context = order_ledger.risk_context(request.account_id, account_type=account_type)
    broker_context = order_ledger.broker_risk_context(request.account_id, account_type=account_type)
    if broker_context.get("eligible"):
        context = broker_context
    context["trades_today"] = max(context["trades_today"], request.d1_trades_today)
    context["open_trades"] = max(context["open_trades"], request.d1_open_trades)
    context["realized_daily_pnl"] = min(context["realized_daily_pnl"], request.d1_realized_daily_loss)
    decision = evaluate_stake(StakeRequest(
        account=AccountSnapshot(
            account_id=request.account_id,
            account_type=account_type,
            currency=snapshot["currency"],
            balance=snapshot["balance"],
            available_balance=snapshot["balance"],
        ),
        profile=RiskProfile(),
        context=RiskContext(
            realized_daily_pnl=context["realized_daily_pnl"],
            trades_today=context["trades_today"],
            open_trades=context["open_trades"],
        ),
        requested_stake=request.stake,
    ))
    return {
        **snapshot,
        "risk": decision.model_dump(),
        "order_submitted": False,
        "risk_context_sources": (["python_sqlite_ledger"] +
                                  (["fresh_complete_deriv_reconciliation"] if broker_context.get("eligible") else []) +
                                  ["cloudflare_d1_client_reported_journal"]),
        "broker_risk_context": {
            "eligible": bool(broker_context.get("eligible")),
            "reason": broker_context.get("reason"),
            "snapshot_age_seconds": broker_context.get("snapshot_age_seconds"),
        },
        "risk_context_note": "A broker snapshot contributes only when it is complete, covers the full current UTC day, and is no more than five minutes old. Matching contract IDs are deduplicated against the Python ledger. D1 trade events remain authenticated client reports; counts use the larger source and realized P/L uses the more negative source, so reported profits never offset losses.",
        "message": f"{account_type.title()} account verified and risk limits evaluated. No order was submitted.",
    }







class SniperAnalysisTick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quote: float = Field(gt=0, allow_inf_nan=False)
    digit: int = Field(ge=0, le=9)
    epoch: int = Field(gt=0, le=4102444800)


class SniperAnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    account_type: Literal["demo", "real"]
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    ticks: list[SniperAnalysisTick] = Field(min_length=500, max_length=1200)


class SniperExecutionRequest(DerivDemoRequest):
    contract_type: Literal["DIGITMATCH"] = "DIGITMATCH"
    duration: Literal[1] = 1
    duration_unit: Literal["t"] = "t"
    barrier: int = Field(ge=0, le=9)
    idempotency_key: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    signal_id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    max_concurrent: int = Field(default=1, ge=1, le=5)
    max_trades_per_session: int = Field(default=20, ge=1, le=20)
    d1_open_exposure: float = Field(default=0, ge=0, le=1000000000, allow_inf_nan=False)


@app.post("/v1/sniper-digit-match/analyze", dependencies=[Depends(require_api_key)])
def analyze_sniper_digit_match(request: SniperAnalysisRequest):
    """Bounded digit statistics and out-of-sample forward tracking; never authorizes trades."""
    try:
        return analyze_sniper_ticks({
            "account_id": request.account_id,
            "account_type": request.account_type,
            "symbol": request.symbol,
            "ticks": [tick.model_dump() for tick in request.ticks],
        })
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc



SNIPER_EXECUTION_LOCKS: dict[str, asyncio.Lock] = {}
sniper_orchestrator = TradingOrchestrator()


class SniperSessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")


@app.post("/v1/sniper-digit-match/session/{account_type}/{action}", dependencies=[Depends(require_api_key)])
def update_sniper_session(account_type: str, action: str, request: SniperSessionRequest):
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    try:
        if action == "start":
            session = sniper_orchestrator.start(request.account_id, account_type)
        elif action == "stop":
            current = sniper_orchestrator._session(request.account_id, account_type)
            session = current if current.state == SessionState.EMERGENCY_STOPPED else sniper_orchestrator.stop(request.account_id, "user_stop", account_type)
        elif action == "emergency-stop":
            session = sniper_orchestrator.emergency_stop(request.account_id, "user_emergency_stop", account_type)
        elif action == "reset":
            session = sniper_orchestrator.reset_emergency_stop(request.account_id, account_type)
        else:
            raise HTTPException(status_code=404, detail="Unknown Sniper session action.")
        return {"account_id": session.account_id, "account_type": session.account_type,
                "state": session.state.value, "last_stop_reason": session.last_stop_reason}
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc



@app.post("/v1/sniper-digit-match/execute/{account_type}", dependencies=[Depends(require_api_key)])
async def execute_sniper_digit_match(account_type: str, request: SniperExecutionRequest):
    """Execute one fresh one-tick DIGITMATCH through the shared risk gate and durable order ledger."""
    require_demo_execution_account(account_type)
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    lock_key = account_type + ":" + request.account_id
    lock = SNIPER_EXECUTION_LOCKS.setdefault(lock_key, asyncio.Lock())
    async with lock:
        def before_buy(snapshot: dict):
            session = sniper_orchestrator._session(request.account_id, account_type)
            if session.state != SessionState.RUNNING:
                raise HTTPException(status_code=409, detail="Sniper session is not running or has been emergency-stopped. No purchase was sent.")
            context = order_ledger.risk_context(request.account_id, account_type=account_type)
            broker_context = order_ledger.broker_risk_context(request.account_id, account_type=account_type)
            if broker_context.get("eligible"):
                context["open_trades"] = max(context["open_trades"], broker_context["open_trades"])
                context["open_exposure"] = broker_context.get("open_exposure", context.get("open_exposure", 0))
                context["trades_today"] = max(context["trades_today"], broker_context["trades_today"])
                context["realized_daily_pnl"] = min(context["realized_daily_pnl"], broker_context["realized_daily_pnl"])
            context["trades_today"] = max(context["trades_today"], request.d1_trades_today)
            context["open_trades"] = max(context["open_trades"], request.d1_open_trades)
            context["realized_daily_pnl"] = min(context["realized_daily_pnl"], request.d1_realized_daily_loss)
            context["open_exposure"] = max(float(context.get("open_exposure", 0)), request.d1_open_exposure)
            profile = RiskProfile(max_trades_per_day=request.max_trades_per_session)
            decision = evaluate_stake(StakeRequest(
                account=AccountSnapshot(account_id=request.account_id, account_type=account_type,
                                        currency=snapshot["currency"], balance=snapshot["balance"],
                                        available_balance=snapshot["balance"]),
                profile=profile,
                context=RiskContext(realized_daily_pnl=context["realized_daily_pnl"],
                                    trades_today=context["trades_today"],
                                    open_trades=context["open_trades"]),
                requested_stake=request.stake,
            ))
            if not decision.can_trade:
                raise HTTPException(status_code=409, detail=decision.reason or "Sniper risk limits blocked this entry.")
            intent = OrderIntent(
                account_id=request.account_id, account_type=account_type,
                idempotency_key=request.idempotency_key, signal_id=request.signal_id,
                symbol=request.symbol, contract_type="DIGITMATCH",
                stake=request.stake, proposal_id=snapshot["proposal"]["id"],
            )
            order, created = order_ledger.prepare(intent)
            if not created:
                if order["status"] == "PREPARED" and order_ledger.claim_submission(order["order_id"]):
                    return {"submit": True, "order_id": order["order_id"], "order": order}
                return {"submit": False, "order": order}
            if not order_ledger.claim_submission(order["order_id"]):
                return {"submit": False, "order": order_ledger.get(order["order_id"])}
            return {"submit": True, "order_id": order["order_id"], "order": order}

        def on_open(order_id: str, contract_id: str):
            return order_ledger.record_open(order_id, contract_id)

        def on_failure(order_id: str, state: str, reason: str):
            if state == "REJECTED":
                return order_ledger.record_rejected(order_id, reason)
            return order_ledger.record_unknown(order_id, reason)

        try:
            return await execute_deriv_order(
                access_token=request.access_token.get_secret_value(),
                account_id=request.account_id, app_id=settings.deriv_app_id,
                account_type=account_type, symbol=request.symbol,
                contract_type="DIGITMATCH", stake=request.stake,
                duration=1, duration_unit="t", barrier=request.barrier,
                before_buy=before_buy, on_open=on_open, on_failure=on_failure,
            )
        except (ValueError, IdempotencyConflict) as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except DerivConnectionError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc


class DerivExecutionRequest(DerivDemoRequest):
    strategy_id: Literal["smart-trader", "lite-bot", "speed-bot"]
    recovery_mode: bool = False
    entry_digit: int | None = Field(default=None, ge=0, le=9)
    idempotency_key: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    signal_id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")


@app.post("/v1/deriv/{account_type}/execute", dependencies=[Depends(require_api_key)])
async def execute_deriv_trade(account_type: str, request: DerivExecutionRequest):
    """Risk-check, journal, and submit one BUY for the explicitly selected Deriv account."""
    require_demo_execution_account(account_type)
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    try:
        validate_execution_strategy(
            request.strategy_id, request.contract_type, request.barrier,
            request.duration, request.duration_unit,
            recovery_mode=request.recovery_mode, entry_digit=request.entry_digit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    def before_buy(snapshot: dict):
        context = order_ledger.risk_context(request.account_id, account_type=account_type)
        broker_context = order_ledger.broker_risk_context(request.account_id, account_type=account_type)
        if broker_context.get("eligible"):
            context = broker_context
        context["trades_today"] = max(context["trades_today"], request.d1_trades_today)
        context["open_trades"] = max(context["open_trades"], request.d1_open_trades)
        context["realized_daily_pnl"] = min(context["realized_daily_pnl"], request.d1_realized_daily_loss)
        decision = evaluate_stake(StakeRequest(
            account=AccountSnapshot(account_id=request.account_id, account_type=account_type,
                                    currency=snapshot["currency"], balance=snapshot["balance"],
                                    available_balance=snapshot["balance"]),
            profile=RiskProfile(),
            context=RiskContext(realized_daily_pnl=context["realized_daily_pnl"],
                                trades_today=context["trades_today"],
                                open_trades=context["open_trades"]),
            requested_stake=request.stake,
        ))
        if not decision.can_trade:
            raise HTTPException(status_code=409, detail=decision.reason or "The selected account did not pass risk limits.")
        intent = OrderIntent(
            account_id=request.account_id, account_type=account_type,
            idempotency_key=request.idempotency_key, signal_id=request.signal_id,
            symbol=request.symbol, contract_type=request.contract_type,
            stake=request.stake, proposal_id=snapshot["proposal"]["id"],
        )
        order, created = order_ledger.prepare(intent)
        if not created:
            if order["status"] == "PREPARED" and order_ledger.claim_submission(order["order_id"]):
                return {"submit": True, "order_id": order["order_id"], "order": order}
            return {"submit": False, "order": order}
        if not order_ledger.claim_submission(order["order_id"]):
            return {"submit": False, "order": order_ledger.get(order["order_id"])}
        return {"submit": True, "order_id": order["order_id"], "order": order}

    def on_open(order_id: str, contract_id: str):
        return order_ledger.record_open(order_id, contract_id)

    def on_failure(order_id: str, state: str, reason: str):
        if state == "REJECTED":
            return order_ledger.record_rejected(order_id, reason)
        return order_ledger.record_unknown(order_id, reason)

    try:
        return await execute_deriv_order(
            access_token=request.access_token.get_secret_value(),
            account_id=request.account_id, app_id=settings.deriv_app_id,
            account_type=account_type, symbol=request.symbol,
            contract_type=request.contract_type, stake=request.stake,
            duration=request.duration, duration_unit=request.duration_unit,
            barrier=request.barrier, before_buy=before_buy,
            on_open=on_open, on_failure=on_failure,
        )
    except (ValueError, IdempotencyConflict) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except DerivConnectionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


SPEED_BURST_LOCKS: dict[str, asyncio.Lock] = {}

@app.post("/v1/deriv/{account_type}/speed-burst", dependencies=[Depends(require_api_key)])
async def execute_deriv_speed_burst(account_type: str, request: DerivSpeedBurstRequest):
    """Execute a bounded, event-triggered UNDER 8 burst without prediction or retry loops."""
    require_demo_execution_account(account_type)
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    if request.contract_type != "DIGITUNDER" or request.barrier != 8 or request.duration != 1 or request.duration_unit != "t":
        raise HTTPException(status_code=422, detail="SPEED BOT is restricted to one-tick DIGITUNDER barrier 8.")
    lock_key = account_type + ":" + request.account_id
    lock = SPEED_BURST_LOCKS.setdefault(lock_key, asyncio.Lock())
    results: list[dict] = []
    stop_reason = None
    async with lock:
        for index in range(1, request.quantity + 1):
            idempotency_key = request.idempotency_prefix + "_" + str(index)
            signal_id = request.signal_prefix + "_" + str(index)

            def before_buy(snapshot: dict):
                context = order_ledger.risk_context(request.account_id, account_type=account_type)
                broker_context = order_ledger.broker_risk_context(request.account_id, account_type=account_type)
                if broker_context.get("eligible"):
                    context = broker_context
                context["trades_today"] = max(context["trades_today"], request.d1_trades_today)
                context["open_trades"] = max(context["open_trades"], request.d1_open_trades)
                context["realized_daily_pnl"] = min(context["realized_daily_pnl"], request.d1_realized_daily_loss)
                decision = evaluate_stake(StakeRequest(
                    account=AccountSnapshot(account_id=request.account_id, account_type=account_type,
                                            currency=snapshot["currency"], balance=snapshot["balance"],
                                            available_balance=snapshot["balance"]),
                    profile=RiskProfile(max_trades_per_day=100),
                    context=RiskContext(realized_daily_pnl=context["realized_daily_pnl"],
                                        trades_today=context["trades_today"],
                                        open_trades=context["open_trades"]),
                    requested_stake=request.stake,
                ))
                if not decision.can_trade:
                    raise HTTPException(status_code=409, detail=decision.reason or "SPEED BOT risk limits blocked this run.")
                intent = OrderIntent(
                    account_id=request.account_id, account_type=account_type,
                    idempotency_key=idempotency_key, signal_id=signal_id,
                    symbol=request.symbol, contract_type="DIGITUNDER",
                    stake=request.stake, proposal_id=snapshot["proposal"]["id"],
                )
                order, created = order_ledger.prepare(intent)
                if not created:
                    return {"submit": False, "order": order}
                if not order_ledger.claim_submission(order["order_id"]):
                    return {"submit": False, "order": order_ledger.get(order["order_id"])}
                return {"submit": True, "order_id": order["order_id"], "order": order}

            def on_open(order_id: str, contract_id: str):
                return order_ledger.record_open(order_id, contract_id)

            def on_failure(order_id: str, state: str, reason: str):
                if state == "REJECTED":
                    return order_ledger.record_rejected(order_id, reason)
                return order_ledger.record_unknown(order_id, reason)

            try:
                outcome = await execute_deriv_order(
                    access_token=request.access_token.get_secret_value(),
                    account_id=request.account_id, app_id=settings.deriv_app_id,
                    account_type=account_type, symbol=request.symbol,
                    contract_type="DIGITUNDER", stake=request.stake,
                    duration=1, duration_unit="t", barrier=8,
                    before_buy=before_buy, on_open=on_open, on_failure=on_failure,
                )
            except HTTPException as exc:
                stop_reason = str(exc.detail)
                results.append({"order_submitted": False, "order": {"status": "REJECTED"},
                                "message": stop_reason})
                break
            except (ValueError, IdempotencyConflict, DerivConnectionError) as exc:
                stop_reason = str(exc)
                results.append({"order_submitted": False,
                                "order": {"status": "REJECTED" if "rejected" in stop_reason.lower() or "maximum concurrent" in stop_reason.lower() else "UNKNOWN"},
                                "message": stop_reason})
                break
            results.append(outcome)
            if outcome.get("order_submitted") is not True:
                stop_reason = outcome.get("message", "A run was not confirmed; remaining runs were stopped safely.")
                break
    if stop_reason and len(results) < request.quantity:
        for skipped_index in range(len(results) + 1, request.quantity + 1):
            results.append({"order_submitted": False, "order": {"status": "SKIPPED"},
                            "message": "Not submitted because the batch was stopped safely: " + stop_reason})
    return {
        "account_id": request.account_id, "account_type": account_type,
        "quantity_requested": request.quantity, "runs_processed": sum(1 for item in results if item.get("order", {}).get("status") != "SKIPPED"),
        "confirmed": sum(1 for item in results if item.get("order_submitted") is True),
        "results": results, "stopped_reason": stop_reason,
        "execution_mode": "event_triggered_bounded_burst",
    }


ROBOT_BURST_LOCKS: dict[str, asyncio.Lock] = {}

@app.post("/v1/deriv/{account_type}/robot-burst", dependencies=[Depends(require_api_key)])
async def execute_deriv_robot_burst(account_type: str, request: DerivSpeedBurstRequest):
    require_demo_execution_account(account_type)
    """Execute a bounded, event-triggered UNDER 7 Robot Bot burst without prediction or retry loops."""
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    try:
        validate_execution_strategy("robot-bot", request.contract_type, request.barrier, request.duration, request.duration_unit)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    lock_key = account_type + ":" + request.account_id
    lock = ROBOT_BURST_LOCKS.setdefault(lock_key, asyncio.Lock())
    results: list[dict] = []
    stop_reason = None
    async with lock:
        for index in range(1, request.quantity + 1):
            idempotency_key = request.idempotency_prefix + "_" + str(index)
            signal_id = request.signal_prefix + "_" + str(index)

            def before_buy(snapshot: dict):
                context = order_ledger.risk_context(request.account_id, account_type=account_type)
                broker_context = order_ledger.broker_risk_context(request.account_id, account_type=account_type)
                if broker_context.get("eligible"):
                    context = broker_context
                context["trades_today"] = max(context["trades_today"], request.d1_trades_today)
                context["open_trades"] = max(context["open_trades"], request.d1_open_trades)
                context["realized_daily_pnl"] = min(context["realized_daily_pnl"], request.d1_realized_daily_loss)
                decision = evaluate_stake(StakeRequest(
                    account=AccountSnapshot(account_id=request.account_id, account_type=account_type,
                                            currency=snapshot["currency"], balance=snapshot["balance"],
                                            available_balance=snapshot["balance"]),
                    profile=RiskProfile(max_trades_per_day=100),
                    context=RiskContext(realized_daily_pnl=context["realized_daily_pnl"],
                                        trades_today=context["trades_today"],
                                        open_trades=context["open_trades"]),
                    requested_stake=request.stake,
                ))
                if not decision.can_trade:
                    raise HTTPException(status_code=409, detail=decision.reason or "ROBOT BOT risk limits blocked this run.")
                intent = OrderIntent(
                    account_id=request.account_id, account_type=account_type,
                    idempotency_key=idempotency_key, signal_id=signal_id,
                    symbol=request.symbol, contract_type="DIGITUNDER",
                    stake=request.stake, proposal_id=snapshot["proposal"]["id"],
                )
                order, created = order_ledger.prepare(intent)
                if not created:
                    return {"submit": False, "order": order}
                if not order_ledger.claim_submission(order["order_id"]):
                    return {"submit": False, "order": order_ledger.get(order["order_id"])}
                return {"submit": True, "order_id": order["order_id"], "order": order}

            def on_open(order_id: str, contract_id: str):
                return order_ledger.record_open(order_id, contract_id)

            def on_failure(order_id: str, state: str, reason: str):
                if state == "REJECTED":
                    return order_ledger.record_rejected(order_id, reason)
                return order_ledger.record_unknown(order_id, reason)

            try:
                outcome = await execute_deriv_order(
                    access_token=request.access_token.get_secret_value(),
                    account_id=request.account_id, app_id=settings.deriv_app_id,
                    account_type=account_type, symbol=request.symbol,
                    contract_type="DIGITUNDER", stake=request.stake,
                    duration=1, duration_unit="t", barrier=7,
                    before_buy=before_buy, on_open=on_open, on_failure=on_failure,
                )
            except HTTPException as exc:
                stop_reason = str(exc.detail)
                results.append({"order_submitted": False, "order": {"status": "REJECTED"},
                                "message": stop_reason})
                break
            except (ValueError, IdempotencyConflict, DerivConnectionError) as exc:
                stop_reason = str(exc)
                results.append({"order_submitted": False,
                                "order": {"status": "REJECTED" if "rejected" in stop_reason.lower() or "maximum concurrent" in stop_reason.lower() else "UNKNOWN"},
                                "message": stop_reason})
                break
            results.append(outcome)
            if outcome.get("order_submitted") is not True:
                stop_reason = outcome.get("message", "A run was not confirmed; remaining runs were stopped safely.")
                break
    if stop_reason and len(results) < request.quantity:
        for skipped_index in range(len(results) + 1, request.quantity + 1):
            results.append({"order_submitted": False, "order": {"status": "SKIPPED"},
                            "message": "Not submitted because the batch was stopped safely: " + stop_reason})
    return {
        "account_id": request.account_id, "account_type": account_type,
        "quantity_requested": request.quantity, "runs_processed": sum(1 for item in results if item.get("order", {}).get("status") != "SKIPPED"),
        "confirmed": sum(1 for item in results if item.get("order_submitted") is True),
        "results": results, "stopped_reason": stop_reason,
        "execution_mode": "event_triggered_bounded_burst",
    }


@app.post("/v1/deriv/{account_type}/reconciliation/preview", dependencies=[Depends(require_api_key)])
async def preview_deriv_reconciliation(account_type: str, request: DerivReconciliationRequest):
    """Read-only broker reconciliation preview for the explicitly selected Demo or Real account."""
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    if request.date_from > request.date_to:
        raise HTTPException(status_code=422, detail="date_from must not be later than date_to.")
    try:
        snapshot = await fetch_deriv_reconciliation_preview(
            access_token=request.access_token.get_secret_value(),
            account_id=request.account_id,
            app_id=settings.deriv_app_id,
            account_type=account_type,
            date_from=request.date_from,
            date_to=request.date_to,
        )
        imported = order_ledger.import_broker_reconciliation(snapshot)
        return {**snapshot, "ledger_import": imported}
    except DerivConnectionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/v1/deriv/{account_type}/reconciliation/summary/{account_id}", dependencies=[Depends(require_api_key)])
def get_deriv_reconciliation_summary(account_type: str, account_id: str):
    """Return stored broker reconciliation counts for one explicitly selected account."""
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    if not 3 <= len(account_id) <= 32 or not account_id.isalnum() or account_id.upper() != account_id:
        raise HTTPException(status_code=422, detail="Invalid Deriv account ID.")
    return order_ledger.broker_reconciliation_summary(account_id, account_type=account_type)
