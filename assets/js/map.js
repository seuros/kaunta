/**
 * Kaunta Map: SVG choropleth rendered via cleospark/map using the shared
 * pre-projected world-paths.json (no runtime projection libraries).
 *
 * Data flows via Datastar: the Map tab's data-effect calls
 * window.kaunta.choropleth($_mapData) whenever the signal changes.
 */
(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const RAMP = ["#b7d3f6", "#6da7ec", "#2a78d6", "#1c5cab", "#0d366b"];
  const EMPTY = "var(--map-empty, #eceae5)";

  let pathsPromise = null;
  let rendered = null;
  let renderVersion = 0;
  let tipEl = null;

  function loadPaths(url) {
    if (!pathsPromise) {
      pathsPromise = fetch(url).then((response) => {
        if (!response.ok) throw new Error(`world paths fetch failed: ${response.status}`);
        return response.json();
      });
    }
    return pathsPromise;
  }

  function ensureTip() {
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.className = "cs-tip";
      tipEl.setAttribute("role", "tooltip");
      tipEl.hidden = true;
      document.body.append(tipEl);
    }
    return tipEl;
  }

  function showTip(text, clientX, clientY) {
    const tip = ensureTip();
    tip.textContent = text;
    tip.hidden = false;
    const rect = tip.getBoundingClientRect();
    const left = Math.min(window.innerWidth - rect.width - 8, Math.max(8, clientX + 12));
    const top = Math.max(8, clientY - rect.height - 10);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function hideTip() {
    if (tipEl) tipEl.hidden = true;
  }

  function buildSvg(container, layout) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "cs-map");
    svg.setAttribute("viewBox", layout.viewBox);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Visitors by country");

    const pathsByCode = new Map();
    for (const region of layout.regions) {
      const el = document.createElementNS(SVG_NS, "path");
      el.setAttribute("data-code", region.code);
      el.setAttribute("d", region.d);
      el.setAttribute("stroke", "var(--map-border, #ffffff)");
      el.setAttribute("stroke-width", "0.5");
      const title = document.createElementNS(SVG_NS, "title");
      el.append(title);
      svg.append(el);
      pathsByCode.set(region.code, {el, title, tip: region.name});
    }

    svg.addEventListener("pointermove", (event) => {
      const target = event.target instanceof Element ? event.target.closest("path[data-code]") : null;
      const node = target ? pathsByCode.get(target.getAttribute("data-code")) : null;
      if (node && node.tip) showTip(node.tip, event.clientX, event.clientY);
      else hideTip();
    });
    svg.addEventListener("pointerleave", hideTip);

    container.replaceChildren(svg);
    return {svg, pathsByCode};
  }

  function applyLayout(pathsByCode, layout, byCode) {
    for (const region of layout.regions) {
      const node = pathsByCode.get(region.code);
      if (!node) continue;
      const entry = byCode.get(region.code);
      node.el.setAttribute("fill", region.color);
      if (region.value > 0) node.el.setAttribute("data-active", "true");
      else node.el.removeAttribute("data-active");
      const label = entry
        ? `${region.name} · ${Number(entry.visitors).toLocaleString()} visitors (${Number(entry.percentage).toFixed(1)}%)`
        : region.name;
      node.title.textContent = label;
      node.tip = label;
    }
  }

  window.kaunta = window.kaunta || {};
  window.kaunta.choropleth = function (data, loading, error) {
    const container = document.getElementById("choropleth-map");
    if (!container || !window.cleospark?.layoutWorldMap) return;
    const version = ++renderVersion;
    container.setAttribute("aria-busy", String(Boolean(loading)));
    if (loading || error || !(data || []).some((entry) => entry.visitors > 0)) {
      hideTip();
      rendered = null;
      container.replaceChildren(window.kaunta.emptyState(
        loading ? "Loading visitor locations…" : error ? "Visitor locations could not be loaded." : "No visitor locations in this period.",
        loading || error ? "" : "Countries will appear as visits arrive.",
        Boolean(loading),
      ));
      return;
    }

    const byCode = new Map();
    const mapData = [];
    for (const entry of data || []) {
      const code = window.cleospark.normalizeIsoCode(String(entry.code));
      byCode.set(code, entry);
      mapData.push({code, value: Number(entry.visitors)});
    }

    const renderWith = (paths) => {
      const layout = window.cleospark.layoutWorldMap(paths, mapData, {ramp: RAMP, emptyColor: EMPTY});
      if (!rendered || !rendered.svg.isConnected) {
        rendered = buildSvg(container, layout);
      }
      applyLayout(rendered.pathsByCode, layout, byCode);
    };

    loadPaths(container.dataset.worldPaths || "/assets/data/world-paths.json")
      .then((paths) => {
        if (version !== renderVersion) return;
        renderWith(paths);
      })
      .catch(() => {
        if (version !== renderVersion) return;
        hideTip();
        rendered = null;
        container.replaceChildren(window.kaunta.emptyState("The map could not be loaded.", "Visitor locations are listed below."));
        pathsPromise = null;
      });
  };
})();
