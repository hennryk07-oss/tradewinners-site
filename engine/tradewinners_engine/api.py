import secrets
from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic_settings import BaseSettings, SettingsConfigDict
from .integrations import framework_statuses
from .models import StakeDecision, StakeRequest
from .risk import evaluate_stake

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TRADEWINNERS_", extra="ignore")
    engine_api_key: str = ""

settings = Settings()
app = FastAPI(
    title="TradeWinners Python Engine", version="0.1.0",
    description="Risk-first orchestration and framework capability reporting. Live execution is disabled.",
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
    return {"service": "tradewinners-python-engine", "status": "healthy", "live_execution": False}

@app.get("/v1/engines", dependencies=[Depends(require_api_key)])
def engines():
    return {"engines": [item.model_dump() for item in framework_statuses()]}

@app.post("/v1/risk/preview", response_model=StakeDecision, dependencies=[Depends(require_api_key)])
def risk_preview(request: StakeRequest) -> StakeDecision:
    return evaluate_stake(request)
