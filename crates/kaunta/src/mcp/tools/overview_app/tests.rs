use super::*;

#[test]
fn views_are_self_contained_and_wired_to_their_app_tools() {
    for (html, app_tool) in [
        (
            include_str!("../../views/overview.html"),
            "overview_panel_refresh",
        ),
        (
            include_str!("../../views/realtime.html"),
            "realtime_panel_poll",
        ),
        (include_str!("../../views/map.html"), "map_panel_refresh"),
        (include_str!("../../views/goals.html"), "goals_panel_add"),
    ] {
        let scanned = html.replace("http://www.w3.org/2000/svg", "");
        for forbidden in [
            "http://",
            "https://",
            "//cdn",
            "<link rel=\"stylesheet\" href",
        ] {
            assert!(!scanned.contains(forbidden), "{app_tool}: {forbidden}");
        }
        assert!(html.contains(app_tool), "{app_tool}");
    }
    assert_eq!(OVERVIEW_URI, "ui://kaunta/overview");
    assert_eq!(
        crate::mcp::tools::realtime_app::REALTIME_URI,
        "ui://kaunta/realtime"
    );
    assert_eq!(crate::mcp::tools::map_app::MAP_URI, "ui://kaunta/map");
    assert_eq!(crate::mcp::tools::goals_app::GOALS_URI, "ui://kaunta/goals");
    let paths = include_str!("../../views/world-paths.json");
    assert!(
        paths.starts_with('{') && paths.contains("\"250\""),
        "world paths"
    );
}
