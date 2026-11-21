from dataclasses import dataclass, field
from .models import SessionState, StrategySignal

@dataclass
class AccountSession:
    account_id: str
    state: SessionState = SessionState.STOPPED
    accepted_signal_ids: set[str] = field(default_factory=set)
    last_stop_reason: str | None = None

class TradingOrchestrator:
    """Deterministic session coordinator; it does not place broker orders."""
    def __init__(self) -> None:
        self._sessions: dict[str, AccountSession] = {}

    def _session(self, account_id: str) -> AccountSession:
        return self._sessions.setdefault(account_id, AccountSession(account_id=account_id))

    def start(self, account_id: str, account_type: str) -> AccountSession:
        if account_type != "demo":
            raise ValueError("Only demo accounts can start in this engine build.")
        session = self._session(account_id)
        if session.state == SessionState.EMERGENCY_STOPPED:
            raise ValueError("Emergency stop is latched; an explicit reset is required.")
        session.state = SessionState.RUNNING
        session.last_stop_reason = None
        return session

    def stop(self, account_id: str, reason: str = "user_stop") -> AccountSession:
        session = self._session(account_id)
        session.state, session.last_stop_reason = SessionState.STOPPED, reason
        return session

    def emergency_stop(self, account_id: str, reason: str = "emergency_stop") -> AccountSession:
        session = self._session(account_id)
        session.state, session.last_stop_reason = SessionState.EMERGENCY_STOPPED, reason
        return session

    def reset_emergency_stop(self, account_id: str) -> AccountSession:
        session = self._session(account_id)
        if session.state == SessionState.EMERGENCY_STOPPED:
            session.state = SessionState.STOPPED
            session.last_stop_reason = "emergency_stop_reset"
        return session

    def accept_signal(self, account_id: str, signal: StrategySignal) -> bool:
        session = self._session(account_id)
        if session.state != SessionState.RUNNING or signal.signal_id in session.accepted_signal_ids:
            return False
        session.accepted_signal_ids.add(signal.signal_id)
        return True
