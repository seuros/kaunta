use include_dir::{Dir, include_dir};
use rama::http::{
    Request, Response, StatusCode, header,
    service::web::{
        extract::Path,
        response::{DatastarScript, DatastarSourceMap, IntoResponse},
    },
};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::web::http::{bytes_response, header_string, set_header};

static ASSETS: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../assets");
static TRACKER: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tracker/kaunta.js"
));

#[derive(Debug, Deserialize)]
pub struct AssetPath {
    path: String,
}

pub async fn tracker(request: Request) -> Response {
    let digest = Sha256::digest(TRACKER);
    let etag = format!("\"{}\"", hex::encode(&digest[..8]));
    let mut response = if header_string(request.headers(), header::IF_NONE_MATCH) == etag {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        bytes_response(
            StatusCode::OK,
            "application/javascript; charset=utf-8",
            TRACKER,
        )
    };
    set_header(&mut response, header::ETAG, &etag);
    set_header(
        &mut response,
        header::CACHE_CONTROL,
        "public, max-age=3600, immutable",
    );
    set_header(&mut response, header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    set_header(
        &mut response,
        header::ACCESS_CONTROL_ALLOW_METHODS,
        "GET, OPTIONS",
    );
    set_header(&mut response, header::VARY, "Origin");
    set_header(
        &mut response,
        rama::http::HeaderName::from_static("timing-allow-origin"),
        "*",
    );
    set_header(
        &mut response,
        rama::http::HeaderName::from_static("x-content-type-options"),
        "nosniff",
    );
    set_header(
        &mut response,
        rama::http::HeaderName::from_static("x-frame-options"),
        "DENY",
    );
    response
}

pub async fn asset(Path(path): Path<AssetPath>) -> Response {
    let path = path.path.trim_start_matches('/');
    let Some(file) = ASSETS.get_file(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let content_type = match path.rsplit_once('.').map(|(_, extension)| extension) {
        Some("css") => "text/css; charset=utf-8",
        Some("js") => "application/javascript; charset=utf-8",
        Some("json") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("ico") => "image/x-icon",
        Some("html") => "text/html; charset=utf-8",
        _ => "application/octet-stream",
    };
    let mut response = bytes_response(StatusCode::OK, content_type, file.contents().to_vec());
    set_header(
        &mut response,
        header::CACHE_CONTROL,
        "public, max-age=31536000, immutable",
    );
    response
}

pub async fn datastar() -> Response {
    immutable(DatastarScript::new().into_response())
}

pub async fn datastar_source_map() -> Response {
    immutable(DatastarSourceMap::new().into_response())
}

pub async fn world_paths() -> Response {
    immutable(bytes_response(
        StatusCode::OK,
        "application/json",
        crate::mcp::resources::WORLD_PATHS.as_bytes(),
    ))
}

fn immutable(mut response: Response) -> Response {
    set_header(
        &mut response,
        header::CACHE_CONTROL,
        "public, max-age=31536000, immutable",
    );
    response
}

pub async fn favicon() -> Response {
    let Some(file) = ASSETS.get_file("favicon.ico") else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut response = bytes_response(StatusCode::OK, "image/x-icon", file.contents().to_vec());
    set_header(
        &mut response,
        header::CACHE_CONTROL,
        "public, max-age=31536000, immutable",
    );
    response
}

#[cfg(test)]
mod tests {
    use rama::http::BodyExtractExt as _;

    use super::*;

    #[tokio::test]
    async fn world_paths_and_cleospark_assets_replace_d3_vendor_files() {
        // Failure mode: shared world-paths route breaks JSON/cache headers, cleospark bundle
        // is missing from include_dir!, or deleted D3/TopoJSON files remain embedded.
        let wp = world_paths().await;
        assert_eq!(wp.status(), StatusCode::OK);
        assert_eq!(
            wp.headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("application/json")
        );
        assert_eq!(
            wp.headers()
                .get(header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("public, max-age=31536000, immutable")
        );
        let wp_body = wp.into_body().try_into_string().await.expect("utf8 body");
        assert!(wp_body.starts_with('{') && wp_body.contains("\"840\""));

        let cs = asset(Path(AssetPath {
            path: "vendor/cleospark.min.js".to_owned(),
        }))
        .await;
        assert_eq!(cs.status(), StatusCode::OK);
        assert_eq!(
            cs.headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("application/javascript; charset=utf-8")
        );
        let cs_body = cs.into_body().try_into_string().await.expect("utf8 body");
        assert!(cs_body.contains("mountChart") && cs_body.contains("layoutWorldMap"));

        for removed in [
            "vendor/d3-array.min.js",
            "vendor/d3-geo.min.js",
            "vendor/topojson-client.min.js",
            "data/countries-110m.json",
        ] {
            let resp = asset(Path(AssetPath {
                path: removed.to_owned(),
            }))
            .await;
            assert_eq!(resp.status(), StatusCode::NOT_FOUND, "{removed}");
        }
    }
}
