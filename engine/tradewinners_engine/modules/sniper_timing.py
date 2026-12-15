MAX_SIGNAL_AGE_SECONDS = 2
def evaluate_entry_window(*, observed_at: int, now_epoch: int) -> dict:
    age = now_epoch - observed_at
    valid = observed_at > 0 and -1 <= age <= MAX_SIGNAL_AGE_SECONDS
    return {"eligible": valid, "age_seconds": age, "reason": "fresh_signal_window" if valid else "signal_expired_or_future_dated", "evaluation_mode": "single_event_no_polling"}
