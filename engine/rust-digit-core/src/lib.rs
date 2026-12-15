use std::collections::{HashSet, VecDeque};

const MAX_CAPACITY: usize = 10_000;
const DEFAULT_WINDOW: usize = 120;
const MAX_TICK_AGE_SECONDS: u64 = 10;

#[derive(Clone, Debug, PartialEq)]
pub struct Tick {
    pub epoch: u64,
    pub quote: f64,
    pub digit: u8,
}

#[derive(Clone, Debug, PartialEq)]
pub enum IngestResult {
    Accepted,
    Duplicate,
    OutOfOrder,
    Invalid,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DigitSnapshot {
    pub sample_count: usize,
    pub latest_epoch: Option<u64>,
    pub latest_digit: Option<u8>,
    pub is_fresh: bool,
    pub counts: [usize; 10],
    pub frequencies: [f64; 10],
    pub longest_current_streak: usize,
    pub normalized_entropy: f64,
    pub observation_status: &'static str,
}


/// Extract the last displayed decimal digit using the market's authoritative precision.
pub fn extract_final_digit(quote: f64, decimal_places: u32) -> Result<u8, &'static str> {
    if !quote.is_finite() || quote <= 0.0 || decimal_places > 10 {
        return Err("quote must be positive and precision must be between 0 and 10");
    }
    let normalized = format!("{:.*}", decimal_places as usize, quote);
    normalized.chars().rev()
        .find(|character| character.is_ascii_digit())
        .and_then(|character| character.to_digit(10))
        .map(|digit| digit as u8)
        .ok_or("could not extract the final displayed digit")
}

/// A bounded observation store. It reports descriptive statistics only:
/// it does not predict the next digit, create trade signals, or place orders.
pub struct DigitEngine {
    capacity: usize,
    ticks: VecDeque<Tick>,
    identities: HashSet<(u64, u64)>,
    latest_epoch: Option<u64>,
}

impl Default for DigitEngine {
    fn default() -> Self {
        Self::new(DEFAULT_WINDOW).expect("default capacity is valid")
    }
}

impl DigitEngine {
    pub fn new(capacity: usize) -> Result<Self, &'static str> {
        if capacity == 0 || capacity > MAX_CAPACITY {
            return Err("capacity must be between 1 and 10000");
        }
        Ok(Self {
            capacity,
            ticks: VecDeque::with_capacity(capacity),
            identities: HashSet::with_capacity(capacity),
            latest_epoch: None,
        })
    }

    pub fn ingest(&mut self, tick: Tick) -> IngestResult {
        if tick.epoch == 0 || !tick.quote.is_finite() || tick.quote <= 0.0 || tick.digit > 9 {
            return IngestResult::Invalid;
        }

        let identity = (tick.epoch, tick.quote.to_bits());
        if self.identities.contains(&identity) {
            return IngestResult::Duplicate;
        }
        if self.latest_epoch.is_some_and(|latest| tick.epoch < latest) {
            return IngestResult::OutOfOrder;
        }

        self.identities.insert(identity);
        self.latest_epoch = Some(tick.epoch);
        self.ticks.push_back(tick);

        while self.ticks.len() > self.capacity {
            if let Some(removed) = self.ticks.pop_front() {
                self.identities.remove(&(removed.epoch, removed.quote.to_bits()));
            }
        }
        IngestResult::Accepted
    }

    pub fn snapshot(&self, now_epoch: u64, max_age_seconds: u64) -> DigitSnapshot {
        let mut counts = [0usize; 10];
        for tick in &self.ticks {
            counts[tick.digit as usize] += 1;
        }

        let sample_count = self.ticks.len();
        let mut frequencies = [0.0f64; 10];
        if sample_count > 0 {
            for digit in 0..10 {
                frequencies[digit] = counts[digit] as f64 / sample_count as f64;
            }
        }

        let mut streak = 0usize;
        if let Some(last) = self.ticks.back() {
            for tick in self.ticks.iter().rev() {
                if tick.digit == last.digit {
                    streak += 1;
                } else {
                    break;
                }
            }
        }

        let entropy = if sample_count == 0 {
            0.0
        } else {
            let raw = frequencies.iter().filter(|p| **p > 0.0)
                .map(|p| -p * p.log2()).sum::<f64>();
            raw / 10.0f64.log2()
        };

        let latest_epoch = self.latest_epoch;
        let is_fresh = latest_epoch.is_some_and(|epoch| {
            epoch <= now_epoch && now_epoch.saturating_sub(epoch) <= max_age_seconds
        });

        DigitSnapshot {
            sample_count,
            latest_epoch,
            latest_digit: self.ticks.back().map(|tick| tick.digit),
            is_fresh,
            counts,
            frequencies,
            longest_current_streak: streak,
            normalized_entropy: entropy,
            observation_status: if sample_count == 0 {
                "insufficient_data"
            } else if !is_fresh {
                "stale_data"
            } else {
                "observed"
            },
        }
    }

    pub fn clear(&mut self) {
        self.ticks.clear();
        self.identities.clear();
        self.latest_epoch = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tick(epoch: u64, quote: f64, digit: u8) -> Tick {
        Tick { epoch, quote, digit }
    }

    #[test]
    fn digit_extraction_matches_shared_cross_language_fixtures() {
        for line in include_str!("../fixtures/digit-parity.csv").lines() {
            let mut fields = line.split(',');
            let quote: f64 = fields.next().unwrap().parse().unwrap();
            let precision: u32 = fields.next().unwrap().parse().unwrap();
            let expected: u8 = fields.next().unwrap().parse().unwrap();
            assert_eq!(extract_final_digit(quote, precision).unwrap(), expected);
        }
    }

    #[test]
    fn rejects_invalid_digit_extraction_inputs() {
        assert!(extract_final_digit(f64::NAN, 2).is_err());
        assert!(extract_final_digit(1.0, 11).is_err());
        assert!(extract_final_digit(0.0, 2).is_err());
    }

    #[test]
    fn rejects_invalid_duplicate_and_out_of_order_ticks() {
        let mut engine = DigitEngine::new(4).unwrap();
        assert_eq!(engine.ingest(tick(0, 1.2, 2)), IngestResult::Invalid);
        assert_eq!(engine.ingest(tick(1, f64::NAN, 2)), IngestResult::Invalid);
        assert_eq!(engine.ingest(tick(1, 1.2, 10)), IngestResult::Invalid);
        assert_eq!(engine.ingest(tick(10, 1.2, 2)), IngestResult::Accepted);
        assert_eq!(engine.ingest(tick(10, 1.2, 2)), IngestResult::Duplicate);
        assert_eq!(engine.ingest(tick(9, 1.1, 1)), IngestResult::OutOfOrder);
    }

    #[test]
    fn maintains_bounded_window_and_digit_frequencies() {
        let mut engine = DigitEngine::new(3).unwrap();
        for (epoch, digit) in [(1, 1), (2, 1), (3, 2), (4, 2)] {
            assert_eq!(engine.ingest(tick(epoch, 100.0 + epoch as f64, digit)), IngestResult::Accepted);
        }
        let result = engine.snapshot(4, 2);
        assert_eq!(result.sample_count, 3);
        assert_eq!(result.counts[1], 1);
        assert_eq!(result.counts[2], 2);
        assert_eq!(result.longest_current_streak, 2);
        assert!(result.is_fresh);
    }

    #[test]
    fn stale_and_future_ticks_never_appear_fresh() {
        let mut engine = DigitEngine::new(8).unwrap();
        engine.ingest(tick(100, 1.2, 2));
        assert!(!engine.snapshot(120, 10).is_fresh);
        assert!(!engine.snapshot(99, 10).is_fresh);
        assert_eq!(engine.snapshot(120, 10).observation_status, "stale_data");
    }

    #[test]
    fn empty_window_is_explicitly_insufficient() {
        let engine = DigitEngine::default();
        let result = engine.snapshot(100, MAX_TICK_AGE_SECONDS);
        assert_eq!(result.sample_count, 0);
        assert_eq!(result.observation_status, "insufficient_data");
        assert_eq!(result.normalized_entropy, 0.0);
    }

    #[test]
    fn capacity_is_validated() {
        assert!(DigitEngine::new(0).is_err());
        assert!(DigitEngine::new(MAX_CAPACITY + 1).is_err());
    }
}
