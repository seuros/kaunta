/* Safe DOM rendering for array-valued Datastar signals. No untrusted HTML. */
(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const node = (tag, text) => {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = String(text);
    return result;
  };
  const headers = () => ({
    "X-CSRF-Token": decodeURIComponent(document.cookie.split("; ")
      .find((cookie) => cookie.startsWith("kaunta_csrf="))?.slice(12) || ""),
  });
  const query = (website, days, filters) => {
    const params = new URLSearchParams({website_id: website, days});
    for (const [key, value] of Object.entries(filters || {})) {
      if (value) params.set(key, value);
    }
    return params.toString();
  };
  const REARM = "$statsLoading = true; $chartLoading = true; $breakdownLoading = true; $mapLoading = true";
  function emptyState(message, hint, loading = false) {
    const state = node("div");
    state.className = `empty-state-mini${loading ? " is-loading" : ""}`;
    state.setAttribute("role", "status");
    state.append(node("p", message));
    if (hint) state.append(node("small", hint));
    return state;
  }
  function table(id, items, keys, loading = false, error = false, filter = null) {
    const body = byId(id);
    if (!body) return;
    const rows = items.map((item) => {
      const row = node("tr");
      keys.forEach((key, index) => {
        if (index === 0 && filter && item[filter.key]) {
          const cell = node("td");
          const button = node("button", item[key] ?? "");
          button.type = "button";
          button.className = "filter-link";
          button.setAttribute(
            "data-on:click",
            `${filter.signal} = ${JSON.stringify(String(item[filter.key]))}; ${REARM}`,
          );
          cell.append(button);
          row.append(cell);
        } else {
          row.append(node("td", item[key] ?? ""));
        }
      });
      return row;
    });
    if (!rows.length || loading || error) {
      rows.length = 0;
      const row = node("tr");
      const cell = node("td");
      cell.append(emptyState(loading ? "Loading visits…" : error ? "Visits could not be loaded." : "No visits in this period.",
        loading || error ? "" : "Visits will appear once your tracking code is installed.", loading));
      cell.colSpan = keys.length;
      row.append(cell);
      rows.push(row);
    }
    body.replaceChildren(...rows);
  }
  function websites(items, selected) {
    const select = byId("website-select");
    const signature = JSON.stringify(items);
    if (select.dataset.items !== signature) {
      select.dataset.items = signature;
      select.replaceChildren(...items.map((item) => new Option(item.name || item.domain, item.id)));
    }
    select.value = selected;
  }
  let pageviewsChart = null;
  let pageviewsDaily = false;
  let pageviewsKey = "";
  const DAY_MS = 86_400_000;
  const utcStamp = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    hour12: false, timeZone: "UTC",
  });
  const utcDay = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
  function bucketSeries(items) {
    const parsed = [];
    let minMs = Infinity;
    let maxMs = -Infinity;
    let total = 0;
    for (const item of items) {
      const ms = Date.parse(item.timestamp);
      if (!Number.isFinite(ms)) continue;
      const value = Number(item.value) || 0;
      parsed.push([ms, value]);
      if (ms < minMs) minMs = ms;
      if (ms > maxMs) maxMs = ms;
      total += value;
    }
    if (!parsed.length) return {x: [], y: [], daily: false, key: ""};
    const key = `${parsed.length}:${minMs}:${maxMs}:${total}`;
    if (parsed.length > 96 && (maxMs - minMs) > 7 * DAY_MS) {
      const byDay = new Map();
      for (const [ms, value] of parsed) {
        const dayMs = Math.floor(ms / DAY_MS) * DAY_MS;
        byDay.set(dayMs, (byDay.get(dayMs) || 0) + value);
      }
      const days = Array.from(byDay.entries()).sort((a, b) => a[0] - b[0]);
      return {
        x: days.map(([ms]) => new Date(ms)),
        y: days.map(([, value]) => value),
        daily: true,
        key,
      };
    }
    return {
      x: parsed.map(([ms]) => new Date(ms)),
      y: parsed.map(([, value]) => value),
      daily: false,
      key,
    };
  }
  function yAxisSpec(values) {
    const peak = Math.max(0, ...values);
    if (peak <= 4) {
      const top = Math.max(2, Math.ceil(peak));
      return {min: 0, max: top, grid: true, ticks: Array.from({length: top + 1}, (_, i) => i)};
    }
    const rawStep = peak / 4;
    const mag = 10 ** Math.floor(Math.log10(rawStep));
    const norm = rawStep / mag;
    const factor = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    const step = Math.max(1, factor * mag);
    const top = Math.ceil(peak / step) * step;
    const ticks = [];
    for (let value = 0; value <= top; value += step) ticks.push(value);
    return {min: 0, max: top, grid: true, ticks};
  }
  function chartTooltip(ctx) {
    const frag = document.createDocumentFragment();
    const when = ctx.x instanceof Date && !Number.isNaN(ctx.x.getTime())
      ? (pageviewsDaily ? `${utcDay.format(ctx.x)} (UTC)` : `${utcStamp.format(ctx.x)} UTC`)
      : String(ctx.x ?? "");
    const head = node("div", when);
    head.className = "cs-tip-head";
    frag.append(head);
    const items = ctx.mode === "point" ? [ctx] : ctx.items;
    for (const item of items) {
      const row = node("div");
      row.className = "cs-tip-row";
      const swatch = node("span");
      swatch.className = "cs-tip-swatch";
      swatch.style.backgroundColor = item.color || "#2a78d6";
      row.append(
        swatch,
        node("span", item.series.label || item.series.id),
        node("strong", Number(item.y).toLocaleString()),
      );
      frag.append(row);
    }
    return frag;
  }
  function destroyChart() {
    if (pageviewsChart) {
      pageviewsChart.destroy();
      pageviewsChart = null;
    }
    pageviewsKey = "";
  }
  function chart(items, loading = false, error = false) {
    const target = byId("pageviews-chart");
    if (!target) return;
    target.setAttribute("aria-busy", String(loading));
    if (loading || error || !items.some((item) => Number(item.value) > 0)) {
      destroyChart();
      target.replaceChildren(emptyState(loading ? "Loading pageviews…" : error ? "Pageviews could not be loaded." : "No pageviews in this period.",
        loading || error ? "" : "Your first visit will bring this chart to life.", loading));
      return;
    }
    const cs = window.cleospark;
    if (!cs?.mountChart) return;
    const series = bucketSeries(items);
    if (!series.x.length) return;
    if (pageviewsChart && target.querySelector(".cs-root") && series.key === pageviewsKey) return;
    pageviewsDaily = series.daily;
    pageviewsKey = series.key;
    const spec = {
      kind: "area",
      title: series.daily ? "Daily pageviews (UTC)" : "Hourly pageviews (UTC)",
      ariaLabel: "Pageviews over time; values in the chart data table",
      height: 260,
      padding: {top: 12, right: 16, bottom: 26, left: 44},
      data: {
        x: series.x,
        series: [{
          id: "pageviews",
          label: "Pageviews",
          y: series.y,
          kind: "area",
          curve: "monotone",
          color: "#2a78d6",
          fillOpacity: 0.14,
          strokeWidth: 2,
          showPoints: "auto",
        }],
      },
      xAxis: {scale: "time", timeZone: "UTC", grid: true},
      yAxis: yAxisSpec(series.y),
      zoomable: false,
      tooltip: chartTooltip,
    };
    if (pageviewsChart && target.querySelector(".cs-root")) {
      pageviewsChart.update(spec);
    } else {
      destroyChart();
      pageviewsDaily = series.daily;
      pageviewsKey = series.key;
      target.replaceChildren();
      pageviewsChart = cs.mountChart(target, spec);
    }
  }
  async function jsonRequest(url, method, data) {
    const response = await fetch(url, {
      method, headers: {...headers(), "Content-Type": "application/json"},
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Request failed (${response.status})`);
    }
    return response.json();
  }
  function cards(items) {
    const cards = items.map((item) => {
      const card = node("article");
      card.append(node("h2", item.name), node("p", item.domain), node("p", `ID: ${item.id}`));
      if (item.deletion_in_days !== undefined) {
        const notice = node("p");
        notice.className = "pending-delete";
        notice.setAttribute("role", "alert");
        notice.append(node("span", item.deletion_in_days === 0
          ? "Deletion pending: removal is due."
          : `Deletion pending: data is removed in ${item.deletion_in_days} day${item.deletion_in_days === 1 ? "" : "s"}.`));
        const keep = node("button", "Keep this website");
        keep.type = "button";
        keep.addEventListener("click", async () => {
          keep.disabled = true;
          try {
            await jsonRequest(`/api/websites/${item.id}/restore`, "POST", {});
            notice.replaceChildren(node("span", "Deletion cancelled."));
          } catch (error) {
            notice.append(node("span", ` ${error.message}`));
            keep.disabled = false;
          }
        });
        notice.append(keep);
        card.append(notice);
      }
      const form = node("form");
      const field = (label, value) => {
        const wrapper = node("label", label);
        const input = node("input");
        input.value = value;
        wrapper.append(input);
        form.append(wrapper);
        return input;
      };
      const name = field("Name", item.name);
      const domains = field("Allowed domains (comma separated)", item.allowed_domains.join(", "));
      const savedDomains = new Set(item.allowed_domains);
      const publicLabel = node("label", "Public stats ");
      const publicStats = node("input");
      publicStats.type = "checkbox";
      publicStats.checked = item.public_stats_enabled;
      publicLabel.append(publicStats);
      form.append(publicLabel);
      const save = node("button", "Save website");
      save.type = "submit";
      const status = node("p");
      status.setAttribute("role", "status");
      form.append(save, status);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        save.disabled = true;
        try {
          await jsonRequest(`/api/websites/${item.id}`, "PUT", {
            name: name.value,
          });
          const wanted = new Set(domains.value.split(",").map((s) => s.trim()).filter(Boolean));
          for (const domain of wanted) {
            if (!savedDomains.has(domain)) {
              await jsonRequest(`/api/websites/${item.id}/domains`, "POST", {domain});
              savedDomains.add(domain);
            }
          }
          for (const domain of savedDomains) {
            if (!wanted.has(domain)) {
              await jsonRequest(`/api/websites/${item.id}/domains`, "DELETE", {domain});
              savedDomains.delete(domain);
            }
          }
          await jsonRequest(`/api/websites/${item.id}/public-stats`, "PATCH", {enabled: publicStats.checked});
          status.textContent = "Saved";
        } catch (error) { status.textContent = error.message; }
        finally { save.disabled = false; }
      });
      const code = node("pre", `<script defer src="${location.origin}/kaunta.js" data-website-id="${item.id}"></script>`);
      card.append(form, node("h3", "Tracking code"), code);
      return card;
    });
    byId("websites-container").replaceChildren(...cards);
  }
  const goalForms = new Map();
  function goals(items) {
    goalForms.clear();
    const cards = items.map((item) => {
      const card = node("article");
      card.className = "goal-card";
      card.append(node("h2", item.name), node("p", item.target_url || item.target_event));
      const kind = node("span", item.target_url ? "Page view" : "Custom event");
      kind.className = "goal-kind";
      card.prepend(kind);
      const edit = node("button", "Edit");
      edit.type = "button";
      goalForms.set(item.id, {
        name: item.name, type: item.target_url ? "page_view" : "custom_event",
        value: item.target_url || item.target_event,
      });
      edit.setAttribute("data-on:click", `$goalId = '${item.id}'; $goalForm = window.kaunta.goalForm('${item.id}')`);
      const remove = node("button", "Delete");
      remove.className = "button-danger";
      remove.type = "button";
      remove.setAttribute("data-on:click", `if (confirm('Delete this goal?')) @delete('/api/dashboard/goals/${item.id}', {headers: window.kaunta.headers()})`);
      const analytics = node("button", "Analytics");
      analytics.className = "button-accent";
      analytics.type = "button";
      const result = node("p");
      result.setAttribute("role", "status");
      result.className = "goal-result";
      analytics.addEventListener("click", async () => {
        analytics.disabled = true;
        result.textContent = "Loading conversions…";
        try {
          const response = await fetch(`/api/dashboard/goals/${item.id}/analytics?days=${encodeURIComponent(byId("days").value)}`);
          if (!response.ok) throw new Error(`Request failed (${response.status})`);
          const stats = await response.json();
          result.replaceChildren(...[
            [stats.completions, "Completions"], [stats.unique_sessions, "Sessions"],
            [`${stats.conversion_rate.toFixed(1)}%`, "Conversion"],
          ].map(([value, label]) => {
            const stat = node("span");
            stat.append(node("strong", value), node("small", label));
            return stat;
          }));
        } catch (error) { result.textContent = error.message; }
        finally { analytics.disabled = false; }
      });
      const actions = node("div");
      actions.className = "goal-actions";
      actions.append(analytics, edit, remove);
      card.append(actions, result);
      return card;
    });
    byId("goals-container").replaceChildren(...cards);
  }
  const delta = (current, previous) => {
    if (!previous) return current ? "(new)" : "";
    const pct = Math.round(((current - previous) / previous) * 100);
    return `(${pct >= 0 ? "+" : ""}${pct}%)`;
  };
  window.kaunta = Object.assign(window.kaunta || {}, {headers, query, table, websites, chart, cards, goals, delta, emptyState,
    goalForm: (id) => ({...goalForms.get(id)}),
    breakdown: (items, loading, error, dimension) => {
      const filterSignals = {
        page: "$filterPage", country: "$filterCountry",
        browser: "$filterBrowser", device: "$filterDevice",
      };
      const signal = filterSignals[dimension];
      return table("breakdown-data", items.map((item) => ({
        name: item.path || item.name, count: item.views || item.count,
      })), ["name", "count"], loading, error, signal ? {signal, key: "name"} : null);
    },
  });
  async function renderExclusions() {
    const container = byId("exclusions");
    if (!container) return;
    const row = (label, button) => {
      const line = node("div");
      line.className = "exclusion-row";
      line.append(node("span", label));
      if (button) line.append(button);
      return line;
    };
    try {
      const [me, list] = await Promise.all([
        fetch("/api/dashboard/whoami").then((r) => r.json()),
        fetch("/api/dashboard/exclusions").then((r) => r.json()),
      ]);
      const rows = [];
      const self = node("div");
      self.className = "exclusion-self";
      self.append(node("span", `Your address right now: ${me.ip}`));
      if (me.excluded) {
        self.append(node("strong", "already excluded"));
      } else {
        const add = node("button", "Exclude it");
        add.type = "button";
        add.addEventListener("click", async () => {
          add.disabled = true;
          try {
            await jsonRequest("/api/dashboard/exclusions", "POST", {rule: me.ip, note: "added from the dashboard"});
            await renderExclusions();
          } catch (error) { self.append(node("span", ` ${error.message}`)); add.disabled = false; }
        });
        self.append(add);
      }
      rows.push(self);
      for (const item of list.exclusions ?? []) {
        const remove = node("button", "Remove");
        remove.type = "button";
        remove.className = "button-danger";
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          try {
            await jsonRequest(`/api/dashboard/exclusions/${encodeURIComponent(item.excluded_address_id)}`, "DELETE");
            await renderExclusions();
          } catch (error) { remove.disabled = false; }
        });
        rows.push(row(item.note ? `${item.rule} · ${item.note}` : item.rule, remove));
      }
      if (!(list.exclusions ?? []).length) rows.push(row("No addresses excluded yet."));
      container.replaceChildren(...rows);
    } catch (error) {
      container.replaceChildren(node("p", `Exclusions could not be loaded: ${error.message}`));
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    initLiveFeed();
    renderExclusions();
    byId("login-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector("button");
      button.disabled = true;
      byId("login-error").textContent = "";
      try {
        await jsonRequest("/api/auth/login", "POST", Object.fromEntries(new FormData(form)));
        location.assign("/dashboard");
      } catch (error) { byId("login-error").textContent = error.message; }
      finally { button.disabled = false; }
    });
  });
  function initLiveFeed() {
    const feed = byId("live-feed");
    if (!feed) return;
    let delay = 3000;
    const row = (event) => {
      const line = node("div");
      line.className = "live-row";
      const time = new Date(event.created_at);
      line.append(
        node("time", Number.isNaN(time.getTime()) ? "" : time.toTimeString().slice(0, 8)),
        node("span", event.path || event.title || event.type || "event"),
      );
      return line;
    };
    const connect = () => {
      const socket = new WebSocket(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/realtime`,
      );
      socket.addEventListener("open", () => { delay = 3000; });
      socket.addEventListener("message", (message) => {
        let event;
        try { event = JSON.parse(message.data); } catch { return; }
        const selected = byId("website-select")?.value;
        if (!event.website_id || (selected && event.website_id !== selected)) return;
        if (feed.classList.contains("empty-state-mini")) {
          feed.classList.remove("empty-state-mini");
          feed.replaceChildren();
        }
        feed.prepend(row(event));
        while (feed.childElementCount > 10) feed.lastElementChild.remove();
      });
      socket.addEventListener("close", () => {
        setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      });
    };
    connect();
  }

  document.addEventListener("datastar-fetch", (event) => {
    const target = byId("request-error");
    if (target && event.detail.type === "error") {
      target.textContent = "Request failed. Check your connection or sign in again.";
    }
  });
})();
