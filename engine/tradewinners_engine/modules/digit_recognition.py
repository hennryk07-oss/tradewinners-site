from __future__ import annotations
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from .contracts import MarketTick, DigitObservation
def recognize_last_digit(tick: MarketTick) -> DigitObservation:
    """Extract the final quoted digit using the instrument's explicit pip size."""
    try:
        quote, pip = Decimal(tick.quote), Decimal(tick.pip_size)
    except (InvalidOperation, TypeError):
        raise ValueError("Quote and pip size must be valid decimal strings.") from None
    if not quote.is_finite() or not pip.is_finite() or quote <= 0 or pip <= 0 or pip >= 1:
        raise ValueError("Quote and pip size are outside the supported range.")
    scaled = (quote / pip).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return DigitObservation(tick.symbol, int(scaled) % 10, tick.epoch, tick.sequence_id)
