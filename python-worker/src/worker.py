import asyncio
import json
import re
from math import isfinite
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal


try:
    # Cloudflare Python Workers adapter; optional when this same FastAPI app
    # runs under Uvicorn on Render.
    from workers import asgi
except ImportError:  # pragma: no cover - exercised by the Render runtime
    asgi = None

from observer import analyze_observation
from ai_bot_engines import analyze_ai_bot_tick
from market_analysis import analyze_market

DERIV_PUBLIC_WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public"
LIVE_TICK_COUNT = 30


app = FastAPI(
    title="TradeWinners Python Background Engine",
    version="0.2.0",
    docs_url=None,
    redoc_url=None,
)
if asgi is not None:
    Default = asgi.entrypoint(app)


class Tick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    quote: float = Field(gt=0, allow_inf_nan=False)
    digit: int = Field(ge=0, le=9)
    epoch: int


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


@app.get("/v1/market-data/observe-live")
async def observe_live_market(symbol: str = "R_100"):
    """Fetch one bounded batch of public Deriv ticks and analyse it read-only."""
    if not re.fullmatch(r"[A-Z0-9_]{2,30}", symbol):
        raise HTTPException(status_code=422, detail="symbol must contain 2-30 uppercase letters, digits, or underscores")

    request = {
        "ticks_history": symbol,
        "count": LIVE_TICK_COUNT,
        "end": "latest",
        "style": "ticks",
        "req_id": 701,
    }

    try:
        import websockets
        async with websockets.connect(
            DERIV_PUBLIC_WS_URL,
            open_timeout=8,
            close_timeout=3,
            max_size=1_000_000,
        ) as socket:
            await socket.send(json.dumps(request))
            raw_response = await asyncio.wait_for(socket.recv(), timeout=12)
        response = json.loads(raw_response)
    except asyncio.TimeoutError as exc:
        raise HTTPException(status_code=504, detail="Deriv did not return tick history before the timeout") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not connect to Deriv public market data") from exc

    if response.get("error"):
        message = response["error"].get("message", "Deriv rejected the market-data request")
        raise HTTPException(status_code=502, detail=message)

    history = response.get("history") or {}
    prices = history.get("prices") or []
    times = history.get("times") or []
    pip_size = response.get("pip_size")

    if response.get("msg_type") != "history" or not isinstance(pip_size, (int, float)):
        raise HTTPException(status_code=502, detail="Deriv returned an unexpected tick-history response")
    if not 0 <= int(pip_size) <= 10 or len(prices) != len(times) or len(prices) < LIVE_TICK_COUNT:
        raise HTTPException(status_code=502, detail="Deriv returned fewer than 30 complete ticks")

    precision = int(pip_size)
    ticks = []
    for quote, epoch in zip(prices, times):
        quote_value = float(quote)
        if not isfinite(quote_value) or quote_value <= 0:
            continue
        displayed_quote = f"{quote_value:.{precision}f}"
        digit = int(displayed_quote.replace(".", "")[-1])
        ticks.append({"quote": quote_value, "digit": digit, "epoch": int(epoch)})

    if len(ticks) < LIVE_TICK_COUNT:
        raise HTTPException(status_code=502, detail="Deriv returned invalid tick values")

    ticks = ticks[-LIVE_TICK_COUNT:]
    digit_counts = [sum(1 for tick in ticks if tick["digit"] == digit) for digit in range(10)]
    analysis = analyze_market(ticks, "DIGITOVER")

    return {
        "status": "observed",
        "source": "Deriv public WebSocket",
        "symbol": symbol,
        "sample_count": len(ticks),
        "pip_size": precision,
        "ticks": ticks,
        "last_digit_counts": digit_counts,
        "market_analysis": analysis,
        "execution_authority": "none",
        "trade_decision": "not_authorized",
        "message": "Fetched real public market ticks and completed read-only analysis. No account was accessed and no trade was placed.",
    }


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
