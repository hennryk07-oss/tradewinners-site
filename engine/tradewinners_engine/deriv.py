from __future__ import annotations

import asyncio
import json
import math
import os
import re
import time
from typing import Any

import httpx
import websockets
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator


class DerivDemoRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    access_token: SecretStr = Field(min_length=8, max_length=4096)
    account_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]+$")
    symbol: str = Field(min_length=2, max_length=30, pattern=r"^[A-Z0-9_]+$")
    contract_type: str
    stake: float = Field(gt=0, le=1000)
    duration: int = Field(ge=1, le=365)
    duration_unit: str
    barrier: int | None = Field(default=None, ge=0, le=9)
    d1_trades_today: int = Field(default=0, ge=0, le=100000)
    d1_open_trades: int = Field(default=0, ge=0, le=100000)
    d1_realized_daily_loss: float = Field(default=0, le=0, ge=-1000000000)

    @field_validator("contract_type")
    @classmethod
    def validate_contract_type(cls, value: str) -> str:
        if value not in {"CALL", "PUT", "HIGHER", "LOWER", "DIGITEVEN", "DIGITODD", "DIGITOVER", "DIGITUNDER", "DIGITMATCH", "DIGITDIFF"}:
            raise ValueError("Unsupported contract type for this demo preview.")
        return value

    @field_validator("duration_unit")
    @classmethod
    def validate_duration_unit(cls, value: str) -> str:
        if value not in {"s", "m", "h", "d", "t"}:
            raise ValueError("Duration unit must be s, m, h, d or t.")
        return value


class DerivConnectionError(Exception):
    """Safe-to-display Deriv connectivity error; never contains credentials."""


def proposal_payload(*, symbol: str, contract_type: str, stake: float,
                     currency: str, duration: int, duration_unit: str, barrier: int | None = None) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Z0-9_]{2,30}", symbol):
        raise ValueError("Invalid symbol.")
    if contract_type not in {"CALL", "PUT", "HIGHER", "LOWER", "DIGITEVEN", "DIGITODD", "DIGITOVER", "DIGITUNDER", "DIGITMATCH", "DIGITDIFF"}:
        raise ValueError("Unsupported contract type.")
    if not re.fullmatch(r"[A-Z0-9]{2,20}", currency):
        raise ValueError("Invalid account currency.")
    if not (0 < stake <= 1000 and 1 <= duration <= 365 and duration_unit in {"s", "m", "h", "d", "t"}):
        raise ValueError("Invalid stake or duration.")
    if contract_type in {"DIGITOVER", "DIGITUNDER", "DIGITMATCH", "DIGITDIFF"} and barrier is None:
        raise ValueError("A digit barrier from 0 to 9 is required for this contract.")
    payload = {
        "proposal": 1, "amount": stake, "basis": "stake",
        "contract_type": contract_type, "currency": currency,
        "duration": duration, "duration_unit": duration_unit,
        "underlying_symbol": symbol, "req_id": 2,
    }
    if contract_type in {"DIGITOVER", "DIGITUNDER", "DIGITMATCH", "DIGITDIFF"}:
        payload["barrier"] = barrier
    return payload


async def _receive_req(ws: Any, req_id: int) -> dict[str, Any]:
    for _ in range(10):
        raw = await asyncio.wait_for(ws.recv(), timeout=12)
        message = json.loads(raw)
        if message.get("req_id") == req_id:
            if message.get("error"):
                code = message["error"].get("code", "APIError")
                raise DerivConnectionError(f"Deriv rejected the request ({code}).")
            return message
    raise DerivConnectionError("Deriv did not return a matching response.")


async def inspect_deriv_account(*, access_token: str, account_id: str, app_id: str,
                                symbol: str, contract_type: str, stake: float,
                                duration: int, duration_unit: str, barrier: int | None = None,
                                account_type: str = "demo") -> dict[str, Any]:
    """Short-lived token use only: verifies selected account type, balance and proposal."""
    assert_demo_execution_mode(account_type)
    headers = {"Authorization": f"Bearer {access_token}", "Deriv-App-ID": app_id,
               "Accept": "application/json"}
    timeout = httpx.Timeout(12.0, connect=6.0)
    try:
        async with httpx.AsyncClient(base_url="https://api.derivws.com", headers=headers,
                                     timeout=timeout, follow_redirects=False) as client:
            response = await client.get("/trading/v1/options/accounts")
            if response.status_code != 200:
                raise DerivConnectionError("Could not verify the Deriv account. Check its authorization and trade scope.")
            payload = response.json()
            accounts = payload.get("data", []) if isinstance(payload, dict) else []
            account = next((item for item in accounts if item.get("account_id") == account_id), None)
            if not account:
                raise DerivConnectionError("The selected account is not available to this authorization.")
            if account.get("account_type") != account_type:
                raise DerivConnectionError("The selected Deriv account type does not match the requested mode.")
            currency = account.get("currency")
            if not isinstance(currency, str):
                raise DerivConnectionError("Deriv did not return the account currency.")
            otp_response = await client.post(f"/trading/v1/options/accounts/{account_id}/otp")
            if otp_response.status_code != 200:
                raise DerivConnectionError(f"Deriv could not issue the selected {account_type} WebSocket session.")
            otp_data = otp_response.json().get("data", {})
            ws_url = otp_data.get("url")
            expected_ws_prefix = f"wss://api.derivws.com/trading/v1/options/ws/{account_type}?"
            if not isinstance(ws_url, str) or not ws_url.startswith(expected_ws_prefix):
                raise DerivConnectionError("Deriv returned an unexpected account WebSocket endpoint.")

        async with websockets.connect(ws_url, open_timeout=8, close_timeout=3,
                                       ping_interval=20, ping_timeout=20,
                                       max_size=1_000_000) as ws:
            await ws.send(json.dumps({"balance": 1, "req_id": 1}))
            balance_message = await _receive_req(ws, 1)
            balance_data = balance_message.get("balance", {})
            if balance_data.get("currency") != currency:
                raise DerivConnectionError("Deriv account currency did not match the verified account.")
            balance = float(balance_data.get("balance", 0))
            if balance <= 0:
                raise DerivConnectionError("The selected account has no available balance.")
            proposal = proposal_payload(
                symbol=symbol, contract_type=contract_type, stake=stake,
                currency=currency, duration=duration, duration_unit=duration_unit, barrier=barrier,
            )
            await ws.send(json.dumps(proposal))
            proposal_message = await _receive_req(ws, 2)
            quote = proposal_message.get("proposal", {})
            if not quote.get("id"):
                raise DerivConnectionError("Deriv did not return a valid price proposal.")
            return {
                "account_id": account_id, "account_type": account_type, "currency": currency,
                "balance": balance,
                "proposal": {
                    "id": quote["id"], "ask_price": quote.get("ask_price"),
                    "payout": quote.get("payout"), "spot": quote.get("spot"),
                    "spot_time": quote.get("spot_time"), "symbol": symbol,
                    "contract_type": contract_type, "stake": stake,
                    "duration": duration, "duration_unit": duration_unit, "barrier": barrier,
                },
                "execution_enabled": False,
                "message": f"{account_type.title()} account verified and proposal retrieved. No trade was purchased.",
            }
    except DerivConnectionError:
        raise
    except (httpx.HTTPError, websockets.WebSocketException, asyncio.TimeoutError,
            ValueError, KeyError, TypeError):
        raise DerivConnectionError("Deriv connection failed or returned an invalid response. Please reconnect and retry.") from None


async def inspect_demo_account(*, access_token: str, account_id: str, app_id: str,
                               symbol: str, contract_type: str, stake: float,
                               duration: int, duration_unit: str, barrier: int | None = None) -> dict[str, Any]:
    """Backward-compatible demo-only inspection wrapper."""
    return await inspect_deriv_account(
        access_token=access_token, account_id=account_id, app_id=app_id,
        symbol=symbol, contract_type=contract_type, stake=stake,
        duration=duration, duration_unit=duration_unit, barrier=barrier, account_type="demo",
    )


async def monitor_deriv_contract(*, access_token: str, account_id: str, app_id: str,
                                 contract_id: str, account_type: str = "demo") -> dict[str, Any]:
    """Fetch contract status only after verifying the selected account and its account-type session."""
    if account_type not in {"demo", "real"}:
        raise DerivConnectionError("Account type must be demo or real.")
    if not re.fullmatch(r"[0-9]{1,24}", contract_id):
        raise DerivConnectionError("Invalid broker contract ID.")
    headers = {"Authorization": f"Bearer {access_token}", "Deriv-App-ID": app_id, "Accept": "application/json"}
    timeout = httpx.Timeout(12.0, connect=6.0)
    try:
        async with httpx.AsyncClient(base_url="https://api.derivws.com", headers=headers, timeout=timeout, follow_redirects=False) as client:
            response = await client.get("/trading/v1/options/accounts")
            if response.status_code != 200:
                raise DerivConnectionError("Could not verify the Deriv account for contract monitoring.")
            payload = response.json()
            accounts = payload.get("data", []) if isinstance(payload, dict) else []
            account = next((item for item in accounts if item.get("account_id") == account_id), None)
            if not account or account.get("account_type") != account_type:
                raise DerivConnectionError("The selected account does not match the requested monitoring mode.")
            otp_response = await client.post(f"/trading/v1/options/accounts/{account_id}/otp")
            if otp_response.status_code != 200:
                raise DerivConnectionError("Deriv could not issue the selected account monitoring session.")
            ws_url = otp_response.json().get("data", {}).get("url")
            expected_prefix = f"wss://api.derivws.com/trading/v1/options/ws/{account_type}?"
            if not isinstance(ws_url, str) or not ws_url.startswith(expected_prefix):
                raise DerivConnectionError("Deriv returned an unexpected account WebSocket endpoint.")
        async with websockets.connect(ws_url, open_timeout=8, close_timeout=3, ping_interval=20, ping_timeout=20, max_size=1_000_000) as ws:
            await ws.send(json.dumps({"proposal_open_contract": 1, "contract_id": int(contract_id), "req_id": 4}))
            message = await _receive_req(ws, 4)
            contract = message.get("proposal_open_contract", {})
            if not contract:
                raise DerivConnectionError("Deriv returned no contract status.")
            returned_id = str(contract.get("contract_id", contract_id))
            if returned_id != contract_id:
                raise DerivConnectionError("Deriv returned a different contract than the requested contract.")
            return {
                "account_id": account_id,
                "account_type": account_type,
                "contract_id": returned_id,
                "status": contract.get("status"),
                "is_sold": bool(contract.get("is_sold", False)),
                "is_expired": bool(contract.get("is_expired", False)),
                "profit": contract.get("profit"),
                "payout": contract.get("payout"),
                "buy_price": contract.get("buy_price"),
                "sell_price": contract.get("sell_price"),
                "currency": contract.get("currency"),
            }
    except DerivConnectionError:
        raise
    except (httpx.HTTPError, websockets.WebSocketException, asyncio.TimeoutError, ValueError, KeyError, TypeError):
        raise DerivConnectionError("Contract status could not be retrieved. Reconnect and retry.") from None


async def monitor_demo_contract(*, access_token: str, account_id: str, app_id: str, contract_id: str) -> dict[str, Any]:
    """Backward-compatible demo-only contract monitoring wrapper."""
    return await monitor_deriv_contract(
        access_token=access_token, account_id=account_id, app_id=app_id,
        contract_id=contract_id, account_type="demo",
    )


async def fetch_deriv_reconciliation_preview(*, access_token: str, account_id: str,
                                              app_id: str, account_type: str,
                                              date_from: int, date_to: int,
                                              max_records: int = 10000) -> dict[str, Any]:
    """Read-only broker snapshot: open portfolio plus paginated closed-trade profit table."""
    if account_type not in {"demo", "real"}:
        raise DerivConnectionError("Account type must be demo or real.")
    if not (0 <= date_from <= date_to <= 4102444800):
        raise DerivConnectionError("Invalid reconciliation date range.")
    if max_records < 1 or max_records > 10000:
        raise DerivConnectionError("Invalid reconciliation record limit.")

    headers = {"Authorization": f"Bearer {access_token}", "Deriv-App-ID": app_id,
               "Accept": "application/json"}
    timeout = httpx.Timeout(12.0, connect=6.0)
    try:
        async with httpx.AsyncClient(base_url="https://api.derivws.com", headers=headers,
                                     timeout=timeout, follow_redirects=False) as client:
            response = await client.get("/trading/v1/options/accounts")
            if response.status_code != 200:
                raise DerivConnectionError("Could not verify the Deriv account for reconciliation.")
            payload = response.json()
            accounts = payload.get("data", []) if isinstance(payload, dict) else []
            account = next((item for item in accounts if item.get("account_id") == account_id), None)
            if not account or account.get("account_type") != account_type:
                raise DerivConnectionError("The selected account does not match the requested reconciliation mode.")
            otp_response = await client.post(f"/trading/v1/options/accounts/{account_id}/otp")
            if otp_response.status_code != 200:
                raise DerivConnectionError("Deriv could not issue the selected account reconciliation session.")
            ws_url = otp_response.json().get("data", {}).get("url")
            expected_prefix = f"wss://api.derivws.com/trading/v1/options/ws/{account_type}?"
            if not isinstance(ws_url, str) or not ws_url.startswith(expected_prefix):
                raise DerivConnectionError("Deriv returned an unexpected account WebSocket endpoint.")

        open_contracts: list[dict[str, Any]] = []
        closed_trades: list[dict[str, Any]] = []
        offset = 0
        page_limit = 500
        complete = False
        async with websockets.connect(ws_url, open_timeout=8, close_timeout=3,
                                       ping_interval=20, ping_timeout=20,
                                       max_size=1_000_000) as ws:
            await ws.send(json.dumps({"portfolio": 1, "req_id": 4101}))
            portfolio_message = await _receive_req(ws, 4101)
            portfolio = portfolio_message.get("portfolio", {})
            contracts = portfolio.get("contracts", []) if isinstance(portfolio, dict) else []
            if not isinstance(contracts, list):
                raise DerivConnectionError("Deriv returned an invalid open-positions response.")
            portfolio_fields = {
                "contract_id", "transaction_id", "contract_type", "currency",
                "buy_price", "payout", "purchase_time", "date_start", "expiry_time",
                "underlying_symbol", "shortcode", "longcode", "auto_run_id",
            }
            for item in contracts:
                if isinstance(item, dict):
                    open_contracts.append({k: item[k] for k in portfolio_fields if k in item})

            while offset < max_records:
                req_id = 4200 + offset // page_limit
                request = {
                    "profit_table": 1, "description": 1, "limit": page_limit,
                    "offset": offset, "sort": "DESC",
                    "date_from": str(date_from), "date_to": str(date_to),
                    "req_id": req_id,
                }
                await ws.send(json.dumps(request))
                message = await _receive_req(ws, req_id)
                table = message.get("profit_table", {})
                transactions = table.get("transactions", []) if isinstance(table, dict) else []
                if not isinstance(transactions, list):
                    raise DerivConnectionError("Deriv returned an invalid profit-history response.")
                fields = {
                    "contract_id", "transaction_id", "contract_type", "buy_price",
                    "sell_price", "payout", "purchase_time", "sell_time",
                    "underlying_symbol", "shortcode", "longcode", "duration_type",
                    "auto_run_id",
                }
                page = [{k: item[k] for k in fields if k in item}
                        for item in transactions if isinstance(item, dict)]
                closed_trades.extend(page)
                offset += len(transactions)
                if len(transactions) < page_limit:
                    complete = True
                    break
                if not transactions:
                    complete = True
                    break

        return {
            "account_id": account_id,
            "account_type": account_type,
            "source": "deriv_broker",
            "date_from": date_from,
            "date_to": date_to,
            "fetched_at": int(time.time()),
            "open_contracts": open_contracts,
            "closed_trades": closed_trades,
            "profit_table_records": len(closed_trades),
            "profit_table_complete": complete,
            "profit_table_truncated": not complete,
            "execution_enabled": False,
            "order_submitted": False,
            "message": "Read-only Deriv broker snapshot retrieved. No orders were submitted and no ledger records were changed.",
        }
    except DerivConnectionError:
        raise
    except (httpx.HTTPError, websockets.WebSocketException, asyncio.TimeoutError,
            ValueError, KeyError, TypeError):
        raise DerivConnectionError("Deriv reconciliation data could not be retrieved. Reconnect and retry.") from None


def assert_demo_execution_mode(account_type: str) -> None:
    """Fail closed: this release cannot submit real-account BUY orders."""
    configured_mode = os.getenv("TRADING_EXECUTION_MODE", "demo").strip().lower()
    if configured_mode != "demo":
        raise DerivConnectionError("Execution is locked: this rollout is configured for Demo only.")
    if account_type != "demo":
        raise DerivConnectionError("Real-account execution is disabled during the SEVEN 7 Demo rollout.")


async def execute_deriv_order(*, access_token: str, account_id: str, app_id: str,
                               account_type: str, symbol: str, contract_type: str,
                               stake: float, duration: int, duration_unit: str,
                               barrier: int | None, before_buy, on_open, on_failure) -> dict[str, Any]:
    """Request a fresh proposal and submit exactly one BUY on the same authenticated WS session.

    Callbacks persist/claim the order before the network BUY. An uncertain response is
    journaled UNKNOWN and is never automatically retried.
    """
    if account_type not in {"demo", "real"}:
        raise DerivConnectionError("Account type must be demo or real.")
    headers = {"Authorization": f"Bearer {access_token}", "Deriv-App-ID": app_id,
               "Accept": "application/json"}
    timeout = httpx.Timeout(12.0, connect=6.0)
    try:
        async with httpx.AsyncClient(base_url="https://api.derivws.com", headers=headers,
                                     timeout=timeout, follow_redirects=False) as client:
            response = await client.get("/trading/v1/options/accounts")
            if response.status_code != 200:
                raise DerivConnectionError("Could not verify the Deriv account before execution.")
            payload = response.json()
            accounts = payload.get("data", []) if isinstance(payload, dict) else []
            account = next((item for item in accounts if item.get("account_id") == account_id), None)
            if not account or account.get("account_type") != account_type:
                raise DerivConnectionError("The selected Deriv account does not match the requested execution mode.")
            currency = account.get("currency")
            if not isinstance(currency, str):
                raise DerivConnectionError("Deriv did not return the selected account currency.")
            otp_response = await client.post(f"/trading/v1/options/accounts/{account_id}/otp")
            if otp_response.status_code != 200:
                raise DerivConnectionError("Deriv could not issue the selected account execution session.")
            ws_url = otp_response.json().get("data", {}).get("url")
            expected_prefix = f"wss://api.derivws.com/trading/v1/options/ws/{account_type}?"
            if not isinstance(ws_url, str) or not ws_url.startswith(expected_prefix):
                raise DerivConnectionError("Deriv returned an unexpected account execution endpoint.")

        async with websockets.connect(ws_url, open_timeout=8, close_timeout=3,
                                       ping_interval=20, ping_timeout=20,
                                       max_size=1_000_000) as ws:
            await ws.send(json.dumps({"balance": 1, "req_id": 1}))
            balance_message = await _receive_req(ws, 1)
            balance_data = balance_message.get("balance", {})
            if balance_data.get("currency") != currency:
                raise DerivConnectionError("Deriv account currency did not match the verified account.")
            balance = float(balance_data.get("balance", 0))
            if not math.isfinite(balance) or balance <= 0:
                raise DerivConnectionError("The selected account has no available balance.")
            await ws.send(json.dumps(proposal_payload(
                symbol=symbol, contract_type=contract_type, stake=stake,
                currency=currency, duration=duration, duration_unit=duration_unit, barrier=barrier,
            )))
            proposal_message = await _receive_req(ws, 2)
            quote = proposal_message.get("proposal", {})
            echo = proposal_message.get("echo_req")
            try:
                echo_matches = (
                    isinstance(echo, dict)
                    and echo.get("contract_type") == contract_type
                    and echo.get("underlying_symbol") == symbol
                    and echo.get("basis") == "stake"
                    and math.isclose(float(echo.get("amount")), stake, rel_tol=0, abs_tol=1e-9)
                    and echo.get("currency") == currency
                    and int(echo.get("duration")) == duration
                    and echo.get("duration_unit") == duration_unit
                    and (barrier is None or str(echo.get("barrier")) == str(barrier))
                )
            except (TypeError, ValueError):
                echo_matches = False
            if not echo_matches:
                raise DerivConnectionError("Deriv proposal did not echo the exact requested strategy, market, stake and duration.")
            spot_time = quote.get("spot_time")
            if not isinstance(spot_time, (int, float)) or isinstance(spot_time, bool) or abs(time.time() - float(spot_time)) > 5:
                raise DerivConnectionError("Deriv proposal is based on a stale or missing market timestamp.")
            valid_to = quote.get("valid_to")
            if valid_to is not None and (not isinstance(valid_to, (int, float)) or isinstance(valid_to, bool) or float(valid_to) <= time.time()):
                raise DerivConnectionError("Deriv proposal has expired.")
            proposal_id = quote.get("id")
            ask_price = quote.get("ask_price")
            if not isinstance(proposal_id, (str, int)) or not str(proposal_id):
                raise DerivConnectionError("Deriv did not return a valid fresh proposal.")
            if not isinstance(ask_price, (int, float)) or isinstance(ask_price, bool) or not math.isfinite(float(ask_price)):
                raise DerivConnectionError("Deriv returned an invalid proposal price.")
            if float(ask_price) > balance:
                raise DerivConnectionError("The fresh proposal price exceeds the selected account balance.")
            snapshot = {"account_id": account_id, "account_type": account_type,
                        "currency": currency, "balance": balance,
                        "proposal": {"id": str(proposal_id), "ask_price": float(ask_price),
                                     "payout": quote.get("payout"), "symbol": symbol,
                                     "contract_type": contract_type, "stake": stake,
                                     "duration": duration, "duration_unit": duration_unit,
                                     "barrier": barrier}}
            claim = before_buy(snapshot)
            if not claim.get("submit"):
                return {"order_submitted": False, "order": claim.get("order"),
                        "message": "This idempotency key already has a journaled order; no second BUY was sent."}
            order_id = claim["order_id"]
            try:
                await ws.send(json.dumps({"buy": str(proposal_id), "price": float(ask_price), "req_id": 3}))
                buy_message = await _receive_req(ws, 3)
                buy = buy_message.get("buy", {})
                contract_id = buy.get("contract_id")
                if not contract_id:
                    raise asyncio.TimeoutError("Deriv returned no contract identifier.")
                saved = on_open(order_id, str(contract_id))
                return {
                    "order_submitted": True, "order": saved,
                    "account_id": account_id, "account_type": account_type,
                    "contract_id": str(contract_id), "transaction_id": buy.get("transaction_id"),
                    "buy_price": buy.get("buy_price"), "payout": buy.get("payout"),
                    "currency": currency, "proposal": snapshot["proposal"],
                    "message": "Deriv confirmed the BUY. Contract monitoring can now refresh this order.",
                }
            except DerivConnectionError as exc:
                reason = str(exc)
                if reason.startswith("Deriv rejected the request"):
                    saved = on_failure(order_id, "REJECTED", reason)
                    return {"order_submitted": False, "order": saved, "message": reason}
                saved = on_failure(order_id, "UNKNOWN", reason)
                return {"order_submitted": False, "order": saved,
                        "message": "BUY outcome is unknown. The order will not be retried automatically; reconcile with Deriv."}
            except (asyncio.TimeoutError, websockets.WebSocketException, OSError) as exc:
                saved = on_failure(order_id, "UNKNOWN", type(exc).__name__)
                return {"order_submitted": False, "order": saved,
                        "message": "BUY outcome is unknown. The order will not be retried automatically; reconcile with Deriv."}
    except DerivConnectionError:
        raise
    except (httpx.HTTPError, websockets.WebSocketException, asyncio.TimeoutError,
            ValueError, KeyError, TypeError, OSError):
        raise DerivConnectionError("Deriv execution session failed before a confirmed BUY. Reconcile the account before retrying.") from None
