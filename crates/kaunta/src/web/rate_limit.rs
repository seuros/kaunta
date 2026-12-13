use std::{
    num::NonZeroU64,
    sync::Arc,
    time::{Duration, Instant},
};

use throttle_machines::{GcraPolicy, KeyedGcra};

/// Burst a fresh peer gets before being throttled.
const ATTEMPTS: u64 = 5;
/// Time for a drained peer to earn its full burst back.
const WINDOW: Duration = Duration::from_secs(60);

/// Shared per-peer GCRA limiter for unauthenticated credential endpoints.
///
/// Peer tracking, recovery sweeps and capacity bounds belong to
/// [`KeyedGcra`]; this only supplies the policy and the clock.
#[derive(Clone)]
pub struct AttemptLimiter {
    epoch: Instant,
    peers: Arc<KeyedGcra<String>>,
}

impl Default for AttemptLimiter {
    fn default() -> Self {
        let attempts = NonZeroU64::new(ATTEMPTS).expect("attempts is non-zero");
        let policy =
            GcraPolicy::per(WINDOW, attempts, attempts).expect("a minute is a valid window");
        Self {
            epoch: Instant::now(),
            peers: Arc::new(KeyedGcra::new(policy)),
        }
    }
}

impl AttemptLimiter {
    /// `Err` carries how long the peer must wait before its next attempt.
    pub fn check(&self, peer: &str) -> Result<(), Duration> {
        self.check_at(peer, Instant::now())
    }

    fn check_at(&self, peer: &str, now: Instant) -> Result<(), Duration> {
        let now = now.saturating_duration_since(self.epoch);
        self.peers
            .check_with_retry_after(peer, now)
            .map(drop)
            .map_err(|(_, wait)| wait)
    }
}

/// Whole seconds for a `Retry-After` header, rounded up so clients never
/// retry early, and never zero (a 429 telling a client to retry now is
/// useless; `Refusal::Full` can hint zero). Saturates: `KeyedGcra` hints `Duration::MAX` for a peer that
/// can never be admitted again.
#[must_use]
pub fn retry_after_secs(wait: Duration) -> u64 {
    wait.as_secs()
        .saturating_add(u64::from(wait.subsec_nanos() > 0))
        .max(1)
}

#[cfg(test)]
mod tests;
