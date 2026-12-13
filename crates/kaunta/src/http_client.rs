//! Outbound HTTP(S) for self-upgrade, GeoIP download and the healthcheck:
//! rama's default web client (rustls, pooled) following redirects.

use std::time::Duration;

use rama::{
    Layer as _,
    bytes::Bytes,
    error::BoxError,
    http::{
        Body, BodyExtractExt as _, Response, StatusCode,
        body::util::BodyExt as _,
        client::DefaultHttpWebClient,
        layer::follow_redirect::{FollowRedirect, FollowRedirectLayer},
        service::client::HttpClientExt as _,
    },
};
use serde::de::DeserializeOwned;

#[derive(Debug, thiserror::Error)]
pub enum HttpError {
    #[error("HTTP status {0}")]
    Status(StatusCode),
    #[error(transparent)]
    Transport(BoxError),
}

impl HttpError {
    /// The upstream answered, and said the request itself is wrong.
    #[must_use]
    pub fn is_client_error(&self) -> bool {
        matches!(self, Self::Status(status) if status.is_client_error())
    }
}

#[derive(Clone)]
pub struct HttpClient {
    inner: FollowRedirect<DefaultHttpWebClient>,
    user_agent: &'static str,
}

impl HttpClient {
    #[must_use]
    pub fn new(user_agent: &'static str) -> Self {
        Self {
            inner: FollowRedirectLayer::new().into_layer(DefaultHttpWebClient::default()),
            user_agent,
        }
    }

    /// GET `url`; any status other than 2xx is an [`HttpError::Status`]. The
    /// timeout covers the round trip up to the response headers.
    ///
    /// # Errors
    ///
    /// Transport failures, timeouts and non-2xx responses.
    pub async fn get(
        &self,
        url: &str,
        timeout: Duration,
        headers: &[(&str, &str)],
    ) -> Result<Response, HttpError> {
        let mut request = self.inner.get(url).header("user-agent", self.user_agent);
        for &(name, value) in headers {
            request = request.header(name, value);
        }
        let response = request
            .send_with_timeout(timeout)
            .await
            .map_err(HttpError::Transport)?;
        if response.status().is_success() {
            Ok(response)
        } else {
            Err(HttpError::Status(response.status()))
        }
    }

    /// Unlike [`get`](Self::get), `timeout` covers reading the whole body.
    ///
    /// # Errors
    ///
    /// As [`get`](Self::get), plus body read failures and timeouts.
    pub async fn get_bytes(&self, url: &str, timeout: Duration) -> Result<Bytes, HttpError> {
        tokio::time::timeout(timeout, async {
            let response = self.get(url, timeout, &[]).await?;
            collect(response.into_body()).await
        })
        .await
        .map_err(|elapsed| HttpError::Transport(elapsed.into()))?
    }

    /// # Errors
    ///
    /// As [`get`](Self::get), plus body decode failures.
    pub async fn get_json<T: DeserializeOwned + Send + 'static>(
        &self,
        url: &str,
        timeout: Duration,
        headers: &[(&str, &str)],
    ) -> Result<T, HttpError> {
        self.get(url, timeout, headers)
            .await?
            .try_into_json()
            .await
            .map_err(HttpError::Transport)
    }
}

async fn collect(body: Body) -> Result<Bytes, HttpError> {
    body.collect()
        .await
        .map(|collected| collected.to_bytes())
        .map_err(|error| HttpError::Transport(error.into()))
}
