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



def test_reconciliation_rejects_invalid_account_type_before_network_access():
    from tradewinners_engine.deriv import fetch_deriv_reconciliation_preview

    with pytest.raises(DerivConnectionError):
        asyncio.run(fetch_deriv_reconciliation_preview(
            access_token="temporary-token",
            account_id="VRTC123456",
            app_id="351cxvdGd2hNjSeFppaO4",
            account_type="invalid",
            date_from=1,
            date_to=2,
        ))


def test_reconciliation_rejects_reversed_date_range_before_network_access():
    from tradewinners_engine.deriv import fetch_deriv_reconciliation_preview

    with pytest.raises(DerivConnectionError):
        asyncio.run(fetch_deriv_reconciliation_preview(
            access_token="temporary-token",
            account_id="VRTC123456",
            app_id="351cxvdGd2hNjSeFppaO4",
            account_type="demo",
            date_from=20,
            date_to=10,
        ))
