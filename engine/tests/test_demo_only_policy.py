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



def test_robot_burst_route_rejects_real_before_processing():
    import asyncio
    from fastapi import HTTPException
    from tradewinners_engine.api import DerivSpeedBurstRequest, execute_deriv_robot_burst

    request = DerivSpeedBurstRequest(
        access_token="temporary-test-token", account_id="CR123456",
        symbol="R_100", contract_type="DIGITUNDER", stake=0.35,
        duration=1, duration_unit="t", barrier=7, quantity=1,
        idempotency_prefix="testrobotburst", signal_prefix="testsignal",
    )

    async def run():
        with pytest.raises(HTTPException) as error:
            await execute_deriv_robot_burst("real", request)
        assert error.value.status_code == 403
        assert "Demo-only rollout" in error.value.detail

    asyncio.run(run())
