use super::*;

const INTERVAL: Duration = Duration::from_secs(12);

fn drain(limiter: &AttemptLimiter, peer: &str, now: Instant) {
    for _ in 0..ATTEMPTS {
        assert!(limiter.check_at(peer, now).is_ok());
    }
}

#[test]
fn allows_burst_per_peer_then_reports_retry_after() {
    let limiter = AttemptLimiter::default();
    let now = Instant::now();
    drain(&limiter, "192.0.2.1", now);
    assert_eq!(limiter.clone().check_at("192.0.2.1", now), Err(INTERVAL));
    assert!(limiter.check_at("192.0.2.2", now).is_ok());
}

#[test]
fn full_window_restores_full_burst() {
    let limiter = AttemptLimiter::default();
    let now = Instant::now();
    drain(&limiter, "192.0.2.1", now);
    drain(&limiter, "192.0.2.1", now + WINDOW);
}

#[test]
fn retry_after_rounds_up_to_whole_seconds() {
    assert_eq!(retry_after_secs(Duration::ZERO), 1);
    assert_eq!(retry_after_secs(Duration::from_secs(12)), 12);
    assert_eq!(retry_after_secs(Duration::from_millis(1)), 1);
    assert_eq!(retry_after_secs(Duration::from_millis(11_001)), 12);
}

#[test]
fn retry_after_saturates_for_never() {
    assert_eq!(retry_after_secs(Duration::MAX), u64::MAX);
}
