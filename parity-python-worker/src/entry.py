import json
from workers import Response, WorkerEntrypoint
from parity_analysis import analyze_parity_history

MAX_BODY_CHARS = 100_000

class Default(WorkerEntrypoint):
    async def fetch(self, request):
        path = request.url.split("?", 1)[0].rstrip("/")
        if request.method == "GET" and path.endswith("/health"):
            return Response.json({
                "service": "tradewinners-even-odd-python",
                "status": "healthy",
                "runtime": "cloudflare-python-worker",
                "analysis_only": True,
                "trade_authorized": False,
                "deriv_account_modes": ["demo", "real"],
            })
        if request.method != "POST" or not path.endswith("/v1/parity/analyze"):
            return Response.json({"error": "Not found"}, status=404)
        try:
            raw = await request.text()
            if len(raw) > MAX_BODY_CHARS:
                return Response.json({"error": "Request body too large"}, status=413)
            payload = json.loads(raw)
        except (ValueError, TypeError):
            return Response.json({"error": "Invalid JSON request body"}, status=400)
        if not isinstance(payload, dict):
            return Response.json({"error": "JSON object required"}, status=400)
        strategy = payload.get("strategy")
        account_type = payload.get("account_type")
        account_id = payload.get("account_id")
        symbol = payload.get("symbol")
        ticks = payload.get("ticks")
        if strategy not in ("even", "odd"):
            return Response.json({"error": "strategy must be even or odd"}, status=400)
        if account_type not in ("demo", "real"):
            return Response.json({"error": "account_type must be demo or real"}, status=400)
        if not isinstance(account_id, str) or not account_id.isalnum() or not 3 <= len(account_id) <= 32:
            return Response.json({"error": "Invalid Deriv account ID"}, status=400)
        if not isinstance(symbol, str) or not 2 <= len(symbol) <= 30 or not all(c.isupper() or c.isdigit() or c == "_" for c in symbol):
            return Response.json({"error": "Invalid Deriv symbol"}, status=400)
        if not isinstance(ticks, list) or len(ticks) > 600:
            return Response.json({"error": "ticks must be an array of at most 600 items"}, status=400)
        for tick in ticks:
            if not isinstance(tick, dict):
                return Response.json({"error": "Invalid tick object"}, status=400)
            quote, digit, epoch = tick.get("quote"), tick.get("digit"), tick.get("epoch")
            if isinstance(quote, bool) or not isinstance(quote, (int, float)) or quote <= 0:
                return Response.json({"error": "Invalid tick quote"}, status=400)
            if isinstance(digit, bool) or not isinstance(digit, int) or not 0 <= digit <= 9:
                return Response.json({"error": "Invalid tick digit"}, status=400)
            if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch < 0:
                return Response.json({"error": "Invalid tick epoch"}, status=400)
        try:
            report = analyze_parity_history(payload)
        except (KeyError, TypeError, ValueError, OverflowError) as exc:
            return Response.json({"error": "Parity analysis rejected malformed tick data", "detail": str(exc)[:160]}, status=422)
        report["runtime"] = "cloudflare-python-worker"
        report["execution_enabled"] = False
        return Response.json(report)
