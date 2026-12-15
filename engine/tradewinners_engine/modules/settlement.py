from __future__ import annotations
def validate_broker_settlement(*, requested_contract_id: str, broker_contract: dict) -> dict:
    """Accept only broker snapshots for the exact contract; caller persists to ledger."""
    returned_id = str(broker_contract.get("contract_id", ""))
    if not requested_contract_id or returned_id != requested_contract_id:
        raise ValueError("Broker settlement contract ID does not match the journaled order.")
    if not bool(broker_contract.get("is_sold", False)):
        return {"settled": False, "contract_id": returned_id, "source": "deriv_broker"}
    profit = broker_contract.get("profit")
    if isinstance(profit, bool) or not isinstance(profit, (int, float)):
        raise ValueError("Broker settlement is missing a numeric profit value.")
    return {"settled": True, "contract_id": returned_id, "profit": float(profit), "source": "deriv_broker", "authoritative": True}
