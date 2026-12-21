use super::*;

#[test]
fn login_posts_credentials_and_loads_runtime() {
    let page = login("test").into_string();
    assert!(page.contains("method=\"post\""));
    assert!(page.contains("/assets/js/portal.js"));
    assert!(page.contains("/assets/datastar.js"));
    assert!(!page.contains("@get('/api/auth/login')"));
}

#[test]
fn every_dashboard_initializes_and_renders_content() {
    for title in ["Dashboard", "Map", "Campaigns", "Websites", "Goals"] {
        let page = dashboard(title, "test").into_string();
        assert!(page.contains("data-init="), "{title}");
        assert!(page.contains("data-effect="), "{title}");
        assert!(page.contains("Sign out"), "{title}");
        assert!(!page.contains("<section id=\"kaunta-content\"></section>"));
    }
}

#[test]
fn export_links_follow_selected_website_and_period() {
    for (title, kinds) in [
        ("Dashboard", &["timeseries", "breakdown"][..]),
        ("Map", &["countries"][..]),
        ("Campaigns", &["campaigns"][..]),
    ] {
        let page = dashboard(title, "test").into_string();
        for kind in kinds {
            assert!(
                page.contains(&format!("&amp;type={kind}")),
                "{title}: {kind}"
            );
        }
        assert!(page.contains("data-show=\"!!$selectedWebsite\""), "{title}");
        assert!(
            page.contains("window.kaunta.query($selectedWebsite, $days"),
            "{title}"
        );
    }
}

#[test]
fn cleospark_and_map_assets_load_only_where_needed() {
    // Failure mode: Datastar executes data-effect before cleospark/map globals exist,
    // or removed D3/TopoJSON scripts linger on Map, or unused chart JS bloats Login/other tabs.
    let overview = dashboard("Dashboard", "test").into_string();
    let cs_pos = overview
        .find("/assets/vendor/cleospark.min.js")
        .expect("Dashboard must load cleospark.min.js");
    let portal_pos = overview
        .find("/assets/js/portal.js")
        .expect("Dashboard must load portal.js");
    let datastar_pos = overview
        .find("/assets/datastar.js")
        .expect("Dashboard must load datastar.js");
    assert!(cs_pos < portal_pos && portal_pos < datastar_pos);
    assert!(!overview.contains("/assets/js/map.js"));

    let map = dashboard("Map", "test").into_string();
    let map_cleospark = map
        .find("/assets/vendor/cleospark.min.js")
        .expect("Map must load cleospark.min.js");
    let map_portal = map
        .find("/assets/js/portal.js")
        .expect("Map must load portal.js");
    let map_renderer = map.find("/assets/js/map.js").expect("Map must load map.js");
    let map_datastar = map
        .find("/assets/datastar.js")
        .expect("Map must load datastar.js");
    assert!(map_cleospark < map_portal && map_portal < map_renderer && map_renderer < map_datastar);
    assert!(map.contains("/assets/data/world-paths.json"));
    for removed in ["d3-array", "d3-geo", "topojson-client", "countries-110m"] {
        assert!(
            !map.contains(removed),
            "removed asset still referenced: {removed}"
        );
    }

    for page in [
        index("test").into_string(),
        login("test").into_string(),
        dashboard("Campaigns", "test").into_string(),
        dashboard("Websites", "test").into_string(),
        dashboard("Goals", "test").into_string(),
    ] {
        assert!(!page.contains("cleospark.min.js"));
        assert!(!page.contains("/assets/js/map.js"));
    }
}
