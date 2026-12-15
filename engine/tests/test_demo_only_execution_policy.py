import pytest
from fastapi import HTTPException

from tradewinners_engine.api import app, require_demo_account_type


def test_demo_account_type_is_allowed():
    assert require_demo_account_type("demo") is None


@pytest.mark.parametrize("account_type", ["real", "REAL", "live", "", "unknown"])
def test_non_demo_account_types_are_rejected_before_execution(account_type):
    with pytest.raises(HTTPException) as exc:
        require_demo_account_type(account_type)
    assert exc.value.status_code == 403
    assert "restricted to Deriv Demo" in exc.value.detail


def test_every_python_execution_and_account_preflight_route_has_demo_gate():
    protected_paths = {
        "/v1/deriv/preflight/{account_type}",
        "/v1/sniper-digit-match/session/{account_type}/{action}",
        "/v1/sniper-digit-match/execute/{account_type}",
        "/v1/deriv/{account_type}/execute",
        "/v1/deriv/{account_type}/speed-burst",
        "/v1/deriv/{account_type}/robot-burst",
        "/v1/deriv/{account_type}/reconciliation/preview",
        "/v1/deriv/{account_type}/reconciliation/summary/{account_id}",
    }
    found = set()
    for route in app.routes:
        if getattr(route, "path", None) not in protected_paths:
            continue
        found.add(route.path)
        dependencies = getattr(getattr(route, "dependant", None), "dependencies", [])
        assert any(dependency.call is require_demo_account_type for dependency in dependencies), route.path
    assert found == protected_paths
