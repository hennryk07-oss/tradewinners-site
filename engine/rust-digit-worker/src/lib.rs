use serde::{Deserialize, Serialize};
use seven7_digit_core::{extract_final_digit, DigitEngine, IngestResult, Tick};
use worker::*;

const MAX_BATCH_TICKS: usize = 10_000;

#[derive(Debug, Deserialize)]
struct RawTick {
    epoch: u64,
    quote: f64,
}

#[derive(Debug, Deserialize)]
struct AnalyzeRequest {
    symbol: String,
    precision: u32,
    now_epoch: u64,
    max_age_seconds: Option<u64>,
    ticks: Vec<RawTick>,
}

#[derive(Serialize)]
struct AnalyzeResponse {
    symbol: String,
    received_ticks: usize,
    accepted_ticks: usize,
    duplicate_ticks: usize,
    out_of_order_ticks: usize,
    invalid_ticks: usize,
    sample_count: usize,
    latest_epoch: Option<u64>,
    latest_digit: Option<u8>,
    is_fresh: bool,
    counts: [usize; 10],
    frequencies: [f64; 10],
    repeated_streak: usize,
    normalized_entropy: f64,
    observation_status: &'static str,
    execution_authority: &'static str,
    trade_decision: &'static str,
}

#[event(fetch)]
pub async fn main(mut request: Request, _env: Env, _ctx: Context) -> Result<Response> {
    let path = request.path();
    if request.method() == Method::Get && path == "/health" {
        return Response::from_json(&serde_json::json!({
            "service": "seven7-rust-digit-engine",
            "status": "healthy",
            "role": "bounded_digit_intelligence",
            "execution_authority": "none"
        }));
    }
    if request.method() != Method::Post || path != "/v1/analyze" {
        return Response::error("Not found.", 404);
    }

    let input: AnalyzeRequest = match request.json().await {
        Ok(value) => value,
        Err(_) => return Response::error("Invalid JSON request.", 400),
    };
    if !valid_symbol(&input.symbol) || input.precision > 10 || input.now_epoch == 0 ||
        input.ticks.is_empty() || input.ticks.len() > MAX_BATCH_TICKS {
        return Response::error("Invalid symbol, precision, timestamp or bounded tick batch.", 400);
    }

    let mut engine = match DigitEngine::new(MAX_BATCH_TICKS) {
        Ok(value) => value,
        Err(_) => return Response::error("Digit engine initialization failed.", 500),
    };
    let mut accepted = 0usize;
    let mut duplicate = 0usize;
    let mut out_of_order = 0usize;
    let mut invalid = 0usize;

    for raw in &input.ticks {
        let digit = match extract_final_digit(raw.quote, input.precision) {
            Ok(value) => value,
            Err(_) => {
                invalid += 1;
                continue;
            }
        };
        match engine.ingest(Tick { epoch: raw.epoch, quote: raw.quote, digit }) {
            IngestResult::Accepted => accepted += 1,
            IngestResult::Duplicate => duplicate += 1,
            IngestResult::OutOfOrder => out_of_order += 1,
            IngestResult::Invalid => invalid += 1,
        }
    }

    let snapshot = engine.snapshot(input.now_epoch, input.max_age_seconds.unwrap_or(5));
    let output = AnalyzeResponse {
        symbol: input.symbol,
        received_ticks: input.ticks.len(),
        accepted_ticks: accepted,
        duplicate_ticks: duplicate,
        out_of_order_ticks: out_of_order,
        invalid_ticks: invalid,
        sample_count: snapshot.sample_count,
        latest_epoch: snapshot.latest_epoch,
        latest_digit: snapshot.latest_digit,
        is_fresh: snapshot.is_fresh,
        counts: snapshot.counts,
        frequencies: snapshot.frequencies,
        repeated_streak: snapshot.longest_current_streak,
        normalized_entropy: snapshot.normalized_entropy,
        observation_status: snapshot.observation_status,
        execution_authority: "none",
        trade_decision: "not_authorized",
    };
    Response::from_json(&output)
}

fn valid_symbol(symbol: &str) -> bool {
    (2..=30).contains(&symbol.len()) &&
        symbol.bytes().all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
}
