import importlib.util
import shutil
from .models import EngineStatus

def framework_statuses() -> list[EngineStatus]:
    """Report runtime availability; never label an adapter integrated by name alone."""
    checks = [
        ("NautilusTrader", "nautilus_trader", "Event-driven strategy runtime and portfolio infrastructure.", "Deriv adapter and deployment configuration are still required."),
        ("Freqtrade", "freqtrade", "Strategy research and bot lifecycle tooling.", "Freqtrade has no native Deriv options execution adapter."),
        ("Backtrader", "backtrader", "Historical strategy backtesting and signal validation.", "Backtrader is a research/backtesting component, not a live Deriv order router."),
    ]
    results: list[EngineStatus] = []
    for name, module, role, missing_detail in checks:
        installed = importlib.util.find_spec(module) is not None
        results.append(EngineStatus(
            name=name, status="available" if installed else "not_installed",
            role=role,
            detail="Python package detected in this runtime." if installed else missing_detail,
            installed=installed, execution_enabled=False,
        ))
    lean_installed = shutil.which("lean") is not None
    results.append(EngineStatus(
        name="QuantConnect LEAN",
        status="available" if lean_installed else "not_installed",
        role="LEAN algorithm research, backtesting, and compatible brokerage integration.",
        detail="LEAN CLI detected; brokerage adapter and deployment are unverified." if lean_installed else "LEAN CLI is not installed; LEAN is a separate .NET engine, not a Python import.",
        installed=lean_installed, execution_enabled=False,
    ))
    results.append(EngineStatus(
        name="Deriv Direct Execution", status="disabled",
        role="Broker proposal, purchase, and contract lifecycle adapter.",
        detail="No live order adapter is enabled in this build; demo-only validation comes first.",
        installed=False, execution_enabled=False,
    ))
    return results
