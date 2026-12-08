import asyncio
import time
import secrets
from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from typing import Literal
from pydantic_settings import BaseSettings, SettingsConfigDict
from .order_ledger import OrderIntent, OrderLedger, IdempotencyConflict, InvalidOrderTransition
from .integrations import framework_statuses
from .models import AccountSnapshot, RiskContext, RiskProfile, StakeDecision, StakeRequest
from .risk import evaluate_stake
from .deriv import DerivDemoRequest, fetch_deriv_reconciliation_preview, inspect_demo_account, inspect_deriv_account, inspect_flash_bot_account, monitor_deriv_contract, execute_deriv_order, DerivConnectionError
from .sniper_analysis import analyze_sniper_ticks
from .orchestrator import TradingOrchestrator
from .models import SessionState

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
            profile = RiskProfile(max_open_trades=request.max_concurrent,
                                  max_trades_per_day=request.max_trades_per_session)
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
            exposure_limit = snapshot["balance"] * profile.risk_per_trade * request.max_concurrent
            if context["open_exposure"] + request.stake > exposure_limit + 1e-9:
                raise HTTPException(status_code=409, detail="Combined Sniper open exposure exceeds its account-level risk budget.")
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




class FlashBotSessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    access_token: SecretStr = Field(min_length=8, max_length=4096)
    app_id: str = Field(min_length=5, max_length=64, pattern=r"^[A-Za-z0-9]+$")
    session_id: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    stake: float = Field(gt=0, le=1000, allow_inf_nan=False)
    settled_count: int = Field(default=0, ge=0, le=5)
    total_profit: float = Field(default=0.0, allow_inf_nan=False)


class FlashBotExecutionRequest(DerivDemoRequest):
    app_id: str = Field(min_length=5, max_length=64, pattern=r"^[A-Za-z0-9]+$")
    contract_type: Literal["DIGITMATCH"] = "DIGITMATCH"
    duration: Literal[1] = 1
    duration_unit: Literal["t"] = "t"
    barrier: int = Field(ge=0, le=9)
    session_id: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    trade_number: int = Field(ge=1, le=5)
    expected_spot_epoch: int = Field(gt=0, le=4102444800)
    observations: int = Field(ge=300, le=500)
    hits: int = Field(ge=0, le=500)
    history_digits: list[int] = Field(min_length=300, max_length=500)
    history_epochs: list[int] = Field(min_length=300, max_length=500)
    idempotency_key: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    signal_id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")


class FlashBotRefreshRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    app_id: str = Field(min_length=5, max_length=64, pattern=r"^[A-Za-z0-9]+$")
    access_token: SecretStr = Field(min_length=8, max_length=4096)
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    session_id: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    order_id: str | None = Field(default=None, min_length=20, max_length=64, pattern=r"^[A-Fa-f0-9-]+$")
    contract_id: str = Field(min_length=1, max_length=64)
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    stake: float = Field(gt=0, le=1000, allow_inf_nan=False)


FLASH_BOT_EXECUTION_LOCKS: dict[str, asyncio.Lock] = {}


def _flash_bot_wilson_lower(hits: int, observations: int, z: float = 1.96) -> float:
    if observations <= 0 or hits < 0 or hits > observations:
        return 0.0
    p = hits / observations
    z2 = z * z
    denominator = 1 + z2 / observations
    centre = p + z2 / (2 * observations)
    margin = z * ((p * (1 - p) + z2 / (4 * observations)) / observations) ** 0.5
    return max(0.0, (centre - margin) / denominator)


@app.post("/v1/flash-bot/session/{account_type}/{action}", dependencies=[Depends(require_api_key)])
async def update_flash_bot_session(account_type: str, action: str, request: FlashBotSessionRequest):
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    try:
        if action in {"check", "start"}:
            readiness = await inspect_flash_bot_account(
                access_token=request.access_token.get_secret_value(), account_id=request.account_id,
                app_id=request.app_id, account_type=account_type,
                symbol=request.symbol, stake=request.stake,
            )
            if action == "check":
                return {"readiness": readiness, "balance": readiness.get("balance"),
                        "currency": readiness.get("currency"), "execution_authority": "python_order_ledger"}
            if not readiness.get("ready"):
                raise HTTPException(status_code=409, detail="An open Deriv contract must be settled before Flash Bot can start.")
            session = order_ledger.start_flash_session(
                request.session_id, request.account_id, account_type, request.symbol, request.stake,
                request.settled_count, request.total_profit
            )
        elif action == "stop":
            session = order_ledger.stop_flash_session(request.session_id, request.account_id, account_type)
        elif action == "status":
            session = order_ledger.get_flash_session(request.session_id)
            if not session or session["account_id"] != request.account_id or session["account_type"] != account_type:
                raise ValueError("Flash Bot session was not found for this account.")
        else:
            raise HTTPException(status_code=404, detail="Unknown Flash Bot session action.")
        return {"session": session, "trade_limit": 5, "execution_authority": "python_order_ledger",
                "balance": readiness.get("balance") if action == "start" else None,
                "currency": readiness.get("currency") if action == "start" else None}
    except (ValueError, IdempotencyConflict) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/v1/flash-bot/execute/{account_type}", dependencies=[Depends(require_api_key)])
async def execute_flash_bot_digit_match(account_type: str, request: FlashBotExecutionRequest):
    """Server-authoritative one-tick Digit Match purchase with a durable five-trade session limit."""
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    lock_key = account_type + ":" + request.account_id + ":" + request.session_id
    lock = FLASH_BOT_EXECUTION_LOCKS.setdefault(lock_key, asyncio.Lock())
    async with lock:
        session = order_ledger.get_flash_session(request.session_id)
        if not session or session["account_id"] != request.account_id or session["account_type"] != account_type:
            raise HTTPException(status_code=404, detail="Flash Bot session was not found for this account.")
        if session["symbol"] != request.symbol or abs(float(session["stake"]) - request.stake) > 1e-9:
            raise HTTPException(status_code=409, detail="Market or fixed stake differs from the active Flash Bot session.")

        def before_buy(snapshot: dict):
            current = order_ledger.get_flash_session(request.session_id)
            if not current or current["status"] != "RUNNING":
                raise HTTPException(status_code=409, detail="Flash Bot session is stopped or complete. No purchase was sent.")
            if int(current["settled_count"]) >= 5 or request.trade_number != int(current["settled_count"]) + 1:
                raise HTTPException(status_code=409, detail="Flash Bot has already reached this trade number or completed five settlements.")
            if float(current["total_profit"]) - request.stake < -5 * request.stake - 1e-9:
                order_ledger.stop_flash_session(request.session_id, request.account_id, account_type)
                raise HTTPException(status_code=409, detail="Flash Bot maximum session loss would be exceeded.")
            proposal = snapshot.get("proposal") or {}
            spot_time = proposal.get("spot_time")
            if not isinstance(spot_time, (int, float)) or int(spot_time) != request.expected_spot_epoch:
                raise HTTPException(status_code=409, detail="The server proposal does not match the exact signal tick. No purchase was sent.")
            now_epoch = int(time.time())
            if now_epoch - int(spot_time) > 2 or int(spot_time) > now_epoch + 1:
                raise HTTPException(status_code=409, detail="The server proposal is stale relative to the live market tick.")
            if int(snapshot.get("open_contract_count", -1)) != 0:
                raise HTTPException(status_code=409, detail="Deriv reports an unresolved open contract. Flash Bot will not overlap it.")
            ask_price = float(proposal.get("ask_price") or 0)
            payout = float(proposal.get("payout") or 0)
            if abs(ask_price - request.stake) > 0.000001 or payout <= ask_price:
                raise HTTPException(status_code=409, detail="Fresh Digit Match quote failed fixed-stake or payout validation.")
            if len(request.history_digits) != request.observations or len(request.history_epochs) != request.observations:
                raise HTTPException(status_code=409, detail="Tick history length does not match the submitted observation count.")
            if any(isinstance(digit, bool) or digit < 0 or digit > 9 for digit in request.history_digits):
                raise HTTPException(status_code=409, detail="Tick history contains an invalid last digit.")
            if any(epoch <= 0 for epoch in request.history_epochs) or request.history_epochs[-1] != request.expected_spot_epoch:
                raise HTTPException(status_code=409, detail="Tick history does not end on the exact submitted signal tick.")
            if any(request.history_epochs[index] <= request.history_epochs[index - 1] for index in range(1, len(request.history_epochs))):
                raise HTTPException(status_code=409, detail="Tick history epochs must be strictly increasing and de-duplicated.")
            digit_counts = [request.history_digits.count(digit) for digit in range(10)]
            modal_count = max(digit_counts)
            selected_digit = next(digit for digit, count in enumerate(digit_counts) if count == modal_count)
            if request.hits != digit_counts[request.barrier] or request.barrier != selected_digit:
                raise HTTPException(status_code=409, detail="Displayed prediction does not match the most-frequent digit in the submitted tick history.")
            lower_bound = _flash_bot_wilson_lower(request.hits, request.observations)
            if lower_bound <= ask_price / payout:
                raise HTTPException(status_code=409, detail="Historical evidence does not clear the live quote break-even threshold.")
            context = order_ledger.risk_context(request.account_id, account_type=account_type)
            profile = RiskProfile(max_open_trades=1, max_trades_per_day=100, max_stake=1000)
            decision = evaluate_stake(StakeRequest(
                account=AccountSnapshot(
                    account_id=request.account_id, account_type=account_type,
                    currency=snapshot["currency"], balance=snapshot["balance"],
                    available_balance=snapshot["balance"],
                ),
                profile=profile,
                context=RiskContext(
                    realized_daily_pnl=context["realized_daily_pnl"],
                    trades_today=context["trades_today"],
                    open_trades=context["open_trades"],
                ),
                requested_stake=request.stake,
            ))
            if not decision.can_trade:
                raise HTTPException(status_code=409, detail=decision.reason or "Flash Bot risk checks blocked this entry.")
            if context["open_trades"] > 0:
                raise HTTPException(status_code=409, detail="Another unresolved Deriv contract is already open for this account.")
            intent = OrderIntent(
                account_id=request.account_id, account_type=account_type,
                idempotency_key=request.idempotency_key, signal_id=request.signal_id,
                symbol=request.symbol, contract_type="DIGITMATCH",
                stake=request.stake, proposal_id=str(proposal["id"]),
            )
            order, _created = order_ledger.prepare(intent)
            order_ledger.prepare_flash_session_order(request.session_id, request.trade_number, order["order_id"], request.barrier)
            if order["status"] == "PREPARED" and order_ledger.claim_submission(order["order_id"]):
                return {"submit": True, "order_id": order["order_id"], "order": order}
            return {"submit": False, "order": order_ledger.get(order["order_id"])}

        def on_open(order_id: str, contract_id: str):
            saved = order_ledger.record_open(order_id, contract_id)
            order_ledger.update_flash_session_order(request.session_id, order_id, "OPEN")
            return saved

        def on_failure(order_id: str, state: str, reason: str):
            if state == "REJECTED":
                saved = order_ledger.record_rejected(order_id, reason)
                order_ledger.update_flash_session_order(request.session_id, order_id, "REJECTED")
                return saved
            saved = order_ledger.record_unknown(order_id, reason)
            order_ledger.update_flash_session_order(request.session_id, order_id, "UNKNOWN")
            return saved

        try:
            result = await execute_deriv_order(
                access_token=request.access_token.get_secret_value(),
                account_id=request.account_id, app_id=request.app_id,
                account_type=account_type, symbol=request.symbol,
                contract_type="DIGITMATCH", stake=request.stake,
                duration=1, duration_unit="t", barrier=request.barrier,
                before_buy=before_buy, on_open=on_open, on_failure=on_failure,
            )
            return {**result, "session": order_ledger.get_flash_session(request.session_id),
                    "trade_number": request.trade_number, "execution_authority": "python_order_ledger"}
        except (ValueError, IdempotencyConflict, InvalidOrderTransition) as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except DerivConnectionError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/v1/flash-bot/contracts/{account_type}/{order_id}/refresh", dependencies=[Depends(require_api_key)])
async def refresh_flash_bot_contract(account_type: str, order_id: str, request: FlashBotRefreshRequest):
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")
    session = order_ledger.get_flash_session(request.session_id)
    order = order_ledger.get(order_id) if order_id and order_id != "unknown" else None
    if session and (session["account_id"] != request.account_id or session["account_type"] != account_type):
        raise HTTPException(status_code=404, detail="Flash Bot session was not found for this account.")
    if order and (order["account_id"] != request.account_id or order["account_type"] != account_type or order.get("contract_id") != request.contract_id):
        raise HTTPException(status_code=409, detail="Flash Bot order does not match the requested broker contract.")
    if session and order:
        session_order = next((item for item in session["orders"] if item["order_id"] == order_id), None)
        if not session_order:
            raise HTTPException(status_code=409, detail="Order does not belong to this Flash Bot session.")
    else:
        session_order = None
    try:
        snapshot = await monitor_deriv_contract(
            access_token=request.access_token.get_secret_value(),
            account_id=request.account_id, app_id=request.app_id,
            contract_id=request.contract_id, account_type=account_type,
        )
        if snapshot["is_sold"]:
            if order and order["status"] != "SETTLED":
                order_ledger.record_settled(order_id, snapshot)
            if session_order and session_order["status"] != "SETTLED":
                session = order_ledger.record_flash_session_settlement(request.session_id, order_id, snapshot)
            else:
                session = order_ledger.get_flash_session(request.session_id)
            return {**snapshot, "order_status": "SETTLED", "session": session,
                    "execution_authority": "python_order_ledger"}
        if order and order["status"] in {"UNKNOWN", "SUBMITTING"}:
            order_ledger.record_open(order_id, request.contract_id)
            order_ledger.update_flash_session_order(request.session_id, order_id, "OPEN")
        return {**snapshot, "order_status": "OPEN", "session": order_ledger.get_flash_session(request.session_id),
                "execution_authority": "python_order_ledger"}
    except (ValueError, InvalidOrderTransition) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except DerivConnectionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


class DerivExecutionRequest(DerivDemoRequest):
    idempotency_key: str = Field(min_length=12, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    signal_id: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")


@app.post("/v1/deriv/{account_type}/execute", dependencies=[Depends(require_api_key)])
async def execute_deriv_trade(account_type: str, request: DerivExecutionRequest):
    """Risk-check, journal, and submit one BUY for the explicitly selected Deriv account."""
    if account_type not in {"demo", "real"}:
        raise HTTPException(status_code=422, detail="Account type must be demo or real.")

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
                    profile=RiskProfile(max_open_trades=20, max_trades_per_day=100),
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
