import json
from workers import Response, WorkerEntrypoint
from parity_analysis import analyze_parity_history

MAX_BODY_CHARS = 100_000


def json_response(payload, status=200):
    return Response(
        json.dumps(payload),
        status=status,
        headers={"content-type": "application/json; charset=utf-8", "cache-control": "no-store"},
    )

class Default(WorkerEntrypoint):
    async def fetch(self, request):
        path = request.url.split("?", 1)[0].rstrip("/")
        if request.method == "GET" and path.endswith("/health"):
            return json_response({
                "service": "tradewinners-even-odd-python",
                "status": "healthy",
                "runtime": "cloudflare-python-worker",
                "analysis_only": True,
                "trade_authorized": False,
                "deriv_account_modes": ["demo", "real"],
            })
        if request.method != "POST" or not path.endswith("/v1/parity/analyze"):
            return json_response({"error": "Not found"}, 404)
        try:
            raw = await request.text()
            if len(raw) > MAX_BODY_CHARS:
                return json_response({"error": "Request body too large"}, 413)
            payload = json.loads(raw)
        except (ValueError, TypeError):
            return json_response({"error": "Invalid JSON request body"}, 400)
        if not isinstance(payload, dict):
            return json_response({"error": "JSON object required"}, 400)
        strategy = payload.get("strategy")
        account_type = payload.get("account_type")
        account_id = payload.get("account_id")
        symbol = payload.get("symbol")
        ticks = payload.get("ticks")
        if strategy not in ("even", "odd"):
            return json_response({"error": "strategy must be even or odd"}, 400)
        if account_type not in ("demo", "real"):
            return json_response({"error": "account_type must be demo or real"}, 400)
        if not isinstance(account_id, str) or not account_id.isalnum() or not 3 <= len(account_id) <= 32:
            return json_response({"error": "Invalid Deriv account ID"}, 400)
        if not isinstance(symbol, str) or not 2 <= len(symbol) <= 30 or not all(c.isupper() or c.isdigit() or c == "_" for c in symbol):
            return json_response({"error": "Invalid Deriv symbol"}, 400)
        if not isinstance(ticks, list) or len(ticks) > 600:
            return json_response({"error": "ticks must be an array of at most 600 items"}, 400)
        for tick in ticks:
            if not isinstance(tick, dict):
                return json_response({"error": "Invalid tick object"}, 400)
            quote, digit, epoch = tick.get("quote"), tick.get("digit"), tick.get("epoch")
            if isinstance(quote, bool) or not isinstance(quote, (int, float)) or quote <= 0:
                return json_response({"error": "Invalid tick quote"}, 400)
            if isinstance(digit, bool) or not isinstance(digit, int) or not 0 <= digit <= 9:
                return json_response({"error": "Invalid tick digit"}, 400)
            if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch < 0:
                return json_response({"error": "Invalid tick epoch"}, 400)
        try:
            report = analyze_parity_history(payload)
        except (KeyError, TypeError, ValueError, OverflowError) as exc:
            return json_response({"error": "Parity analysis rejected malformed tick data", "detail": str(exc)[:160]}, 422)
        report["runtime"] = "cloudflare-python-worker"
        report["execution_enabled"] = False
        return json_response(report)
