from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal
from workers import asgi

from observer import analyze_observation
from ai_bot_engines import analyze_ai_bot_tick

app = FastAPI(
    title="TradeWinners Python Background Engine",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
)
Default = asgi.entrypoint(app)


class Tick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quote: float = Field(gt=0, allow_inf_nan=False)
    digit: int = Field(ge=0, le=9)
    epoch: int


class SniperDigitMatchTick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quote: float = Field(gt=0, allow_inf_nan=False)
    digit: int = Field(ge=0, le=9)
    epoch: int = Field(gt=0)


class SniperDigitMatchObservation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    account_type: Literal["demo", "real"]
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    ticks: list[SniperDigitMatchTick] = Field(min_length=1, max_length=30)


class AiBotTick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quote: float = Field(gt=0, allow_inf_nan=False)
    digit: int = Field(ge=0, le=9)
    epoch: int = Field(gt=0)


class AiBotObservation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    ticks: list[AiBotTick] = Field(min_length=1, max_length=30)


class SmartTraderObservation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    strategy_id: Literal["smart-trader-diamond", "flash-ai-under7"]
    account_type: Literal["demo", "real"]
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    contract_type: str = Field(min_length=2, max_length=40, pattern=r"^[A-Z_]+$")
    currency: str = Field(min_length=2, max_length=12, pattern=r"^[A-Z_]+$")
    stake: float = Field(gt=0, le=1000, allow_inf_nan=False)
    ticks: list[Tick] = Field(max_length=600)


@app.get("/health")
def health():
    return {
        "service": "tradewinners-python-engine",
        "status": "healthy",
        "role": "shadow_observer",
        "execution_authority": "none",
    }


@app.post("/v1/sniper-digit-match/observe")
def observe_sniper_digit_match(request: SniperDigitMatchObservation):
    from sniper_digit_match import analyze_sniper_observation
    try:
        return analyze_sniper_observation(request.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/v1/ai-bot/observe")
def observe_ai_bot(request: AiBotObservation):
    try:
        payload = {"symbol": request.symbol, "ticks": [tick.model_dump() for tick in request.ticks]}
        return analyze_ai_bot_tick(payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/v1/smart-trader/observe")
def observe(request: SmartTraderObservation):
    try:
        return analyze_observation(request.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/v1/flash-ai/observe")
def observe_flash_ai(request: SmartTraderObservation):
    if request.strategy_id != "flash-ai-under7" or request.contract_type != "DIGITUNDER":
        raise HTTPException(status_code=422, detail="Flash AI observer accepts only the Under 7 shadow strategy")
    try:
        return analyze_observation(request.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
