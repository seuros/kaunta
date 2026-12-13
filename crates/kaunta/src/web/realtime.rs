use std::{convert::Infallible, time::Duration};

use chrono_machines::{Exponential, Retry, Strategy};
use rama::{
    Service,
    bytes::Bytes,
    http::{
        Request, Response, StatusCode, header,
        service::web::{extract::State, response::IntoResponse},
        ws::{
            Message,
            handshake::server::{ServerWebSocket, WebSocketAcceptor},
        },
    },
    service::service_fn,
};
use tokio::sync::broadcast;

use crate::web::{
    AppState,
    http::{header_string, origin_trusted},
};

const BROADCAST_CAPACITY: usize = 512;
/// LISTEN reconnect pacing: ~1s doubling to 30s, reset once connected.
/// `max_attempts` is never reached; the failure count saturates below it.
const RECONNECT_BACKOFF: Retry = {
    let Some(shape) = Exponential::new(Duration::from_secs(1), 2.0, Duration::from_secs(30), 0.5)
    else {
        panic!("reconnect backoff shape is valid");
    };
    Retry::new(Strategy::Exponential(shape), None)
};
const PING_INTERVAL: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub struct RealtimeHub {
    sender: broadcast::Sender<String>,
}

impl RealtimeHub {
    #[must_use]
    pub fn new() -> Self {
        let (sender, _) = broadcast::channel(BROADCAST_CAPACITY);
        Self { sender }
    }

    #[must_use]
    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.sender.subscribe()
    }

    fn publish(&self, payload: String) {
        if self.sender.send(payload).is_err() {
            tracing::trace!("dropping realtime payload because no websocket clients are connected");
        }
    }
}

impl Default for RealtimeHub {
    fn default() -> Self {
        Self::new()
    }
}

pub async fn listen(pool: sqlx::PgPool, hub: RealtimeHub) {
    let mut backoff = RECONNECT_BACKOFF;
    loop {
        let mut listener = match crate::db::realtime::connect_listener(&pool).await {
            Ok(listener) => {
                tracing::info!(
                    channel = crate::db::realtime::CHANNEL_NAME,
                    "realtime PostgreSQL listener connected"
                );
                backoff.succeeded();
                listener
            }
            Err(error) => {
                tracing::warn!(?error, "failed to connect realtime PostgreSQL listener");
                tokio::time::sleep(reconnect_delay(&mut backoff)).await;
                continue;
            }
        };

        loop {
            match listener.recv().await {
                Ok(notification) => hub.publish(notification.payload().to_owned()),
                Err(error) => {
                    tracing::warn!(?error, "realtime PostgreSQL listener disconnected");
                    break;
                }
            }
        }

        tokio::time::sleep(reconnect_delay(&mut backoff)).await;
    }
}

fn reconnect_delay(backoff: &mut Retry) -> Duration {
    // An unbounded budget never refuses; the cap is the fallback regardless.
    backoff
        .failed(rand::random())
        .unwrap_or(Duration::from_secs(30))
}

pub async fn websocket(State(state): State<AppState>, request: Request) -> Response {
    let origin = header_string(request.headers(), header::ORIGIN);
    if !origin_trusted(&state, &origin).await {
        return StatusCode::FORBIDDEN.into_response();
    }

    let hub = state.realtime.clone();
    let service = WebSocketAcceptor::new()
        .with_protocols_flex(true)
        .into_service(service_fn(move |socket: ServerWebSocket| {
            let receiver = hub.subscribe();
            async move {
                serve_socket(socket, receiver).await;
                Ok::<(), Infallible>(())
            }
        }));

    match service.serve(request).await {
        Ok(response) => response,
        Err(never) => match never {},
    }
}

async fn serve_socket(mut socket: ServerWebSocket, mut receiver: broadcast::Receiver<String>) {
    let mut ping = tokio::time::interval(PING_INTERVAL);
    ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ping.tick().await;

    loop {
        tokio::select! {
            incoming = socket.recv_message() => {
                match incoming {
                    Ok(Message::Close(_)) => return,
                    Ok(Message::Ping(payload)) => {
                        if socket.send_message(Message::Pong(payload)).await.is_err() {
                            return;
                        }
                    }
                    Ok(Message::Text(_) | Message::Binary(_) | Message::Pong(_) | Message::Frame(_)) => {}
                    Err(error) => {
                        tracing::debug!(?error, "realtime websocket disconnected");
                        return;
                    }
                }
            }
            payload = receiver.recv() => {
                match payload {
                    Ok(payload) => {
                        if socket.send_message(Message::text(payload)).await.is_err() {
                            return;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(skipped)) => {
                        tracing::warn!(skipped, "realtime websocket client lagged behind");
                    }
                    Err(broadcast::error::RecvError::Closed) => return,
                }
            }
            _ = ping.tick() => {
                if socket.send_message(Message::Ping(Bytes::new())).await.is_err() {
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests;
