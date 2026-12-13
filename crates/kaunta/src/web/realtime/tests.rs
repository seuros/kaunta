use std::time::Duration;

use super::{RECONNECT_BACKOFF, reconnect_delay};

#[test]
fn reconnect_delay_never_exceeds_the_cap() {
    let mut backoff = RECONNECT_BACKOFF;
    for _ in 0..1_000 {
        let delay = reconnect_delay(&mut backoff);
        assert!(delay <= Duration::from_secs(30), "{delay:?}");
        assert!(delay >= Duration::from_millis(500), "{delay:?}");
    }
}
