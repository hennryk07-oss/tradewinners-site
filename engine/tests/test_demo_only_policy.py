import pytest
from fastapi import HTTPException
from tradewinners_engine.api import require_demo_execution_account


def test_demo_execution_account_is_allowed():
    assert require_demo_execution_account("demo") is None


def test_real_execution_account_is_rejected_at_api_boundary():
    with pytest.raises(HTTPException) as error:
        require_demo_execution_account("real")
    assert error.value.status_code == 403
    assert "Demo-only rollout" in error.value.detail
