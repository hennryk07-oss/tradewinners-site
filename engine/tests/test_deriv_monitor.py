import asyncio

import pytest

from tradewinners_engine.deriv import DerivConnectionError, monitor_demo_contract


def test_monitor_rejects_non_numeric_contract_id_before_network_access():
    with pytest.raises(DerivConnectionError):
        asyncio.run(monitor_demo_contract(
            access_token="temporary-token",
            account_id="VRTC123456",
            app_id="351cxvdGd2hNjSeFppaO4",
            contract_id="not-a-number",
        ))
