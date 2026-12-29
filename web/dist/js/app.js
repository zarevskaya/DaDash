import { api } from "./api.js";
import { hydrateIcons, iconSVG, resolveAppIconURL, appInitials } from "./icons.js";
import { widgetRenderers } from "./widgets.js";

function escHTML(str = "") {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const state = {
  version: "",
  settings: {},
  catalog: [],
  presets: [],
  tabs: [],
  activeTabId: localStorage.getItem("dashdash_active_tab") || "",
  allBookmarks: [],
  widgets: [],
  integrations: [],
  editMode: false,
  kioskMode: false,
  cleanups: new Map(),
  refreshTimers: new Map(),
  lastPayloads: new Map(),
  infobarClockTimer: null,
  infobarRefreshTimer: null,
  draggedId: null,
  searchQuery: "",
  searchMatches: [],
  searchSelectedIdx: -1,
};

const THEME_CACHE_KEY = "dashdash.ui";
const LEGACY_THEME_CACHE_KEY = "dashdash_theme_cache";
const themeMediaQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
let currentThemePref = "dark";

function resolveThemeMode(theme) {
  if (theme === "light") return "light";
  if (theme === "auto") {
    return themeMediaQuery && themeMediaQuery.matches ? "light" : "dark";
  }
  return "dark";
}

function readThemeCache() {
  try {
    const raw = localStorage.getItem(THEME_CACHE_KEY) || localStorage.getItem(LEGACY_THEME_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function updateThemeColorMeta() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  if (bg) meta.setAttribute("content", bg);
}

function saveThemeCache(partial = {}) {
  try {
    const prev = readThemeCache();
    const next = {
      theme: partial.theme ?? prev.theme ?? currentThemePref ?? "dark",
      theme_preset: partial.theme_preset ?? prev.theme_preset ?? (document.documentElement.getAttribute("data-theme-preset") || "default"),
      accent: partial.accent ?? prev.accent ?? (document.documentElement.getAttribute("data-accent") || "indigo"),
      anti_coil_whine: partial.anti_coil_whine ?? prev.anti_coil_whine ?? (document.documentElement.getAttribute("data-anti-coil-whine") === "on"),
    };
    localStorage.setItem(THEME_CACHE_KEY, JSON.stringify(next));
  } catch {}
}

function applyAntiCoilWhine(enabled) {
  const on = enabled === true || enabled === "true" || enabled === "on";
  if (on) {
    document.documentElement.setAttribute("data-anti-coil-whine", "on");
  } else {
    document.documentElement.removeAttribute("data-anti-coil-whine");
  }
}

function applyCachedTheme() {
  try {
    const cached = readThemeCache();
    if (cached.theme) applyTheme(cached.theme);
    if (cached.theme_preset) applyThemePreset(cached.theme_preset);
    if (cached.accent) applyAccent(cached.accent);
    if (cached.anti_coil_whine !== undefined) applyAntiCoilWhine(cached.anti_coil_whine);
  } catch {}
  updateThemeColorMeta();
}

themeMediaQuery?.addEventListener?.("change", () => {
  if (currentThemePref === "auto") {
    applyTheme("auto");
  }
});

function applyAccent(color) {
  const allowed = ["indigo", "cyan", "emerald", "amber", "rose", "violet"];
  const c = allowed.includes(color) ? color : "indigo";
  if (c === "indigo") {
    document.documentElement.removeAttribute("data-accent");
  } else {
    document.documentElement.setAttribute("data-accent", c);
  }
  updateThemeColorMeta();
}

function applyThemePreset(preset) {
  const allowed = ["default", "oled", "catppuccin", "nord", "tokyo", "dracula", "rose-pine"];
  const p = allowed.includes(preset) ? preset : "default";
  if (p === "default") {
    document.documentElement.removeAttribute("data-theme-preset");
  } else {
    document.documentElement.setAttribute("data-theme-preset", p);
  }
  updateThemeColorMeta();
}

function applyAppearance(settings = {}) {
  applyThemePreset(settings.theme_preset || "default");
  const radius = Number(settings.card_radius);
  if (!Number.isNaN(radius) && settings.card_radius !== undefined && settings.card_radius !== "") {
    document.documentElement.style.setProperty("--radius-lg", `${radius}px`);
  } else {
    document.documentElement.style.removeProperty("--radius-lg");
  }
  const opacity = Number(settings.card_opacity);
  if (!Number.isNaN(opacity) && settings.card_opacity !== undefined && settings.card_opacity !== "" && opacity >= 0 && opacity <= 100) {
    document.documentElement.style.setProperty("--card-opacity", String(opacity / 100));
    document.documentElement.dataset.cardFrameless = opacity === 0 ? "1" : "0";
  } else {
    document.documentElement.style.removeProperty("--card-opacity");
    delete document.documentElement.dataset.cardFrameless;
  }
  const iconBgOp = Number(settings.icon_bg_opacity);
  if (!Number.isNaN(iconBgOp) && settings.icon_bg_opacity !== undefined && settings.icon_bg_opacity !== "" && iconBgOp >= 0 && iconBgOp <= 100) {
    document.documentElement.style.setProperty("--icon-bg-opacity", String(iconBgOp / 100));
  } else {
    document.documentElement.style.setProperty("--icon-bg-opacity", "0.5");
  }
  const appTileOp = Number(settings.app_tile_opacity);
  if (!Number.isNaN(appTileOp) && settings.app_tile_opacity !== undefined && settings.app_tile_opacity !== "" && appTileOp >= 0 && appTileOp <= 100) {
    document.documentElement.style.setProperty("--app-tile-opacity", String(appTileOp / 100));
    document.documentElement.dataset.appFrameless = appTileOp === 0 ? "1" : "0";
  } else {
    document.documentElement.style.removeProperty("--app-tile-opacity");
    delete document.documentElement.dataset.appFrameless;
  }
  let styleEl = document.getElementById("dashdash-custom-css");
  const css = (settings.custom_css || "").trim();
  if (css) {
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "dashdash-custom-css";
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = css;
  } else if (styleEl) {
    styleEl.remove();
  }
  const readonly = settings.readonly_mode === "true";
  document.body.classList.toggle("readonly-mode", readonly);
  applyAntiCoilWhine(settings.anti_coil_whine === "true");
}

function applyBackground(settings = {}) {
  const mode = settings.bg_mode || "orbs";
  const imgUrl = (settings.bg_image_url || "").trim();
  const bgBlur = Number(settings.bg_blur ?? 0);
  const bgDim = Number(settings.bg_dim ?? 45);
  const glassBlur = Number(settings.glass_blur ?? 0);
  const bgEffect = settings.bg_effect || "none";
  const bgSpeed = Math.max(20, Math.min(200, Number(settings.bg_anim_speed ?? 100) || 100));
  const cardHover = settings.card_hover_effect || "lift";

  document.documentElement.style.setProperty("--glass-blur", `${glassBlur}px`);
  document.documentElement.style.setProperty("--bg-blur", `${bgBlur}px`);
  document.documentElement.style.setProperty("--bg-dim", String(bgDim / 100));
  document.documentElement.style.setProperty("--bg-speed", String(100 / bgSpeed));
  document.documentElement.setAttribute("data-card-hover", cardHover);
  if (glassBlur > 0) {
    document.documentElement.setAttribute("data-glass", "on");
  } else {
    document.documentElement.removeAttribute("data-glass");
  }

  const orbs = $("bg-ambient");
  const imgEl = $("bg-image");
  const dimEl = $("bg-dim");
  const fxEl = $("bg-effect");
  if (!orbs || !imgEl || !dimEl) return;

  if (fxEl) {
    if (bgEffect && bgEffect !== "none") {
      fxEl.dataset.bgEffect = bgEffect;
      fxEl.classList.remove("hidden");
    } else {
      delete fxEl.dataset.bgEffect;
      fxEl.classList.add("hidden");
    }
  }

  if (mode === "image" && imgUrl) {
    orbs.classList.add("hidden");
    delete orbs.dataset.bgMode;
    imgEl.style.backgroundImage = `url("${imgUrl.replace(/"/g, '\\"')}")`;
    imgEl.classList.remove("hidden");
    dimEl.classList.remove("hidden");
  } else if (mode === "solid") {
    orbs.classList.add("hidden");
    delete orbs.dataset.bgMode;
    imgEl.classList.add("hidden");
    dimEl.classList.add("hidden");
  } else {
    orbs.dataset.bgMode = mode;
    orbs.classList.remove("hidden");
    imgEl.classList.add("hidden");
    dimEl.classList.add("hidden");
  }
}

async function triggerCategoryHealthCheck(btn, catName, bookmarks = [], onHealth) {
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.classList.add("is-checking");
  try {
    await api.refreshServicesHealth().catch(() => {});
    await new Promise((r) => setTimeout(r, 900));
    const res = await api.servicesHealth().catch(() => null);
    const services = res?.services || {};
    if (typeof onHealth === "function") onHealth(services);
    const monitored = (bookmarks || []).filter((bm) => bm && bm.ping_enabled && bm.url !== "spacer://blank");
    if (monitored.length > 0) {
      let up = 0;
      monitored.forEach((bm) => {
        if (services[bm.id]?.status === "up") up++;
      });
      toast(`${catName || "Catégorie"} : ${up}/${monitored.length} en ligne`);
    } else {
      toast(`Statuts vérifiés — ${catName || "Catégorie"}`);
    }
  } finally {
    btn.classList.remove("is-checking");
    btn.disabled = false;
  }
}

function setKioskMode(on) {
  state.kioskMode = Boolean(on);
  document.body.classList.toggle("kiosk-mode", state.kioskMode);
  $("btn-exit-kiosk")?.classList.toggle("hidden", !state.kioskMode);
  if (state.kioskMode && state.editMode) {
    state.editMode = false;
    $("btn-edit-mode")?.classList.remove("active");
    $("edit-banner")?.classList.add("hidden");
    renderGrid();
  }
}

function isTabsEnabled() {
  return state.settings.tabs_enabled === "true";
}

function getInfobarConfig() {
  const def = {
    show_clock: true,
    show_date: true,
    clock_tz: "Europe/Paris",
    show_weather: true,
    weather_city: "Paris",
    weather_unit: "celsius",
    show_sysinfo: false,
    pinned_widgets: [],
  };
  try {
    const parsed = JSON.parse(state.settings.infobar_config || "");
    if (parsed && typeof parsed === "object") return { ...def, ...parsed };
  } catch {}
  return def;
}

function summarizeWidgetForInfobar(w, payload) {
  const d = payload?.data || {};
  if (payload?.status === "degraded" && !payload?.data) return "Hors ligne";
  switch (w.type) {
    case "jellyfin":
      return d.playing_count > 0
        ? `${d.playing_count} lecture${d.playing_count > 1 ? "s" : ""} · ${d.movies || 0} films`
        : `${d.movies || 0} films · ${d.series || 0} séries`;
    case "immich":
      return `${new Intl.NumberFormat("fr-FR").format(d.photos || 0)} photos · ${d.usage_human || ""}`;
    case "komga":
      return `${d.series_count || 0} séries · ${d.books_count || 0} livres`;
    case "audiobookshelf":
      return d.playing_count > 0
        ? `${d.playing_count} écoute${d.playing_count > 1 ? "s" : ""} · ${d.books_count || 0} livres`
        : `${d.books_count || 0} livres · ${d.podcasts_count || 0} podcasts`;
    case "radarr":
      return d.queue_count > 0
        ? `${d.queue_count} en cours · ${d.movies_count || 0} films`
        : `${d.movies_count || 0} films · ${d.missing_count || 0} manquants`;
    case "sonarr":
      return d.queue_count > 0
        ? `${d.queue_count} en cours · ${d.series_count || 0} séries`
        : `${d.series_count || 0} séries · ${d.episodes_count || 0} ép.`;
    case "seerr":
      return `${d.pending || 0} en attente · ${d.available || 0} dispos`;
    case "downloads":
      return d.paused ? "En pause" : `${d.active_count || 0} actif${(d.active_count || 0) > 1 ? "s" : ""}`;
    case "dns":
      return `${Number(d.blocked_pct || 0).toFixed(1)}% bloqué · ${d.queries || 0} req`;
    case "pbs":
      return `${d.used_human || "0 o"} / ${d.total_human || "0 o"}`;
    case "proxmox":
      return `VMs ${d.vms_running ?? 0}/${d.vms_total ?? 0} · LXC ${d.lxc_running ?? 0}/${d.lxc_total ?? 0}`;
    case "sysinfo":
      return `CPU ${Number(d.cpu_pct || 0).toFixed(0)}% · RAM ${Number(d.mem_pct || 0).toFixed(0)}%`;
    case "customapi":
      return (d.metrics || []).slice(0, 2).map((m) => `${m.label}: ${m.display}`).join(" · ") || "En ligne";
    default:
      return "En ligne";
  }
}

const INFOBAR_CACHE_KEY = "dadash_infobar_cache_v1";

function renderInfobarChipsHTML(cfg, data, pinnedSummaries = []) {
  const chips = [];
  if (cfg.show_weather && data?.weather) {
    const w = data.weather;
    const sym = w.unit_symbol || "°C";
    chips.push(`
      <div class="infobar-chip">
        ${iconSVG(w.icon || "cloud-sun", 15)}
        <strong class="mono">${Math.round(w.temperature ?? 0)}${sym}</strong>
        <span>${w.city || ""}</span>
        <span class="muted">· ${w.condition || ""}</span>
      </div>
    `);
  }
  if (cfg.show_sysinfo && data?.sysinfo) {
    const s = data.sysinfo;
    chips.push(`
      <div class="infobar-chip">
        ${iconSVG("cpu", 14)}
        <span class="mono">CPU ${Number(s.cpu_pct || 0).toFixed(0)}%</span>
        <span class="muted">·</span>
        <span class="mono">RAM ${Number(s.mem_pct || 0).toFixed(0)}%</span>
      </div>
    `);
  }
  pinnedSummaries.forEach(({ iconSlug, title, summary }) => {
    chips.push(`
      <div class="infobar-chip">
        <img src="${resolveAppIconURL(iconSlug)}" alt="" onerror="this.style.display='none'" />
        <strong>${title}</strong>
        <span class="muted">· ${summary}</span>
      </div>
    `);
  });
  return chips.join("");
}

async function renderInfobar() {
  const bar = $("infobar");
  if (!bar) return;

  if (state.infobarClockTimer) { clearInterval(state.infobarClockTimer); state.infobarClockTimer = null; }
  if (state.infobarRefreshTimer) { clearInterval(state.infobarRefreshTimer); state.infobarRefreshTimer = null; }

  if (state.settings.infobar_enabled !== "true") {
    bar.classList.add("hidden");
    return;
  }

  const cfg = getInfobarConfig();
  bar.classList.remove("hidden");

  // 1. Rendu instantané (0 ms) de l'heure, de la date et des derniers chips en cache localStorage
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(INFOBAR_CACHE_KEY) || "null"); } catch {}
  let tz = cached?.data?.tz || cfg.clock_tz || "Europe/Paris";

  const leftParts = [];
  if (cfg.show_clock) leftParts.push(`<span class="infobar-time" id="infobar-clock">--:--</span>`);
  if (cfg.show_clock && cfg.show_date) leftParts.push(`<span class="infobar-sep"></span>`);
  if (cfg.show_date) leftParts.push(`<span class="infobar-date" id="infobar-date"></span>`);

  bar.innerHTML = `
    <div class="infobar-left">${leftParts.join("")}</div>
    <div class="infobar-chips">
      <div id="infobar-chips-inner" style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;">
        ${cached ? renderInfobarChipsHTML(cfg, cached.data, cached.pinned || []) : ""}
      </div>
      <button type="button" class="widget-ctrl-btn" id="btn-infobar-cfg" title="Configurer la barre d'informations">${iconSVG("settings", 14)}</button>
    </div>
  `;

  bar.querySelector("#btn-infobar-cfg")?.addEventListener("click", openSettingsModal);

  let lastTime = "";
  let lastDate = "";
  const tick = () => {
    if (document.hidden) return;
    const now = new Date();
    const cEl = $("infobar-clock");
    const dEl = $("infobar-date");
    try {
      if (cEl) {
        const nextTime = new Intl.DateTimeFormat("fr-FR", {
          timeZone: tz,
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(now);
        if (nextTime !== lastTime) {
          cEl.textContent = nextTime;
          lastTime = nextTime;
        }
      }
      if (dEl) {
        const nextDate = new Intl.DateTimeFormat("fr-FR", {
          timeZone: tz,
          weekday: "long",
          day: "numeric",
          month: "long",
        }).format(now);
        if (nextDate !== lastDate) {
          dEl.textContent = nextDate;
          lastDate = nextDate;
        }
      }
    } catch {
      if (cEl) {
        const fb = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        if (fb !== lastTime) {
          cEl.textContent = fb;
          lastTime = fb;
        }
      }
    }
  };
  tick();
  state.infobarClockTimer = setInterval(tick, 10000);

  // 2. Mise à jour asynchrone des chips en arrière-plan (ne bloque jamais l'heure ni la date)
  const refreshChips = async () => {
    if (document.hidden) return;
    const pinnedIds = Array.isArray(cfg.pinned_widgets) ? cfg.pinned_widgets : [];
    const pinnedWidgets = pinnedIds
      .map((id) => state.widgets.find((w) => w.id === id))
      .filter(Boolean);

    const [dataRes, pinnedRes] = await Promise.all([
      api.infobarData().catch(() => ({ tz: cfg.clock_tz || "Europe/Paris" })),
      Promise.all(
        pinnedWidgets.map((w) => api.widgetData(w.id, false).then((p) => ({ w, p })).catch(() => ({ w, p: { status: "degraded" } })))
      ),
    ]);

    if (dataRes?.tz && dataRes.tz !== tz) {
      tz = dataRes.tz;
      lastTime = "";
      lastDate = "";
      tick();
    }

    const pinnedSummaries = pinnedRes.map(({ w, p }) => ({
      iconSlug: w.config?.icon || w.type,
      title: w.title,
      summary: summarizeWidgetForInfobar(w, p),
    }));

    const inner = $("infobar-chips-inner");
    if (inner) {
      inner.innerHTML = renderInfobarChipsHTML(cfg, dataRes, pinnedSummaries);
    }
    try {
      localStorage.setItem(INFOBAR_CACHE_KEY, JSON.stringify({ data: dataRes, pinned: pinnedSummaries }));
    } catch {}
  };

  refreshChips();
  state.infobarRefreshTimer = setInterval(refreshChips, 60000);
}

function renderTabsBar() {
  const bar = $("tabs-bar");
  if (!bar) return;
  if (!isTabsEnabled() || state.tabs.length === 0) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  if (!state.tabs.some((t) => t.id === state.activeTabId)) {
    state.activeTabId = state.tabs[0].id;
  }

  bar.innerHTML = "";
  let draggedTabId = null;
  state.tabs.forEach((tab, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.tabId = tab.id;
    btn.draggable = true;
    btn.className = `tab-btn${tab.id === state.activeTabId ? " active" : ""}`;
    btn.title = `${tab.name} (Alt+${idx + 1}) — glisser pour réordonner`;
    btn.innerHTML = `
      ${iconSVG(tab.icon || "folder", 14)}
      <span>${escHTML(tab.name)}</span>
    `;
    btn.addEventListener("click", () => {
      if (isSettingsPanelOpen()) closeSettingsPanel(true);
      state.activeTabId = tab.id;
      localStorage.setItem("dashdash_active_tab", tab.id);
      renderTabsBar();
      renderGrid();
      if (state.searchQuery) applyUnifiedSearch(state.searchQuery);
    });
    btn.addEventListener("dragstart", (e) => {
      draggedTabId = tab.id;
      btn.classList.add("tab-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", "tab:" + tab.id);
    });
    btn.addEventListener("dragend", () => {
      draggedTabId = null;
      bar.querySelectorAll(".tab-btn").forEach((el) => el.classList.remove("tab-dragging", "tab-drag-over", "tab-drag-before", "tab-drag-after"));
    });
    btn.addEventListener("dragover", (e) => {
      if (!draggedTabId || draggedTabId === tab.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const r = btn.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      btn.classList.add("tab-drag-over");
      btn.classList.toggle("tab-drag-after", after);
      btn.classList.toggle("tab-drag-before", !after);
    });
    btn.addEventListener("dragleave", () => btn.classList.remove("tab-drag-over", "tab-drag-before", "tab-drag-after"));
    btn.addEventListener("drop", async (e) => {
      if (!draggedTabId || draggedTabId === tab.id) return;
      e.preventDefault();
      const r = btn.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      btn.classList.remove("tab-drag-over", "tab-drag-before", "tab-drag-after");
      const order = state.tabs.map((t) => t.id).filter((id) => id !== draggedTabId);
      const targetIdx = order.indexOf(tab.id);
      if (targetIdx >= 0) order.splice(after ? targetIdx + 1 : targetIdx, 0, draggedTabId);
      else order.push(draggedTabId);
      draggedTabId = null;
      try {
        await api.reorderTabs(order);
        state.tabs = await api.listTabs();
        renderTabsBar();
        toast("Ordre des onglets enregistré");
      } catch (err) {
        toast(err.message);
      }
    });
    bar.appendChild(btn);
  });
}

const SEARCH_ENGINES = {
  duckduckgo: { name: "DuckDuckGo", url: "https://duckduckgo.com/?q={query}" },
  google: { name: "Google", url: "https://www.google.com/search?q={query}" },
  startpage: { name: "Startpage", url: "https://www.startpage.com/do/search?query={query}" },
  searxng: { name: "SearXNG", url: "https://searx.be/search?q={query}" },
  custom: { name: "Personnalisé", url: "" },
};

const DEFAULT_PREFIXES = [
  { prefix: "w", name: "Wikipédia", url: "https://fr.wikipedia.org/w/index.php?search={query}" },
  { prefix: "gh", name: "GitHub", url: "https://github.com/search?q={query}" },
  { prefix: "yt", name: "YouTube", url: "https://www.youtube.com/results?search_query={query}" },
];

function getSearchPrefixes() {
  try {
    const parsed = JSON.parse(state.settings.search_prefixes || "");
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return DEFAULT_PREFIXES;
}

function getDefaultSearchEngine() {
  const key = state.settings.search_engine || "duckduckgo";
  const custom = (state.settings.search_custom_url || "").trim();
  if ((key === "custom" || key === "searxng") && custom) {
    return { name: key === "searxng" ? "SearXNG" : "Web", url: custom };
  }
  return SEARCH_ENGINES[key] || SEARCH_ENGINES.duckduckgo;
}

function detectSearchPrefix(raw) {
  const m = raw.match(/^([a-zA-Z0-9_-]{1,12})\s+(.+)$/);
  if (!m) return null;
  const code = m[1].toLowerCase();
  const term = m[2].trim();
  if (!term) return null;
  const found = getSearchPrefixes().find((p) => (p.prefix || "").toLowerCase() === code && p.url);
  return found ? { ...found, term } : null;
}

function openWebSearch(urlTemplate, query) {
  const encoded = encodeURIComponent(query);
  const target = urlTemplate.includes("{query}")
    ? urlTemplate.replaceAll("{query}", encoded)
    : urlTemplate + encoded;
  window.open(target, "_blank", "noopener,noreferrer");
}

function applyUnifiedSearch(rawInput) {
  state.searchQuery = rawInput;
  const q = rawInput.trim();
  const lower = q.toLowerCase();
  const clearBtn = $("search-clear");
  const kbd = $("search-kbd");
  const hint = $("search-hint");

  clearBtn?.classList.toggle("hidden", !q);
  kbd?.classList.toggle("hidden", Boolean(q));

  // Réinitialiser les états visuels
  document.querySelectorAll(".bm-card").forEach((el) => {
    el.classList.remove("search-hidden", "search-match", "search-selected");
  });
  document.querySelectorAll(".bm-cat-section").forEach((el) => el.classList.remove("search-hidden"));
  document.querySelectorAll(".widget-card").forEach((el) => el.classList.remove("search-hidden"));
  state.searchMatches = [];
  state.searchSelectedIdx = -1;

  if (!q) {
    hint?.classList.add("hidden");
    return;
  }

  // Cas 0 : Palette de commandes rapide (préfixe ">")
  if (q.startsWith(">")) {
    const term = q.slice(1).trim().toLowerCase();
    const cmds = [
      { id: "edit", label: state.editMode ? "Quitter le mode édition" : "Activer le mode édition", keys: "edition edit modifier grille", run: () => $("btn-edit-mode")?.click() },
      { id: "add", label: "Ajouter un widget", keys: "ajouter widget nouveau creer", run: () => openAddWidgetModal() },
      { id: "settings", label: "Ouvrir les paramètres", keys: "parametres config settings reglages theme", run: () => openSettingsModal() },
      { id: "integrations", label: "Gérer les intégrations API", keys: "integrations api cles services", run: () => openIntegrationsModal() },
      { id: "health", label: "Vérifier tous les statuts (ping)", keys: "ping health statuts verifier refresh", run: () => api.refreshServicesHealth().then(() => toast("Vérification des statuts lancée")).catch((e) => toast(e.message)) },
      { id: "kiosk", label: state.kioskMode ? "Quitter le mode Kiosque" : "Activer le mode Kiosque", keys: "kiosque kiosk plein ecran", run: () => setKioskMode(!state.kioskMode) },
      { id: "theme", label: "Basculer thème clair / sombre", keys: "theme clair sombre dark light", run: () => $("btn-theme")?.click() },
      ...state.tabs.map((t, i) => ({
        id: "tab-" + t.id,
        label: `Aller à l'onglet : ${t.name}`,
        keys: `onglet tab ${t.name.toLowerCase()} ${i + 1}`,
        run: () => {
          state.activeTabId = t.id;
          localStorage.setItem("dashdash_active_tab", t.id);
          renderTabsBar();
          renderGrid();
        },
      })),
    ].filter((c) => !term || `${c.label} ${c.keys}`.toLowerCase().includes(term));

    if (hint) {
      hint.innerHTML = `
        <div class="search-hint-bar">
          <span><strong>Palette de commandes</strong> (${cmds.length})</span>
          <span class="mono">Échap fermer</span>
        </div>
        <div class="search-res-list">
          ${cmds.map((c) => `<button type="button" class="search-res-item" data-cmd-id="${c.id}" style="width:100%;text-align:left;background:transparent;"><span>${c.label}</span><span class="search-pill">Action</span></button>`).join("") || `<div class="muted" style="padding:6px 9px;">Aucune commande correspondante.</div>`}
        </div>
      `;
      hint.querySelectorAll("[data-cmd-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cmd = cmds.find((x) => x.id === btn.dataset.cmdId);
          clearUnifiedSearch(true);
          cmd?.run();
        });
      });
      hint.classList.remove("hidden");
    }
    return;
  }

  // Cas 1 : Préfixe rapide détecté (ex: "gh react", "w linux", "yt musique")
  const prefixMatch = detectSearchPrefix(q);
  if (prefixMatch) {
    if (hint) {
      hint.innerHTML = `
        <span><span class="search-pill">${prefixMatch.prefix}</span> Rechercher <strong>${prefixMatch.term.replace(/</g, "&lt;")}</strong> sur <strong>${prefixMatch.name}</strong></span>
        <span class="mono">Entrée ↵</span>
      `;
      hint.classList.remove("hidden");
    }
    return;
  }

  // Cas 2 : Filtrage local instantané des favoris, catégories et widgets
  const matchedCards = [];
  document.querySelectorAll(".bm-cat-section").forEach((sec) => {
    if (sec.closest('.widget-card[data-widget-type="bookmarks"]')) return;
    const catName = sec.dataset.catName || "";
    let secHasMatch = false;
    sec.querySelectorAll(".bm-card").forEach((bm) => {
      const hit =
        (bm.dataset.bmName || "").includes(lower) ||
        (bm.dataset.bmUrl || "").includes(lower) ||
        catName.includes(lower);
      if (hit) {
        bm.classList.add("search-match");
        matchedCards.push(bm);
        secHasMatch = true;
      } else {
        bm.classList.add("search-hidden");
      }
    });
    if (!secHasMatch) sec.classList.add("search-hidden");
  });
  document.querySelectorAll(".wb-free-tile.bm-card, .canvas-grid > .bm-card").forEach((bm) => {
    const hit =
      (bm.dataset.bmName || "").includes(lower) ||
      (bm.dataset.bmUrl || "").includes(lower);
    if (hit) {
      bm.classList.add("search-match");
      matchedCards.push(bm);
    } else {
      bm.classList.add("search-hidden");
    }
  });
  document.querySelectorAll(".widget-card").forEach((card) => {
    const type = card.dataset.widgetType || "";
    const title = (card.dataset.widgetTitle || "").toLowerCase();

    if (type === "bookmarks") {
      let widgetHasMatch = title.includes(lower);
      card.querySelectorAll(".bm-cat-section").forEach((sec) => {
        const catName = sec.dataset.catName || "";
        let catHasMatch = false;
        sec.querySelectorAll(".bm-card").forEach((bm) => {
          const hit =
            (bm.dataset.bmName || "").includes(lower) ||
            (bm.dataset.bmUrl || "").includes(lower) ||
            catName.includes(lower);
          if (hit) {
            bm.classList.add("search-match");
            matchedCards.push(bm);
            catHasMatch = true;
            widgetHasMatch = true;
          } else {
            bm.classList.add("search-hidden");
          }
        });
        if (!catHasMatch) sec.classList.add("search-hidden");
      });
      if (!widgetHasMatch) card.classList.add("search-hidden");
    } else {
      const hit = title.includes(lower) || type.includes(lower);
      if (!hit) card.classList.add("search-hidden");
    }
  });

  state.searchMatches = matchedCards;
  if (matchedCards.length > 0) {
    state.searchSelectedIdx = 0;
    matchedCards[0].classList.add("search-selected");
  }

  // Recherche globale multi-onglets : trouver aussi les favoris dans d'autres onglets
  const otherTabMatches = isTabsEnabled()
    ? state.allBookmarks.filter((b) => {
        if ((b.tab_id || "tab-default") === state.activeTabId) return false;
        return (
          (b.name || "").toLowerCase().includes(lower) ||
          (b.url || "").toLowerCase().includes(lower) ||
          (b.category_name || "").toLowerCase().includes(lower)
        );
      })
    : [];

  if (hint) {
    const engine = getDefaultSearchEngine();
    let headerHTML = "";
    if (matchedCards.length > 0) {
      headerHTML = `
        <div class="search-hint-bar">
          <span><strong>${matchedCards.length}</strong> favori${matchedCards.length > 1 ? "s" : ""} · <span class="mono">↑↓</span> naviguer · <span class="mono">Entrée</span> ouvrir</span>
          <span><span class="mono">Shift+Entrée</span> → ${engine.name}</span>
        </div>
      `;
    } else if (otherTabMatches.length > 0) {
      headerHTML = `
        <div class="search-hint-bar">
          <span><strong>${otherTabMatches.length}</strong> résultat${otherTabMatches.length > 1 ? "s" : ""} dans d'autres onglets</span>
          <span><span class="mono">Entrée</span> → ${engine.name}</span>
        </div>
      `;
    } else {
      headerHTML = `
        <div class="search-hint-bar">
          <span>Aucun résultat local · Rechercher sur <strong>${engine.name}</strong></span>
          <span class="mono">Entrée ↵</span>
        </div>
      `;
    }

    const otherHTML = otherTabMatches.length > 0
      ? `<div class="search-res-list">
          ${otherTabMatches.slice(0, 5).map((b) => `
            <a class="search-res-item" href="${escHTML(b.url)}" target="_blank" rel="noopener noreferrer" data-other-tab="${escHTML(b.tab_id)}">
              <span><strong>${escHTML(b.name)}</strong> <span class="muted">· ${escHTML(b.category_name === "__free__" ? "Libre" : b.category_name)}</span></span>
              <span class="search-pill">${escHTML(b.tab_name)}</span>
            </a>
          `).join("")}
        </div>`
      : "";

    hint.innerHTML = headerHTML + otherHTML;
    hint.classList.remove("hidden");
  }
}

function updateSelectedMatch(delta) {
  const len = state.searchMatches.length;
  if (len === 0) return;
  if (state.searchSelectedIdx >= 0 && state.searchMatches[state.searchSelectedIdx]) {
    state.searchMatches[state.searchSelectedIdx].classList.remove("search-selected");
  }
  // Permet de passer par -1 (désélection -> fallback Web sur Entrée)
  state.searchSelectedIdx = ((state.searchSelectedIdx + delta + (len + 1)) % (len + 1)) - 1;
  if (state.searchSelectedIdx >= 0) {
    const el = state.searchMatches[state.searchSelectedIdx];
    el.classList.add("search-selected");
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function clearUnifiedSearch(blur = false) {
  const input = $("unified-search");
  if (input) {
    input.value = "";
    if (blur) input.blur();
  }
  applyUnifiedSearch("");
}

const $ = (id) => document.getElementById(id);

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  $("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function openModal(title, contentNode, opts = {}) {
  $("modal-title").textContent = title;
  const card = $("modal-backdrop").querySelector(".modal-card");
  if (card) card.classList.toggle("modal-wide", Boolean(opts.wide));
  const body = $("modal-body");
  body.innerHTML = "";
  body.appendChild(contentNode);
  $("modal-backdrop").classList.remove("hidden");
  hydrateIcons(body);
}

function closeModal() {
  $("modal-backdrop").classList.add("hidden");
  $("modal-backdrop").querySelector(".modal-card")?.classList.remove("modal-wide");
}

function isSettingsPanelOpen() {
  const panel = $("settings-panel");
  return Boolean(panel && !panel.classList.contains("hidden"));
}

function closeSettingsPanel(revertPreview = false) {
  const panel = $("settings-panel");
  if (!panel || panel.classList.contains("hidden")) return;
  panel.classList.add("hidden");
  panel.innerHTML = "";
  $("dashboard-grid")?.classList.remove("hidden");
  if (state.editMode) $("edit-banner")?.classList.remove("hidden");
  $("btn-settings")?.classList.remove("active");
  if (revertPreview && state.settings) {
    applyTheme(state.settings.theme || "dark");
    applyAccent(state.settings.accent_color || "indigo");
    applyBackground(state.settings);
    applyAppearance(state.settings);
  }
}

function openSettingsPanel(title, contentNode) {
  const panel = $("settings-panel");
  if (!panel) {
    openModal(title, contentNode, { wide: true });
    return;
  }
  closeModal();
  const versionBadge = state.version ? `<span class="settings-version mono">v${state.version}</span>` : "";
  panel.innerHTML = `
    <div class="glass-card settings-panel-card">
      <div class="settings-panel-header">
        <div class="settings-panel-heading">
          <span class="settings-panel-icon">${iconSVG("settings", 18)}</span>
          <div>
            <div class="settings-panel-title-row">
              <h2 class="settings-panel-title">${title}</h2>
              ${versionBadge}
            </div>
            <p class="settings-panel-sub">Modifiez vos préférences en direct — les changements d'apparence s'appliquent instantanément en aperçu.</p>
          </div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-close-settings-panel">
          ${iconSVG("x", 15)}
          <span>Retour au dashboard</span>
        </button>
      </div>
      <div class="settings-panel-body"></div>
    </div>
  `;
  const body = panel.querySelector(".settings-panel-body");
  body.appendChild(contentNode);
  panel.querySelector("#btn-close-settings-panel")?.addEventListener("click", () => closeSettingsPanel(true));
  $("dashboard-grid")?.classList.add("hidden");
  $("edit-banner")?.classList.add("hidden");
  panel.classList.remove("hidden");
  $("btn-settings")?.classList.add("active");
  hydrateIcons(panel);
}

function applyTheme(theme) {
  const pref = theme === "light" || theme === "auto" ? theme : "dark";
  currentThemePref = pref;
  const resolved = resolveThemeMode(pref);
  document.documentElement.setAttribute("data-theme", resolved);
  document.documentElement.dataset.mode = resolved;
  const slot = $("btn-theme")?.querySelector(".icon-slot");
  if (slot) {
    slot.dataset.icon = resolved === "dark" ? "sun" : "moon";
    slot.innerHTML = iconSVG(slot.dataset.icon, 16);
  }
  updateThemeColorMeta();
}

async function boot() {
  applyCachedTheme();
  hydrateIcons();
  bindGlobalEvents();

  const auth = await api.authStatus();
  state.role = auth.role || "admin";
  state.username = auth.username || "";
  if (auth.auth_enabled && !auth.authenticated) {
    showLogin();
    return;
  }
  $("btn-logout").classList.toggle("hidden", !auth.auth_enabled);
  if (state.role === "viewer") {
    document.body.classList.add("readonly-mode");
  }
  await loadDashboard();
}

function showLogin() {
  $("app-shell").classList.add("hidden");
  $("login-screen").classList.remove("hidden");
  $("login-password").focus();
}

async function loadDashboard() {
  $("login-screen").classList.add("hidden");
  $("app-shell").classList.remove("hidden");

  const [settings, catalog, presets, tabs, widgets, integrations, allBookmarks, health] = await Promise.all([
    api.getSettings(),
    api.getCatalog(),
    api.listPresets(),
    api.listTabs(),
    api.listWidgets(),
    api.listIntegrations(),
    api.listAllBookmarks().catch(() => []),
    api.health().catch(() => ({})),
  ]);

  state.version = health?.version || state.version || "";
  state.settings = settings;
  state.catalog = catalog;
  state.presets = presets;
  state.tabs = tabs;
  state.widgets = widgets;
  state.integrations = integrations;
  state.allBookmarks = allBookmarks;

  if (!state.tabs.some((t) => t.id === state.activeTabId) && state.tabs.length > 0) {
    state.activeTabId = state.tabs[0].id;
  }

  $("app-title").textContent = settings.title || "DaDash";
  $("app-subtitle").textContent = settings.subtitle || "";
  document.title = `${settings.title || "DaDash"} — Homelab`;
  applyTheme(settings.theme || "dark");
  applyAccent(settings.accent_color || "indigo");
  applyBackground(settings);
  applyAppearance(settings);
  saveThemeCache({
    theme: settings.theme || "dark",
    theme_preset: settings.theme_preset || "default",
    accent: settings.accent_color || "indigo",
    anti_coil_whine: settings.anti_coil_whine === "true",
  });

  renderTabsBar();
  renderInfobar();
  renderGrid();
}

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

// Attribue des coordonnées (grid_x, grid_y) propres aux widgets qui n'en ont pas encore
const GRID_ROW_PX = 64;
const GRID_GAP_PX = 12;
const GRID_ROW_UNIT = GRID_ROW_PX + GRID_GAP_PX;
const MAX_ROW_SPAN = 16;

function minColsForWidget(widget) {
  return widget?.type === "clock" || widget?.type === "weather" ? 1 : 2;
}

function ensure2DLayout(widgets) {
  const placed = [];
  widgets.forEach((w) => {
    const spanW = Math.min(12, Math.max(minColsForWidget(w), Number(w.col_span || 4)));
    const spanH = Math.min(MAX_ROW_SPAN, Math.max(1, Number(w.row_span || 3)));
    w.col_span = spanW;
    w.row_span = spanH;

    if (w.grid_x >= 1 && w.grid_y >= 1) {
      w.grid_x = Math.min(13 - spanW, Math.max(1, Number(w.grid_x)));
      w.grid_y = Math.max(1, Number(w.grid_y));
      placed.push({ x: w.grid_x, y: w.grid_y, w: spanW, h: spanH });
      return;
    }

    // Placement auto sans chevauchement de gauche à droite, haut en bas
    let found = false;
    for (let y = 1; y <= 60 && !found; y++) {
      for (let x = 1; x <= 13 - spanW; x++) {
        const cand = { x, y, w: spanW, h: spanH };
        if (!placed.some((p) => rectsOverlap(cand, p))) {
          w.grid_x = x;
          w.grid_y = y;
          placed.push(cand);
          found = true;
          break;
        }
      }
    }
  });
}

// Résout uniquement les collisions causées par un widget déplacé/redimensionné, sans jamais tasser les espaces vides !
function resolveCollisions(widgets, movedWidget) {
  let changed = true;
  let guard = 0;
  while (changed && guard < 40) {
    changed = false;
    guard++;
    const sorted = [...widgets].sort((a, b) => (a.id === movedWidget.id ? -1 : b.id === movedWidget.id ? 1 : a.grid_y - b.grid_y));
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      const ra = { x: a.grid_x, y: a.grid_y, w: a.col_span, h: a.row_span };
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j];
        const rb = { x: b.grid_x, y: b.grid_y, w: b.col_span, h: b.row_span };
        if (rectsOverlap(ra, rb)) {
          b.grid_y = a.grid_y + a.row_span;
          changed = true;
        }
      }
    }
  }
}

const WIDGET_CACHE_KEY = "dadash_widget_cache_v1";

function loadCachedPayloads() {
  try {
    const raw = JSON.parse(localStorage.getItem(WIDGET_CACHE_KEY) || "{}");
    const m = new Map();
    if (raw && typeof raw === "object") {
      Object.entries(raw).forEach(([k, v]) => m.set(k, v));
    }
    return m;
  } catch {
    return new Map();
  }
}

function saveCachedPayloads(map) {
  try {
    const obj = {};
    map.forEach((v, k) => { obj[k] = v; });
    localStorage.setItem(WIDGET_CACHE_KEY, JSON.stringify(obj));
  } catch {}
}

function mountWidgetPayload(widget, body, payload) {
  if (state.cleanups.has(widget.id)) {
    state.cleanups.get(widget.id)();
    state.cleanups.delete(widget.id);
  }
  const renderer = widgetRenderers[widget.type];
  if (!renderer) {
    body.innerHTML = `<p class="muted">Type de widget non pris en charge : ${widget.type}</p>`;
    return;
  }
  const cleanup = renderer(body, widget, payload, {
    editMode: state.editMode,
    refreshWidget,
    openBookmarkModal,
    openCategoryModal,
    openModal,
    toast,
  });
  if (typeof cleanup === "function") {
    state.cleanups.set(widget.id, cleanup);
  }
  if (state.searchQuery) {
    applyUnifiedSearch(state.searchQuery);
  }
  const fitter = state.widgetFitters?.get(widget.id);
  if (fitter) {
    requestAnimationFrame(() => fitter(false));
  }
}

function getBentoSizes() {
  try {
    const parsed = JSON.parse(state.settings.bento_sizes || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function setBentoBookmarkSize(bmId, size) {
  const sizes = { ...getBentoSizes(), [bmId]: size };
  state.settings.bento_sizes = JSON.stringify(sizes);
  try {
    await api.updateSettings({ bento_sizes: state.settings.bento_sizes });
  } catch (err) {
    toast(err.message);
  }
}

function defaultWidgetBentoSize(w) {
  if (w.config?.bento_size && ["S", "M", "L", "XL"].includes(w.config.bento_size)) {
    return w.config.bento_size;
  }
  if (w.type === "clock") return "M";
  if (w.type === "iframe") return "XL";
  return "L";
}

function buildBentoSizeBar(curSize, onSize, onEdit, onDelete) {
  const bar = document.createElement("div");
  bar.className = "bento-edit-bar";
  ["S", "M", "L", "XL"].forEach((sz) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `bento-size-btn${curSize === sz ? " active" : ""}`;
    b.textContent = sz;
    b.title = `Format ${sz}`;
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onSize(sz);
    });
    bar.appendChild(b);
  });
  if (onEdit) {
    const eb = document.createElement("button");
    eb.type = "button";
    eb.className = "bento-mini-btn";
    eb.title = "Modifier";
    eb.innerHTML = iconSVG("edit", 11);
    eb.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); onEdit(); });
    bar.appendChild(eb);
  }
  if (onDelete) {
    const db = document.createElement("button");
    db.type = "button";
    db.className = "bento-mini-btn danger";
    db.title = "Supprimer";
    db.innerHTML = iconSVG("trash", 11);
    db.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); onDelete(); });
    bar.appendChild(db);
  }
  return bar;
}

const CANVAS_COLS = 24; // 2 sous-colonnes = 1 unité logique (pas de 0.5)
const CANVAS_MAX_ROWS = 48;

function formatGridSpan(sub) {
  const u = Number(sub || 0) / 2;
  return Number.isInteger(u) ? String(u) : u.toFixed(1);
}

function formatGridPos(sub) {
  const u = 1 + (Math.max(1, Number(sub || 1)) - 1) * 0.5;
  return Number.isInteger(u) ? String(u) : u.toFixed(1);
}

function getCanvasLayout() {
  try {
    const parsed = JSON.parse(state.settings.canvas_layout || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { __grid_scale: 2 };
    }
    if (parsed.__grid_scale !== 2) {
      const migrated = { __grid_scale: 2 };
      let hasRects = false;
      Object.entries(parsed).forEach(([k, v]) => {
        if ((k.startsWith("w:") || k.startsWith("c:") || k.startsWith("b:")) && v && typeof v === "object") {
          hasRects = true;
          const ox = Math.max(1, Math.round(Number(v.x || 1)));
          const oy = Math.max(1, Math.round(Number(v.y || 1)));
          const ow = Math.max(1, Math.round(Number(v.w || 1)));
          const oh = Math.max(1, Math.round(Number(v.h || 1)));
          migrated[k] = {
            ...v,
            x: (ox - 1) * 2 + 1,
            y: (oy - 1) * 2 + 1,
            w: ow * 2,
            h: oh * 2,
          };
        } else {
          migrated[k] = v;
        }
      });
      if (hasRects) migrated.__migrated = true;
      return migrated;
    }
    return parsed;
  } catch {
    return { __grid_scale: 2 };
  }
}

async function saveCanvasLayout(map) {
  const clean = { ...map, __grid_scale: 2 };
  delete clean.__migrated;
  const raw = JSON.stringify(clean);
  state.settings.canvas_layout = raw;
  try {
    await api.updateSettings({ canvas_layout: raw });
  } catch (err) {
    toast(err.message);
  }
}

function canvasRectsOverlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function findFreeCanvasSlot(placed, w, h, startY = 1, maxCols = CANVAS_COLS) {
  const cols = Math.max(1, maxCols);
  const cw = Math.max(1, Math.min(cols, w));
  const ch = Math.max(1, Math.min(CANVAS_MAX_ROWS, h));
  for (let y = Math.max(1, startY); y < 1000; y++) {
    for (let x = 1; x <= cols + 1 - cw; x++) {
      const candidate = { x, y, w: cw, h: ch };
      if (!placed.some((p) => canvasRectsOverlap(candidate, p))) {
        return candidate;
      }
    }
  }
  return { x: 1, y: 1, w: cw, h: ch };
}

function defaultCanvasSizeForWidget(w) {
  switch (w.type) {
    case "clock": return { w: 4, h: 2 };
    case "weather": return { w: 6, h: 4 };
    case "iframe": return { w: 12, h: 6 };
    case "uptime":
    case "docker":
    case "jellyfin":
    case "komga":
    case "audiobookshelf":
    case "radarr":
    case "sonarr":
    case "seerr":
    case "downloads":
    case "dns":
    case "pbs": return { w: 8, h: 4 };
    default: return { w: 6, h: 4 };
  }
}

function buildCornerResizeHandle() {
  const h = document.createElement("div");
  h.className = "canvas-resize-se";
  h.title = "Glisser pour redimensionner";
  h.innerHTML = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M11 3L3 11M11 7.5L7.5 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  return h;
}

function applyCanvasTileRect(el, rect, maxCols = CANVAS_COLS) {
  const cols = Math.max(1, maxCols);
  const cw = Math.max(1, Math.min(cols, rect.w));
  const cx = Math.max(1, Math.min(cols + 1 - cw, rect.x));
  const ch = Math.max(1, rect.h);
  el.style.setProperty("--cx", String(cx));
  el.style.setProperty("--cy", String(Math.max(1, rect.y)));
  el.style.setProperty("--cw", String(cw));
  el.style.setProperty("--ch", String(ch));
  // Spans mobiles sur grille 4 colonnes : 0.5x0.5 et 1x1 -> 1x1 mobile, 2x1 -> 2x1, etc.
  const mcw = Math.max(1, Math.min(4, Math.ceil(cw / 2)));
  const mch = Math.max(1, Math.min(8, Math.ceil(ch / 2)));
  const wmch = Math.max(2, Math.min(5, mch));
  el.style.setProperty("--mcw", String(mcw));
  el.style.setProperty("--mch", String(mch));
  el.style.setProperty("--wmch", String(wmch));
  el.classList.toggle("tile-half", cw === 1 || ch === 1);
}

function makeCanvasMetricsGetter(containerEl, getCols) {
  return () => {
    const cols = Math.max(1, typeof getCols === "function" ? getCols() : getCols);
    const cs = getComputedStyle(containerEl);
    const gap = parseFloat(cs.columnGap || cs.gap || "8") || 8;
    const rowH = parseFloat(cs.gridAutoRows || "44") || 44;
    const width = containerEl.getBoundingClientRect().width;
    const colW = Math.max(18, (width - gap * (cols - 1)) / cols);
    return { colW, rowH, gap, cols };
  };
}

function getCategoryContentRows(appEntries) {
  if (!appEntries || appEntries.length === 0) return 2;
  return appEntries.reduce(
    (m, ae) => Math.max(m, (ae.rect?.y || 1) + (ae.rect?.h || 1) - 1),
    1
  );
}

function computeCategoryMinHeight(appEntries, outerRowH = 44, outerGap = 8, innerRowH = 42, innerGap = 6, chromePx = 38) {
  const maxRow = getCategoryContentRows(appEntries);
  const rowH = Math.max(28, innerRowH);
  const neededPx = maxRow * rowH + Math.max(0, maxRow - 1) * innerGap + chromePx;
  let h = Math.max(2, maxRow);
  while (h < CANVAS_MAX_ROWS) {
    const totalTileH = h * outerRowH + Math.max(0, h - 1) * outerGap;
    if (totalTileH >= neededPx) break;
    h++;
  }
  return Math.max(2, h);
}

function computeCategoryInnerRowHeight(innerGridEl, catCols, outerRowH = 44, innerGap = 6) {
  if (innerGridEl) {
    const w = innerGridEl.getBoundingClientRect().width;
    if (w > 0) {
      const cols = window.innerWidth <= 720 ? 4 : Math.max(1, catCols);
      const colW = Math.floor((w - innerGap * (cols - 1)) / cols);
      if (colW > 0) return Math.max(28, colW);
    }
  }
  return Math.max(28, outerRowH - 2);
}

function normalizeTileShape(raw) {
  if (raw === "horizontal") return "horizontal";
  if (raw === "vertical" || raw === "stacked") return "vertical";
  return "square";
}

function getEffectiveCategoryDisplay(catId, widget, layout) {
  const ov = layout[`cd:${catId}`];
  const base = widget?.config || {};
  const tileOpacity =
    ov?.tile_opacity !== undefined && ov?.tile_opacity !== null
      ? Number(ov.tile_opacity)
      : null;
  const panelOpacity =
    ov?.panel_opacity !== undefined && ov?.panel_opacity !== null
      ? Number(ov.panel_opacity)
      : null;
  return {
    display_mode: ov?.display_mode || base.display_mode || "icon_name_url",
    card_layout: normalizeTileShape(ov?.card_layout || base.card_layout),
    show_ping: ov?.show_ping !== undefined ? ov.show_ping : base.show_ping !== false,
    hide_title: ov?.hide_title !== undefined ? !!ov.hide_title : !!base.hide_cat_title,
    hide_on_mobile: !!ov?.hide_on_mobile,
    mobile_order: ov?.mobile_order !== undefined && ov?.mobile_order !== null && ov?.mobile_order !== "" ? Number(ov.mobile_order) : null,
    tile_opacity: Number.isFinite(tileOpacity) ? Math.max(0, Math.min(100, tileOpacity)) : null,
    panel_opacity: Number.isFinite(panelOpacity) ? Math.max(0, Math.min(100, panelOpacity)) : null,
    hasOverride: !!ov,
  };
}

function applyCategoryPanelOpacity(catTileEl, disp) {
  if (!catTileEl) return;
  if (disp && disp.panel_opacity !== null && disp.panel_opacity !== undefined) {
    const op = Math.max(0, Math.min(100, Number(disp.panel_opacity)));
    catTileEl.style.setProperty("--card-opacity", String(op / 100));
    catTileEl.classList.toggle("cat-panel-frameless", op === 0);
    catTileEl.classList.toggle("cat-panel-has-frame", op > 0);
  } else {
    catTileEl.style.removeProperty("--card-opacity");
    catTileEl.classList.remove("cat-panel-frameless", "cat-panel-has-frame");
  }
}

function applyAppTileOpacity(tileEl, disp) {
  if (!tileEl) return;
  if (disp && disp.tile_opacity !== null && disp.tile_opacity !== undefined) {
    const op = Math.max(0, Math.min(100, Number(disp.tile_opacity)));
    tileEl.style.setProperty("--app-tile-opacity", String(op / 100));
    tileEl.classList.toggle("bm-frameless", op === 0);
    tileEl.classList.toggle("bm-has-frame", op > 0);
  } else {
    tileEl.style.removeProperty("--app-tile-opacity");
    tileEl.classList.remove("bm-frameless", "bm-has-frame");
  }
}

function openCategoryDisplayModal(cat, widget, layout) {
  const cur = getEffectiveCategoryDisplay(cat ? cat.id : null, widget, layout);
  const globalAppOp = state.settings.app_tile_opacity !== undefined && state.settings.app_tile_opacity !== ""
    ? Number(state.settings.app_tile_opacity)
    : Number(state.settings.card_opacity ?? 90);
  const globalPanelOp = state.settings.card_opacity !== undefined && state.settings.card_opacity !== ""
    ? Number(state.settings.card_opacity)
    : 90;
  const effectiveOp = cur.tile_opacity !== null ? cur.tile_opacity : globalAppOp;
  const effectivePanelOp = cur.panel_opacity !== null ? cur.panel_opacity : globalPanelOp;
  const initTransp = Math.max(0, Math.min(100, Math.round(100 - effectiveOp)));
  const initPanelTransp = Math.max(0, Math.min(100, Math.round(100 - effectivePanelOp)));
  const title = cat ? `Affichage — ${cat.name}` : "Affichage par défaut des applications";
  const form = document.createElement("form");
  form.id = "cat-display-form";
  form.style.cssText = "display:flex;flex-direction:column;gap:14px;";
  form.innerHTML = `
      ${cat ? `
        <div class="field">
          <label>Appliquer ce réglage à</label>
          <select class="select" name="scope">
            <option value="category" selected>Cette catégorie uniquement (${escHTML(cat.name)})</option>
            <option value="global">Toutes les catégories (défaut global)</option>
          </select>
        </div>
      ` : `<input type="hidden" name="scope" value="global" />`}
      <div class="field">
        <label>Affichage des applications</label>
        <select class="select" name="display_mode">
          <option value="icon_name_url" ${cur.display_mode === "icon_name_url" ? "selected" : ""}>Icône + nom + URL</option>
          <option value="icon_name" ${cur.display_mode === "icon_name" ? "selected" : ""}>Icône + nom</option>
          <option value="icon_url" ${cur.display_mode === "icon_url" ? "selected" : ""}>Icône + URL</option>
          <option value="icon_only" ${cur.display_mode === "icon_only" ? "selected" : ""}>Icône seule</option>
        </select>
      </div>
      <div class="field">
        <label>Forme des tuiles</label>
        <div class="tile-shape-picker" role="radiogroup" aria-label="Forme des tuiles">
          <label class="tile-shape-opt${cur.card_layout === "square" ? " active" : ""}">
            <input type="radio" name="card_layout" value="square" ${cur.card_layout === "square" ? "checked" : ""} />
            <span class="tile-shape-preview shape-square" aria-hidden="true">
              <span class="tsp-ico"></span>
              <span class="tsp-line"></span>
            </span>
            <span class="tile-shape-label">Carré</span>
          </label>
          <label class="tile-shape-opt${cur.card_layout === "horizontal" ? " active" : ""}">
            <input type="radio" name="card_layout" value="horizontal" ${cur.card_layout === "horizontal" ? "checked" : ""} />
            <span class="tile-shape-preview shape-horizontal" aria-hidden="true">
              <span class="tsp-ico"></span>
              <span class="tsp-lines"><span class="tsp-line"></span><span class="tsp-line short"></span></span>
            </span>
            <span class="tile-shape-label">Rectangle</span>
          </label>
          <label class="tile-shape-opt${cur.card_layout === "vertical" ? " active" : ""}">
            <input type="radio" name="card_layout" value="vertical" ${cur.card_layout === "vertical" ? "checked" : ""} />
            <span class="tile-shape-preview shape-vertical" aria-hidden="true">
              <span class="tsp-ico"></span>
              <span class="tsp-lines"><span class="tsp-line"></span><span class="tsp-line short"></span></span>
            </span>
            <span class="tile-shape-label">Vertical</span>
          </label>
        </div>
      </div>
      <div class="field">
        <div class="range-head">
          <label>Transparence du panneau de catégorie</label>
          <span class="range-val" id="lbl-cat-panel-transp">${initPanelTransp}%${cur.panel_opacity === null ? " (global)" : ""}</span>
        </div>
        <input class="range-slider" type="range" name="panel_transparency" min="0" max="100" value="${initPanelTransp}" data-touched="${cur.panel_opacity !== null ? "1" : "0"}" />
        <div class="range-scale"><span>Opaque</span><span>Sans cadre (transparent)</span></div>
      </div>
      <div class="field">
        <div class="range-head">
          <label>Transparence des tuiles d'applications</label>
          <span class="range-val" id="lbl-cat-tile-transp">${initTransp}%${cur.tile_opacity === null ? " (global)" : ""}</span>
        </div>
        <input class="range-slider" type="range" name="tile_transparency" min="0" max="100" value="${initTransp}" data-touched="${cur.tile_opacity !== null ? "1" : "0"}" />
        <div class="range-scale"><span>Opaque</span><span>Sans cadre (transparent)</span></div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" name="show_ping" ${cur.show_ping ? "checked" : ""} />
        <span>Afficher la pastille de statut (ping)</span>
      </label>
      <label class="checkbox-row">
        <input type="checkbox" name="hide_title" ${cur.hide_title ? "checked" : ""} />
        <span>Masquer le titre (onglet) de la catégorie</span>
      </label>
      ${cat ? `
        <div class="form-row" style="align-items:center;">
          <label class="checkbox-row" style="flex:1;">
            <input type="checkbox" name="hide_on_mobile" ${cur.hide_on_mobile ? "checked" : ""} />
            <span>Masquer sur mobile</span>
          </label>
          <div class="field" style="width:130px;">
            <label>Ordre mobile</label>
            <input class="input" type="number" name="mobile_order" value="${cur.mobile_order !== null ? cur.mobile_order : ""}" placeholder="Auto" />
          </div>
        </div>
      ` : ""}
      <div class="modal-actions" style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
        ${cat && cur.hasOverride ? `<button type="button" class="btn btn-ghost btn-sm" id="cat-display-reset" style="margin-right:auto;">Revenir au défaut global</button>` : ""}
        <button type="button" class="btn btn-ghost" id="cat-display-cancel">Annuler</button>
        <button type="submit" class="btn btn-primary">Enregistrer</button>
      </div>
  `;
  form.querySelectorAll('.tile-shape-opt input[type="radio"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      form.querySelectorAll(".tile-shape-opt").forEach((el) => {
        el.classList.toggle("active", el.contains(radio));
      });
    });
  });
  const panelSlider = form.querySelector('[name="panel_transparency"]');
  const panelLbl = form.querySelector("#lbl-cat-panel-transp");
  panelSlider?.addEventListener("input", () => {
    panelSlider.dataset.touched = "1";
    if (panelLbl) panelLbl.textContent = `${panelSlider.value}%`;
  });
  const transpSlider = form.querySelector('[name="tile_transparency"]');
  const transpLbl = form.querySelector("#lbl-cat-tile-transp");
  transpSlider?.addEventListener("input", () => {
    transpSlider.dataset.touched = "1";
    if (transpLbl) transpLbl.textContent = `${transpSlider.value}%`;
  });
  form.querySelector("#cat-display-cancel")?.addEventListener("click", closeModal);
  form.querySelector("#cat-display-reset")?.addEventListener("click", async () => {
    delete layout[`cd:${cat.id}`];
    await saveCanvasLayout(layout);
    closeModal();
    toast("Réglage de la catégorie réinitialisé");
    renderGrid();
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const scope = fd.get("scope");
    const display_mode = fd.get("display_mode") || "icon_name_url";
    const card_layout = normalizeTileShape(fd.get("card_layout"));
    const show_ping = form.querySelector('[name="show_ping"]').checked;
    const hide_title = form.querySelector('[name="hide_title"]')?.checked || false;
    const panelTouched = panelSlider?.dataset.touched === "1";
    const panel_opacity = panelTouched ? Math.max(0, Math.min(100, 100 - Number(panelSlider.value))) : null;
    const tileTouched = transpSlider?.dataset.touched === "1";
    const tile_opacity = tileTouched ? Math.max(0, Math.min(100, 100 - Number(transpSlider.value))) : null;
    try {
      if (scope === "category" && cat) {
        const hide_on_mobile = form.querySelector('[name="hide_on_mobile"]')?.checked || false;
        const rawMobOrder = (fd.get("mobile_order") || "").trim();
        const entry = { display_mode, card_layout, show_ping, hide_title, hide_on_mobile };
        if (rawMobOrder !== "" && Number.isFinite(Number(rawMobOrder))) entry.mobile_order = Number(rawMobOrder);
        if (panel_opacity !== null) entry.panel_opacity = panel_opacity;
        if (tile_opacity !== null) entry.tile_opacity = tile_opacity;
        layout[`cd:${cat.id}`] = entry;
        await saveCanvasLayout(layout);
      } else if (widget) {
        const nextCfg = { ...(widget.config || {}), display_mode, card_layout, show_ping, hide_cat_title: hide_title };
        delete nextCfg.tile_opacity;
        await api.updateWidget(widget.id, {
          tab_id: widget.tab_id || "tab-default",
          title: widget.title,
          col_span: widget.col_span || 12,
          row_span: widget.row_span || 1,
          integration_id: widget.integration_id || null,
          config: nextCfg,
        });
        widget.config = nextCfg;
        const globalPatch = {};
        if (panel_opacity !== null) globalPatch.card_opacity = panel_opacity;
        if (tile_opacity !== null) globalPatch.app_tile_opacity = tile_opacity;
        if (Object.keys(globalPatch).length > 0) {
          const updated = await api.updateSettings(globalPatch);
          state.settings = updated;
          applyAppearance(updated);
        }
      }
      closeModal();
      toast("Affichage mis à jour");
      renderGrid();
    } catch (err) {
      toast(err.message);
    }
  });
  openModal(title, form);
}

function collidesWithAny(candidate, items, selfKey) {
  return items.some((other) => other.key !== selfKey && other.rect && canvasRectsOverlap(candidate, other.rect));
}

function pushDownOverlappingOuterItems(sourceKey, sourceRect, outerItems, layout) {
  let changed = false;
  const queue = [{ key: sourceKey, rect: sourceRect }];
  const seen = new Set([sourceKey]);
  while (queue.length > 0) {
    const cur = queue.shift();
    outerItems.forEach((other) => {
      if (other.key === cur.key || !other.rect || seen.has(other.key)) return;
      if (canvasRectsOverlap(cur.rect, other.rect)) {
        const nextY = cur.rect.y + cur.rect.h;
        other.rect = { ...other.rect, y: nextY };
        if (other.el) applyCanvasTileRect(other.el, other.rect, CANVAS_COLS);
        layout[other.key] = other.rect;
        seen.add(other.key);
        queue.push(other);
        changed = true;
      }
    });
  }
  return changed;
}

function computePushedLayout(sourceKey, sourceRect, snapshot) {
  const result = new Map();
  snapshot.forEach(({ item, rect }) => {
    result.set(item.key, { ...rect });
  });
  result.set(sourceKey, { ...sourceRect });

  const queue = [{ key: sourceKey, rect: { ...sourceRect } }];
  let guard = 0;
  while (queue.length > 0 && guard < 200) {
    guard++;
    const cur = queue.shift();
    const overlapping = snapshot
      .filter(({ item }) => item.key !== cur.key)
      .map(({ item }) => ({ item, rect: result.get(item.key) }))
      .filter(({ rect }) => rect && canvasRectsOverlap(cur.rect, rect))
      .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

    overlapping.forEach(({ item, rect }) => {
      const nextY = cur.rect.y + cur.rect.h;
      if (nextY > rect.y) {
        const nextRect = { ...rect, y: nextY };
        result.set(item.key, nextRect);
        queue.push({ key: item.key, rect: nextRect });
      }
    });
  }
  return result;
}

const COLLAPSED_CATS_KEY = "dadash_collapsed_cats_v1";

function getCollapsedCategories() {
  try {
    const arr = JSON.parse(localStorage.getItem(COLLAPSED_CATS_KEY) || "[]");
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveCollapsedCategories(set) {
  try {
    localStorage.setItem(COLLAPSED_CATS_KEY, JSON.stringify(Array.from(set)));
  } catch {}
}

function createEdgeAutoScroller(onTick, getMaxScrollY = null, opts = {}) {
  const {
    margin = 68,
    maxDownSpeed = 14,
    allowUp = true,
    pauseOnUpMove = false,
  } = opts;
  let rafId = 0;
  let lastY = null;
  let prevY = null;
  let pausedDown = false;
  const step = () => {
    if (lastY === null) {
      rafId = 0;
      return;
    }
    let delta = 0;
    if (!pausedDown && lastY > window.innerHeight - margin) {
      const maxScroll = typeof getMaxScrollY === "function" ? getMaxScrollY() : Infinity;
      if (window.scrollY < maxScroll) {
        delta = Math.min(maxDownSpeed, Math.ceil((lastY - (window.innerHeight - margin)) / 8) + 2);
        if (window.scrollY + delta > maxScroll) {
          delta = Math.max(0, maxScroll - window.scrollY);
        }
      }
    } else if (allowUp && lastY < margin && window.scrollY > 0) {
      delta = -Math.min(8, Math.ceil((margin - lastY) / 8) + 2);
    }
    if (delta !== 0) {
      window.scrollBy(0, delta);
      if (onTick) onTick();
    }
    rafId = requestAnimationFrame(step);
  };
  return {
    update(clientY) {
      if (pauseOnUpMove && prevY !== null) {
        if (clientY < prevY - 1) {
          pausedDown = true;
        } else if (clientY > prevY + 1) {
          pausedDown = false;
        }
      }
      prevY = clientY;
      lastY = clientY;
      if (!rafId) rafId = requestAnimationFrame(step);
    },
    stop() {
      lastY = null;
      prevY = null;
      pausedDown = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}

function attachFreeformInteractions(containerEl, tile, it, getMetrics, onSave, onLiveResize, opts = {}) {
  if (!state.editMode) return;
  const { getMinHeight, minWidth, getSiblings, edgeHandles, appDrag } = opts;

  const snapshotSiblings = () => {
    if (!getSiblings) return [];
    return getSiblings()
      .filter((s) => s && s.key !== it.key && s.rect)
      .map((s) => ({ item: s, rect: { ...s.rect } }));
  };

  const applyPushedPreview = (sourceRect, snap, cols) => {
    const pushed = computePushedLayout(it.key, sourceRect, snap);
    snap.forEach(({ item }) => {
      const r = pushed.get(item.key);
      if (r && item.el) applyCanvasTileRect(item.el, r, cols);
    });
    return pushed;
  };

  const restoreSnapshot = (snap, cols) => {
    snap.forEach(({ item, rect }) => {
      if (item.el) applyCanvasTileRect(item.el, rect, cols);
    });
  };

  const commitPushed = (pushed, snap, cols) => {
    const changed = [];
    snap.forEach(({ item, rect }) => {
      const next = pushed?.get(item.key);
      if (!next) return;
      if (next.x !== rect.x || next.y !== rect.y || next.w !== rect.w || next.h !== rect.h) {
        item.rect = { ...item.rect, ...next };
        if (item.el) applyCanvasTileRect(item.el, item.rect, cols);
        changed.push(item);
      }
    });
    return changed;
  };

  // 1. Move libre par glisser-déposer (pousse les autres tuiles + apps libres / inter-catégories)
  tile.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("button, a, input, select, textarea, .canvas-resize-se, .canvas-resize-e, .canvas-resize-s")) return;
    e.preventDefault();
    e.stopPropagation();

    const { colW, rowH, gap, cols } = getMetrics();
    const stepX = colW + gap;
    const stepY = rowH + gap;
    const startX = e.clientX;
    const startY = e.clientY;
    const startScrollY = window.scrollY;
    const startRect = tile.getBoundingClientRect();
    const cw = Math.max(1, Math.min(cols, it.rect.w));
    const orig = { ...it.rect, x: Math.max(1, Math.min(cols + 1 - cw, it.rect.x)), w: cw };
    const snap = snapshotSiblings();
    const maxExistingRow = snap.reduce(
      (m, s) => Math.max(m, (s.rect?.y || 1) + (s.rect?.h || 1) - 1),
      Math.max(1, orig.y + orig.h - 1)
    );
    const maxDragY = maxExistingRow + 4;
    const maxScrollYAtStart = Math.max(0, document.documentElement.scrollHeight - window.innerHeight) + Math.round(stepY * 3);
    const prevContainerMinH = containerEl.style.minHeight;
    let target = { ...orig };
    let lastPushed = null;
    let pushTimer = 0;
    let moved = false;
    let dragClone = null;
    let hoveredCatGrid = null;
    let hoveringOuter = false;
    let outerTarget = null;
    let lastClientX = startX;
    let lastClientY = startY;

    const snapWithHysteresis = (rawFloat, currentVal, minVal, maxVal, deadzone = 0.32) => {
      const clamped = Math.max(minVal, Math.min(maxVal, rawFloat));
      const candidate = Math.round(clamped);
      if (candidate === currentVal) return currentVal;
      if (candidate > currentVal && clamped < currentVal + 0.5 + deadzone) return currentVal;
      if (candidate < currentVal && clamped > currentVal - 0.5 - deadzone) return currentVal;
      return candidate;
    };

    const ghost = document.createElement("div");
    ghost.className = "canvas-drop-ghost";
    applyCanvasTileRect(ghost, target, cols);
    ghost.textContent = `Col ${formatGridPos(target.x)} · Lig ${formatGridPos(target.y)} (${formatGridSpan(target.w)}×${formatGridSpan(target.h)})`;

    const outerGhost = document.createElement("div");
    outerGhost.className = "canvas-drop-ghost";

    const clearHoverTargets = () => {
      if (hoveredCatGrid) {
        hoveredCatGrid.closest(".canvas-cat-panel")?.classList.remove("canvas-cat-drop-target");
        hoveredCatGrid = null;
      }
      if (hoveringOuter && appDrag?.outerCanvas) {
        appDrag.outerCanvas.classList.remove("canvas-outer-drop-target");
        outerGhost.remove();
        hoveringOuter = false;
      }
    };

    const updateMove = () => {
      const dx = lastClientX - startX;
      const dy = (lastClientY + window.scrollY) - (startY + startScrollY);
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) {
        moved = true;
        // Figer la hauteur minimale du conteneur pendant le drag pour éviter toute boucle scrollY <-> hauteur de grille
        const curH = containerEl.getBoundingClientRect().height;
        if (curH > 0) containerEl.style.minHeight = `${Math.ceil(curH)}px`;
        if (appDrag) {
          dragClone = tile.cloneNode(true);
          dragClone.classList.add("canvas-drag-clone");
          dragClone.style.left = `${startRect.left}px`;
          dragClone.style.top = `${startRect.top}px`;
          dragClone.style.width = `${startRect.width}px`;
          dragClone.style.height = `${startRect.height}px`;
          document.body.appendChild(dragClone);
          tile.classList.add("canvas-drag-origin");
        } else {
          tile.classList.add("canvas-dragging");
        }
        containerEl.appendChild(ghost);
      }

      if (dragClone) {
        dragClone.style.transform = `translate3d(${lastClientX - startX}px, ${lastClientY - startY}px, 0)`;
      } else {
        tile.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      }

      if (appDrag) {
        const catPanels = Array.from(document.querySelectorAll(".canvas-cat-panel"));
        let hitCatGrid = null;
        for (const panel of catPanels) {
          const r = panel.getBoundingClientRect();
          if (lastClientX >= r.left && lastClientX <= r.right && lastClientY >= r.top && lastClientY <= r.bottom) {
            hitCatGrid = panel.querySelector(".canvas-cat-grid");
            break;
          }
        }
        if (hitCatGrid && hitCatGrid !== containerEl) {
          if (hoveredCatGrid !== hitCatGrid) {
            clearHoverTargets();
            restoreSnapshot(snap, cols);
            lastPushed = null;
            hoveredCatGrid = hitCatGrid;
            hitCatGrid.closest(".canvas-cat-panel")?.classList.add("canvas-cat-drop-target");
          }
          ghost.style.display = "none";
          return;
        }
        const oRect = appDrag.outerCanvas ? appDrag.outerCanvas.getBoundingClientRect() : null;
        const inOuter = oRect && lastClientX >= oRect.left && lastClientX <= oRect.right && lastClientY >= oRect.top && lastClientY <= oRect.bottom + 260;
        if (!hitCatGrid && inOuter && appDrag.outerCanvas !== containerEl) {
          if (!hoveringOuter) {
            clearHoverTargets();
            restoreSnapshot(snap, cols);
            lastPushed = null;
            hoveringOuter = true;
            appDrag.outerCanvas.classList.add("canvas-outer-drop-target");
            appDrag.outerCanvas.appendChild(outerGhost);
          }
          const om = appDrag.getOuterMetrics();
          const outerItemsList = appDrag.getOuterItems ? appDrag.getOuterItems() : [];
          const outerMaxRow = outerItemsList.reduce(
            (m, o) => Math.max(m, (o.rect?.y || 1) + (o.rect?.h || 1) - 1),
            1
          );
          const ow = Math.max(1, Math.min(CANVAS_COLS, orig.w));
          const ox = Math.max(1, Math.min(CANVAS_COLS + 1 - ow, Math.floor((lastClientX - oRect.left) / (om.colW + om.gap)) + 1));
          const oy = Math.max(1, Math.min(outerMaxRow + 8, Math.floor((lastClientY - oRect.top) / (om.rowH + om.gap)) + 1));
          outerTarget = { x: ox, y: oy, w: ow, h: orig.h };
          applyCanvasTileRect(outerGhost, outerTarget, CANVAS_COLS);
          outerGhost.classList.remove("canvas-drop-invalid");
          outerGhost.textContent = `Libre · Col ${formatGridPos(ox)} · Lig ${formatGridPos(oy)}`;
          ghost.style.display = "none";
          return;
        }
        clearHoverTargets();
        ghost.style.display = "";
      }

      const nx = snapWithHysteresis(orig.x + dx / stepX, target.x, 1, cols + 1 - orig.w, 0.32);
      const ny = snapWithHysteresis(orig.y + dy / stepY, target.y, 1, maxDragY, 0.32);
      if (nx !== target.x || ny !== target.y) {
        target = { x: nx, y: ny, w: orig.w, h: orig.h };
        applyCanvasTileRect(ghost, target, cols);
        ghost.classList.remove("canvas-drop-invalid");
        ghost.textContent = `Col ${formatGridPos(target.x)} · Lig ${formatGridPos(target.y)} (${formatGridSpan(target.w)}×${formatGridSpan(target.h)})`;
        if (pushTimer) clearTimeout(pushTimer);
        pushTimer = setTimeout(() => {
          lastPushed = applyPushedPreview(target, snap, cols);
        }, 45);
      }
    };

    const scroller = createEdgeAutoScroller(() => { if (moved) updateMove(); }, () => maxScrollYAtStart);
    const onMove = (ev) => {
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      scroller.update(ev.clientY);
      updateMove();
    };

    const onUp = (ev) => {
      if (pushTimer) {
        clearTimeout(pushTimer);
        pushTimer = 0;
      }
      scroller.stop();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      const destCatGrid = appDrag && moved ? hoveredCatGrid : null;
      const droppedOnOuter = appDrag && moved && hoveringOuter && outerTarget;
      clearHoverTargets();

      if (dragClone) {
        dragClone.remove();
        dragClone = null;
      }
      tile.classList.remove("canvas-drag-origin", "canvas-dragging");
      tile.style.transform = "";
      containerEl.style.minHeight = prevContainerMinH;
      ghost.remove();

      if (destCatGrid) {
        restoreSnapshot(snap, cols);
        const destCatId = destCatGrid.dataset.catId;
        const destCols = Math.max(1, Number(destCatGrid.style.getPropertyValue("--cat-cols")) || 6);
        const destRect = destCatGrid.getBoundingClientRect();
        const dGap = parseFloat(getComputedStyle(destCatGrid).columnGap || "8") || 8;
        const dRowH = parseFloat(getComputedStyle(destCatGrid).gridAutoRows || "64") || 64;
        const dColW = Math.max(24, (destRect.width - dGap * (destCols - 1)) / destCols);
        const dw = Math.max(1, Math.min(destCols, orig.w));
        const dx = Math.max(1, Math.min(destCols + 1 - dw, Math.floor((ev.clientX - destRect.left) / (dColW + dGap)) + 1));
        const dy = Math.max(1, Math.floor((ev.clientY - destRect.top) / (dRowH + dGap)) + 1);
        appDrag.onDropInCategory({ destCatId, rect: { x: dx, y: dy, w: dw, h: orig.h } });
        return;
      }

      if (droppedOnOuter) {
        restoreSnapshot(snap, cols);
        appDrag.onDropOnOuter({ rect: outerTarget });
        return;
      }

      if (moved && (target.x !== orig.x || target.y !== orig.y)) {
        const pushed = lastPushed || applyPushedPreview(target, snap, cols);
        const changedSiblings = commitPushed(pushed, snap, cols);
        it.rect = { ...it.rect, ...target };
        applyCanvasTileRect(tile, it.rect, cols);
        onSave(it.rect, changedSiblings);
      } else {
        restoreSnapshot(snap, cols);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });

  // 2. Redimensionnement (coin bas-droit + bords droit/bas sur catégories & widgets)
  const bindResize = (el, axisX, axisY) => {
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch {}

      const { colW, rowH, gap, cols } = getMetrics();
      const stepX = colW + gap;
      const stepY = rowH + gap;
      const startX = e.clientX;
      const startY = e.clientY;
      const startScrollY = window.scrollY;
      const tileRect0 = tile.getBoundingClientRect();
      const tileLeftInPage = tileRect0.left + window.scrollX;
      const tileTopInPage = tileRect0.top + startScrollY;
      const grabOffsetX = (startX + window.scrollX) - (tileRect0.right + window.scrollX);
      const grabOffsetY = (startY + startScrollY) - (tileRect0.bottom + startScrollY);
      const cw = Math.max(1, Math.min(cols, it.rect.w));
      const orig = { ...it.rect, x: Math.max(1, Math.min(cols + 1 - cw, it.rect.x)), w: cw };
      const minW = Math.max(1, Math.min(cols, Number(minWidth || 1)));
      const minH = getMinHeight ? Math.max(1, getMinHeight()) : 1;
      const snap = snapshotSiblings();
      let target = { ...orig };
      let lastPushed = null;
      let lastClientX = startX;
      let lastClientY = startY;
      const prevMinH = containerEl.style.minHeight;
      let peakContainerH = 0;
      const lockContainerPeakHeight = () => {
        if (!axisY) return;
        const h = Math.ceil(containerEl.getBoundingClientRect().height);
        if (h > peakContainerH) {
          peakContainerH = h;
          containerEl.style.minHeight = `${peakContainerH}px`;
        }
      };
      lockContainerPeakHeight();

      tile.classList.add("canvas-resizing");
      tile.classList.remove("cat-fit-content");
      const badge = document.createElement("div");
      badge.className = "canvas-resize-badge";
      badge.textContent = `${formatGridSpan(target.w)}×${formatGridSpan(target.h)}`;
      tile.appendChild(badge);

      const snapResize = (rawFloat, currentVal, minVal, maxVal, deadzone = 0.22) => {
        const clamped = Math.max(minVal, Math.min(maxVal, rawFloat));
        const cand = Math.round(clamped);
        if (cand === currentVal) return currentVal;
        if (cand > currentVal && clamped < currentVal + 0.5 + deadzone) return currentVal;
        if (cand < currentVal && clamped > currentVal - 0.5 - deadzone) return currentVal;
        return cand;
      };

      const updateResize = () => {
        let nw = orig.w;
        let nx = orig.x;
        let nh = orig.h;
        if (axisX) {
          const desiredPxW = (lastClientX + window.scrollX - grabOffsetX) - tileLeftInPage;
          const rawW = (desiredPxW + gap) / stepX;
          nw = snapResize(rawW, target.w, minW, cols, 0.2);
          nx = Math.max(1, Math.min(orig.x, cols + 1 - nw));
        }
        if (axisY) {
          const desiredPxH = (lastClientY + window.scrollY - grabOffsetY) - tileTopInPage;
          const rawH = (desiredPxH + gap) / stepY;
          nh = snapResize(rawH, target.h, minH, CANVAS_MAX_ROWS, 0.22);
        }
        if (nx !== target.x || nw !== target.w || nh !== target.h) {
          target = { x: nx, y: orig.y, w: nw, h: nh };
          applyCanvasTileRect(tile, target, cols);
          badge.textContent = `${formatGridSpan(target.w)}×${formatGridSpan(target.h)}`;
          lastPushed = applyPushedPreview(target, snap, cols);
          if (onLiveResize) onLiveResize(target);
          lockContainerPeakHeight();
        }
      };

      const maxResizeScrollY = () => {
        const tileBottomInPage = tileTopInPage + target.h * stepY - gap;
        return Math.max(startScrollY, Math.ceil(tileBottomInPage - window.innerHeight + stepY * 1.5 + 48));
      };
      const scroller = axisY
        ? createEdgeAutoScroller(() => updateResize(), maxResizeScrollY, {
            margin: 40,
            maxDownSpeed: 5,
            allowUp: false,
            pauseOnUpMove: true,
          })
        : { update() {}, stop() {} };
      const onMove = (ev) => {
        lastClientX = ev.clientX;
        lastClientY = ev.clientY;
        scroller.update(ev.clientY);
        updateResize();
      };

      const onUp = (ev) => {
        try { if (ev?.pointerId !== undefined) el.releasePointerCapture(ev.pointerId); } catch {}
        scroller.stop();
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (axisY) {
          containerEl.style.minHeight = prevMinH;
        }
        tile.classList.remove("canvas-resizing", "canvas-resize-blocked");
        badge.remove();
        if (target.x !== orig.x || target.w !== orig.w || target.h !== orig.h) {
          const pushed = lastPushed || applyPushedPreview(target, snap, cols);
          const changedSiblings = commitPushed(pushed, snap, cols);
          it.rect = { ...it.rect, ...target };
          applyCanvasTileRect(tile, it.rect, cols);
          if (onLiveResize) onLiveResize(it.rect);
          onSave(it.rect, changedSiblings);
        } else {
          restoreSnapshot(snap, cols);
          if (onLiveResize) onLiveResize(orig);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    tile.appendChild(el);
  };

  bindResize(buildCornerResizeHandle(), true, true);
  if (edgeHandles) {
    const rightEdge = document.createElement("div");
    rightEdge.className = "canvas-resize-e";
    rightEdge.title = "Glisser pour ajuster la largeur";
    bindResize(rightEdge, true, false);

    const bottomEdge = document.createElement("div");
    bottomEdge.className = "canvas-resize-s";
    bottomEdge.title = "Glisser pour ajuster la hauteur";
    bindResize(bottomEdge, false, true);
  }
}

const BENTO_SPANS = [3, 4, 6, 8, 12];
const BENTO_FREE_APP_SPANS = [1, 2, 3, 4];
const BENTO_SIZE_OPTIONS = [
  [3, "1/4"],
  [4, "1/3"],
  [6, "1/2"],
  [8, "2/3"],
  [12, "Large"],
];

function snapBentoSpan(raw, allowed = BENTO_SPANS) {
  const n = Number(raw || 0);
  if (!Number.isFinite(n) || n <= 0) return 6;
  let best = allowed[0];
  let bestDiff = Math.abs(n - best);
  for (const s of allowed) {
    const d = Math.abs(n - s);
    if (d < bestDiff) {
      best = s;
      bestDiff = d;
    }
  }
  return best;
}

function normalizeBentoWidgetSpan(w) {
  const s = Number(w.col_span || 0);
  if (s > 0) return snapBentoSpan(s);
  if (["clock", "weather", "dns", "proxmox", "pbs", "uptime"].includes(w.type)) return 4;
  if (w.type === "docker") return 12;
  return 6;
}

function renderUnifiedBentoBoard(grid, bmWidgets, otherWidgets, bmPayloads) {
  grid.classList.remove("editing-grid");
  state.widgetFitters = new Map();

  const layout = getCanvasLayout();
  const tabKey = isTabsEnabled() ? (state.activeTabId || "tab-default") : "__all__";
  const bentoOrderMap = (layout.__bento_order && typeof layout.__bento_order === "object") ? { ...layout.__bento_order } : {};
  const bentoSpanMap = (layout.__bento_span && typeof layout.__bento_span === "object") ? { ...layout.__bento_span } : {};

  const persistBentoMeta = async (nextOrderKeys = null, nextSpanPatch = null) => {
    const nextLayout = { ...layout };
    if (nextOrderKeys) {
      bentoOrderMap[tabKey] = nextOrderKeys;
      nextLayout.__bento_order = bentoOrderMap;
    }
    if (nextSpanPatch) {
      Object.assign(bentoSpanMap, nextSpanPatch);
      nextLayout.__bento_span = bentoSpanMap;
    }
    Object.assign(layout, nextLayout);
    await saveCanvasLayout(layout);
  };

  const ensureBookmarksWidget = async () => {
    let targetBM = bmWidgets[0];
    if (!targetBM) {
      const created = await api.createWidget({
        tab_id: isTabsEnabled() ? state.activeTabId : (state.tabs[0]?.id || "tab-default"),
        type: "bookmarks",
        title: "Applications",
        col_span: 12,
      });
      state.widgets = await api.listWidgets();
      targetBM = state.widgets.find((x) => x.id === created.id) || state.widgets.find((x) => x.type === "bookmarks");
    }
    return targetBM;
  };

  // Collecter toutes les catégories, icônes libres et widgets de l'onglet
  const allTabCategories = [];
  bmPayloads.forEach(({ p }) => {
    (p?.data?.categories || []).forEach((c) => allTabCategories.push(c));
  });

  const blocks = [];
  const freeAppEntries = [];

  otherWidgets.forEach((w, idx) => {
    const key = `w:${w.id}`;
    const legacy = layout[key];
    const savedSpan = bentoSpanMap[key];
    const span = savedSpan
      ? snapBentoSpan(savedSpan)
      : (legacy?.w ? snapBentoSpan(legacy.w / 2) : normalizeBentoWidgetSpan(w));
    blocks.push({
      key,
      kind: "widget",
      widget: w,
      span,
      sortY: Number.isFinite(Number(legacy?.y)) ? Number(legacy.y) : 1000 + (w.position ?? idx),
      sortX: Number.isFinite(Number(legacy?.x)) ? Number(legacy.x) : idx,
    });
  });

  bmPayloads.forEach(({ w, p }) => {
    const categories = p?.data?.categories || [];
    const freeItems = (p?.data?.free_items || []).filter((item) => !String(item.url || "").startsWith("spacer://"));
    freeItems.forEach((bm) => {
      freeAppEntries.push({ item: bm, widget: w, categories: allTabCategories, fromCat: null });
    });
    categories.forEach((cat, idx) => {
      const allCatApps = (cat.items || []).filter((item) => !String(item.url || "").startsWith("spacer://"));
      const insideApps = [];
      allCatApps.forEach((bm) => {
        if (layout[`b:${bm.id}`]?.free) {
          freeAppEntries.push({ item: bm, widget: w, categories: allTabCategories, fromCat: cat });
        } else {
          insideApps.push(bm);
        }
      });
      const key = `c:${cat.id}`;
      const legacy = layout[key];
      const savedSpan = bentoSpanMap[key];
      const defaultSpan = insideApps.length > 0 && insideApps.length <= 4 ? 6 : 12;
      const span = savedSpan
        ? snapBentoSpan(savedSpan)
        : (legacy?.w ? snapBentoSpan(legacy.w / 2) : defaultSpan);
      blocks.push({
        key,
        kind: "category",
        widget: w,
        categories: allTabCategories,
        category: cat,
        appItems: insideApps,
        span,
        sortY: Number.isFinite(Number(legacy?.y)) ? Number(legacy.y) : 2000 + idx,
        sortX: Number.isFinite(Number(legacy?.x)) ? Number(legacy.x) : idx,
      });
    });
  });

  freeAppEntries.forEach((en, idx) => {
    const key = `b:${en.item.id}`;
    const disp = getEffectiveCategoryDisplay(null, en.widget, layout);
    const shape = normalizeTileShape(disp.card_layout);
    const defaultSpan = disp.display_mode === "icon_only"
      ? 1
      : (shape === "horizontal" ? 2 : 1);
    const savedSpan = bentoSpanMap[key];
    const legacy = layout[key];
    blocks.push({
      key,
      kind: "free_app",
      item: en.item,
      widget: en.widget,
      categories: en.categories,
      span: savedSpan ? snapBentoSpan(savedSpan, BENTO_FREE_APP_SPANS) : defaultSpan,
      sortY: Number.isFinite(Number(legacy?.y)) ? Number(legacy.y) : 0,
      sortX: Number.isFinite(Number(legacy?.x)) ? Number(legacy.x) : idx,
    });
  });

  // Barre d'outils unifiée en mode Édition (sur tous les onglets)
  if (state.editMode) {
    const bar = document.createElement("div");
    bar.className = "canvas-toolbar wb-toolbar";
    bar.innerHTML = `
      <button type="button" class="btn btn-primary btn-sm" id="wb-add-app">${iconSVG("plus", 14)} App</button>
      <button type="button" class="btn btn-ghost btn-sm" id="wb-add-widget">${iconSVG("plus", 14)} Widget</button>
      <button type="button" class="btn btn-ghost btn-sm" id="wb-add-section">${iconSVG("plus", 14)} Catégorie</button>
      ${bmWidgets[0] ? `<button type="button" class="btn btn-ghost btn-sm" id="wb-global-display">${iconSVG("sliders", 14)} Affichage icônes</button>` : ""}
      <button type="button" class="btn btn-ghost btn-sm" id="wb-check-health">${iconSVG("activity", 14)} Vérifier statuts</button>
      <button type="button" class="btn btn-ghost btn-sm" id="wb-switch-canvas" title="Passer cet onglet en placement libre X/Y">${iconSVG("layout-grid", 14)} Mode Libre (X/Y)</button>
      <span class="muted" style="font-size:0.78rem;margin-left:auto;">Choisissez la largeur (1/4 · 1/3 · 1/2 · 2/3 · Large) · Glissez cartes ou icônes pour réorganiser</span>
    `;
    bar.querySelector("#wb-switch-canvas")?.addEventListener("click", async () => {
      const nextModes = (layout.__tab_layout_mode && typeof layout.__tab_layout_mode === "object") ? { ...layout.__tab_layout_mode } : {};
      nextModes[tabKey] = "canvas";
      layout.__tab_layout_mode = nextModes;
      await saveCanvasLayout(layout);
      renderGrid();
    });
    bar.querySelector("#wb-add-app")?.addEventListener("click", async () => {
      try {
        const targetBM = await ensureBookmarksWidget();
        if (targetBM) openBookmarkModal(targetBM.id, allTabCategories, { category_id: "" });
      } catch (err) {
        toast(err.message || "Impossible d'ajouter une application");
      }
    });
    bar.querySelector("#wb-add-widget")?.addEventListener("click", openAddWidgetModal);
    bar.querySelector("#wb-add-section")?.addEventListener("click", async () => {
      const targetBM = await ensureBookmarksWidget();
      if (targetBM) openCategoryModal(targetBM.id);
    });
    bar.querySelector("#wb-global-display")?.addEventListener("click", () => {
      openCategoryDisplayModal(null, bmWidgets[0], layout);
    });
    bar.querySelector("#wb-check-health")?.addEventListener("click", async () => {
      await api.refreshServicesHealth().catch(() => {});
      toast("Vérification des statuts lancée");
    });
    grid.appendChild(bar);
  }

  if (blocks.length === 0) {
    const empty = document.createElement("div");
    empty.className = "glass-card widget-card";
    empty.style.cssText = "grid-column:1 / -1;text-align:center;padding:42px;";
    empty.innerHTML = `
      <p class="muted" style="margin-bottom:16px;">${isTabsEnabled() ? "Cet onglet est vide. Ajoutez une catégorie ou un widget." : "Votre dashboard est vide. Ajoutez votre première catégorie ou widget."}</p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
        <button id="wb-empty-add-cat" class="btn btn-primary">Ajouter une catégorie</button>
        <button id="wb-empty-add-widget" class="btn btn-ghost">Ajouter un widget</button>
      </div>
    `;
    grid.appendChild(empty);
    empty.querySelector("#wb-empty-add-widget")?.addEventListener("click", openAddWidgetModal);
    empty.querySelector("#wb-empty-add-cat")?.addEventListener("click", async () => {
      const targetBM = await ensureBookmarksWidget();
      if (targetBM) openCategoryModal(targetBM.id);
    });
    return;
  }

  // Trier les blocs : ordre Bento enregistré en priorité, sinon position visuelle précédente (y puis x)
  const savedOrder = Array.isArray(bentoOrderMap[tabKey]) ? bentoOrderMap[tabKey] : [];
  const orderIdx = new Map(savedOrder.map((k, i) => [k, i]));
  const ordered = [...blocks].sort((a, b) => {
    const ia = orderIdx.has(a.key) ? orderIdx.get(a.key) : Infinity;
    const ib = orderIdx.has(b.key) ? orderIdx.get(b.key) : Infinity;
    if (ia !== ib) return ia - ib;
    return a.sortY - b.sortY || a.sortX - b.sortX;
  });

  const board = document.createElement("div");
  board.className = `wb-grid${state.editMode ? " wb-editing" : ""}`;
  grid.appendChild(board);

  const allDots = new Map();
  let draggedBlockKey = null;
  let draggedApp = null; // { item, sourceCatId, isFree, widget }

  const clearDragHighlights = () => {
    board.classList.remove("wb-dragging-cat-app", "wb-board-drop-target");
    board.querySelectorAll(".wb-card.drag-over, .wb-cat-drop-target, .wb-app-tile.bento-drag-over, .wb-drop-before, .wb-drop-after").forEach((el) => {
      el.classList.remove("drag-over", "wb-cat-drop-target", "bento-drag-over", "wb-drop-before", "wb-drop-after");
    });
  };

  const computeBoardInsertIndex = (clientX, clientY, excludeKey = null) => {
    const children = Array.from(board.children).filter((el) => el.dataset.blockKey && el.dataset.blockKey !== excludeKey);
    for (let i = 0; i < children.length; i++) {
      const r = children[i].getBoundingClientRect();
      if (clientY < r.top) return i;
      if (clientY <= r.bottom && clientX < r.left + r.width / 2) return i;
    }
    return children.length;
  };

  const insertKeyInOrder = (newKey, targetIndex) => {
    const keys = ordered.map((b) => b.key).filter((k) => k !== newKey);
    const idx = Math.max(0, Math.min(keys.length, targetIndex));
    keys.splice(idx, 0, newKey);
    return keys;
  };

  const detachAppToFree = async (moved, targetIndex = null) => {
    try {
      const bKey = `b:${moved.item.id}`;
      layout[bKey] = { ...(layout[bKey] || {}), free: true };
      let insertAt = targetIndex;
      if (insertAt === null || insertAt === undefined) {
        const srcIdx = moved.sourceCatId ? ordered.findIndex((b) => b.key === `c:${moved.sourceCatId}`) : -1;
        insertAt = srcIdx >= 0 ? srcIdx + 1 : ordered.length;
      }
      bentoOrderMap[tabKey] = insertKeyInOrder(bKey, insertAt);
      layout.__bento_order = bentoOrderMap;
      await saveCanvasLayout(layout);
      await api.updateBookmark(moved.item.id, {
        widget_id: moved.widget.id,
        category_id: "",
        name: moved.item.name,
        url: moved.item.url,
        icon_override: moved.item.icon_override || "",
        ping_enabled: !!moved.item.ping_enabled,
      });
      toast(`"${moved.item.name}" libéré sur le dashboard`);
      renderGrid();
    } catch (err) {
      toast(err.message || "Impossible de sortir l'application");
    }
  };

  const persistBlockOrder = async (nextOrdered) => {
    const keys = nextOrdered.map((b) => b.key);
    try {
      await persistBentoMeta(keys, null);
      const widgetIds = nextOrdered.filter((b) => b.kind === "widget").map((b) => b.widget.id);
      if (widgetIds.length > 1) {
        nextOrdered.filter((b) => b.kind === "widget").forEach((b, i) => { b.widget.position = i; });
        api.reorderWidgets(widgetIds).catch(() => {});
      }
      renderGrid();
    } catch (err) {
      toast(err.message || "Impossible d'enregistrer l'ordre");
    }
  };

  if (state.editMode) {
    // Permet de lâcher une icône (depuis une catégorie) ou une tuile libre directement dans l'espace libre du plateau
    board.addEventListener("dragover", (e) => {
      if (!draggedApp && !draggedBlockKey) return;
      if (e.target.closest(".wb-card, .wb-free-tile")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      board.classList.add("wb-board-drop-target");
    });
    board.addEventListener("dragleave", (e) => {
      if (!board.contains(e.relatedTarget) || e.relatedTarget?.closest?.(".wb-card, .wb-free-tile")) {
        board.classList.remove("wb-board-drop-target");
      }
    });
    board.addEventListener("drop", async (e) => {
      if (!draggedApp && !draggedBlockKey) return;
      if (e.target.closest(".wb-card, .wb-free-tile")) return;
      e.preventDefault();
      e.stopPropagation();
      if (draggedApp && !draggedApp.isFree) {
        const targetIdx = computeBoardInsertIndex(e.clientX, e.clientY);
        const moved = draggedApp;
        draggedApp = null;
        draggedBlockKey = null;
        clearDragHighlights();
        await detachAppToFree(moved, targetIdx);
        return;
      }
      if (draggedBlockKey) {
        const fromKey = draggedBlockKey;
        const targetIdx = computeBoardInsertIndex(e.clientX, e.clientY, fromKey);
        draggedBlockKey = null;
        draggedApp = null;
        clearDragHighlights();
        const fromIdx = ordered.findIndex((x) => x.key === fromKey);
        if (fromIdx < 0) return;
        const next = [...ordered];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(Math.max(0, Math.min(next.length, targetIdx)), 0, moved);
        void persistBlockOrder(next);
      }
    });
  }

  const attachBlockDragAndMove = (card, block, idx) => {
    card.dataset.blockKey = block.key;
    if (!state.editMode) return;
    const acceptAppDropAsReorder = block.kind !== "category";
    card.querySelectorAll("[data-wb-move]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const delta = Number(btn.dataset.wbMove);
        const swapIdx = idx + delta;
        if (swapIdx < 0 || swapIdx >= ordered.length) return;
        const next = [...ordered];
        [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
        void persistBlockOrder(next);
      });
    });

    card.draggable = true;
    card.addEventListener("dragstart", (e) => {
      if (draggedApp || e.target.closest(".wb-app-tile, button, a, input, select, textarea")) {
        if (!draggedApp) e.preventDefault();
        return;
      }
      draggedBlockKey = block.key;
      card.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer?.setData("text/plain", block.key);
    });
    card.addEventListener("dragend", () => {
      draggedBlockKey = null;
      card.classList.remove("dragging");
      clearDragHighlights();
    });
    card.addEventListener("dragover", (e) => {
      if (draggedApp && !draggedApp.isFree && acceptAppDropAsReorder) {
        e.preventDefault();
        const r = card.getBoundingClientRect();
        const after = e.clientX >= r.left + r.width / 2;
        card.classList.toggle("wb-drop-after", after);
        card.classList.toggle("wb-drop-before", !after);
        return;
      }
      if (!draggedBlockKey || draggedBlockKey === block.key) return;
      if (draggedApp && !acceptAppDropAsReorder) return;
      e.preventDefault();
      card.classList.add("drag-over");
    });
    card.addEventListener("dragleave", (e) => {
      if (!card.contains(e.relatedTarget)) {
        card.classList.remove("drag-over", "wb-drop-before", "wb-drop-after");
      }
    });
    card.addEventListener("drop", async (e) => {
      if (draggedApp && !draggedApp.isFree && acceptAppDropAsReorder) {
        e.preventDefault();
        e.stopPropagation();
        const r = card.getBoundingClientRect();
        const after = e.clientX >= r.left + r.width / 2;
        const targetIdx = ordered.findIndex((x) => x.key === block.key) + (after ? 1 : 0);
        const moved = draggedApp;
        draggedApp = null;
        draggedBlockKey = null;
        clearDragHighlights();
        await detachAppToFree(moved, targetIdx);
        return;
      }
      if (!draggedBlockKey || draggedBlockKey === block.key) return;
      if (draggedApp && !acceptAppDropAsReorder) return;
      e.preventDefault();
      e.stopPropagation();
      clearDragHighlights();
      const fromIdx = ordered.findIndex((x) => x.key === draggedBlockKey);
      const toIdx = ordered.findIndex((x) => x.key === block.key);
      draggedBlockKey = null;
      draggedApp = null;
      if (fromIdx < 0 || toIdx < 0) return;
      const next = [...ordered];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      void persistBlockOrder(next);
    });
  };

  const buildAppTile = (item, disp, categories, widget, sourceCatId, isFree, gridEl) => {
    const showName = disp.display_mode === "icon_name_url" || disp.display_mode === "icon_name";
    const showURL = disp.display_mode === "icon_name_url" || disp.display_mode === "icon_url";
    const isIconOnly = disp.display_mode === "icon_only";
    const shape = normalizeTileShape(disp.card_layout);
    const layoutMode = isIconOnly ? "icon-only" : shape;

    let host = item.url;
    try { host = new URL(item.url).host; } catch {}
    const iconURL = resolveAppIconURL(item.name, item.icon_override);

    const appTile = document.createElement("div");
    appTile.className = `wb-app-tile bm-card wb-app-${shape}${isIconOnly ? " wb-app-icon-only" : ""}${state.editMode ? " wb-app-editing" : ""}`;
    applyAppTileOpacity(appTile, disp);
    appTile.dataset.bmId = item.id;
    appTile.dataset.bmName = (item.name || "").toLowerCase();
    appTile.dataset.bmUrl = (item.url || "").toLowerCase();
    appTile.dataset.bmHref = item.url || "";

    const link = document.createElement(state.editMode ? "div" : "a");
    link.className = `wb-app-link layout-${layoutMode}`;
    link.title = `${item.name} — ${host}`;
    if (!state.editMode) {
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    const infoHTML = isIconOnly
      ? ""
      : `<div class="wb-app-info">${showName ? `<div class="wb-app-name">${escHTML(item.name)}</div>` : ""}${showURL ? `<div class="wb-app-host">${escHTML(host)}</div>` : ""}</div>`;
    link.innerHTML = `<div class="wb-app-icon"><img src="${escHTML(iconURL)}" alt="${escHTML(item.name)}" loading="lazy" draggable="false" /></div>${infoHTML}`;
    appTile.appendChild(link);

    if (disp.show_ping && item.ping_enabled && !state.editMode) {
      const dot = document.createElement("span");
      dot.className = "ping-dot";
      dot.dataset.pingId = item.id;
      dot.title = "Vérification...";
      appTile.appendChild(dot);
      allDots.set(item.id, dot);
    }

    if (state.editMode) {
      const actions = document.createElement("div");
      actions.className = "canvas-tile-actions";
      actions.innerHTML = `
        ${!isFree && sourceCatId ? `<button type="button" class="widget-ctrl-btn" data-app-detach title="Sortir de la catégorie (rendre libre)">${iconSVG("external-link", 12)}</button>` : ""}
        <button type="button" class="widget-ctrl-btn" data-app-edit title="Modifier">${iconSVG("edit", 12)}</button>
        <button type="button" class="widget-ctrl-btn danger" data-app-del title="Supprimer">${iconSVG("trash", 12)}</button>
      `;
      actions.querySelector("[data-app-detach]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        void detachAppToFree({ item, sourceCatId, isFree, widget });
      });
      actions.querySelector("[data-app-edit]").addEventListener("click", (e) => {
        e.stopPropagation();
        openBookmarkModal(widget.id, categories, item);
      });
      actions.querySelector("[data-app-del]").addEventListener("click", async (e) => {
        e.stopPropagation();
        await api.deleteBookmark(item.id);
        renderGrid();
      });
      appTile.appendChild(actions);

      appTile.draggable = true;
      appTile.addEventListener("dragstart", (e) => {
        if (e.target.closest("button")) { e.preventDefault(); return; }
        e.stopPropagation();
        draggedBlockKey = null;
        draggedApp = { item, sourceCatId, isFree, widget };
        appTile.classList.add("bento-dragging");
        if (!isFree) board.classList.add("wb-dragging-cat-app");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer?.setData("text/plain", `app:${item.id}`);
      });
      appTile.addEventListener("dragend", (e) => {
        e.stopPropagation();
        draggedApp = null;
        appTile.classList.remove("bento-dragging");
        clearDragHighlights();
      });

      if (!isFree && sourceCatId) {
        appTile.addEventListener("dragover", (e) => {
          if (!draggedApp || draggedApp.item.id === item.id) return;
          e.preventDefault();
          e.stopPropagation();
          appTile.classList.add("bento-drag-over");
        });
        appTile.addEventListener("dragleave", () => appTile.classList.remove("bento-drag-over"));
        appTile.addEventListener("drop", async (e) => {
          if (!draggedApp || draggedApp.item.id === item.id) return;
          e.preventDefault();
          e.stopPropagation();
          const moved = draggedApp;
          draggedApp = null;
          draggedBlockKey = null;
          clearDragHighlights();
          try {
            if (moved.isFree || moved.sourceCatId !== sourceCatId) {
              if (layout[`b:${moved.item.id}`]?.free) {
                layout[`b:${moved.item.id}`] = { ...layout[`b:${moved.item.id}`], free: false };
                await saveCanvasLayout(layout);
              }
              await api.updateBookmark(moved.item.id, {
                widget_id: widget.id,
                category_id: sourceCatId,
                name: moved.item.name,
                url: moved.item.url,
                icon_override: moved.item.icon_override || "",
                ping_enabled: !!moved.item.ping_enabled,
              });
            }
            const ids = Array.from(gridEl.querySelectorAll("[data-bm-id]"))
              .map((x) => x.dataset.bmId)
              .filter((id) => id && id !== moved.item.id);
            const targetIdx = ids.indexOf(item.id);
            if (targetIdx >= 0) ids.splice(targetIdx, 0, moved.item.id);
            else ids.push(moved.item.id);
            await api.reorderBookmarks({ category_id: sourceCatId, order: ids });
            renderGrid();
          } catch (err) {
            toast(err.message || "Impossible de déplacer l'application");
          }
        });
      }
    }

    return appTile;
  };

  ordered.forEach((block, idx) => {
    // 1. Carte Widget
    if (block.kind === "widget") {
      const w = block.widget;
      const meta = state.catalog.find((c) => c.type === w.type) || { icon: "layout-grid", name: w.type };
      const span = block.span;
      const card = document.createElement("section");
      card.className = `glass-card wb-card widget-card wb-span-${span}${state.editMode ? " wb-card-editing" : ""}`;
      if (w.config?.hide_header) card.classList.add("hide-tile-header");
      if (w.config?.hide_on_mobile) card.classList.add("hide-on-mobile");
      if (w.config?.mobile_order !== undefined && w.config?.mobile_order !== null && w.config?.mobile_order !== "") {
        card.dataset.mobileOrder = String(w.config.mobile_order);
        card.style.setProperty("--mobile-order", String(Number(w.config.mobile_order)));
      }
      card.dataset.widgetId = w.id;
      card.dataset.widgetType = w.type;
      card.dataset.widgetTitle = w.title;

      if (w.config?.card_opacity !== undefined && w.config?.card_opacity !== null && w.config?.card_opacity !== "") {
        const wop = Math.max(0, Math.min(100, Number(w.config.card_opacity)));
        card.style.setProperty("--card-opacity", String(wop / 100));
        card.classList.toggle("tile-frameless", wop === 0);
        card.classList.toggle("tile-has-frame", wop > 0);
      }
      if (w.config?.card_radius !== undefined && w.config?.card_radius !== null && w.config?.card_radius !== "") {
        card.style.borderRadius = `${Number(w.config.card_radius)}px`;
      }
      if (w.config?.card_blur !== undefined && w.config?.card_blur !== null && w.config?.card_blur !== "") {
        const b = Number(w.config.card_blur);
        card.style.backdropFilter = b > 0 ? `blur(${b}px)` : "none";
        card.style.webkitBackdropFilter = b > 0 ? `blur(${b}px)` : "none";
      }

      const linkedInt = w.integration_id ? state.integrations.find((i) => i.id === w.integration_id) : null;
      const brandSlug = linkedInt?.type || (["jellyfin", "immich", "komga", "audiobookshelf", "radarr", "sonarr", "seerr", "docker", "proxmox", "pbs"].includes(w.type) ? w.type : "");
      const iconInner = brandSlug
        ? `<img class="wb-brand-img" src="${resolveAppIconURL(brandSlug)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'" /><span style="display:none;align-items:center;justify-content:center;">${iconSVG(meta.icon, 15)}</span>`
        : iconSVG(meta.icon, 15);

      const titleHref = !state.editMode && linkedInt?.base_url ? linkedInt.base_url : "";
      const titleGroupHTML = titleHref
        ? `<a class="widget-title-group widget-title-link" href="${escHTML(titleHref)}" target="_blank" rel="noopener noreferrer" title="Ouvrir ${escHTML(w.title)}">
            <div class="widget-title-icon wb-title-icon">${iconInner}</div>
            <h2 class="widget-title">${escHTML(w.title)}</h2>
          </a>`
        : `<div class="widget-title-group">
            <div class="widget-title-icon wb-title-icon">${iconInner}</div>
            <h2 class="widget-title">${escHTML(w.title)}</h2>
          </div>`;

      card.innerHTML = `
        <div class="widget-header wb-header">
          ${titleGroupHTML}
          <div class="widget-controls">
            ${state.editMode ? `
              <div class="widget-size-pills" role="group" aria-label="Largeur du widget">
                ${BENTO_SIZE_OPTIONS.map(([sp, lbl]) => `<button type="button" class="widget-size-pill${span === sp ? " active" : ""}" data-wb-span="${sp}">${lbl}</button>`).join("")}
              </div>
              <button type="button" class="widget-ctrl-btn" data-wb-move="-1" title="Déplacer avant" ${idx === 0 ? "disabled" : ""}>${iconSVG("chevron-left", 14)}</button>
              <button type="button" class="widget-ctrl-btn" data-wb-move="1" title="Déplacer après" ${idx === ordered.length - 1 ? "disabled" : ""}>${iconSVG("chevron-right", 14)}</button>
            ` : ""}
            <button type="button" class="widget-ctrl-btn" data-action="refresh" title="Rafraîchir">${iconSVG("refresh", 13)}</button>
            <button type="button" class="widget-ctrl-btn" data-action="edit" title="Configurer">${iconSVG("edit", 13)}</button>
            ${state.editMode ? `<button type="button" class="widget-ctrl-btn danger" data-action="delete" title="Supprimer">${iconSVG("trash", 13)}</button>` : ""}
          </div>
        </div>
        <div class="widget-body wb-body" data-body-for="${w.id}"><span class="muted">Chargement...</span></div>
      `;

      card.querySelector('[data-action="refresh"]')?.addEventListener("click", () => refreshWidget(w.id, true));
      card.querySelector('[data-action="edit"]')?.addEventListener("click", () => openEditWidgetModal(w));
      card.querySelector('[data-action="delete"]')?.addEventListener("click", async () => {
        if (!confirm(`Supprimer le widget "${w.title}" ?`)) return;
        await api.deleteWidget(w.id);
        toast("Widget supprimé");
        await loadDashboard();
      });

      if (state.editMode) {
        card.querySelectorAll("[data-wb-span]").forEach((btn) => {
          btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const nextSpan = Number(btn.dataset.wbSpan);
            if (nextSpan === span) return;
            try {
              await persistBentoMeta(null, { [block.key]: nextSpan });
              const updated = await api.updateWidget(w.id, { ...w, col_span: nextSpan });
              w.col_span = updated?.col_span ?? nextSpan;
              renderGrid();
            } catch (err) {
              toast(err.message || "Impossible de modifier la largeur");
            }
          });
        });
        attachBlockDragAndMove(card, block, idx);
      }

      board.appendChild(card);

      const bodyEl = card.querySelector(`[data-body-for="${w.id}"]`);
      if (bodyEl) {
        if (w.type === "clock") {
          mountWidgetPayload(w, bodyEl, { status: "ok", data: { tz: w.config?.custom_tz || w.config?.tz || "Europe/Paris" } });
        } else if (w.type === "notes") {
          mountWidgetPayload(w, bodyEl, { status: "ok", data: { content: w.config?.content || "" } });
        } else if (state.payloadObjects?.has(w.id)) {
          mountWidgetPayload(w, bodyEl, state.payloadObjects.get(w.id));
        }
      }
      refreshWidget(w.id, false);
      return;
    }

    // 2. Carte Catégorie d'applications
    if (block.kind === "category") {
      const cat = block.category;
      const disp = getEffectiveCategoryDisplay(cat.id, block.widget, layout);
      const collapsedSet = getCollapsedCategories();
      const canCollapseNow = !state.editMode && !disp.hide_title;
      const isCollapsed = canCollapseNow && collapsedSet.has(cat.id);
      const span = block.span;

      const card = document.createElement("section");
      card.className = `glass-card wb-card wb-cat-card bm-cat-section wb-span-${span}${state.editMode ? " wb-card-editing" : ""}${isCollapsed ? " cat-collapsed" : ""}${disp.hide_title ? " cat-hide-title" : ""}`;
      applyCategoryPanelOpacity(card, disp);
      if (disp.hide_on_mobile) card.classList.add("hide-on-mobile");
      if (disp.mobile_order !== null && disp.mobile_order !== undefined) {
        card.dataset.mobileOrder = String(disp.mobile_order);
        card.style.setProperty("--mobile-order", String(disp.mobile_order));
      }
      card.dataset.catId = cat.id;
      card.dataset.catName = (cat.name || "").toLowerCase();

      const header = document.createElement("div");
      header.className = "widget-header wb-header wb-cat-header";

      const titleBtn = document.createElement("button");
      titleBtn.type = "button";
      titleBtn.className = "wb-cat-toggle";
      titleBtn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
      titleBtn.title = isCollapsed ? "Déplier la catégorie" : "Replier la catégorie";
      titleBtn.innerHTML = `
        <span class="canvas-cat-chevron" aria-hidden="true">▾</span>
        <h2 class="widget-title wb-cat-title">${escHTML(cat.name || "Catégorie")}</h2>
        <span class="wb-cat-count" title="${block.appItems.length} application(s)">${block.appItems.length}</span>
      `;
      titleBtn.addEventListener("click", (e) => {
        if (!canCollapseNow) return;
        e.stopPropagation();
        const next = getCollapsedCategories();
        const willCollapse = !next.has(cat.id);
        if (willCollapse) next.add(cat.id);
        else next.delete(cat.id);
        saveCollapsedCategories(next);
        card.classList.toggle("cat-collapsed", willCollapse);
        titleBtn.setAttribute("aria-expanded", willCollapse ? "false" : "true");
        titleBtn.title = willCollapse ? "Déplier la catégorie" : "Replier la catégorie";
      });
      header.appendChild(titleBtn);

      const controls = document.createElement("div");
      controls.className = "widget-controls";

      const triggerCatHealth = (btn) => {
        triggerCategoryHealthCheck(btn, cat.name, block.appItems, (services) => {
          Object.entries(services || {}).forEach(([id, st]) => {
            const dot = allDots.get(id);
            if (!dot || !st) return;
            const isUp = st.status === "up";
            dot.classList.remove("online", "offline");
            dot.classList.add(isUp ? "online" : "offline");
            dot.title = isUp
              ? `En ligne · HTTP ${st.http_code || 200} · ${st.latency_ms} ms`
              : `Hors ligne · ${st.error || "Injoignable"}`;
          });
        });
      };

      if (state.editMode) {
        controls.innerHTML = `
          <div class="widget-size-pills" role="group" aria-label="Largeur de la catégorie">
            ${BENTO_SIZE_OPTIONS.map(([sp, lbl]) => `<button type="button" class="widget-size-pill${span === sp ? " active" : ""}" data-wb-span="${sp}">${lbl}</button>`).join("")}
          </div>
          <button type="button" class="widget-ctrl-btn" data-wb-move="-1" title="Déplacer avant" ${idx === 0 ? "disabled" : ""}>${iconSVG("chevron-left", 14)}</button>
          <button type="button" class="widget-ctrl-btn" data-wb-move="1" title="Déplacer après" ${idx === ordered.length - 1 ? "disabled" : ""}>${iconSVG("chevron-right", 14)}</button>
          <button type="button" class="widget-ctrl-btn" data-cat-add-app title="Ajouter une app dans cette catégorie">${iconSVG("plus", 13)}</button>
          <button type="button" class="widget-ctrl-btn" data-cat-display title="Affichage des icônes (nom, URL, disposition...)">${iconSVG("sliders", 13)}</button>
          <button type="button" class="widget-ctrl-btn cat-health-btn" data-cat-health title="Vérifier les statuts">${iconSVG("activity", 13)}</button>
          <button type="button" class="widget-ctrl-btn" data-cat-edit title="Renommer">${iconSVG("edit", 13)}</button>
          <button type="button" class="widget-ctrl-btn danger" data-cat-del title="Supprimer">${iconSVG("trash", 13)}</button>
        `;
        controls.querySelectorAll("[data-wb-span]").forEach((btn) => {
          btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const nextSpan = Number(btn.dataset.wbSpan);
            if (nextSpan === span) return;
            await persistBentoMeta(null, { [block.key]: nextSpan });
            renderGrid();
          });
        });
        controls.querySelector("[data-cat-add-app]")?.addEventListener("click", (e) => {
          e.stopPropagation();
          openBookmarkModal(block.widget.id, block.categories, { category_id: cat.id });
        });
        controls.querySelector("[data-cat-display]")?.addEventListener("click", (e) => {
          e.stopPropagation();
          openCategoryDisplayModal(cat, block.widget, layout);
        });
        controls.querySelector("[data-cat-health]")?.addEventListener("click", (e) => {
          e.stopPropagation();
          triggerCatHealth(e.currentTarget);
        });
        controls.querySelector("[data-cat-edit]")?.addEventListener("click", (e) => {
          e.stopPropagation();
          openCategoryModal(block.widget.id, cat);
        });
        controls.querySelector("[data-cat-del]")?.addEventListener("click", async (e) => {
          e.stopPropagation();
          const insideCount = block.appItems.length;
          const msg = insideCount > 0
            ? `Supprimer la catégorie "${cat.name}" ? Les ${insideCount} application(s) à l'intérieur resteront sur le dashboard en accès libre.`
            : `Supprimer la catégorie vide "${cat.name}" ?`;
          if (!confirm(msg)) return;
          try {
            block.appItems.forEach((bm) => {
              layout[`b:${bm.id}`] = { ...(layout[`b:${bm.id}`] || {}), free: true };
            });
            delete layout[block.key];
            delete layout[`cd:${cat.id}`];
            await saveCanvasLayout(layout);
            await api.deleteCategory(cat.id);
            renderGrid();
          } catch (err) {
            toast(err.message || "Erreur lors de la suppression");
          }
        });
      } else {
        const healthBtn = document.createElement("button");
        healthBtn.type = "button";
        healthBtn.className = "widget-ctrl-btn cat-health-btn";
        healthBtn.title = `Vérifier le statut des services de ${cat.name || "cette catégorie"}`;
        healthBtn.innerHTML = iconSVG("activity", 13);
        healthBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          triggerCatHealth(healthBtn);
        });
        controls.appendChild(healthBtn);
      }

      header.appendChild(controls);
      card.appendChild(header);

      const shape = normalizeTileShape(disp.card_layout);
      const layoutCls = `wb-apps-${shape}${disp.display_mode === "icon_only" ? " wb-apps-icon-only" : ""}`;
      const appGrid = document.createElement("div");
      appGrid.className = `wb-app-grid ${layoutCls}`;
      appGrid.dataset.catId = cat.id;

      if (block.appItems.length === 0) {
        const emptyCat = document.createElement("div");
        emptyCat.className = "canvas-cat-empty";
        emptyCat.textContent = state.editMode ? "Glissez une app ici ou cliquez sur +" : "Aucune application";
        appGrid.appendChild(emptyCat);
      } else {
        block.appItems.forEach((item) => {
          appGrid.appendChild(buildAppTile(item, disp, block.categories, block.widget, cat.id, false, appGrid));
        });
      }

      card.appendChild(appGrid);

      if (state.editMode) {
        attachBlockDragAndMove(card, block, idx);
        // Accepter le dépôt d'une application venue d'une autre catégorie ou des apps libres
        card.addEventListener("dragover", (e) => {
          if (!draggedApp) return;
          e.preventDefault();
          if (draggedApp.isFree || draggedApp.sourceCatId !== cat.id) {
            card.classList.add("wb-cat-drop-target");
          }
        });
        card.addEventListener("dragleave", (e) => {
          if (!card.contains(e.relatedTarget)) card.classList.remove("wb-cat-drop-target");
        });
        card.addEventListener("drop", async (e) => {
          if (!draggedApp) return;
          e.preventDefault();
          e.stopPropagation();
          const moved = draggedApp;
          draggedApp = null;
          clearDragHighlights();
          if (!moved.isFree && moved.sourceCatId === cat.id) return;
          try {
            if (layout[`b:${moved.item.id}`]?.free) {
              layout[`b:${moved.item.id}`] = { ...layout[`b:${moved.item.id}`], free: false };
              await saveCanvasLayout(layout);
            }
            await api.updateBookmark(moved.item.id, {
              widget_id: block.widget.id,
              category_id: cat.id,
              name: moved.item.name,
              url: moved.item.url,
              icon_override: moved.item.icon_override || "",
              ping_enabled: !!moved.item.ping_enabled,
            });
            toast(`"${moved.item.name}" placé dans ${cat.name}`);
            renderGrid();
          } catch (err) {
            toast(err.message || "Impossible de déplacer l'application");
          }
        });
      }

      board.appendChild(card);
      return;
    }

    // 3. Tuile d'application libre (autonome sur la grille Bento, sans boîte de catégorie)
    if (block.kind === "free_app") {
      const disp = getEffectiveCategoryDisplay(null, block.widget, layout);
      const span = block.span;
      const appTile = buildAppTile(block.item, disp, block.categories, block.widget, null, true, board);
      appTile.classList.add("wb-free-tile", `wb-span-${span}`);
      appTile.dataset.blockKey = block.key;

      if (state.editMode) {
        const actions = appTile.querySelector(".canvas-tile-actions");
        if (actions) {
          const spanBtn = document.createElement("button");
          spanBtn.type = "button";
          spanBtn.className = "widget-ctrl-btn wb-free-span-btn";
          spanBtn.title = `Largeur : ${span}/12 col (cliquer pour changer)`;
          spanBtn.textContent = `${span}c`;
          spanBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const curIdx = BENTO_FREE_APP_SPANS.indexOf(span);
            const nextSpan = BENTO_FREE_APP_SPANS[(curIdx + 1) % BENTO_FREE_APP_SPANS.length];
            await persistBentoMeta(null, { [block.key]: nextSpan });
            renderGrid();
          });
          actions.prepend(spanBtn);
        }

        // Glisser-déposer comme tuile autonome sur le plateau (réorganisation ou dépôt dans une catégorie)
        appTile.addEventListener("dragstart", () => {
          draggedBlockKey = block.key;
        });
        appTile.addEventListener("dragend", () => {
          draggedBlockKey = null;
        });
        appTile.addEventListener("dragover", (e) => {
          if (draggedApp && draggedApp.item.id === block.item.id) return;
          if (draggedBlockKey === block.key) return;
          if (!draggedApp && !draggedBlockKey) return;
          e.preventDefault();
          e.stopPropagation();
          const r = appTile.getBoundingClientRect();
          const after = e.clientX >= r.left + r.width / 2;
          appTile.classList.toggle("wb-drop-after", after);
          appTile.classList.toggle("wb-drop-before", !after);
        });
        appTile.addEventListener("dragleave", (e) => {
          if (!appTile.contains(e.relatedTarget)) {
            appTile.classList.remove("wb-drop-before", "wb-drop-after", "bento-drag-over");
          }
        });
        appTile.addEventListener("drop", async (e) => {
          if (draggedApp && draggedApp.item.id === block.item.id) return;
          if (draggedBlockKey === block.key) return;
          if (!draggedApp && !draggedBlockKey) return;
          e.preventDefault();
          e.stopPropagation();
          const r = appTile.getBoundingClientRect();
          const after = e.clientX >= r.left + r.width / 2;
          const baseIdx = ordered.findIndex((x) => x.key === block.key);
          if (draggedApp && !draggedApp.isFree) {
            const moved = draggedApp;
            draggedApp = null;
            draggedBlockKey = null;
            clearDragHighlights();
            await detachAppToFree(moved, baseIdx >= 0 ? baseIdx + (after ? 1 : 0) : ordered.length);
            return;
          }
          if (draggedBlockKey) {
            const fromIdx = ordered.findIndex((x) => x.key === draggedBlockKey);
            draggedBlockKey = null;
            draggedApp = null;
            clearDragHighlights();
            if (fromIdx < 0 || baseIdx < 0) return;
            const next = [...ordered];
            const [moved] = next.splice(fromIdx, 1);
            let insertIdx = baseIdx + (after ? 1 : 0);
            if (fromIdx < insertIdx) insertIdx -= 1;
            next.splice(Math.max(0, Math.min(next.length, insertIdx)), 0, moved);
            void persistBlockOrder(next);
          }
        });
      }

      board.appendChild(appTile);
    }
  });

  // Polling léger des pastilles de statut (/api/services/health)
  if (allDots.size > 0) {
    const applyHealth = (services = {}) => {
      Object.entries(services).forEach(([id, st]) => {
        const dot = allDots.get(id);
        if (!dot || !st) return;
        const isUp = st.status === "up";
        dot.classList.remove("online", "offline");
        dot.classList.add(isUp ? "online" : "offline");
        dot.title = isUp
          ? `En ligne · HTTP ${st.http_code || 200} · ${st.latency_ms} ms`
          : `Hors ligne · ${st.error || "Injoignable"}`;
      });
    };
    const poll = () => {
      if (document.hidden) return;
      api.servicesHealth().then((r) => applyHealth(r?.services)).catch(() => {});
    };
    poll();
    const t = setInterval(poll, 30000);
    state.refreshTimers.set("__canvas_health__", t);
  }
}

async function renderCanvasGrid(grid, visibleWidgets) {
  grid.classList.remove("editing-grid");

  const bmWidgets = visibleWidgets.filter((w) => w.type === "bookmarks");
  const otherWidgets = visibleWidgets.filter((w) => w.type !== "bookmarks");

  const bmPayloads = await Promise.all(
    bmWidgets.map((w) =>
      api.widgetData(w.id, false).then((p) => ({ w, p })).catch(() => ({ w, p: { data: { categories: [] } } }))
    )
  );

  const layout = getCanvasLayout();
  const tabKey = isTabsEnabled() ? (state.activeTabId || "tab-default") : "__all__";
  const savedTabMode = layout.__tab_layout_mode?.[tabKey];
  // Par défaut : Canvas libre (X/Y) sur les onglets avec apps/catégories, Bento fluide sur les onglets widgets seuls
  const effectiveMode = savedTabMode === "bento" || savedTabMode === "canvas"
    ? savedTabMode
    : (bmWidgets.length > 0 ? "canvas" : "bento");

  if (effectiveMode === "bento") {
    renderUnifiedBentoBoard(grid, bmWidgets, otherWidgets, bmPayloads);
    return;
  }

  // Barre d'outils en mode Édition
  if (state.editMode) {
    const bar = document.createElement("div");
    bar.className = "canvas-toolbar";
    bar.innerHTML = `
      <button type="button" class="btn btn-primary btn-sm" id="canvas-add-app">${iconSVG("plus", 14)} App</button>
      <button type="button" class="btn btn-ghost btn-sm" id="canvas-add-widget">${iconSVG("plus", 14)} Widget</button>
      <button type="button" class="btn btn-ghost btn-sm" id="canvas-add-section">${iconSVG("plus", 14)} Catégorie</button>
      ${bmWidgets[0] ? `<button type="button" class="btn btn-ghost btn-sm" id="canvas-global-display">${iconSVG("sliders", 14)} Affichage icônes</button>` : ""}
      <button type="button" class="btn btn-ghost btn-sm" id="canvas-check-health">${iconSVG("activity", 14)} Vérifier statuts</button>
      <button type="button" class="btn btn-ghost btn-sm" id="canvas-switch-bento" title="Passer cet onglet en grille Bento automatique">${iconSVG("layout-grid", 14)} Mode Bento</button>
      <span class="muted" style="font-size:0.78rem;margin-left:auto;">Glissez librement (hors ou dans une catégorie) · Redimensionnez par le coin ou les bords</span>
    `;
    bar.querySelector("#canvas-switch-bento")?.addEventListener("click", async () => {
      const nextModes = (layout.__tab_layout_mode && typeof layout.__tab_layout_mode === "object") ? { ...layout.__tab_layout_mode } : {};
      nextModes[tabKey] = "bento";
      layout.__tab_layout_mode = nextModes;
      await saveCanvasLayout(layout);
      renderGrid();
    });
    const ensureBookmarksWidget = async () => {
      let targetBM = bmWidgets[0];
      if (!targetBM) {
        const created = await api.createWidget({
          tab_id: isTabsEnabled() ? state.activeTabId : (state.tabs[0]?.id || "tab-default"),
          type: "bookmarks",
          title: "Applications",
          col_span: 12,
        });
        state.widgets = await api.listWidgets();
        targetBM = state.widgets.find((x) => x.id === created.id) || state.widgets.find((x) => x.type === "bookmarks");
      }
      return targetBM;
    };
    bar.querySelector("#canvas-add-app").addEventListener("click", async () => {
      try {
        const targetBM = await ensureBookmarksWidget();
        if (!targetBM) return;
        const allCategories = [];
        bmPayloads.forEach(({ p }) => {
          (p?.data?.categories || []).forEach((c) => allCategories.push(c));
        });
        openBookmarkModal(targetBM.id, allCategories, { category_id: "" });
      } catch (err) {
        toast(err.message || "Impossible d'ajouter une application");
      }
    });
    bar.querySelector("#canvas-add-widget").addEventListener("click", openAddWidgetModal);
    bar.querySelector("#canvas-add-section").addEventListener("click", async () => {
      const targetBM = await ensureBookmarksWidget();
      if (targetBM) openCategoryModal(targetBM.id);
    });
    bar.querySelector("#canvas-global-display")?.addEventListener("click", () => {
      openCategoryDisplayModal(null, bmWidgets[0], layout);
    });
    bar.querySelector("#canvas-check-health").addEventListener("click", async () => {
      await api.refreshServicesHealth().catch(() => {});
      toast("Vérification des statuts lancée");
    });
    grid.appendChild(bar);
  }

  const canvas = document.createElement("div");
  canvas.className = `canvas-grid${state.editMode ? " canvas-editing" : ""}`;
  grid.appendChild(canvas);

  // Vraies cases carrées dynamiques : la hauteur d'une sous-ligne = largeur réelle d'une sous-colonne (0.5 unité)
  let liveSquareSize = 44;
  let liveCanvasGap = 12;
  const catRowSyncers = [];
  state.widgetFitters = new Map();
  let applyCollapsedVisualLayout = () => {};
  const syncSquareGridRows = () => {
    const w = canvas.getBoundingClientRect().width;
    if (w <= 0) return;
    const cs = getComputedStyle(canvas);
    const gap = parseFloat(cs.columnGap || cs.gap || "12") || 12;
    liveCanvasGap = gap;
    const isMobile = window.innerWidth <= 720;
    const cols = isMobile ? 4 : CANVAS_COLS;
    const colW = Math.max(isMobile ? 56 : 28, Math.floor((w - gap * (cols - 1)) / cols));
    liveSquareSize = colW;
    canvas.style.setProperty("--mobile-cell", `${colW}px`);
    canvas.style.gridAutoRows = isMobile ? "auto" : `${colW}px`;
    catRowSyncers.forEach((fn) => fn());
    applyCollapsedVisualLayout();
  };
  syncSquareGridRows();
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(syncSquareGridRows);
    ro.observe(canvas);
    state.cleanups.set("__canvas_ro__", () => ro.disconnect());
  }

  // Construire la liste des tuiles de niveau supérieur :
  // widgets (w:<id>) + catégories avec onglet (c:<catId>) + icônes libres indépendantes (category_id NULL ou free: true)
  const items = [];
  otherWidgets.forEach((w) => {
    items.push({ key: `w:${w.id}`, kind: "widget", widget: w, def: defaultCanvasSizeForWidget(w) });
  });
  const allTabCategories = [];
  bmPayloads.forEach(({ p }) => {
    (p?.data?.categories || []).forEach((c) => allTabCategories.push(c));
  });
  bmPayloads.forEach(({ w, p }) => {
    const categories = p?.data?.categories || [];
    const freeItems = (p?.data?.free_items || []).filter((item) => !String(item.url || "").startsWith("spacer://"));
    freeItems.forEach((bm) => {
      items.push({
        key: `b:${bm.id}`,
        kind: "free_app",
        widget: w,
        categories: allTabCategories,
        category: null,
        bookmark: bm,
        def: { w: 2, h: 2 },
      });
    });
    categories.forEach((cat) => {
      const allCatApps = (cat.items || []).filter((item) => !String(item.url || "").startsWith("spacer://"));
      const insideApps = [];
      allCatApps.forEach((bm) => {
        if (layout[`b:${bm.id}`]?.free) {
          items.push({
            key: `b:${bm.id}`,
            kind: "free_app",
            widget: w,
            categories: allTabCategories,
            category: cat,
            bookmark: bm,
            def: { w: 2, h: 2 },
          });
        } else {
          insideApps.push(bm);
        }
      });
      const defW = insideApps.length > 3 ? CANVAS_COLS : 12;
      const perRow = Math.max(1, Math.floor(defW / 2));
      const rowsNeeded = Math.max(1, Math.ceil(insideApps.length / perRow));
      const defH = Math.max(3, Math.min(20, rowsNeeded * 2 + 1));
      items.push({
        key: `c:${cat.id}`,
        kind: "category",
        widget: w,
        categories,
        category: cat,
        appItems: insideApps,
        def: { w: defW, h: defH },
      });
    });
  });

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "glass-card widget-card";
    empty.style.cssText = "grid-column:1 / -1;text-align:center;padding:42px;";
    empty.innerHTML = `
      <p class="muted" style="margin-bottom:14px;">${isTabsEnabled() ? "Cet onglet est vide. Ajoutez une catégorie ou un widget." : "Votre dashboard est vide. Ajoutez votre première catégorie ou widget."}</p>
      <button id="canvas-empty-add" class="btn btn-primary" style="margin:0 auto;">Ajouter un widget</button>
    `;
    canvas.appendChild(empty);
    empty.querySelector("#canvas-empty-add")?.addEventListener("click", openAddWidgetModal);
    return;
  }

  // Charger les coordonnées connues et placer automatiquement sans chevauchement
  const placed = [];
  let dirty = !!layout.__migrated;

  items.forEach((it) => {
    const r = layout[it.key];
    if (r && Number.isFinite(Number(r.x)) && Number.isFinite(Number(r.y)) && Number.isFinite(Number(r.w)) && Number.isFinite(Number(r.h))) {
      const w = Math.max(1, Math.min(CANVAS_COLS, Math.round(Number(r.w))));
      const h = Math.max(1, Math.min(CANVAS_MAX_ROWS, Math.round(Number(r.h))));
      const x = Math.max(1, Math.min(CANVAS_COLS + 1 - w, Math.round(Number(r.x))));
      const y = Math.max(1, Math.round(Number(r.y)));
      it.rect = { x, y, w, h };
      if (r.manualH) it.rect.manualH = true;
      if (it.kind === "free_app") it.rect.free = true;
      if (placed.some((p) => canvasRectsOverlap(it.rect, p))) {
        const slot = findFreeCanvasSlot(placed, w, h, y, CANVAS_COLS);
        it.rect = it.kind === "free_app" ? { ...slot, free: true } : slot;
        layout[it.key] = it.rect;
        dirty = true;
      } else if (x !== r.x || y !== r.y || w !== r.w || h !== r.h) {
        layout[it.key] = it.rect;
        dirty = true;
      }
      placed.push(it.rect);
    }
  });

  items.forEach((it) => {
    if (it.rect) return;
    const slot = findFreeCanvasSlot(placed, it.def.w, it.def.h, 1, CANVAS_COLS);
    it.rect = it.kind === "free_app" ? { ...slot, free: true } : slot;
    layout[it.key] = it.rect;
    placed.push(it.rect);
    dirty = true;
  });

  const getOuterMetrics = makeCanvasMetricsGetter(canvas, CANVAS_COLS);
  const allDots = new Map();

  const renderAppCardContent = (appTile, item, disp, categories, widget) => {
    const showName = disp.display_mode === "icon_name_url" || disp.display_mode === "icon_name";
    const showURL = disp.display_mode === "icon_name_url" || disp.display_mode === "icon_url";
    const isIconOnly = disp.display_mode === "icon_only";

    let host = item.url;
    try { host = new URL(item.url).host; } catch {}
    const iconURL = resolveAppIconURL(item.name, item.icon_override);
    const link = document.createElement(state.editMode ? "div" : "a");
    const shape = normalizeTileShape(disp.card_layout);
    const layoutCls = isIconOnly
      ? " layout-icon-only"
      : (shape === "horizontal" ? " layout-horizontal" : " layout-stacked");
    link.className = `canvas-app${layoutCls}`;
    link.title = `${item.name} — ${host}`;
    if (!state.editMode) {
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    const infoHTML = isIconOnly
      ? ""
      : `<div class="canvas-app-info">${showName ? `<div class="canvas-app-name">${escHTML(item.name)}</div>` : ""}${showURL ? `<div class="canvas-app-host">${escHTML(host)}</div>` : ""}</div>`;
    link.innerHTML = `<div class="canvas-app-icon"><img src="${escHTML(iconURL)}" alt="${escHTML(item.name)}" loading="lazy" /></div>${infoHTML}`;
    appTile.appendChild(link);

    if (disp.show_ping && item.ping_enabled && !state.editMode) {
      const dot = document.createElement("span");
      dot.className = "ping-dot";
      dot.dataset.pingId = item.id;
      dot.title = "Vérification...";
      appTile.appendChild(dot);
      allDots.set(item.id, dot);
    }

    if (state.editMode) {
      const actions = document.createElement("div");
      actions.className = "canvas-tile-actions";
      actions.innerHTML = `
        <button type="button" class="widget-ctrl-btn" data-app-edit title="Modifier">${iconSVG("edit", 12)}</button>
        <button type="button" class="widget-ctrl-btn danger" data-app-del title="Supprimer">${iconSVG("trash", 12)}</button>
      `;
      actions.querySelector("[data-app-edit]").addEventListener("click", (e) => {
        e.stopPropagation();
        openBookmarkModal(widget.id, categories, item);
      });
      actions.querySelector("[data-app-del]").addEventListener("click", async (e) => {
        e.stopPropagation();
        await api.deleteBookmark(item.id);
        renderGrid();
      });
      appTile.appendChild(actions);
    }
  };

  const makeDropInCategoryHandler = (item, key) => async ({ destCatId, rect }) => {
    try {
      layout[key] = { x: rect.x, y: rect.y, w: rect.w, h: rect.h, free: false };
      if (item.category_id !== destCatId) {
        await api.updateBookmark(item.id, {
          category_id: destCatId,
          name: item.name,
          url: item.url,
          icon_override: item.icon_override || "",
          ping_enabled: !!item.ping_enabled,
        });
      }
      await saveCanvasLayout(layout);
      toast(`"${item.name}" placé dans la catégorie`);
      renderGrid();
    } catch (err) {
      toast(err.message);
    }
  };

  items.forEach((it) => {
    const tile = document.createElement("div");
    tile.className = `canvas-tile${state.editMode ? " canvas-editing" : ""}`;
    applyCanvasTileRect(tile, it.rect, CANVAS_COLS);
    it.el = tile;

    if (it.kind === "widget") {
      const w = it.widget;
      const meta = state.catalog.find((c) => c.type === w.type) || { icon: "layout-grid", name: w.type };
      tile.classList.add("canvas-widget-tile", "widget-card");
      if (w.config?.hide_header) tile.classList.add("hide-tile-header");
      if (w.config?.hide_on_mobile) tile.classList.add("hide-on-mobile");
      if (w.config?.mobile_order !== undefined && w.config?.mobile_order !== null && w.config?.mobile_order !== "") {
        tile.dataset.mobileOrder = String(w.config.mobile_order);
        tile.style.setProperty("--mobile-order", String(Number(w.config.mobile_order)));
      }
      tile.dataset.widgetId = w.id;
      tile.dataset.widgetType = w.type;
      tile.dataset.widgetTitle = w.title;

      if (w.config?.card_opacity !== undefined && w.config?.card_opacity !== null && w.config?.card_opacity !== "") {
        const wop = Math.max(0, Math.min(100, Number(w.config.card_opacity)));
        tile.style.setProperty("--card-opacity", String(wop / 100));
        tile.classList.toggle("tile-frameless", wop === 0);
        tile.classList.toggle("tile-has-frame", wop > 0);
      }
      if (w.config?.card_radius !== undefined && w.config?.card_radius !== null && w.config?.card_radius !== "") {
        tile.style.borderRadius = `${Number(w.config.card_radius)}px`;
      }
      if (w.config?.card_blur !== undefined && w.config?.card_blur !== null && w.config?.card_blur !== "") {
        const b = Number(w.config.card_blur);
        tile.style.backdropFilter = b > 0 ? `blur(${b}px)` : "none";
        tile.style.webkitBackdropFilter = b > 0 ? `blur(${b}px)` : "none";
      }

      const linkedInt = w.integration_id ? state.integrations.find((i) => i.id === w.integration_id) : null;
      const titleHref = !state.editMode && linkedInt?.base_url ? linkedInt.base_url : "";
      const titleGroupHTML = titleHref
        ? `<a class="widget-title-group widget-title-link" href="${escHTML(titleHref)}" target="_blank" rel="noopener noreferrer" title="Ouvrir ${escHTML(w.title)}">
            <div class="widget-title-icon">${iconSVG(meta.icon, 14)}</div>
            <h2 class="widget-title">${escHTML(w.title)}</h2>
          </a>`
        : `<div class="widget-title-group">
            <div class="widget-title-icon">${iconSVG(meta.icon, 14)}</div>
            <h2 class="widget-title">${escHTML(w.title)}</h2>
          </div>`;

      const isAutoHeightWidget = !["clock", "weather", "iframe", "notes"].includes(w.type);
      const quickSizes = [
        ["S", 6, "¼ largeur (3 unités)"],
        ["M", 8, "⅓ largeur (4 unités)"],
        ["L", 12, "½ largeur (6 unités)"],
        ["XL", 24, "Pleine largeur (12 unités)"],
      ];

      tile.innerHTML = `
        <div class="widget-header">
          ${titleGroupHTML}
          <div class="widget-controls">
            ${state.editMode ? `
              <div class="widget-size-pills" role="group" aria-label="Taille rapide">
                ${quickSizes.map(([lbl, subW, tip]) => `<button type="button" class="widget-size-pill${it.rect.w === subW ? " active" : ""}" data-quick-w="${subW}" title="${tip}">${lbl}</button>`).join("")}
                <button type="button" class="widget-size-pill" data-quick-h="-1" title="Réduire la hauteur (-0.5)">−</button>
                <button type="button" class="widget-size-pill" data-quick-h="1" title="Augmenter la hauteur (+0.5)">+</button>
              </div>
            ` : ""}
            ${state.editMode && isAutoHeightWidget ? `<button class="widget-ctrl-btn" data-action="autofit" title="Ajuster la hauteur au contenu">${iconSVG("maximize", 13)}</button>` : ""}
            <button class="widget-ctrl-btn" data-action="refresh" title="Rafraîchir">${iconSVG("refresh", 13)}</button>
            <button class="widget-ctrl-btn" data-action="edit" title="Configurer">${iconSVG("edit", 13)}</button>
            ${state.editMode ? `<button class="widget-ctrl-btn danger" data-action="delete" title="Supprimer">${iconSVG("trash", 13)}</button>` : ""}
          </div>
        </div>
        <div class="widget-body" data-body-for="${w.id}"><span class="muted">Chargement...</span></div>
      `;

      const fitWidgetHeight = (force = false) => {
        if (!isAutoHeightWidget || window.innerWidth <= 720) return;
        if (!force && it.rect?.manualH) return;
        const headerEl = tile.querySelector(":scope > .widget-header");
        const bEl = tile.querySelector(`[data-body-for="${w.id}"]`);
        if (!bEl) return;
        const prevFlex = bEl.style.flex;
        const prevH = bEl.style.height;
        const prevOverflow = bEl.style.overflow;
        bEl.style.flex = "0 0 auto";
        bEl.style.height = "auto";
        bEl.style.overflow = "visible";
        const headerH = headerEl && getComputedStyle(headerEl).position !== "absolute"
          ? headerEl.getBoundingClientRect().height + (parseFloat(getComputedStyle(headerEl).marginBottom) || 0)
          : 0;
        const tileCS = getComputedStyle(tile);
        const borderV = (parseFloat(tileCS.borderTopWidth) || 0) + (parseFloat(tileCS.borderBottomWidth) || 0);
        const contentH = Math.ceil(headerH + bEl.scrollHeight + borderV + 4);
        bEl.style.flex = prevFlex;
        bEl.style.height = prevH;
        bEl.style.overflow = prevOverflow;
        if (contentH <= 16) return;
        const gap = liveCanvasGap;
        let nextH = 2;
        while (nextH < 24) {
          const totalPx = nextH * liveSquareSize + (nextH - 1) * gap;
          if (totalPx >= contentH) break;
          nextH++;
        }
        if (force && it.rect.manualH) {
          delete it.rect.manualH;
        }
        if (nextH !== it.rect.h) {
          const grew = nextH > it.rect.h;
          it.rect = { ...it.rect, h: nextH };
          applyCanvasTileRect(tile, it.rect, CANVAS_COLS);
          layout[it.key] = it.rect;
          if (grew) {
            pushDownOverlappingOuterItems(it.key, it.rect, items, layout);
          }
          if (force) saveCanvasLayout(layout);
        } else if (force) {
          layout[it.key] = it.rect;
          saveCanvasLayout(layout);
        }
      };
      if (isAutoHeightWidget) {
        state.widgetFitters.set(w.id, fitWidgetHeight);
      }

      tile.querySelectorAll("[data-quick-w]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const nextW = Number(btn.dataset.quickW);
          const nextX = Math.max(1, Math.min(it.rect.x, CANVAS_COLS + 1 - nextW));
          it.rect = { ...it.rect, x: nextX, w: nextW };
          delete it.rect.manualH;
          applyCanvasTileRect(tile, it.rect, CANVAS_COLS);
          layout[it.key] = it.rect;
          pushDownOverlappingOuterItems(it.key, it.rect, items, layout);
          tile.querySelectorAll("[data-quick-w]").forEach((b) => b.classList.toggle("active", Number(b.dataset.quickW) === nextW));
          saveCanvasLayout(layout);
          if (isAutoHeightWidget) {
            requestAnimationFrame(() => fitWidgetHeight(true));
          }
        });
      });

      tile.querySelectorAll("[data-quick-h]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const delta = Number(btn.dataset.quickH);
          const nextH = Math.max(2, Math.min(CANVAS_MAX_ROWS, (it.rect.h || 2) + delta));
          if (nextH === it.rect.h) return;
          const grew = nextH > it.rect.h;
          it.rect = { ...it.rect, h: nextH, manualH: true };
          prevHBeforeResize.val = nextH;
          applyCanvasTileRect(tile, it.rect, CANVAS_COLS);
          layout[it.key] = it.rect;
          if (grew) {
            pushDownOverlappingOuterItems(it.key, it.rect, items, layout);
          }
          saveCanvasLayout(layout);
        });
      });

      tile.querySelector('[data-action="autofit"]')?.addEventListener("click", () => {
        fitWidgetHeight(true);
        toast("Hauteur ajustée au contenu");
      });
      tile.querySelector('[data-action="refresh"]')?.addEventListener("click", () => refreshWidget(w.id, true));
      tile.querySelector('[data-action="edit"]')?.addEventListener("click", () => openEditWidgetModal(w));
      tile.querySelector('[data-action="delete"]')?.addEventListener("click", async () => {
        if (!confirm(`Supprimer le widget "${w.title}" ?`)) return;
        await api.deleteWidget(w.id);
        toast("Widget supprimé");
        await loadDashboard();
      });

      const prevHBeforeResize = { val: it.rect.h };
      attachFreeformInteractions(
        canvas,
        tile,
        it,
        getOuterMetrics,
        (rect, pushed = []) => {
          const heightChanged = rect.h !== prevHBeforeResize.val;
          if (heightChanged) {
            rect = { ...rect, manualH: true };
            it.rect = rect;
          }
          prevHBeforeResize.val = rect.h;
          layout[it.key] = rect;
          pushed.forEach((s) => { layout[s.key] = s.rect; });
          tile.querySelectorAll("[data-quick-w]").forEach((b) => b.classList.toggle("active", Number(b.dataset.quickW) === rect.w));
          saveCanvasLayout(layout);
          if (!heightChanged && isAutoHeightWidget && !it.rect.manualH) {
            requestAnimationFrame(() => fitWidgetHeight(false));
          }
        },
        null,
        {
          minWidth: ["clock", "weather"].includes(w.type) ? 2 : 4,
          getMinHeight: () => 2,
          getSiblings: () => items,
          edgeHandles: true,
        }
      );
      canvas.appendChild(tile);

      const bodyEl = tile.querySelector(`[data-body-for="${w.id}"]`);
      if (bodyEl) {
        if (w.type === "clock") {
          mountWidgetPayload(w, bodyEl, { status: "ok", data: { tz: w.config?.custom_tz || w.config?.tz || "Europe/Paris" } });
        } else if (w.type === "notes") {
          mountWidgetPayload(w, bodyEl, { status: "ok", data: { content: w.config?.content || "" } });
        } else if (state.payloadObjects?.has(w.id)) {
          mountWidgetPayload(w, bodyEl, state.payloadObjects.get(w.id));
        }
      }
      refreshWidget(w.id, false);
      return;
    }

    if (it.kind === "free_app") {
      const item = it.bookmark;
      const disp = getEffectiveCategoryDisplay(null, it.widget, layout);
      tile.classList.add("bm-card");
      applyAppTileOpacity(tile, disp);
      tile.dataset.bmId = item.id;
      tile.dataset.bmName = (item.name || "").toLowerCase();
      tile.dataset.bmUrl = (item.url || "").toLowerCase();
      tile.dataset.bmHref = item.url || "";
      renderAppCardContent(tile, item, disp, it.categories, it.widget);

      attachFreeformInteractions(
        canvas,
        tile,
        it,
        getOuterMetrics,
        (rect, pushed = []) => {
          layout[it.key] = { ...rect, free: true };
          pushed.forEach((s) => { layout[s.key] = s.rect; });
          saveCanvasLayout(layout);
        },
        null,
        {
          getSiblings: () => items,
          appDrag: {
            outerCanvas: canvas,
            getOuterMetrics,
            getOuterItems: () => items,
            onDropInCategory: makeDropInCategoryHandler(item, it.key),
            onDropOnOuter: ({ rect }) => {
              it.rect = { ...rect, free: true };
              layout[it.key] = it.rect;
              applyCanvasTileRect(tile, it.rect, CANVAS_COLS);
              saveCanvasLayout(layout);
            },
          },
        }
      );
      canvas.appendChild(tile);
      return;
    }

    // kind === "category" : fenêtre avec onglet en haut à gauche + grille libre 2D interne
    const cat = it.category;
    const collapsedSet = getCollapsedCategories();
    const canCollapseNow = () => !state.editMode && window.innerWidth > 720;
    const isCollapsed = collapsedSet.has(cat.id) && canCollapseNow();
    tile.classList.add("canvas-category-tile", "bm-cat-section");
    if (isCollapsed) tile.classList.add("cat-collapsed");
    tile.dataset.catId = cat.id;
    tile.dataset.catName = (cat.name || "").toLowerCase();

    const tabRow = document.createElement("div");
    tabRow.className = "canvas-cat-tab-row";
    const tabEl = document.createElement("div");
    tabEl.className = "canvas-cat-tab";
    tabEl.setAttribute("role", "button");
    tabEl.setAttribute("tabindex", "0");
    tabEl.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    tabEl.title = isCollapsed ? "Déplier la catégorie" : "Replier la catégorie";
    tabEl.innerHTML = `
      <span class="canvas-cat-chevron" aria-hidden="true">▾</span>
      <span class="canvas-cat-title"></span>
      <span class="canvas-cat-count" title="${it.appItems.length} application(s)">${it.appItems.length}</span>
    `;
    tabEl.querySelector(".canvas-cat-title").textContent = cat.name || "Catégorie";
    let tabDownPos = null;
    tabEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      tabDownPos = { x: e.clientX, y: e.clientY };
    });
    const toggleCollapse = () => {
      // Replier n'a de sens qu'en affichage normal sur grand écran (en édition ou sur mobile, la catégorie reste dépliée)
      if (!canCollapseNow()) return;
      const next = getCollapsedCategories();
      const willCollapse = !next.has(cat.id);
      if (willCollapse) next.add(cat.id);
      else next.delete(cat.id);
      saveCollapsedCategories(next);
      tile.classList.toggle("cat-collapsed", willCollapse);
      tabEl.setAttribute("aria-expanded", willCollapse ? "false" : "true");
      tabEl.title = willCollapse ? "Déplier la catégorie" : "Replier la catégorie";
      applyCollapsedVisualLayout();
    };
    tabEl.addEventListener("click", (e) => {
      if (tabDownPos && Math.hypot(e.clientX - tabDownPos.x, e.clientY - tabDownPos.y) >= 5) {
        tabDownPos = null;
        return;
      }
      tabDownPos = null;
      e.stopPropagation();
      toggleCollapse();
    });
    tabEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleCollapse();
      }
    });
    tabRow.appendChild(tabEl);

    const triggerCatHealth = (btn) => {
      triggerCategoryHealthCheck(btn, cat.name, it.appItems, (services) => {
        Object.entries(services || {}).forEach(([id, st]) => {
          const dot = allDots.get(id);
          if (!dot || !st) return;
          const isUp = st.status === "up";
          dot.classList.remove("online", "offline");
          dot.classList.add(isUp ? "online" : "offline");
          dot.title = isUp
            ? `En ligne · HTTP ${st.http_code || 200} · ${st.latency_ms} ms`
            : `Hors ligne · ${st.error || "Injoignable"}`;
        });
      });
    };

    if (state.editMode) {
      const actions = document.createElement("div");
      actions.className = "canvas-cat-tab-actions";
      actions.innerHTML = `
        <button type="button" class="widget-ctrl-btn" data-cat-add-app title="Ajouter une app dans cette catégorie">${iconSVG("plus", 12)}</button>
        <button type="button" class="widget-ctrl-btn" data-cat-display title="Affichage des icônes (nom, URL, disposition...)">${iconSVG("sliders", 12)}</button>
        <button type="button" class="widget-ctrl-btn cat-health-btn" data-cat-health title="Vérifier les statuts">${iconSVG("activity", 12)}</button>
        <button type="button" class="widget-ctrl-btn" data-cat-edit title="Renommer">${iconSVG("edit", 12)}</button>
        <button type="button" class="widget-ctrl-btn danger" data-cat-del title="Supprimer">${iconSVG("trash", 12)}</button>
      `;
      actions.querySelector("[data-cat-add-app]").addEventListener("click", (e) => {
        e.stopPropagation();
        openBookmarkModal(it.widget.id, it.categories, { category_id: cat.id });
      });
      actions.querySelector("[data-cat-display]").addEventListener("click", (e) => {
        e.stopPropagation();
        openCategoryDisplayModal(cat, it.widget, layout);
      });
      actions.querySelector("[data-cat-health]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        triggerCatHealth(e.currentTarget);
      });
      actions.querySelector("[data-cat-edit]").addEventListener("click", (e) => {
        e.stopPropagation();
        openCategoryModal(it.widget.id, cat);
      });
      actions.querySelector("[data-cat-del]").addEventListener("click", async (e) => {
        e.stopPropagation();
        const insideCount = it.appItems.length;
        const msg = insideCount > 0
          ? `Supprimer le cadre de catégorie "${cat.name}" ? Les ${insideCount} application(s) à l'intérieur resteront sur le dashboard en accès libre.`
          : `Supprimer la catégorie vide "${cat.name}" ?`;
        if (!confirm(msg)) return;
        try {
          // Conserver la position visuelle approximative des apps libérées sur le canvas
          it.appItems.forEach((bm) => {
            const innerR = layout[`b:${bm.id}`];
            layout[`b:${bm.id}`] = {
              x: Math.max(1, Math.min(CANVAS_COLS, (it.rect?.x || 1) + ((innerR?.x || 1) - 1))),
              y: Math.max(1, (it.rect?.y || 1) + ((innerR?.y || 1) - 1)),
              w: innerR?.w || 2,
              h: innerR?.h || 2,
              free: true,
            };
          });
          delete layout[it.key];
          delete layout[`cd:${cat.id}`];
          await saveCanvasLayout(layout);
          await api.deleteCategory(cat.id);
          renderGrid();
        } catch (err) {
          toast(err.message || "Erreur lors de la suppression");
        }
      });
      tabRow.appendChild(actions);
    }

    const panel = document.createElement("div");
    panel.className = "canvas-cat-panel";
    if (!state.editMode) {
      const healthBtn = document.createElement("button");
      healthBtn.type = "button";
      healthBtn.className = "widget-ctrl-btn cat-health-btn canvas-cat-panel-health";
      healthBtn.title = `Vérifier le statut des services de ${cat.name || "cette catégorie"}`;
      healthBtn.innerHTML = iconSVG("activity", 13);
      healthBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        triggerCatHealth(healthBtn);
      });
      panel.appendChild(healthBtn);
    }
    const innerGrid = document.createElement("div");
    innerGrid.className = `canvas-cat-grid${state.editMode ? " canvas-editing" : ""}`;
    innerGrid.dataset.catId = cat.id;
    const getCatCols = () => Math.max(1, it.rect.w);
    innerGrid.style.setProperty("--cat-cols", String(getCatCols()));
    panel.appendChild(innerGrid);

    tile.appendChild(tabRow);
    tile.appendChild(panel);

    // Placer les icônes à l'intérieur de la catégorie (même grille libre 2D + anti-collision)
    const appEntries = it.appItems.map((bm) => ({
      key: `b:${bm.id}`,
      bookmark: bm,
      def: { w: 2, h: 2 },
    }));
    const catPlaced = [];
    const childRefs = [];

    appEntries.forEach((ae) => {
      const r = layout[ae.key];
      if (r && Number.isFinite(Number(r.x)) && Number.isFinite(Number(r.y)) && Number.isFinite(Number(r.w)) && Number.isFinite(Number(r.h))) {
        const w = Math.max(1, Math.min(getCatCols(), Math.round(Number(r.w))));
        const h = Math.max(1, Math.min(CANVAS_MAX_ROWS, Math.round(Number(r.h))));
        const x = Math.max(1, Math.min(getCatCols() + 1 - w, Math.round(Number(r.x))));
        const y = Math.max(1, Math.round(Number(r.y)));
        ae.rect = { x, y, w, h };
        if (catPlaced.some((p) => canvasRectsOverlap(ae.rect, p))) {
          ae.rect = findFreeCanvasSlot(catPlaced, w, h, y, getCatCols());
          layout[ae.key] = { ...ae.rect, free: false };
          dirty = true;
        }
        catPlaced.push(ae.rect);
      }
    });

    appEntries.forEach((ae) => {
      if (ae.rect) return;
      const slot = findFreeCanvasSlot(catPlaced, ae.def.w, ae.def.h, 1, getCatCols());
      ae.rect = slot;
      layout[ae.key] = { ...slot, free: false };
      catPlaced.push(slot);
      dirty = true;
    });

    // Cases toujours carrées à l'intérieur des catégories (jamais écrasées, même sur 1 ligne)
    const getCatChrome = () => {
      if (getEffectiveCategoryDisplay(cat.id, it.widget, layout).hide_title) return 14;
      const measuredTab = tabRow.getBoundingClientRect().height;
      const tabH = measuredTab > 0 ? Math.ceil(measuredTab) : 24;
      return tabH + 16; // 12px padding (6+6) + 2px bordure + 2px marge de sécurité
    };
    const getInnerRowH = () => computeCategoryInnerRowHeight(innerGrid, getCatCols(), liveSquareSize, 6);
    const getCatMinH = () => computeCategoryMinHeight(appEntries, liveSquareSize, liveCanvasGap, getInnerRowH(), 6, getCatChrome());
    const syncInnerRowHeight = () => {
      const rowH = getInnerRowH();
      innerGrid.style.gridAutoRows = `${rowH}px`;
      if (window.innerWidth > 720) {
        const minH = getCatMinH();
        if (it.rect.h < minH) {
          it.rect = { ...it.rect, h: minH };
          applyCanvasTileRect(tile, it.rect, CANVAS_COLS);
          layout[it.key] = it.rect;
          pushDownOverlappingOuterItems(it.key, it.rect, items, layout);
        }
      }
    };
    catRowSyncers.push(syncInnerRowHeight);

    const syncCatMinHeight = (saveIfChanged = false) => {
      const minH = getCatMinH();
      if (it.rect.h < minH) {
        it.rect = { ...it.rect, h: minH };
        applyCanvasTileRect(tile, it.rect, CANVAS_COLS);
        layout[it.key] = it.rect;
        pushDownOverlappingOuterItems(it.key, it.rect, items, layout);
        if (saveIfChanged) saveCanvasLayout(layout);
        else dirty = true;
      }
      syncInnerRowHeight();
    };
    syncCatMinHeight(false);

    const getInnerMetrics = makeCanvasMetricsGetter(innerGrid, getCatCols);

    if (appEntries.length === 0) {
      const emptyCat = document.createElement("div");
      emptyCat.className = "canvas-cat-empty";
      emptyCat.textContent = state.editMode ? "Glissez une app ici ou cliquez sur + dans l'onglet" : "Aucune application";
      innerGrid.appendChild(emptyCat);
    }

    const disp = getEffectiveCategoryDisplay(cat.id, it.widget, layout);
    applyCategoryPanelOpacity(tile, disp);
    if (disp.hide_on_mobile) tile.classList.add("hide-on-mobile");
    if (disp.mobile_order !== null && disp.mobile_order !== undefined) {
      tile.dataset.mobileOrder = String(disp.mobile_order);
      tile.style.setProperty("--mobile-order", String(disp.mobile_order));
    }
    if (disp.hide_title) {
      tile.classList.add("cat-hide-title");
      tile.classList.remove("cat-collapsed");
    }

    appEntries.forEach((ae) => {
      const item = ae.bookmark;
      const appTile = document.createElement("div");
      ae.el = appTile;
      appTile.className = `canvas-tile bm-card${state.editMode ? " canvas-editing" : ""}`;
      applyAppTileOpacity(appTile, disp);
      applyCanvasTileRect(appTile, ae.rect, getCatCols());
      appTile.dataset.bmId = item.id;
      appTile.dataset.bmName = (item.name || "").toLowerCase();
      appTile.dataset.bmUrl = (item.url || "").toLowerCase();
      appTile.dataset.bmHref = item.url || "";
      renderAppCardContent(appTile, item, disp, it.categories, it.widget);

      attachFreeformInteractions(
        innerGrid,
        appTile,
        ae,
        getInnerMetrics,
        (rect, pushed = []) => {
          layout[ae.key] = { ...rect, free: false };
          pushed.forEach((s) => { layout[s.key] = { ...s.rect, free: false }; });
          syncCatMinHeight(false);
          saveCanvasLayout(layout);
        },
        () => {
          syncCatMinHeight(false);
        },
        {
          getSiblings: () => appEntries,
          appDrag: {
            outerCanvas: canvas,
            getOuterMetrics,
            getOuterItems: () => items,
            onDropInCategory: makeDropInCategoryHandler(item, ae.key),
            onDropOnOuter: async ({ rect }) => {
              try {
                await api.updateBookmark(item.id, {
                  widget_id: it.widget.id,
                  category_id: "",
                  name: item.name,
                  url: item.url,
                  icon_override: item.icon_override || "",
                  ping_enabled: !!item.ping_enabled,
                });
                layout[ae.key] = { ...rect, free: true };
                pushDownOverlappingOuterItems(ae.key, rect, items, layout);
                await saveCanvasLayout(layout);
                toast(`"${item.name}" détaché en icône libre`);
                renderGrid();
              } catch (err) {
                toast(err.message || "Impossible de sortir l'application");
              }
            },
          },
        }
      );
      innerGrid.appendChild(appTile);
      childRefs.push({ el: appTile, ae });
    });

    // Quand on redimensionne la fenêtre de catégorie (coin ou bords), adapter les colonnes internes et pousser les voisins
    attachFreeformInteractions(
      canvas,
      tile,
      it,
      getOuterMetrics,
      (rect, pushed = []) => {
        layout[it.key] = rect;
        pushed.forEach((s) => { layout[s.key] = s.rect; });
        syncInnerRowHeight();
        saveCanvasLayout(layout);
      },
      (rect) => {
        const nextCols = Math.max(1, rect.w);
        innerGrid.style.setProperty("--cat-cols", String(nextCols));
        childRefs.forEach(({ el, ae }) => applyCanvasTileRect(el, ae.rect, nextCols));
        innerGrid.style.gridAutoRows = `${computeCategoryInnerRowHeight(innerGrid, nextCols, liveSquareSize, 6)}px`;
      },
      {
        getMinHeight: () => getCatMinH(),
        getSiblings: () => items,
        edgeHandles: true,
      }
    );

    canvas.appendChild(tile);
  });

  // Ajustement visuel des catégories repliées (hauteur d'onglet uniquement, sans espace vide ni modification de la base)
  applyCollapsedVisualLayout = () => {
    const collapsedSet = getCollapsedCategories();
    const canCollapse = !state.editMode && window.innerWidth > 720;
    // Synchronise la classe repliée (désactivée en édition, sur mobile, ou si le titre est masqué)
    items.forEach((it) => {
      if (it.kind !== "category" || !it.el) return;
      const hidden = it.el.classList.contains("cat-hide-title");
      it.el.classList.toggle("cat-collapsed", canCollapse && !hidden && collapsedSet.has(it.category.id));
    });
    const hasCollapsed = items.some((it) => it.kind === "category" && it.el?.classList.contains("cat-collapsed"));
    if (!hasCollapsed || !canCollapse) {
      canvas.style.gridTemplateRows = "";
      items.forEach((it) => {
        if (it.el && it.rect) applyCanvasTileRect(it.el, it.rect, CANVAS_COLS);
      });
      return;
    }

    const sorted = items
      .filter((it) => it.el && it.rect)
      .slice()
      .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

    const visMap = new Map();
    const horizOverlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x;

    sorted.forEach((it) => {
      const isCol = it.kind === "category" && it.el?.classList.contains("cat-collapsed");
      const vh = isCol ? 1 : it.rect.h;
      let vy = it.rect.y;

      // Calculer la remontée possible si une catégorie repliée se trouve au-dessus dans les mêmes colonnes
      let hasCollapsedAbove = false;
      let maxVisBottomAbove = 0;
      let minOrigGapAbove = Infinity;

      sorted.forEach((prev) => {
        if (prev === it) return;
        const pv = visMap.get(prev.key);
        if (!pv) return;
        if (prev.rect.y + prev.rect.h <= it.rect.y && horizOverlap(prev.rect, it.rect)) {
          const origGap = it.rect.y - (prev.rect.y + prev.rect.h);
          if (origGap < minOrigGapAbove) minOrigGapAbove = origGap;
          if (pv.y + pv.h > maxVisBottomAbove) maxVisBottomAbove = pv.y + pv.h;
          if (prev.kind === "category" && prev.el?.classList.contains("cat-collapsed")) {
            hasCollapsedAbove = true;
          } else if (pv.y < prev.rect.y) {
            hasCollapsedAbove = true;
          }
        }
      });

      if (hasCollapsedAbove && maxVisBottomAbove > 0) {
        const preservedGap = Number.isFinite(minOrigGapAbove) ? minOrigGapAbove : 0;
        const candidateY = Math.max(1, maxVisBottomAbove + preservedGap);
        if (candidateY < vy) vy = candidateY;
      }

      // Sécurité anti-chevauchement avec tout élément déjà placé
      let safety = 0;
      while (safety < 50) {
        safety++;
        const cand = { x: it.rect.x, y: vy, w: it.rect.w, h: vh };
        const hit = Array.from(visMap.values()).find((pv) => canvasRectsOverlap(cand, pv));
        if (!hit) break;
        vy = hit.y + hit.h;
      }

      const finalVis = { x: it.rect.x, y: vy, w: it.rect.w, h: vh, isCollapsedCat: isCol };
      visMap.set(it.key, finalVis);
      applyCanvasTileRect(it.el, finalVis, CANVAS_COLS);
    });

    // Compresser à 30px toute ligne qui ne contient que des catégories repliées
    let maxRow = 1;
    visMap.forEach((v) => {
      if (v.y + v.h - 1 > maxRow) maxRow = v.y + v.h - 1;
    });
    const rowTracks = [];
    for (let r = 1; r <= maxRow; r++) {
      let hasAny = false;
      let allCollapsed = true;
      visMap.forEach((v) => {
        if (v.y <= r && v.y + v.h - 1 >= r) {
          hasAny = true;
          if (!v.isCollapsedCat) allCollapsed = false;
        }
      });
      rowTracks.push(hasAny && allCollapsed ? "30px" : `${liveSquareSize}px`);
    }
    canvas.style.gridTemplateRows = rowTracks.join(" ");
  };
  applyCollapsedVisualLayout();

  if (dirty) {
    saveCanvasLayout(layout);
  }

  // Polling léger des pastilles de statut (/api/services/health)
  if (allDots.size > 0) {
    const applyHealth = (services = {}) => {
      Object.entries(services).forEach(([id, st]) => {
        const dot = allDots.get(id);
        if (!dot || !st) return;
        const isUp = st.status === "up";
        dot.classList.remove("online", "offline");
        dot.classList.add(isUp ? "online" : "offline");
        dot.title = isUp
          ? `En ligne · HTTP ${st.http_code || 200} · ${st.latency_ms} ms`
          : `Hors ligne · ${st.error || "Injoignable"}`;
      });
    };
    const poll = () => {
      if (document.hidden) return;
      api.servicesHealth().then((r) => applyHealth(r?.services)).catch(() => {});
    };
    poll();
    const t = setInterval(poll, 30000);
    state.refreshTimers.set("__canvas_health__", t);
  }
}

async function renderBentoGrid(grid, visibleWidgets) {
  grid.classList.remove("editing-grid");
  const board = document.createElement("div");
  board.className = "bento-board";
  grid.appendChild(board);

  const bmWidgets = visibleWidgets.filter((w) => w.type === "bookmarks");
  const otherWidgets = visibleWidgets.filter((w) => w.type !== "bookmarks");
  const sizes = getBentoSizes();
  let draggedBm = null;

  // 1. Section Widgets (horloge, météo, stats, docker, uptime, etc.)
  if (otherWidgets.length > 0) {
    const sec = document.createElement("section");
    sec.className = "bento-section";
    sec.innerHTML = `
      <div class="bento-section-head">
        <span class="bento-section-title">Widgets</span>
        <div class="bento-section-actions">
          ${state.editMode ? `<button type="button" class="btn btn-ghost btn-sm" data-bento-add-widget>${iconSVG("plus", 13)} Widget</button>` : ""}
        </div>
      </div>
      <div class="bento-grid"></div>
    `;
    sec.querySelector("[data-bento-add-widget]")?.addEventListener("click", openAddWidgetModal);
    const wGrid = sec.querySelector(".bento-grid");

    otherWidgets.forEach((w) => {
      const meta = state.catalog.find((c) => c.type === w.type) || { icon: "layout-grid", name: w.type };
      const curSize = defaultWidgetBentoSize(w);
      const tile = document.createElement("div");
      tile.className = `bento-tile bento-widget-tile widget-card size-${curSize}${state.editMode ? " bento-editing" : ""}`;
      tile.dataset.widgetId = w.id;
      tile.dataset.widgetType = w.type;
      tile.dataset.widgetTitle = w.title;

      const linkedInt = w.integration_id ? state.integrations.find((i) => i.id === w.integration_id) : null;
      const titleHref = !state.editMode && linkedInt?.base_url ? linkedInt.base_url : "";
      const titleGroupHTML = titleHref
        ? `<a class="widget-title-group widget-title-link" href="${escHTML(titleHref)}" target="_blank" rel="noopener noreferrer" title="Ouvrir ${escHTML(w.title)}">
            <div class="widget-title-icon">${iconSVG(meta.icon, 14)}</div>
            <h2 class="widget-title">${escHTML(w.title)}</h2>
          </a>`
        : `<div class="widget-title-group">
            <div class="widget-title-icon">${iconSVG(meta.icon, 14)}</div>
            <h2 class="widget-title">${escHTML(w.title)}</h2>
          </div>`;

      tile.innerHTML = `
        <div class="widget-header">
          ${titleGroupHTML}
          <div class="widget-controls">
            <button class="widget-ctrl-btn" data-action="refresh" title="Rafraîchir">${iconSVG("refresh", 13)}</button>
            <button class="widget-ctrl-btn" data-action="edit" title="Configurer">${iconSVG("edit", 13)}</button>
          </div>
        </div>
        <div class="widget-body" data-body-for="${w.id}"><span class="muted">Chargement...</span></div>
      `;

      tile.querySelector('[data-action="refresh"]')?.addEventListener("click", () => refreshWidget(w.id, true));
      tile.querySelector('[data-action="edit"]')?.addEventListener("click", () => openEditWidgetModal(w));

      if (state.editMode) {
        tile.appendChild(buildBentoSizeBar(
          curSize,
          async (nextSz) => {
            w.config = { ...(w.config || {}), bento_size: nextSz };
            tile.className = tile.className.replace(/\bsize-(S|M|L|XL)\b/, `size-${nextSz}`);
            tile.querySelectorAll(".bento-size-btn").forEach((b) => b.classList.toggle("active", b.textContent === nextSz));
            try {
              await api.updateWidget(w.id, {
                tab_id: w.tab_id || "tab-default",
                title: w.title,
                col_span: w.col_span || 4,
                row_span: w.row_span || 3,
                integration_id: w.integration_id || null,
                config: w.config,
              });
            } catch (err) {
              toast(err.message);
            }
          },
          () => openEditWidgetModal(w),
          async () => {
            if (!confirm(`Supprimer le widget "${w.title}" ?`)) return;
            await api.deleteWidget(w.id);
            toast("Widget supprimé");
            await loadDashboard();
          }
        ));
      }

      wGrid.appendChild(tile);
      const bodyEl = tile.querySelector(`[data-body-for="${w.id}"]`);
      if (bodyEl) {
        if (w.type === "clock") {
          mountWidgetPayload(w, bodyEl, { status: "ok", data: { tz: w.config?.custom_tz || w.config?.tz || "Europe/Paris" } });
        } else if (w.type === "notes") {
          mountWidgetPayload(w, bodyEl, { status: "ok", data: { content: w.config?.content || "" } });
        } else if (state.payloadObjects?.has(w.id)) {
          mountWidgetPayload(w, bodyEl, state.payloadObjects.get(w.id));
        }
      }
      refreshWidget(w.id, false);
    });
    board.appendChild(sec);
  }

  // 2. Sections de favoris (1 catégorie = 1 section Bento fluide sans double cadre)
  const bmPayloads = await Promise.all(
    bmWidgets.map((w) => api.widgetData(w.id, false).then((p) => ({ w, p })).catch(() => ({ w, p: { data: { categories: [] } } })))
  );

  const allDots = new Map();
  bmPayloads.forEach(({ w, p }) => {
    const categories = p?.data?.categories || [];
    categories.forEach((cat) => {
      const sec = document.createElement("section");
      sec.className = "bento-section bm-cat-section";
      sec.dataset.catName = (cat.name || "").toLowerCase();
      sec.dataset.catId = cat.id;

      sec.innerHTML = `
        <div class="bento-section-head">
          <span class="bento-section-title">${escHTML(cat.name === "__free__" ? "Hors catégorie" : cat.name)}</span>
          <div class="bento-section-actions">
            <button type="button" class="btn btn-ghost btn-sm cat-health-btn" data-b-health title="Vérifier le statut des services de ${escHTML(cat.name)}">${iconSVG("activity", 13)} Vérifier le statut</button>
            ${state.editMode ? `
              <button type="button" class="btn btn-ghost btn-sm" data-b-add-app>${iconSVG("plus", 13)} App</button>
              <button type="button" class="btn btn-ghost btn-sm" data-b-add-spacer title="Ajouter une case vide">${iconSVG("square", 11)} Vide</button>
              <button type="button" class="widget-ctrl-btn" data-b-edit-cat title="Renommer">${iconSVG("edit", 13)}</button>
              <button type="button" class="widget-ctrl-btn danger" data-b-del-cat title="Supprimer">${iconSVG("trash", 13)}</button>
            ` : ""}
          </div>
        </div>
        <div class="bento-grid"></div>
      `;

      const bGrid = sec.querySelector(".bento-grid");
      sec.querySelector("[data-b-health]")?.addEventListener("click", (e) => {
        triggerCategoryHealthCheck(e.currentTarget, cat.name, cat.bookmarks || [], (services) => {
          Object.entries(services || {}).forEach(([id, st]) => {
            const dot = allDots.get(id);
            if (!dot || !st) return;
            const isUp = st.status === "up";
            dot.classList.remove("online", "offline");
            dot.classList.add(isUp ? "online" : "offline");
            dot.title = isUp
              ? `En ligne · HTTP ${st.http_code || 200} · ${st.latency_ms} ms`
              : `Hors ligne · ${st.error || "Injoignable"}`;
          });
        });
      });
      sec.querySelector("[data-b-add-app]")?.addEventListener("click", () => openBookmarkModal(w.id, categories, { category_id: cat.id }));
      sec.querySelector("[data-b-add-spacer]")?.addEventListener("click", async () => {
        await api.createBookmark({ category_id: cat.id, name: "Espace", url: "spacer://blank", icon_override: "", ping_enabled: false });
        renderGrid();
      });
      sec.querySelector("[data-b-edit-cat]")?.addEventListener("click", () => openCategoryModal(w.id, cat));
      sec.querySelector("[data-b-del-cat]")?.addEventListener("click", async () => {
        if (!confirm(`Supprimer la section "${cat.name}" et ses liens ?`)) return;
        await api.deleteCategory(cat.id);
        renderGrid();
      });

      const bindDropOnGrid = (el) => {
        if (!state.editMode) return;
        el.addEventListener("dragover", (e) => {
          if (!draggedBm) return;
          e.preventDefault();
          el.classList.add("bento-drag-over");
        });
        el.addEventListener("dragleave", () => el.classList.remove("bento-drag-over"));
        el.addEventListener("drop", async (e) => {
          if (!draggedBm) return;
          e.preventDefault();
          e.stopPropagation();
          el.classList.remove("bento-drag-over");
          const movedId = draggedBm.id;
          draggedBm = null;
          const ids = Array.from(bGrid.querySelectorAll("[data-bm-id]")).map((x) => x.dataset.bmId).filter((id) => id && id !== movedId);
          const targetId = el.dataset.bmId;
          const idx = targetId ? ids.indexOf(targetId) : -1;
          if (idx >= 0) ids.splice(idx, 0, movedId);
          else ids.push(movedId);
          await api.reorderBookmarks({ category_id: cat.id, order: ids });
          renderGrid();
        });
      };

      (cat.items || []).forEach((item) => {
        const isSpacer = String(item.url || "").startsWith("spacer://");
        const curSize = ["S", "M", "L", "XL"].includes(sizes[item.id]) ? sizes[item.id] : (isSpacer ? "S" : "M");
        const tile = document.createElement("div");
        tile.className = `bento-tile bm-card size-${curSize}${isSpacer ? " bento-spacer bm-spacer" : ""}${state.editMode ? " bento-editing" : ""}`;
        tile.dataset.bmId = item.id;
        tile.dataset.bmName = isSpacer ? "" : (item.name || "").toLowerCase();
        tile.dataset.bmUrl = isSpacer ? "" : (item.url || "").toLowerCase();
        tile.dataset.bmHref = isSpacer ? "" : (item.url || "");

        if (state.editMode) {
          tile.draggable = true;
          tile.addEventListener("dragstart", (e) => {
            if (e.target.closest("button")) { e.preventDefault(); return; }
            draggedBm = { id: item.id };
            tile.classList.add("bento-dragging");
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", item.id);
          });
          tile.addEventListener("dragend", () => {
            draggedBm = null;
            tile.classList.remove("bento-dragging");
            document.querySelectorAll(".bento-drag-over").forEach((el) => el.classList.remove("bento-drag-over"));
          });
          bindDropOnGrid(tile);
        }

        if (isSpacer) {
          if (state.editMode) {
            tile.textContent = "Vide";
            tile.appendChild(buildBentoSizeBar(
              curSize,
              async (nextSz) => {
                tile.className = tile.className.replace(/\bsize-(S|M|L|XL)\b/, `size-${nextSz}`);
                tile.querySelectorAll(".bento-size-btn").forEach((b) => b.classList.toggle("active", b.textContent === nextSz));
                await setBentoBookmarkSize(item.id, nextSz);
              },
              null,
              async () => { await api.deleteBookmark(item.id); renderGrid(); }
            ));
          }
          bGrid.appendChild(tile);
          return;
        }

        let host = item.url;
        try { host = new URL(item.url).host; } catch {}
        const iconURL = resolveAppIconURL(item.name, item.icon_override);
        const link = document.createElement(state.editMode ? "div" : "a");
        link.className = "bento-app";
        link.title = `${item.name} — ${host}`;
        if (!state.editMode) {
          link.href = item.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        }
        link.innerHTML = `
          <div class="bento-app-icon"><img src="${escHTML(iconURL)}" alt="${escHTML(item.name)}" loading="lazy" /></div>
          <div class="bento-app-info">
            <div class="bento-app-name">${escHTML(item.name)}</div>
            <div class="bento-app-host">${escHTML(host)}</div>
          </div>
        `;
        tile.appendChild(link);

        if (item.ping_enabled && !state.editMode) {
          const dot = document.createElement("span");
          dot.className = "ping-dot";
          dot.dataset.pingId = item.id;
          dot.title = "Vérification...";
          tile.appendChild(dot);
          allDots.set(item.id, dot);
        }

        if (state.editMode) {
          tile.appendChild(buildBentoSizeBar(
            curSize,
            async (nextSz) => {
              tile.className = tile.className.replace(/\bsize-(S|M|L|XL)\b/, `size-${nextSz}`);
              tile.querySelectorAll(".bento-size-btn").forEach((b) => b.classList.toggle("active", b.textContent === nextSz));
              await setBentoBookmarkSize(item.id, nextSz);
            },
            () => openBookmarkModal(w.id, categories, item),
            async () => { await api.deleteBookmark(item.id); renderGrid(); }
          ));
        }

        bGrid.appendChild(tile);
      });

      bindDropOnGrid(bGrid);
      board.appendChild(sec);
    });
  });

  // 3. Barre de création rapide en mode Édition
  if (state.editMode) {
    const foot = document.createElement("div");
    foot.className = "bento-footer-actions";
    foot.innerHTML = `
      <button type="button" class="btn btn-primary btn-sm" id="bento-new-section">${iconSVG("plus", 14)} Nouvelle section</button>
      <button type="button" class="btn btn-ghost btn-sm" id="bento-new-widget">${iconSVG("plus", 14)} Ajouter un widget</button>
      <button type="button" class="btn btn-ghost btn-sm" id="bento-check-health">${iconSVG("activity", 14)} Vérifier statuts</button>
    `;
    foot.querySelector("#bento-new-section").addEventListener("click", async () => {
      let targetBM = bmWidgets[0];
      if (!targetBM) {
        const created = await api.createWidget({
          tab_id: isTabsEnabled() ? state.activeTabId : (state.tabs[0]?.id || "tab-default"),
          type: "bookmarks",
          title: "Applications",
          col_span: 12,
        });
        state.widgets = await api.listWidgets();
        targetBM = state.widgets.find((x) => x.id === created.id) || state.widgets.find((x) => x.type === "bookmarks");
      }
      if (targetBM) openCategoryModal(targetBM.id);
    });
    foot.querySelector("#bento-new-widget").addEventListener("click", openAddWidgetModal);
    foot.querySelector("#bento-check-health").addEventListener("click", async () => {
      await api.refreshServicesHealth().catch(() => {});
      toast("Vérification des statuts lancée");
    });
    board.appendChild(foot);
  }

  // 4. Polling léger instantané des pastilles de statut (/api/services/health)
  if (allDots.size > 0) {
    const applyHealth = (services = {}) => {
      Object.entries(services).forEach(([id, st]) => {
        const dot = allDots.get(id);
        if (!dot || !st) return;
        const isUp = st.status === "up";
        dot.classList.remove("online", "offline");
        dot.classList.add(isUp ? "online" : "offline");
        dot.title = isUp
          ? `En ligne · HTTP ${st.http_code || 200} · ${st.latency_ms} ms`
          : `Hors ligne · ${st.error || "Injoignable"}`;
      });
    };
    const poll = () => {
      if (document.hidden) return;
      api.servicesHealth().then((r) => applyHealth(r?.services)).catch(() => {});
    };
    poll();
    const t = setInterval(poll, 30000);
    state.refreshTimers.set("__bento_health__", t);
  }
}

function renderGrid() {
  state.cleanups.forEach((fn) => fn());
  state.cleanups.clear();
  state.refreshTimers.forEach((t) => clearInterval(t));
  state.refreshTimers.clear();
  // Hydrate le cache localStorage une seule fois pour affichage instantané (stale-while-revalidate)
  if (!state.payloadObjects) {
    state.payloadObjects = loadCachedPayloads();
  }

  const grid = $("dashboard-grid");
  grid.innerHTML = "";
  grid.classList.toggle("editing-grid", state.editMode);

  const visibleWidgets = isTabsEnabled()
    ? state.widgets.filter((w) => (w.tab_id || "tab-default") === state.activeTabId)
    : state.widgets;

  renderCanvasGrid(grid, visibleWidgets);
  return;

  if (visibleWidgets.length === 0) {
    grid.innerHTML = `
      <div class="glass-card widget-card" style="--col-start:1;--col-span:12;--row-start:1;--row-span:1;text-align:center;padding:42px;">
        <p class="muted" style="margin-bottom:14px;">${isTabsEnabled() ? "Cet onglet est vide. Ajoutez-y un widget ou déplacez-en un existant." : "Votre dashboard est vide. Ajoutez votre premier widget."}</p>
        <button id="empty-add" class="btn btn-primary" style="margin:0 auto;">Ajouter un widget</button>
      </div>
    `;
    $("empty-add")?.addEventListener("click", openAddWidgetModal);
    return;
  }

  ensure2DLayout(visibleWidgets);

  visibleWidgets.forEach((w) => {
    const meta = state.catalog.find((c) => c.type === w.type) || { icon: "layout-grid", name: w.type };
    const card = document.createElement("section");
    const isFramelessBM = w.type === "bookmarks" && w.config?.frameless !== false;
    card.className = `glass-card widget-card${state.editMode ? " editing" : ""}${w.config?.hide_header ? " hide-tile-header" : ""}${isFramelessBM ? " bm-frameless" : ""}`;
    card.style.setProperty("--col-start", String(w.grid_x || 1));
    card.style.setProperty("--col-span", String(w.col_span || 4));
    card.style.setProperty("--row-start", String(w.grid_y || 1));
    card.style.setProperty("--row-span", String(w.row_span || 1));
    if (w.config?.card_opacity !== undefined && w.config?.card_opacity !== null && w.config?.card_opacity !== "") {
      card.style.setProperty("--card-opacity", String(Number(w.config.card_opacity) / 100));
    }
    if (w.config?.card_radius !== undefined && w.config?.card_radius !== null && w.config?.card_radius !== "") {
      card.style.borderRadius = `${Number(w.config.card_radius)}px`;
    }
    if (w.config?.card_blur !== undefined && w.config?.card_blur !== null && w.config?.card_blur !== "") {
      const b = Number(w.config.card_blur);
      card.style.backdropFilter = b > 0 ? `blur(${b}px)` : "none";
      card.style.webkitBackdropFilter = b > 0 ? `blur(${b}px)` : "none";
    }
    card.dataset.widgetId = w.id;
    card.dataset.widgetType = w.type;
    card.dataset.widgetTitle = w.title;
    card.draggable = false;

    card.innerHTML = `
      <div class="widget-header">
        <div class="widget-title-group">
          <div class="widget-title-icon">${iconSVG(meta.icon, 15)}</div>
          <h2 class="widget-title">${escHTML(w.title)}</h2>
        </div>
        <div class="widget-controls">
          <button class="widget-ctrl-btn" data-action="refresh" title="Rafraîchir">${iconSVG("refresh", 14)}</button>
          <button class="widget-ctrl-btn" data-action="edit" title="Configurer">${iconSVG("edit", 14)}</button>
          ${state.editMode ? `<button class="widget-ctrl-btn" data-action="duplicate" title="Dupliquer">${iconSVG("copy", 14)}</button>` : ""}
          ${state.editMode ? `<button class="widget-ctrl-btn danger" data-action="delete" title="Supprimer">${iconSVG("trash", 14)}</button>` : ""}
        </div>
      </div>
      <div class="widget-body" data-body-for="${w.id}">
        <span class="muted">Chargement...</span>
      </div>
      ${state.editMode ? `
        <div class="resize-edge n" data-resize-dir="n"></div>
        <div class="resize-edge s" data-resize-dir="s"></div>
        <div class="resize-edge e" data-resize-dir="e"></div>
        <div class="resize-edge w" data-resize-dir="w"></div>
        <div class="resize-edge nw" data-resize-dir="nw"></div>
        <div class="resize-edge ne" data-resize-dir="ne"></div>
        <div class="resize-edge sw" data-resize-dir="sw"></div>
        <div class="resize-edge se" data-resize-dir="se" title="Glisser n'importe quel bord ou coin pour redimensionner">
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <path d="M11 5L5 11"/><path d="M11 9L9 11"/>
          </svg>
        </div>
      ` : ""}
    `;

    card.querySelector('[data-action="refresh"]').addEventListener("click", () => refreshWidget(w.id, true));
    card.querySelector('[data-action="edit"]').addEventListener("click", () => openEditWidgetModal(w));
    card.querySelector('[data-action="duplicate"]')?.addEventListener("click", async () => {
      try {
        await api.duplicateWidget(w.id);
        toast("Widget dupliqué");
        await loadDashboard();
      } catch (err) {
        toast(err.message);
      }
    });
    card.querySelector('[data-action="delete"]')?.addEventListener("click", async () => {
      if (!confirm(`Supprimer le widget "${w.title}" ?`)) return;
      await api.deleteWidget(w.id);
      toast("Widget supprimé");
      await loadDashboard();
    });

    if (state.editMode) {
      bindDragHandlers(card, w, visibleWidgets);
      bindResizeHandle(card, w, visibleWidgets);
    }

    grid.appendChild(card);

    // Pré-rendu instantané : widgets locaux (horloge, notes) ou dernière donnée en cache
    const bodyEl = card.querySelector(`[data-body-for="${w.id}"]`);
    if (bodyEl) {
      if (w.type === "clock") {
        mountWidgetPayload(w, bodyEl, { status: "ok", data: { tz: w.config?.custom_tz || w.config?.tz || "Europe/Paris" } });
      } else if (w.type === "notes") {
        mountWidgetPayload(w, bodyEl, { status: "ok", data: { content: w.config?.content || "" } });
      } else if (state.payloadObjects?.has(w.id)) {
        mountWidgetPayload(w, bodyEl, state.payloadObjects.get(w.id));
      }
    }

    refreshWidget(w.id, false);

    const intervalSec = Number(w.config?.refresh_interval_sec || 0);
    if (intervalSec >= 15) {
      const t = setInterval(() => {
        if (!document.hidden) refreshWidget(w.id, false);
      }, intervalSec * 1000);
      state.refreshTimers.set(w.id, t);
    }
  });
}

async function refreshWidget(widgetId, force = false) {
  const widget = state.widgets.find((w) => w.id === widgetId);
  const body = document.querySelector(`[data-body-for="${widgetId}"]`);
  if (!widget || !body) return;

  try {
    const payload = await api.widgetData(widgetId, force);
    const serialized = JSON.stringify(payload?.data ?? payload);
    if (!force && widget.type !== "clock" && state.lastPayloads.get(widgetId) === serialized && body.dataset.rendered === "1") {
      return;
    }
    state.lastPayloads.set(widgetId, serialized);
    if (!state.payloadObjects) state.payloadObjects = loadCachedPayloads();
    state.payloadObjects.set(widgetId, payload);
    saveCachedPayloads(state.payloadObjects);

    body.dataset.rendered = "1";
    mountWidgetPayload(widget, body, payload);
  } catch (err) {
    if (!state.payloadObjects?.has(widgetId)) {
      body.innerHTML = `<div class="degraded-box"><span class="status-pill offline"><span class="status-dot"></span>Erreur</span><div class="muted">${err.message}</div></div>`;
    }
  }
}

async function persistVisibleLayout(visibleWidgets, message) {
  const items = visibleWidgets.map((w) => ({
    id: w.id,
    grid_x: w.grid_x,
    grid_y: w.grid_y,
    col_span: w.col_span,
    row_span: w.row_span,
  }));
  await api.saveLayout(items);
  if (message) toast(message);
}

// Déplacement libre 2D par PointerEvents (supporte les espaces vides et le placement sous/après le dernier cadre)
function bindDragHandlers(card, widget, visibleWidgets) {
  const header = card.querySelector(".widget-header");
  if (!header) return;

  header.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    e.preventDefault();

    const grid = $("dashboard-grid");
    const gridRect = grid.getBoundingClientRect();
    const colUnit = (gridRect.width + GRID_GAP_PX) / 12;
    const rowUnit = GRID_ROW_UNIT;

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = widget.grid_x || 1;
    const origY = widget.grid_y || 1;
    let targetX = origX;
    let targetY = origY;
    let moved = false;

    const ghost = document.createElement("div");
    ghost.className = "widget-drop-ghost";
    ghost.style.setProperty("--col-start", String(origX));
    ghost.style.setProperty("--col-span", String(widget.col_span));
    ghost.style.setProperty("--row-start", String(origY));
    ghost.style.setProperty("--row-span", String(widget.row_span));
    ghost.textContent = `Col ${origX} · Lig ${origY}`;

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) {
        moved = true;
        card.classList.add("dragging-live");
        grid.appendChild(ghost);
      }

      card.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;

      // Détecte le survol d'un onglet pour déplacer le widget vers un autre onglet
      document.querySelectorAll("#tabs-bar .tab-btn").forEach((b) => b.classList.remove("tab-drag-over"));
      const hoveredTab = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#tabs-bar .tab-btn");
      if (hoveredTab && hoveredTab.dataset.tabId && hoveredTab.dataset.tabId !== (widget.tab_id || "tab-default")) {
        hoveredTab.classList.add("tab-drag-over");
      }

      const nextX = Math.min(13 - widget.col_span, Math.max(1, origX + Math.round(dx / colUnit)));
      const nextY = Math.max(1, origY + Math.round(dy / rowUnit));
      if (nextX !== targetX || nextY !== targetY) {
        targetX = nextX;
        targetY = nextY;
        ghost.style.setProperty("--col-start", String(targetX));
        ghost.style.setProperty("--row-start", String(targetY));
        ghost.textContent = `Col ${targetX} · Lig ${targetY} (${widget.col_span}×${widget.row_span})`;
      }
    };

    const onUp = async (ev) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const dropTabBtn = moved ? document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#tabs-bar .tab-btn") : null;
      document.querySelectorAll("#tabs-bar .tab-btn").forEach((b) => b.classList.remove("tab-drag-over"));
      card.style.transform = "";
      card.classList.remove("dragging-live");
      if (ghost.parentNode) ghost.remove();

      if (dropTabBtn && dropTabBtn.dataset.tabId && dropTabBtn.dataset.tabId !== (widget.tab_id || "tab-default")) {
        const destTabId = dropTabBtn.dataset.tabId;
        const destTabName = state.tabs.find((t) => t.id === destTabId)?.name || "l'onglet";
        try {
          await api.updateWidget(widget.id, {
            tab_id: destTabId,
            title: widget.title,
            col_span: widget.col_span,
            row_span: widget.row_span,
            integration_id: widget.integration_id,
            config: widget.config,
          });
          widget.tab_id = destTabId;
          renderGrid();
          toast(`Déplacé vers "${destTabName}"`);
        } catch (err) {
          toast(err.message);
        }
        return;
      }

      if (moved && (targetX !== origX || targetY !== origY)) {
        widget.grid_x = targetX;
        widget.grid_y = targetY;
        resolveCollisions(visibleWidgets, widget);
        renderGrid();
        try {
          await persistVisibleLayout(visibleWidgets, `Placé en Col ${widget.grid_x}, Lig ${widget.grid_y}`);
        } catch (err) {
          toast(err.message);
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
}

function bindResizeHandle(card, widget, visibleWidgets) {
  const handles = card.querySelectorAll("[data-resize-dir]");
  if (!handles.length) return;

  handles.forEach((handle) => {
    const dir = handle.dataset.resizeDir;
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const grid = $("dashboard-grid");
      const gridRect = grid.getBoundingClientRect();
      const colWidth = (gridRect.width + GRID_GAP_PX) / 12;
      const rowUnit = GRID_ROW_UNIT;

      const startMouseX = e.clientX;
      const startMouseY = e.clientY;
      const startX = Number(widget.grid_x || 1);
      const startY = Number(widget.grid_y || 1);
      const startCols = Number(widget.col_span || 4);
      const startRows = Number(widget.row_span || 3);

      let curX = startX;
      let curY = startY;
      let curCols = startCols;
      let curRows = startRows;

      card.classList.add("resizing");
      const badge = document.createElement("div");
      badge.className = "widget-resize-badge";
      badge.textContent = `${curCols} col × ${curRows}`;
      card.appendChild(badge);

      const minCols = minColsForWidget(widget);
      const onMove = (ev) => {
        const dCols = Math.round((ev.clientX - startMouseX) / colWidth);
        const dRows = Math.round((ev.clientY - startMouseY) / rowUnit);

        let nextX = startX;
        let nextY = startY;
        let nextCols = startCols;
        let nextRows = startRows;

        if (dir.includes("e")) {
          nextCols = Math.min(13 - startX, Math.max(minCols, startCols + dCols));
        }
        if (dir.includes("w")) {
          const clamped = Math.min(startCols - minCols, Math.max(-(startX - 1), dCols));
          nextX = startX + clamped;
          nextCols = startCols - clamped;
        }
        if (dir.includes("s")) {
          nextRows = Math.min(MAX_ROW_SPAN, Math.max(1, startRows + dRows));
        }
        if (dir.includes("n")) {
          const clamped = Math.min(startRows - 1, Math.max(-(startY - 1), dRows));
          nextY = startY + clamped;
          nextRows = startRows - clamped;
        }

        if (nextX !== curX || nextY !== curY || nextCols !== curCols || nextRows !== curRows) {
          curX = nextX;
          curY = nextY;
          curCols = nextCols;
          curRows = nextRows;
          card.style.setProperty("--col-start", String(curX));
          card.style.setProperty("--col-span", String(curCols));
          card.style.setProperty("--row-start", String(curY));
          card.style.setProperty("--row-span", String(curRows));
          badge.textContent = `${curCols} col × ${curRows}`;
        }
      };

      const onUp = async () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        card.classList.remove("resizing");
        badge.remove();

        if (curX !== startX || curY !== startY || curCols !== startCols || curRows !== startRows) {
          widget.grid_x = curX;
          widget.grid_y = curY;
          widget.col_span = curCols;
          widget.row_span = curRows;
          resolveCollisions(visibleWidgets, widget);
          renderGrid();
          try {
            await persistVisibleLayout(visibleWidgets, `Taille enregistrée (${curCols} col × ${curRows})`);
          } catch (err) {
            toast(err.message);
          }
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  });
}

// --- Modales de configuration 100% UI ---

const NATIVE_WIDGET_FOR_TYPE = {
  jellyfin: "jellyfin",
  immich: "immich",
  komga: "komga",
  audiobookshelf: "audiobookshelf",
  proxmox: "proxmox",
  radarr: "radarr",
  sonarr: "sonarr",
  seerr: "seerr",
  jellyseerr: "seerr",
  overseerr: "seerr",
  downloads: "downloads",
  qbittorrent: "downloads",
  sabnzbd: "downloads",
  dns: "dns",
  "adguard-home": "dns",
  "pi-hole": "dns",
  pbs: "pbs",
  "proxmox-backup-server": "pbs",
};

function integrationMatchesWidget(integ, integrationType) {
  if (!integ) return false;
  if (!integrationType || integrationType === "any") return true;
  if (integrationType === "seerr") {
    return ["seerr", "jellyseerr", "overseerr"].includes(integ.type);
  }
  if (integrationType === "downloads") {
    return ["downloads", "qbittorrent", "sabnzbd"].includes(integ.type);
  }
  if (integrationType === "dns") {
    return ["dns", "adguard-home", "pi-hole"].includes(integ.type);
  }
  if (integrationType === "proxmox-backup-server" || integrationType === "pbs") {
    return ["proxmox-backup-server", "pbs"].includes(integ.type);
  }
  return integ.type === integrationType;
}

function openQuickConnectWidgetModal({ title, presetId, widgetType, defaultColSpan, onBack }) {
  const preset =
    state.presets.find((p) => p.id === presetId) ||
    (presetId === "downloads" ? state.presets.find((p) => p.id === "qbittorrent") : null) ||
    (presetId === "dns" ? state.presets.find((p) => p.id === "adguard-home") : null) ||
    null;
  const effType = preset?.id || (presetId === "downloads" ? "qbittorrent" : (presetId === "dns" ? "adguard-home" : presetId));
  const effName = title || preset?.name || effType;

  const variantOptions =
    presetId === "downloads" ? [["qbittorrent", "qBittorrent"], ["sabnzbd", "SABnzbd"]] :
    presetId === "dns" ? [["adguard-home", "AdGuard Home"], ["pi-hole", "Pi-hole"]] :
    null;

  const form = document.createElement("form");
  form.className = "form-stack";
  form.innerHTML = `
    <p class="muted" style="font-size:0.84rem;margin:0;">
      Connectez votre serveur <strong>${escHTML(effName)}</strong> en 1 étape — le widget sera ajouté automatiquement sur votre dashboard.
    </p>
    ${preset?.auth_hint ? `<div class="preset-hint">${escHTML(preset.auth_hint)}</div>` : ""}
    ${variantOptions ? `
      <div class="field">
        <label>Service</label>
        <select class="select" name="service_variant">
          ${variantOptions.map(([v, l], idx) => `<option value="${v}" ${idx === 0 ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </div>
    ` : ""}
    <div class="field">
      <label>URL de votre serveur ${escHTML(effName)}</label>
      <input class="input" name="base_url" value="${escHTML(preset?.default_url || "http://")}" placeholder="http://192.168.1.x:..." required />
    </div>
    <div class="field">
      <label>Clé API / Token</label>
      <input class="input" type="password" name="secret" placeholder="${escHTML(preset?.auth_hint || "Collez votre clé API")}" />
    </div>
    <label class="checkbox-row">
      <input type="checkbox" name="skip_tls_verify" ${preset?.skip_tls_verify ? "checked" : ""} />
      <span>Ignorer les certificats TLS auto-signés (homelab LAN)</span>
    </label>
    <div id="qc-test-result" class="muted" style="font-size:0.82rem;"></div>
    <div class="form-actions" style="justify-content:space-between;">
      <button type="button" class="btn btn-ghost" id="qc-back">← Retour</button>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-ghost" id="qc-test">Tester</button>
        <button type="submit" class="btn btn-primary">Connecter &amp; Ajouter</button>
      </div>
    </div>
  `;

  form.querySelector("#qc-back").addEventListener("click", () => {
    if (onBack) onBack();
    else closeModal();
  });

  form.querySelector("#qc-test").addEventListener("click", async () => {
    const fd = new FormData(form);
    const box = form.querySelector("#qc-test-result");
    box.className = "muted";
    box.textContent = "Test de connexion en cours...";
    try {
      const res = await api.testIntegration({
        base_url: fd.get("base_url"),
        auth_type: preset?.auth_type || "header",
        auth_header: preset?.auth_header || "X-Api-Key",
        auth_prefix: preset?.auth_prefix || "",
        secret: fd.get("secret") || "",
        skip_tls_verify: form.querySelector('[name="skip_tls_verify"]').checked,
        test_path: preset?.endpoints?.[0]?.path || "/",
      });
      if (res.ok) {
        box.className = "";
        box.innerHTML = `<span class="status-pill"><span class="status-dot"></span>Connexion réussie (${res.latency_ms} ms)</span>`;
      } else {
        box.className = "form-error";
        box.textContent = `Échec (${res.latency_ms} ms) : ${res.error}`;
      }
    } catch (err) {
      box.className = "form-error";
      box.textContent = err.message;
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const chosenType = fd.get("service_variant") || effType;
    const chosenPreset = state.presets.find((p) => p.id === chosenType) || preset;
    try {
      const createdInt = await api.createIntegration({
        type: chosenType,
        name: chosenPreset?.name || effName,
        base_url: fd.get("base_url"),
        auth_type: chosenPreset?.auth_type || "header",
        auth_header: chosenPreset?.auth_header || "X-Api-Key",
        auth_prefix: chosenPreset?.auth_prefix || "",
        secret: fd.get("secret") || "",
        cache_ttl_sec: chosenPreset?.cache_ttl_sec || 120,
        skip_tls_verify: form.querySelector('[name="skip_tls_verify"]').checked,
      });
      state.integrations = await api.listIntegrations();
      const targetTab = isTabsEnabled() ? state.activeTabId : (state.tabs[0]?.id || "tab-default");
      const nativeType = NATIVE_WIDGET_FOR_TYPE[chosenType] || widgetType;
      if (nativeType && nativeType !== "customapi") {
        await api.createWidget({
          tab_id: targetTab,
          type: nativeType,
          title: chosenPreset?.name || effName,
          col_span: defaultColSpan || 6,
          integration_id: createdInt.id,
        });
      } else {
        await api.createWidget({
          tab_id: targetTab,
          type: "customapi",
          title: chosenPreset?.name || effName,
          col_span: defaultColSpan || 4,
          integration_id: createdInt.id,
          config: {
            preset: chosenPreset?.id || chosenType,
            icon: chosenPreset?.icon || chosenType,
            endpoints: chosenPreset?.endpoints || [{ key: "main", path: "/" }],
            metrics: chosenPreset?.metrics || [],
          },
        });
      }
      closeModal();
      toast(`${chosenPreset?.name || effName} connecté et ajouté !`);
      await loadDashboard();
    } catch (err) {
      toast(err.message || "Erreur lors de la connexion");
    }
  });

  openModal(`Connecter ${effName}`, form);
}

function openAddWidgetModal() {
  const categoryOf = (meta) => {
    if (meta._isIntegration) return "integrations";
    if (meta._isPreset) return "apps";
    if (["sysinfo", "docker", "proxmox", "pbs", "dns", "uptime", "wol", "customapi"].includes(meta.type)) return "infra";
    if (["jellyfin", "immich", "komga", "audiobookshelf", "radarr", "sonarr", "seerr", "downloads", "rss", "ical"].includes(meta.type)) return "media";
    return "utils";
  };

  // 1. Intégrations déjà connectées (ajout en 1 clic)
  const integrationEntries = (state.integrations || []).map((integ) => {
    const p = state.presets.find((pr) => pr.id === integ.type) || null;
    const nativeType = NATIVE_WIDGET_FOR_TYPE[integ.type] || null;
    const catMeta = nativeType ? state.catalog.find((c) => c.type === nativeType) : null;
    return {
      _isIntegration: true,
      _integration: integ,
      _preset: p,
      type: nativeType || "customapi",
      name: integ.name || p?.name || integ.type,
      description: catMeta?.description
        ? `${catMeta.description} · ${integ.base_url}`
        : (p?.description ? `${p.description} · ${integ.base_url}` : `Service connecté (${integ.type}) · ${integ.base_url}`),
      icon: catMeta?.icon || p?.icon || integ.type,
      icon_url: p?.icon ? resolveAppIconURL(p.icon) : "",
      default_col_span: catMeta?.default_col_span || 4,
    };
  });

  // 2. Presets d'apps non encore connectés (ajout + connexion en 1 étape sans passer par Intégrations)
  const nativePresetIds = new Set(Object.keys(NATIVE_WIDGET_FOR_TYPE));
  const presetEntries = (state.presets || [])
    .filter((p) => !nativePresetIds.has(p.id))
    .map((p) => ({
      _isPreset: true,
      _preset: p,
      type: "customapi",
      name: p.name,
      description: p.description,
      icon: p.icon,
      icon_url: resolveAppIconURL(p.icon),
      default_col_span: 4,
    }));

  const allEntries = [...integrationEntries, ...state.catalog, ...presetEntries];

  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <div class="wg-toolbar">
      <div class="wg-search-wrap">
        ${iconSVG("search", 16)}
        <input type="search" class="wg-search-input" id="wg-search" placeholder="Rechercher un widget ou une application (Radarr, Sonarr, Seerr, Jellyfin, Docker...)" autofocus />
      </div>
      <div class="wg-filters" id="wg-filters">
        <button type="button" class="wg-pill active" data-wg-cat="all">Tous (${allEntries.length})</button>
        ${integrationEntries.length > 0 ? `<button type="button" class="wg-pill" data-wg-cat="integrations">Connectés (${integrationEntries.length})</button>` : ""}
        <button type="button" class="wg-pill" data-wg-cat="media">Médias &amp; *arr</button>
        <button type="button" class="wg-pill" data-wg-cat="infra">Système &amp; Infra</button>
        <button type="button" class="wg-pill" data-wg-cat="apps">Autres apps (${presetEntries.length})</button>
        <button type="button" class="wg-pill" data-wg-cat="utils">Utilitaires</button>
      </div>
    </div>
    <div class="wg-grid" id="wg-grid"></div>
  `;

  const grid = wrap.querySelector("#wg-grid");
  const searchInp = wrap.querySelector("#wg-search");
  let activeCat = "all";

  const renderCards = () => {
    const q = (searchInp.value || "").trim().toLowerCase();
    grid.innerHTML = "";
    const filtered = allEntries.filter((meta) => {
      if (activeCat !== "all" && categoryOf(meta) !== activeCat) return false;
      if (q) {
        const hay = `${meta.name} ${meta.type} ${meta._integration?.type || ""} ${meta._preset?.id || ""} ${meta.description}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });

    if (!filtered.length) {
      grid.innerHTML = `<p class="muted" style="grid-column:1/-1;text-align:center;padding:24px 0;">Aucun widget ne correspond à « ${q} ».</p>`;
      return;
    }

    filtered.forEach((meta) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wg-card";
      const iconHTML = (meta._isIntegration || meta._isPreset) && meta.icon_url
        ? `<img src="${meta.icon_url}" alt="" style="width:20px;height:20px;object-fit:contain;" onerror="this.style.display='none'" />`
        : iconSVG(meta.icon, 19);
      const badgeText = meta._isIntegration
        ? "Connecté"
        : (meta._isPreset ? "App" : (categoryOf(meta) === "infra" ? "Infra" : (categoryOf(meta) === "media" ? "Média" : "Utilitaire")));
      const hasConn = meta._isIntegration || !meta.requires_integration || meta.integration_type === "any"
        || state.integrations.some((i) => integrationMatchesWidget(i, meta.integration_type));
      btn.innerHTML = `
        <div class="wg-card-top">
          <div class="wg-icon">${iconHTML}</div>
          <span class="wg-badge">${badgeText}</span>
        </div>
        <div class="wg-title">${escHTML(meta.name)}</div>
        <div class="wg-desc">${escHTML(meta.description)}</div>
        <div class="wg-cta">${iconSVG("plus", 13)} ${hasConn && !meta._isPreset ? "Ajouter" : "Connecter & Ajouter"}</div>
      `;
      btn.addEventListener("click", async () => {
        const targetTab = isTabsEnabled() ? state.activeTabId : (state.tabs[0]?.id || "tab-default");
        if (meta._isIntegration) {
          const integ = meta._integration;
          const p = meta._preset;
          const nativeType = NATIVE_WIDGET_FOR_TYPE[integ.type];
          if (nativeType) {
            await api.createWidget({
              tab_id: targetTab,
              type: nativeType,
              title: integ.name || meta.name,
              col_span: meta.default_col_span,
              integration_id: integ.id,
            });
          } else {
            await api.createWidget({
              tab_id: targetTab,
              type: "customapi",
              title: integ.name || p?.name || integ.type,
              col_span: meta.default_col_span,
              integration_id: integ.id,
              config: {
                preset: p?.id || "custom",
                icon: p?.icon || integ.type,
                endpoints: p?.endpoints || [{ key: "main", path: "/" }],
                metrics: p?.metrics || [],
              },
            });
          }
          closeModal();
          toast(`Widget "${meta.name}" ajouté`);
          await loadDashboard();
          return;
        }

        if (meta._isPreset) {
          const p = meta._preset;
          const existing = state.integrations.find((i) => i.type === p.id);
          if (existing) {
            await api.createWidget({
              tab_id: targetTab,
              type: "customapi",
              title: existing.name || p.name,
              col_span: 4,
              integration_id: existing.id,
              config: {
                preset: p.id,
                icon: p.icon,
                endpoints: p.endpoints || [{ key: "main", path: "/" }],
                metrics: p.metrics || [],
              },
            });
            closeModal();
            toast(`Widget "${p.name}" ajouté`);
            await loadDashboard();
          } else {
            openQuickConnectWidgetModal({
              title: p.name,
              presetId: p.id,
              widgetType: "customapi",
              defaultColSpan: 4,
              onBack: openAddWidgetModal,
            });
          }
          return;
        }

        const matchingInt = meta.requires_integration
          ? state.integrations.find((i) => integrationMatchesWidget(i, meta.integration_type))
          : null;

        // Si le widget natif demande une intégration et qu'elle n'existe pas encore → connexion directe en 1 étape !
        if (meta.requires_integration && meta.integration_type !== "any" && !matchingInt) {
          openQuickConnectWidgetModal({
            title: meta.name,
            presetId: meta.integration_type,
            widgetType: meta.type,
            defaultColSpan: meta.default_col_span,
            onBack: openAddWidgetModal,
          });
          return;
        }

        const created = await api.createWidget({
          tab_id: targetTab,
          type: meta.type,
          title: meta.name,
          col_span: meta.default_col_span,
          integration_id: matchingInt ? matchingInt.id : null,
        });
        closeModal();
        toast(`Widget "${meta.name}" ajouté`);
        await loadDashboard();
        if ((meta.type === "customapi" || meta.type === "actions") && created?.id) {
          const wObj = state.widgets.find((x) => x.id === created.id);
          if (wObj) openEditWidgetModal(wObj);
        }
      });
      grid.appendChild(btn);
    });
  };

  wrap.querySelectorAll("[data-wg-cat]").forEach((pill) => {
    pill.addEventListener("click", () => {
      activeCat = pill.dataset.wgCat;
      wrap.querySelectorAll("[data-wg-cat]").forEach((p) => p.classList.toggle("active", p === pill));
      renderCards();
    });
  });
  searchInp.addEventListener("input", renderCards);

  renderCards();
  openModal("Ajouter un widget", wrap, { wide: true });
  setTimeout(() => searchInp.focus(), 60);
}

function openEditWidgetModal(widget) {
  const meta = state.catalog.find((c) => c.type === widget.type);
  const form = document.createElement("form");
  form.className = "form-stack";
  const curRefresh = Number(widget.config?.refresh_interval_sec || 0);

  let fieldsHTML = `
    <div class="field">
      <label>Titre du widget</label>
      <input class="input" name="title" value="${escHTML(widget.title)}" required />
    </div>
    <div class="field">
      <label>Rafraîchissement auto</label>
      <select class="select" name="refresh_interval_sec">
        <option value="0" ${curRefresh === 0 ? "selected" : ""}>Manuel uniquement</option>
        <option value="30" ${curRefresh === 30 ? "selected" : ""}>Toutes les 30 s</option>
        <option value="60" ${curRefresh === 60 ? "selected" : ""}>Toutes les 60 s</option>
        <option value="300" ${curRefresh === 300 ? "selected" : ""}>Toutes les 5 min</option>
      </select>
    </div>
    ${isTabsEnabled() && state.tabs.length > 0 ? `
      <div class="field">
        <label>Onglet du dashboard</label>
        <select class="select" name="tab_id">
          ${state.tabs.map((t) => `<option value="${t.id}" ${(widget.tab_id || "tab-default") === t.id ? "selected" : ""}>${escHTML(t.name)}</option>`).join("")}
        </select>
      </div>
    ` : ""}
  `;

  const linkedInteg = widget.integration_id
    ? state.integrations.find((i) => i.id === widget.integration_id)
    : null;

  if (meta?.requires_integration) {
    const compatible = state.integrations.filter((i) => integrationMatchesWidget(i, meta.integration_type));
    fieldsHTML += `
      <div class="field">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <label>Connexion ${meta.integration_type === "any" ? "(service)" : `(${meta.integration_type})`}</label>
          ${linkedInteg ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-inline-int">Modifier URL / Clé API</button>` : ""}
        </div>
        <select class="select" name="integration_id">
          <option value="">— Aucune —</option>
          ${compatible.map((i) => `<option value="${i.id}" ${widget.integration_id === i.id ? "selected" : ""}>${escHTML(i.name)} (${escHTML(i.base_url)})</option>`).join("")}
        </select>
      </div>
      ${linkedInteg ? `
        <div id="inline-int-editor" class="modal-section hidden" style="gap:10px;">
          <div class="field">
            <label>URL du serveur</label>
            <input class="input" name="inline_int_url" value="${escHTML(linkedInteg.base_url)}" />
          </div>
          <div class="field">
            <label>Nouvelle clé API / Token (laisser vide pour conserver)</label>
            <input class="input" type="password" name="inline_int_secret" placeholder="•••••••• (déjà enregistrée)" />
          </div>
          <label class="checkbox-row">
            <input type="checkbox" name="inline_int_skip_tls" ${linkedInteg.skip_tls_verify ? "checked" : ""} />
            <span>Ignorer TLS auto-signé</span>
          </label>
          <div style="display:flex;align-items:center;gap:8px;justify-content:space-between;">
            <span id="inline-int-test-msg" class="muted" style="font-size:0.78rem;"></span>
            <button type="button" class="btn btn-ghost btn-sm" id="btn-inline-int-test">Tester la connexion</button>
          </div>
        </div>
      ` : ""}
    `;
  }

  // Éditeur spécialisé pour le widget universel REST/JSON (Mode Simple par défaut sur les presets!)
  let customEndpoints = [];
  let customMetrics = [];
  const matchedPresetId = widget.config?.preset || linkedInteg?.type || "";
  const matchedPreset = widget.type === "customapi"
    ? (state.presets.find((p) => p.id === matchedPresetId) || null)
    : null;
  const nativeUpgradeType = widget.type === "customapi"
    ? (NATIVE_WIDGET_FOR_TYPE[matchedPresetId] || null)
    : null;
  const nativeUpgradeMeta = nativeUpgradeType
    ? state.catalog.find((c) => c.type === nativeUpgradeType)
    : null;

  if (widget.type === "customapi") {
    customEndpoints = Array.isArray(widget.config?.endpoints)
      ? widget.config.endpoints.map((e) => ({ ...e }))
      : [{ key: "main", path: widget.config?.endpoint || "/api/status" }];
    customMetrics = Array.isArray(widget.config?.metrics)
      ? widget.config.metrics.map((m) => ({ ...m }))
      : [];

    const activePaths = new Set(customMetrics.map((m) => `${m.endpoint || ""}::${m.path || ""}`));

    fieldsHTML += `
      <hr style="border:0;border-top:1px solid var(--border);margin:2px 0;" />
      ${nativeUpgradeMeta ? `
        <div class="preset-hint" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <span>Un widget natif plus complet existe pour <strong>${escHTML(nativeUpgradeMeta.name)}</strong> (sans endpoint/metric).</span>
          <button type="button" class="btn btn-primary btn-sm" id="btn-upgrade-native">Passer au widget natif</button>
        </div>
      ` : ""}
      ${matchedPreset && (matchedPreset.metrics || []).length > 0 ? `
        <div class="field">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <label>Indicateurs affichés (${escHTML(matchedPreset.name)})</label>
            <button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-customapi-adv">Mode avancé (API / JSON)</button>
          </div>
          <div id="simple-metrics-checks" class="form-stack" style="gap:6px;margin-top:4px;">
            ${matchedPreset.metrics.map((m, idx) => {
              const checked = activePaths.has(`${m.endpoint || ""}::${m.path || ""}`) || customMetrics.length === 0;
              return `
                <label class="checkbox-row">
                  <input type="checkbox" data-preset-metric="${idx}" ${checked ? "checked" : ""} />
                  <span>${escHTML(m.label)}</span>
                </label>
              `;
            }).join("")}
          </div>
        </div>
      ` : ""}
      <div id="customapi-advanced-box" class="form-stack ${matchedPreset ? "hidden" : ""}" style="gap:10px;">
        <div class="form-row">
          <div class="field" style="flex:2;">
            <label>Appliquer un Preset en 1 clic</label>
            <select class="select" id="customapi-preset-select">
              <option value="">— Choisir un modèle (AdGuard, Portainer, Pi-hole...) —</option>
              ${state.presets.map((p) => `<option value="${p.id}" ${matchedPreset?.id === p.id ? "selected" : ""}>${p.name} — ${p.description}</option>`).join("")}
            </select>
          </div>
          <div class="field" style="flex:1;">
            <label>Icône (slug)</label>
            <input class="input" name="cfg_icon" value="${escHTML(widget.config?.icon || matchedPreset?.icon || "")}" placeholder="adguard-home" />
          </div>
        </div>
        <div class="field">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <label>Endpoints GET (clé + chemin relatif)</label>
            <button type="button" class="btn btn-ghost btn-sm" id="btn-add-ep">+ Endpoint</button>
          </div>
          <div id="ep-list" class="form-stack" style="gap:6px;"></div>
        </div>
        <div class="field">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <label>Métriques JSON (label · clé endpoint · dot-path · format)</label>
            <button type="button" class="btn btn-ghost btn-sm" id="btn-add-metric">+ Métrique</button>
          </div>
          <div id="metric-list" class="form-stack" style="gap:6px;"></div>
        </div>
      </div>
    `;
  }

  // Éditeur de boutons pour Actions rapides (Webhooks)
  let actionButtons = [];
  if (widget.type === "actions") {
    actionButtons = Array.isArray(widget.config?.buttons)
      ? widget.config.buttons.map((b) => ({ ...b }))
      : [];
    fieldsHTML += `
      <hr style="border:0;border-top:1px solid var(--border);margin:2px 0;" />
      <div class="field">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <label>Boutons Webhook (Label · Méthode · URL · Header optionnel)</label>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-add-action">+ Bouton</button>
        </div>
        <div id="action-list" class="form-stack" style="gap:6px;"></div>
      </div>
    `;
  }

  // Éditeur de machines pour Wake-on-LAN
  let wolMachines = [];
  if (widget.type === "wol") {
    wolMachines = Array.isArray(widget.config?.machines)
      ? widget.config.machines.map((m) => ({ ...m }))
      : [];
    fieldsHTML += `
      <hr style="border:0;border-top:1px solid var(--border);margin:2px 0;" />
      <div class="field">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <label>Machines Wake-on-LAN (Nom · Adresse MAC · Broadcast)</label>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-add-wol">+ Machine</button>
        </div>
        <div id="wol-list" class="form-stack" style="gap:6px;"></div>
      </div>
    `;
  }

  (meta?.fields || []).forEach((f) => {
    const val = widget.config?.[f.key] ?? f.default ?? "";
    if (f.type === "boolean") {
      fieldsHTML += `
        <label class="checkbox-row">
          <input type="checkbox" name="cfg_${f.key}" ${val ? "checked" : ""} />
          <span>${f.label}</span>
        </label>
      `;
    } else if (f.type === "select") {
      const optionLabels = {
        icon_name_url: "Icône + nom + URL",
        icon_name: "Icône + nom",
        icon_url: "Icône + URL",
        icon_only: "Icône seule",
        stacked: "Date sous l'heure (empilé)",
        horizontal: "Côte à côte (horizontal)",
        auto: "Automatique",
        long: "Longue (ex. vendredi 25 décembre 2026)",
        short: "Courte (ex. ven. 25 déc.)",
        bookmarks: "Favoris surveillés (ping activé)",
        custom: "Liste d'URLs personnalisée",
        celsius: "Celsius (°C)",
        fahrenheit: "Fahrenheit (°F)",
        all: "Toutes les demandes",
        pending: "En attente uniquement",
        approved: "Approuvées uniquement",
        available: "Disponibles uniquement",
      };
      const labelFor = (opt) => {
        if (f.key === "card_layout") {
          return { auto: "Automatique (adaptatif)", stacked: "Texte sous l'icône", horizontal: "Texte à droite" }[opt] || opt;
        }
        if (f.key === "theme") {
          return { ambiance: "Ambiance (moderne)", aurora: "Aurore (éditorial minimaliste)" }[opt] || opt;
        }
        if (f.key === "bg_style") {
          return { default: "Standard (comme les autres tuiles)", ambiance: "Ambiance météo dynamique", none: "Transparent (sans fond)" }[opt] || opt;
        }
        if (f.key === "forecast_days") {
          return /^\d+$/.test(opt) ? `${opt} jours` : opt;
        }
        return optionLabels[opt] || (f.key === "columns" && /^\d+$/.test(opt) ? `${opt} colonnes` : opt);
      };
      fieldsHTML += `
        <div class="field">
          <label>${f.label}</label>
          <select class="select" name="cfg_${f.key}">
            ${(f.options || []).map((o) => `<option value="${escHTML(o)}" ${String(val) === String(o) ? "selected" : ""}>${escHTML(labelFor(o))}</option>`).join("")}
          </select>
        </div>
      `;
    } else if (f.type === "textarea") {
      fieldsHTML += `
        <div class="field">
          <label>${f.label}</label>
          <textarea class="notes-textarea" name="cfg_${f.key}" placeholder="${escHTML(f.placeholder || "")}">${escHTML(val)}</textarea>
        </div>
      `;
    } else {
      fieldsHTML += `
        <div class="field">
          <label>${f.label}</label>
          <input class="input" type="${f.type === "number" ? "number" : "text"}" step="any" name="cfg_${f.key}" value="${escHTML(val)}" placeholder="${escHTML(f.placeholder || "")}" />
        </div>
      `;
    }
  });

  const tileHasOp = widget.config?.card_opacity !== undefined && widget.config?.card_opacity !== null && widget.config?.card_opacity !== "";
  const tileTransp = tileHasOp ? Math.max(0, Math.min(100, 100 - Number(widget.config.card_opacity))) : Math.max(0, Math.min(100, 100 - Number(state.settings.card_opacity ?? 90)));
  const tileHasBl = widget.config?.card_blur !== undefined && widget.config?.card_blur !== null && widget.config?.card_blur !== "";
  const tileBlur = tileHasBl ? Number(widget.config.card_blur) : Number(state.settings.glass_blur ?? 0);
  const tileHasRa = widget.config?.card_radius !== undefined && widget.config?.card_radius !== null && widget.config?.card_radius !== "";
  const tileRad = tileHasRa ? Number(widget.config.card_radius) : Number(state.settings.card_radius ?? 18);

  fieldsHTML += `
    <div class="modal-section" style="margin-top:4px;">
      <span class="bm-category-title">Style de cette tuile (optionnel)</span>
      <div class="field">
        <div class="range-head">
          <label>Transparence du fond</label>
          <span class="range-head-right">
            <span class="range-val" id="lbl-tile-transp">${tileHasOp ? `${tileTransp}%` : "Global"}</span>
            <button type="button" class="range-reset${tileHasOp ? "" : " hidden"}" data-reset-tile="opacity" title="Revenir au réglage global">Global</button>
          </span>
        </div>
        <input class="range-slider" type="range" min="0" max="100" name="tile_transparency" value="${tileTransp}" data-custom="${tileHasOp ? "1" : "0"}" />
        <div class="range-scale"><span>Opaque</span><span>Transparent</span></div>
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <div class="range-head">
            <label>Flou</label>
            <span class="range-head-right">
              <span class="range-val" id="lbl-tile-blur">${tileHasBl ? `${tileBlur} px` : "Global"}</span>
              <button type="button" class="range-reset${tileHasBl ? "" : " hidden"}" data-reset-tile="blur" title="Revenir au réglage global">Global</button>
            </span>
          </div>
          <input class="range-slider" type="range" min="0" max="32" name="tile_blur" value="${tileBlur}" data-custom="${tileHasBl ? "1" : "0"}" />
          <div class="range-scale"><span>0 px</span><span>32 px</span></div>
        </div>
        <div class="field" style="flex:1;">
          <div class="range-head">
            <label>Rayon</label>
            <span class="range-head-right">
              <span class="range-val" id="lbl-tile-radius">${tileHasRa ? `${tileRad} px` : "Global"}</span>
              <button type="button" class="range-reset${tileHasRa ? "" : " hidden"}" data-reset-tile="radius" title="Revenir au réglage global">Global</button>
            </span>
          </div>
          <input class="range-slider" type="range" min="0" max="36" name="tile_radius" value="${tileRad}" data-custom="${tileHasRa ? "1" : "0"}" />
          <div class="range-scale"><span>0 px</span><span>36 px</span></div>
        </div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" name="tile_hide_header" ${widget.config?.hide_header ? "checked" : ""} />
        <span>Masquer l'en-tête de la tuile (affiché au survol)</span>
      </label>
      <div class="form-row" style="align-items:center;">
        <label class="checkbox-row" style="flex:1;">
          <input type="checkbox" name="tile_hide_on_mobile" ${widget.config?.hide_on_mobile ? "checked" : ""} />
          <span>Masquer sur mobile</span>
        </label>
        <div class="field" style="width:130px;">
          <label>Ordre mobile</label>
          <input class="input" type="number" name="tile_mobile_order" value="${widget.config?.mobile_order !== undefined && widget.config?.mobile_order !== null ? escHTML(widget.config.mobile_order) : ""}" placeholder="Auto" />
        </div>
      </div>
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-danger" id="btn-del-widget">Supprimer</button>
      <button type="submit" class="btn btn-primary">Enregistrer</button>
    </div>
  `;
  form.innerHTML = fieldsHTML;

  // Bind sliders de style de tuile
  const bindTileSlider = (name, lblId, suffix, resetKey, defaultVal) => {
    const inp = form.querySelector(`[name="${name}"]`);
    const lbl = form.querySelector(`#${lblId}`);
    const rst = form.querySelector(`[data-reset-tile="${resetKey}"]`);
    if (!inp || !lbl) return;
    inp.addEventListener("input", () => {
      inp.dataset.custom = "1";
      lbl.textContent = `${inp.value}${suffix}`;
      rst?.classList.remove("hidden");
    });
    rst?.addEventListener("click", () => {
      inp.dataset.custom = "0";
      inp.value = String(defaultVal);
      lbl.textContent = "Global";
      rst.classList.add("hidden");
    });
  };
  bindTileSlider("tile_transparency", "lbl-tile-transp", "%", "opacity", Math.max(0, Math.min(100, 100 - Number(state.settings.card_opacity ?? 90))));
  bindTileSlider("tile_blur", "lbl-tile-blur", " px", "blur", Number(state.settings.glass_blur ?? 0));
  bindTileSlider("tile_radius", "lbl-tile-radius", " px", "radius", Number(state.settings.card_radius ?? 18));

  // Éditeur inline de connexion (URL / Clé API / Test) directement dans la config du widget
  if (linkedInteg) {
    const inlineBox = form.querySelector("#inline-int-editor");
    form.querySelector("#btn-toggle-inline-int")?.addEventListener("click", () => {
      inlineBox?.classList.toggle("hidden");
    });
    form.querySelector("#btn-inline-int-test")?.addEventListener("click", async () => {
      const msg = form.querySelector("#inline-int-test-msg");
      if (msg) {
        msg.className = "muted";
        msg.textContent = "Test en cours...";
      }
      try {
        const res = await api.testIntegration({
          integration_id: linkedInteg.id,
          base_url: form.querySelector('[name="inline_int_url"]')?.value || linkedInteg.base_url,
          secret: form.querySelector('[name="inline_int_secret"]')?.value || "",
          skip_tls_verify: form.querySelector('[name="inline_int_skip_tls"]')?.checked ?? linkedInteg.skip_tls_verify,
        });
        if (msg) {
          msg.className = res.ok ? "" : "form-error";
          msg.textContent = res.ok ? `OK (${res.latency_ms} ms)` : `Échec : ${res.error}`;
        }
      } catch (err) {
        if (msg) {
          msg.className = "form-error";
          msg.textContent = err.message;
        }
      }
    });
  }

  // Passage en 1 clic d'un ancien widget customapi vers son widget natif dédié
  form.querySelector("#btn-upgrade-native")?.addEventListener("click", async () => {
    if (!nativeUpgradeType) return;
    try {
      const created = await api.createWidget({
        tab_id: widget.tab_id || "tab-default",
        type: nativeUpgradeType,
        title: widget.title || nativeUpgradeMeta?.name || nativeUpgradeType,
        col_span: nativeUpgradeMeta?.default_col_span || 6,
        integration_id: widget.integration_id || null,
      });
      // Conserver la position sur le canvas
      if (created?.id) {
        const lay = getCanvasLayout();
        if (lay[`w:${widget.id}`]) {
          lay[`w:${created.id}`] = { ...lay[`w:${widget.id}`] };
          delete lay[`w:${widget.id}`];
          await saveCanvasLayout(lay);
        }
      }
      await api.deleteWidget(widget.id);
      closeModal();
      toast(`Converti en widget natif ${nativeUpgradeMeta?.name || nativeUpgradeType} !`);
      await loadDashboard();
    } catch (err) {
      toast(err.message || "Erreur lors de la conversion");
    }
  });

  if (widget.type === "actions") {
    const actList = form.querySelector("#action-list");
    const renderActions = () => {
      actList.innerHTML = "";
      actionButtons.forEach((b, idx) => {
        const row = document.createElement("div");
        row.className = "action-editor-card";
        row.innerHTML = `
          <div class="endpoint-row" style="grid-template-columns:110px 76px 1fr auto;">
            <input class="input" data-k="label" value="${escHTML(b.label || "")}" placeholder="Backup" />
            <select class="select" data-k="method">
              ${["POST", "GET", "PUT", "DELETE"].map((m) => `<option value="${m}" ${(b.method || "POST") === m ? "selected" : ""}>${m}</option>`).join("")}
            </select>
            <input class="input" data-k="url" value="${escHTML(b.url || "")}" placeholder="http://n8n.local/webhook/..." />
            <button type="button" class="widget-ctrl-btn danger" title="Supprimer">${iconSVG("trash", 14)}</button>
          </div>
          <div class="form-row">
            <input class="input" data-k="header" value="${escHTML(b.header || "")}" placeholder="Header (ex: Authorization: Bearer xxx)" />
            <input class="input mono" data-k="payload" value="${escHTML(b.payload || "")}" placeholder='Corps JSON (ex: {"force":true})' />
          </div>
        `;
        row.querySelectorAll("input,select").forEach((inp) => inp.addEventListener("input", () => { actionButtons[idx][inp.dataset.k] = inp.value; }));
        row.querySelector("button").addEventListener("click", () => { actionButtons.splice(idx, 1); renderActions(); });
        actList.appendChild(row);
      });
    };
    form.querySelector("#btn-add-action").addEventListener("click", () => {
      actionButtons.push({ label: "", method: "POST", url: "", header: "", payload: "" });
      renderActions();
    });
    renderActions();
  }

  if (widget.type === "customapi") {
    const advBox = form.querySelector("#customapi-advanced-box");
    form.querySelector("#btn-toggle-customapi-adv")?.addEventListener("click", (e) => {
      const hidden = advBox?.classList.toggle("hidden");
      e.currentTarget.textContent = hidden ? "Mode avancé (API / JSON)" : "Masquer le mode avancé";
    });

    // Synchroniser les cases à cocher du Mode Simple vers customMetrics
    form.querySelectorAll("[data-preset-metric]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (!matchedPreset) return;
        const checkedIndices = Array.from(form.querySelectorAll("[data-preset-metric]:checked"))
          .map((el) => Number(el.dataset.presetMetric));
        customMetrics = checkedIndices
          .map((idx) => matchedPreset.metrics[idx])
          .filter(Boolean)
          .map((m) => ({ ...m }));
        renderCustomEditors();
      });
    });

    const epList = form.querySelector("#ep-list");
    const metricList = form.querySelector("#metric-list");
    const renderCustomEditors = () => {
      epList.innerHTML = "";
      customEndpoints.forEach((ep, idx) => {
        const row = document.createElement("div");
        row.className = "endpoint-row";
        row.innerHTML = `
          <input class="input" data-k="key" value="${escHTML(ep.key || "")}" placeholder="counts" />
          <input class="input" data-k="path" value="${escHTML(ep.path || "")}" placeholder="/Items/Counts" />
          <button type="button" class="widget-ctrl-btn danger" title="Supprimer">${iconSVG("trash", 14)}</button>
        `;
        row.querySelectorAll("input").forEach((inp) => inp.addEventListener("input", () => { customEndpoints[idx][inp.dataset.k] = inp.value; }));
        row.querySelector("button").addEventListener("click", () => { customEndpoints.splice(idx, 1); renderCustomEditors(); });
        epList.appendChild(row);
      });

      metricList.innerHTML = "";
      customMetrics.forEach((m, idx) => {
        const row = document.createElement("div");
        row.className = "metric-row";
        row.innerHTML = `
          <input class="input" data-k="label" value="${escHTML(m.label || "")}" placeholder="Films" />
          <input class="input" data-k="endpoint" value="${escHTML(m.endpoint || "")}" placeholder="counts" />
          <input class="input" data-k="path" value="${escHTML(m.path || "")}" placeholder="MovieCount" />
          <select class="select" data-k="format">
            ${["number", "bytes", "percent", "progress", "decimal", "text"].map((fmt) => `<option value="${fmt}" ${(m.format || "number") === fmt ? "selected" : ""}>${fmt}</option>`).join("")}
          </select>
          <button type="button" class="widget-ctrl-btn danger" title="Supprimer">${iconSVG("trash", 14)}</button>
        `;
        row.querySelectorAll("input,select").forEach((inp) => inp.addEventListener("input", () => { customMetrics[idx][inp.dataset.k] = inp.value; }));
        row.querySelector("button").addEventListener("click", () => { customMetrics.splice(idx, 1); renderCustomEditors(); });
        metricList.appendChild(row);
      });
    };

    form.querySelector("#btn-add-ep").addEventListener("click", () => {
      customEndpoints.push({ key: `ep${customEndpoints.length + 1}`, path: "/" });
      renderCustomEditors();
    });
    form.querySelector("#btn-add-metric").addEventListener("click", () => {
      customMetrics.push({ label: "Métrique", endpoint: customEndpoints[0]?.key || "main", path: "", format: "number" });
      renderCustomEditors();
    });
    form.querySelector("#customapi-preset-select").addEventListener("change", (e) => {
      const preset = state.presets.find((p) => p.id === e.target.value);
      if (!preset) return;
      form.querySelector('[name="title"]').value = preset.name;
      form.querySelector('[name="cfg_icon"]').value = preset.icon;
      customEndpoints = (preset.endpoints || []).map((ep) => ({ ...ep }));
      customMetrics = (preset.metrics || []).map((m) => ({ ...m }));
      renderCustomEditors();
      toast(`Preset "${preset.name}" appliqué`);
    });
    renderCustomEditors();
  }

  if (widget.type === "wol") {
    const wolList = form.querySelector("#wol-list");
    const renderWol = () => {
      wolList.innerHTML = "";
      wolMachines.forEach((m, idx) => {
        const row = document.createElement("div");
        row.className = "prefix-row";
        row.style.gridTemplateColumns = "1fr 1.2fr 1fr auto";
        row.innerHTML = `
          <input class="input" data-k="name" value="${escHTML(m.name || "")}" placeholder="NAS" />
          <input class="input mono" data-k="mac" value="${escHTML(m.mac || "")}" placeholder="AA:BB:CC:DD:EE:FF" />
          <input class="input mono" data-k="broadcast" value="${escHTML(m.broadcast || "255.255.255.255")}" placeholder="255.255.255.255" />
          <button type="button" class="widget-ctrl-btn danger" title="Supprimer">${iconSVG("trash", 14)}</button>
        `;
        row.querySelectorAll("input").forEach((inp) => inp.addEventListener("input", () => { wolMachines[idx][inp.dataset.k] = inp.value; }));
        row.querySelector("button").addEventListener("click", () => { wolMachines.splice(idx, 1); renderWol(); });
        wolList.appendChild(row);
      });
    };
    form.querySelector("#btn-add-wol").addEventListener("click", () => {
      wolMachines.push({ name: "Serveur", mac: "", broadcast: "255.255.255.255" });
      renderWol();
    });
    renderWol();
  }

  form.querySelector("#btn-del-widget").addEventListener("click", async () => {
    if (!confirm(`Supprimer le widget "${widget.title}" ?`)) return;
    await api.deleteWidget(widget.id);
    closeModal();
    toast("Widget supprimé");
    await loadDashboard();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const config = { ...(widget.config || {}) };
    config.refresh_interval_sec = Number(fd.get("refresh_interval_sec") || 0);

    // Sauvegarder les modifications éventuelles de connexion inline
    if (linkedInteg && !form.querySelector("#inline-int-editor")?.classList.contains("hidden")) {
      const newURL = (fd.get("inline_int_url") || "").trim();
      const newSec = (fd.get("inline_int_secret") || "").trim();
      const newSkip = form.querySelector('[name="inline_int_skip_tls"]')?.checked ?? linkedInteg.skip_tls_verify;
      const intPatch = {
        name: linkedInteg.name,
        base_url: newURL || linkedInteg.base_url,
        auth_type: linkedInteg.auth_type,
        auth_header: linkedInteg.auth_header,
        auth_prefix: linkedInteg.auth_prefix,
        cache_ttl_sec: linkedInteg.cache_ttl_sec || 120,
        skip_tls_verify: newSkip,
      };
      if (newSec) intPatch.secret = newSec;
      await api.updateIntegration(linkedInteg.id, intPatch);
      state.integrations = await api.listIntegrations();
    }

    if (widget.type === "customapi") {
      config.icon = (fd.get("cfg_icon") || matchedPreset?.icon || "").trim();
      config.endpoints = customEndpoints.filter((ep) => ep.path && ep.path.trim());
      config.metrics = customMetrics.filter((m) => m.label && m.path);
    }
    if (widget.type === "actions") {
      config.buttons = actionButtons.filter((b) => b.label && b.url);
    }
    const tTrEl = form.querySelector('[name="tile_transparency"]');
    const tBlEl = form.querySelector('[name="tile_blur"]');
    const tRaEl = form.querySelector('[name="tile_radius"]');
    if (tTrEl && tTrEl.dataset.custom === "1") config.card_opacity = Math.max(0, Math.min(100, 100 - Number(tTrEl.value)));
    else delete config.card_opacity;
    if (tBlEl && tBlEl.dataset.custom === "1") config.card_blur = Number(tBlEl.value);
    else delete config.card_blur;
    if (tRaEl && tRaEl.dataset.custom === "1") config.card_radius = Number(tRaEl.value);
    else delete config.card_radius;
    config.hide_header = form.querySelector('[name="tile_hide_header"]')?.checked || false;
    config.hide_on_mobile = form.querySelector('[name="tile_hide_on_mobile"]')?.checked || false;
    const rawMobOrder = (fd.get("tile_mobile_order") || "").trim();
    if (rawMobOrder !== "" && Number.isFinite(Number(rawMobOrder))) config.mobile_order = Number(rawMobOrder);
    else delete config.mobile_order;
    if (widget.type === "wol") {
      config.machines = wolMachines.filter((m) => m.name && m.mac);
    }

    (meta?.fields || []).forEach((f) => {
      if (f.type === "boolean") {
        config[f.key] = form.querySelector(`[name="cfg_${f.key}"]`).checked;
      } else if (f.type === "number") {
        const raw = fd.get(`cfg_${f.key}`);
        config[f.key] = raw === "" ? null : Number(raw);
      } else {
        config[f.key] = fd.get(`cfg_${f.key}`);
      }
    });

    await api.updateWidget(widget.id, {
      tab_id: fd.get("tab_id") || widget.tab_id || "tab-default",
      title: fd.get("title"),
      col_span: Number(widget.col_span || 4),
      integration_id: fd.get("integration_id") || null,
      config,
    });
    closeModal();
    toast("Widget mis à jour");
    await loadDashboard();
  });

  openModal(`Configurer · ${widget.title}`, form);
}

function openIntegrationsModal() {
  const wrap = document.createElement("div");
  wrap.className = "int-modal-shell";

  let activeTab = state.integrations.length > 0 ? "connected" : "catalog";
  let editing = null;
  let advancedMode = false;
  let selectedPresetId = "jellyfin";
  let activeCategory = "all";
  let searchQuery = "";
  const healthMap = new Map(); // id -> { testing, ok, latency_ms, error }

  const getPreset = (id) => state.presets.find((p) => p.id === id) || state.presets[0];

  const presetCategoryOf = (p) => {
    const id = p.id;
    if (["jellyfin", "plex", "emby", "immich", "komga", "audiobookshelf", "kavita", "tautulli", "seerr", "overseerr", "jellyseerr"].includes(id)) return "media";
    if (["radarr", "sonarr", "lidarr", "readarr", "prowlarr", "bazarr", "sabnzbd", "nzbget", "qbittorrent", "transmission", "deluge", "autobrr"].includes(id)) return "arr";
    if (["proxmox", "proxmox-backup-server", "portainer", "truenas", "glances", "netdata", "prometheus", "grafana", "uptime-kuma", "traefik", "nginx-proxy-manager", "syncthing", "gitea", "gitlab", "github"].includes(id)) return "infra";
    if (["adguard-home", "pi-hole", "home-assistant", "tailscale", "opnsense", "speedtest-tracker", "authentik"].includes(id)) return "network";
    return "other";
  };

  const countLinkedWidgets = (integId) =>
    (state.widgets || []).filter((w) => w.integration_id === integId).length;

  const createWidgetForIntegration = async (integ, targetTabId) => {
    const nativeType = NATIVE_WIDGET_FOR_TYPE[integ.type];
    const targetTab = targetTabId || (isTabsEnabled() ? state.activeTabId : (state.tabs[0]?.id || "tab-default"));
    if (nativeType) {
      await api.createWidget({
        tab_id: targetTab,
        type: nativeType,
        title: integ.name,
        integration_id: integ.id,
      });
    } else {
      const p = state.presets.find((pr) => pr.id === integ.type);
      await api.createWidget({
        tab_id: targetTab,
        type: "customapi",
        title: integ.name,
        integration_id: integ.id,
        config: {
          preset: p?.id || "custom",
          icon: p?.icon || integ.type,
          endpoints: p?.endpoints || [{ key: "main", path: "/" }],
          metrics: p?.metrics || [],
        },
      });
    }
  };

  const renderFormPane = () => {
    const preset = editing ? (state.presets.find((p) => p.id === editing.type) || null) : getPreset(selectedPresetId);
    const curType = editing?.type || preset?.id || "custom";
    const curName = editing?.name || preset?.name || "";
    const curURL = editing?.base_url || preset?.default_url || "";
    const curAuthType = editing?.auth_type || preset?.auth_type || "header";
    const curAuthHeader = editing?.auth_header ?? preset?.auth_header ?? "X-API-Key";
    const curAuthPrefix = editing?.auth_prefix ?? preset?.auth_prefix ?? "";
    const curTTL = editing?.cache_ttl_sec || preset?.cache_ttl_sec || 120;
    const curSkipTLS = editing ? Boolean(editing.skip_tls_verify) : Boolean(preset?.skip_tls_verify);
    const curTestPath = preset?.endpoints?.[0]?.path || "/";
    const isNative = Boolean(NATIVE_WIDGET_FOR_TYPE[curType]);

    return `
      <div class="int-form-pane">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <div class="int-card-logo" style="width:34px;height:34px;">
              <img src="${resolveAppIconURL(preset?.icon || curType)}" alt="" onerror="this.style.display='none'" />
            </div>
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:6px;">
                <strong style="font-size:0.94rem;">${editing ? `Modifier · ${escHTML(editing.name)}` : escHTML(curName || "API personnalisée")}</strong>
                ${isNative ? `<span class="int-badge-native">Natif</span>` : ""}
              </div>
              ${preset?.description ? `<div class="muted" style="font-size:0.74rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHTML(preset.description)}</div>` : ""}
            </div>
          </div>
          <div class="mode-switch" role="tablist">
            <button type="button" id="mode-simple" class="${!advancedMode ? "active" : ""}">Simple</button>
            <button type="button" id="mode-advanced" class="${advancedMode ? "active" : ""}">Avancé</button>
          </div>
        </div>

        ${preset?.auth_hint && !advancedMode ? `<div class="preset-hint">${escHTML(preset.auth_hint)}</div>` : ""}

        <form id="int-form" class="form-stack" style="gap:10px;">
          <div class="field">
            <label>URL du serveur ${escHTML(curName || "")}</label>
            <input class="input" name="base_url" value="${escHTML(curURL)}" placeholder="http://192.168.1.x:8096" required />
          </div>

          <div class="field">
            <label>Clé API / Token ${editing?.secret_configured ? "(laisser vide pour conserver)" : ""}</label>
            <div class="int-secret-wrap">
              <input class="input" type="password" name="secret" id="int-secret-input" placeholder="${editing?.secret_configured ? "•••••••• (déjà enregistrée)" : (preset?.auth_hint || "Collez votre clé API")}" />
              <button type="button" class="int-secret-toggle" id="btn-toggle-secret" title="Afficher / masquer">Afficher</button>
            </div>
          </div>

          <label class="checkbox-row">
            <input type="checkbox" name="skip_tls_verify" ${curSkipTLS ? "checked" : ""} />
            <span>Ignorer les certificats TLS auto-signés (LAN)</span>
          </label>

          <div class="form-stack ${advancedMode ? "" : "hidden"}" id="int-advanced-fields" style="gap:10px;">
            <div class="form-row">
              <div class="field" style="flex:1;">
                <label>Type / ID</label>
                <input class="input" name="type" value="${escHTML(curType)}" ${editing ? "readonly" : ""} required />
              </div>
              <div class="field" style="flex:1;">
                <label>Nom affiché</label>
                <input class="input" name="name" value="${escHTML(curName)}" required />
              </div>
            </div>
            <div class="form-row">
              <div class="field" style="flex:1;">
                <label>Authentification</label>
                <select class="select" name="auth_type">
                  ${[
                    ["header", "Header personnalisé"],
                    ["bearer", "Bearer Token"],
                    ["basic", "Basic Auth (user:pass)"],
                    ["query", "Paramètre URL (?key=...)"],
                    ["none", "Aucune"],
                  ].map(([k, lbl]) => `<option value="${escHTML(k)}" ${curAuthType === k ? "selected" : ""}>${lbl}</option>`).join("")}
                </select>
              </div>
              <div class="field" style="flex:1;">
                <label>Header / Param</label>
                <input class="input" name="auth_header" value="${escHTML(curAuthHeader)}" />
              </div>
              <div class="field" style="flex:1;">
                <label>Préfixe</label>
                <input class="input" name="auth_prefix" value="${escHTML(curAuthPrefix)}" />
              </div>
            </div>
            <div class="form-row">
              <div class="field" style="flex:2;">
                <label>Endpoint de test</label>
                <input class="input" name="test_path" value="${escHTML(curTestPath)}" />
              </div>
              <div class="field" style="flex:1;">
                <div class="range-head">
                  <label>Cache</label>
                  <span class="range-val" id="lbl-int-ttl">${curTTL} s</span>
                </div>
                <input class="range-slider" type="range" name="cache_ttl_sec" value="${escHTML(curTTL)}" min="5" max="300" step="5" oninput="document.getElementById('lbl-int-ttl').textContent=this.value+' s'" />
              </div>
            </div>
          </div>

          ${!editing ? `
            <label class="checkbox-row">
              <input type="checkbox" name="auto_create_widget" checked />
              <span>Ajouter automatiquement le widget <strong>${escHTML(curName || "API")}</strong></span>
            </label>
            ${isTabsEnabled() && state.tabs.length > 1 ? `
              <div class="field">
                <label>Onglet cible du widget</label>
                <select class="select" name="target_tab_id">
                  ${state.tabs.map((t) => `<option value="${t.id}" ${t.id === state.activeTabId ? "selected" : ""}>${escHTML(t.name)}</option>`).join("")}
                </select>
              </div>
            ` : ""}
          ` : ""}

          <div id="int-test-result" class="hidden"></div>

          <div class="form-actions" style="justify-content:space-between;">
            <div style="display:flex;gap:6px;">
              ${editing ? `<button type="button" class="btn btn-ghost" id="btn-cancel-edit-int">← Retour</button>` : ""}
              <button type="button" class="btn btn-ghost" id="btn-test-int">${iconSVG("zap", 14)} Tester</button>
            </div>
            <button type="submit" class="btn btn-primary">${editing ? "Enregistrer" : "Connecter"}</button>
          </div>
        </form>
      </div>
    `;
  };

  const render = () => {
    const connectedTypes = new Set(state.integrations.map((i) => i.type));
    const filteredPresets = state.presets.filter((p) => {
      if (activeCategory !== "all" && presetCategoryOf(p) !== activeCategory) return false;
      if (searchQuery) {
        const hay = `${p.name} ${p.id} ${p.description}`.toLowerCase();
        return hay.includes(searchQuery);
      }
      return true;
    });

    wrap.innerHTML = `
      <div class="int-top-bar">
        <div class="int-nav-tabs" role="tablist">
          <button type="button" class="int-nav-tab ${activeTab === "connected" && !editing ? "active" : ""}" data-int-tab="connected">
            Mes services <span class="int-nav-count">${state.integrations.length}</span>
          </button>
          <button type="button" class="int-nav-tab ${activeTab === "catalog" && !editing ? "active" : ""}" data-int-tab="catalog">
            ${iconSVG("plus", 13)} Ajouter une app
          </button>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${activeTab === "connected" && !editing && state.integrations.length > 0 ? `
            <button type="button" class="btn btn-ghost btn-sm" id="btn-test-all-int">${iconSVG("activity", 13)} Tout tester</button>
          ` : ""}
          <span class="muted" style="font-size:0.74rem;">Clés chiffrées AES-256-GCM</span>
        </div>
      </div>

      ${editing ? renderFormPane() : (activeTab === "connected" ? `
        ${state.integrations.length === 0 ? `
          <div class="modal-section" style="text-align:center;padding:28px 16px;">
            <p class="muted" style="margin-bottom:12px;">Aucun service connecté pour l'instant.</p>
            <button type="button" class="btn btn-primary" id="btn-empty-go-catalog" style="margin:0 auto;">${iconSVG("plus", 14)} Connecter une première app</button>
          </div>
        ` : `
          <div class="int-cards-grid" id="int-cards-grid"></div>
        `}
      ` : `
        <div class="int-split">
          <div class="int-catalog-pane">
            <input type="search" class="input" id="preset-filter" value="${escHTML(searchQuery)}" placeholder="Rechercher parmi ${state.presets.length} applications..." />
            <div class="int-cat-pills">
              ${[
                ["all", "Tous"],
                ["media", "Médias"],
                ["arr", "*arr & DL"],
                ["infra", "Infra"],
                ["network", "Réseau"],
                ["other", "Autres"],
              ].map(([k, lbl]) => `<button type="button" class="wg-pill ${activeCategory === k ? "active" : ""}" data-int-cat="${k}">${lbl}</button>`).join("")}
            </div>
            <div class="int-preset-list" id="int-preset-grid">
              ${filteredPresets.length ? filteredPresets.map((p) => {
                const isNat = Boolean(NATIVE_WIDGET_FOR_TYPE[p.id]);
                const isConn = connectedTypes.has(p.id);
                return `
                  <button type="button" class="int-preset-item ${p.id === selectedPresetId ? "active" : ""}" data-preset-id="${p.id}">
                    <img src="${resolveAppIconURL(p.icon)}" alt="" onerror="this.style.display='none'" />
                    <span class="int-preset-name">${escHTML(p.name)}</span>
                    ${isConn ? `<span class="int-badge-connected">OK</span>` : (isNat ? `<span class="int-badge-native">Natif</span>` : "")}
                  </button>
                `;
              }).join("") : `<p class="muted" style="grid-column:1/-1;text-align:center;padding:18px 0;">Aucune application trouvée.</p>`}
            </div>
          </div>
          ${renderFormPane()}
        </div>
      `)}
    `;

    // Onglets principaux
    wrap.querySelectorAll("[data-int-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editing = null;
        activeTab = btn.dataset.intTab;
        render();
      });
    });
    wrap.querySelector("#btn-empty-go-catalog")?.addEventListener("click", () => {
      activeTab = "catalog";
      render();
    });

    // Cartes des services connectés
    const cardsGrid = wrap.querySelector("#int-cards-grid");
    if (cardsGrid) {
      state.integrations.forEach((i) => {
        const linkedCount = countLinkedWidgets(i.id);
        const isNative = Boolean(NATIVE_WIDGET_FOR_TYPE[i.type]);
        const st = healthMap.get(i.id);
        const statusHTML = st?.testing
          ? `<span class="muted">Test en cours...</span>`
          : (st
            ? (st.ok
              ? `<span style="display:inline-flex;align-items:center;gap:6px;color:var(--success);"><span class="ping-dot online"></span>En ligne</span><span class="mono muted">${st.latency_ms} ms</span>`
              : `<span style="display:inline-flex;align-items:center;gap:6px;color:var(--danger);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><span class="ping-dot offline"></span>${escHTML(st.error || "Erreur")}</span>`)
            : `<span class="muted">${linkedCount > 0 ? `${linkedCount} widget${linkedCount > 1 ? "s" : ""} actif${linkedCount > 1 ? "s" : ""}` : "Aucun widget associé"}</span><span class="muted">${i.secret_configured ? "Clé OK" : "Sans clé"}</span>`);

        const card = document.createElement("div");
        card.className = "int-card";
        card.innerHTML = `
          <div class="int-card-head">
            <div class="int-card-logo">
              <img src="${resolveAppIconURL(i.type)}" alt="" onerror="this.style.display='none'" />
            </div>
            <div class="int-card-meta">
              <div class="int-card-title-row">
                <span class="int-card-title">${escHTML(i.name)}</span>
                ${isNative ? `<span class="int-badge-native">Natif</span>` : ""}
              </div>
              <a class="int-card-url" href="${escHTML(i.base_url)}" target="_blank" rel="noopener">${escHTML(i.base_url)}</a>
            </div>
          </div>
          <div class="int-card-status">${statusHTML}</div>
          <div class="int-card-actions">
            <button type="button" class="btn btn-primary btn-sm" data-add-w="${i.id}">${iconSVG("plus", 12)} Widget</button>
            <button type="button" class="btn btn-ghost btn-sm" data-test-one="${i.id}">${iconSVG("zap", 12)} Tester</button>
            <button type="button" class="btn btn-ghost btn-sm" data-edit="${i.id}">Modifier</button>
            <button type="button" class="btn btn-danger btn-sm" data-del="${i.id}" style="margin-left:auto;" title="Supprimer">${iconSVG("trash", 12)}</button>
          </div>
        `;
        card.querySelector("[data-add-w]").addEventListener("click", async () => {
          try {
            await createWidgetForIntegration(i);
            closeModal();
            toast(`Widget "${i.name}" ajouté`);
            await loadDashboard();
          } catch (err) {
            toast(err.message);
          }
        });
        card.querySelector("[data-test-one]").addEventListener("click", async () => {
          healthMap.set(i.id, { testing: true });
          render();
          try {
            const p = state.presets.find((pr) => pr.id === i.type);
            const res = await api.testIntegration({
              integration_id: i.id,
              test_path: p?.endpoints?.[0]?.path || "/",
            });
            healthMap.set(i.id, res);
          } catch (err) {
            healthMap.set(i.id, { ok: false, error: err.message });
          }
          render();
        });
        card.querySelector("[data-edit]").addEventListener("click", () => {
          editing = i;
          advancedMode = false;
          render();
        });
        card.querySelector("[data-del]").addEventListener("click", async () => {
          if (!confirm(`Supprimer l'intégration "${i.name}" ?`)) return;
          await api.deleteIntegration(i.id);
          state.integrations = await api.listIntegrations();
          healthMap.delete(i.id);
          if (state.integrations.length === 0) activeTab = "catalog";
          toast("Intégration supprimée");
          render();
        });
        cardsGrid.appendChild(card);
      });
    }

    // Tout tester (met à jour chaque carte directement)
    wrap.querySelector("#btn-test-all-int")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      state.integrations.forEach((i) => healthMap.set(i.id, { testing: true }));
      render();
      try {
        const results = await api.testAllIntegrations();
        (results || []).forEach((r) => {
          const match = state.integrations.find((i) => i.id === r.id || (i.name === r.name && i.type === r.type));
          if (match) healthMap.set(match.id, r);
        });
      } catch (err) {
        toast(err.message);
      }
      render();
    });

    // Catalogue : recherche, catégories et sélection
    const filterInp = wrap.querySelector("#preset-filter");
    if (filterInp) {
      filterInp.addEventListener("input", (e) => {
        searchQuery = e.target.value.trim().toLowerCase();
        const pos = e.target.selectionStart;
        render();
        const nextInp = wrap.querySelector("#preset-filter");
        if (nextInp) {
          nextInp.focus();
          nextInp.setSelectionRange(pos, pos);
        }
      });
    }
    wrap.querySelectorAll("[data-int-cat]").forEach((pill) => {
      pill.addEventListener("click", () => {
        activeCategory = pill.dataset.intCat;
        render();
      });
    });
    wrap.querySelectorAll("[data-preset-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedPresetId = btn.dataset.presetId;
        if (selectedPresetId === "custom") advancedMode = true;
        render();
      });
    });

    // Formulaire connexion / édition
    const formEl = wrap.querySelector("#int-form");
    if (!formEl) return;

    const preset = editing ? (state.presets.find((p) => p.id === editing.type) || null) : getPreset(selectedPresetId);
    const curType = editing?.type || preset?.id || "custom";
    const curName = editing?.name || preset?.name || "";
    const curAuthType = editing?.auth_type || preset?.auth_type || "header";
    const curAuthHeader = editing?.auth_header ?? preset?.auth_header ?? "X-API-Key";
    const curAuthPrefix = editing?.auth_prefix ?? preset?.auth_prefix ?? "";
    const curTTL = editing?.cache_ttl_sec || preset?.cache_ttl_sec || 120;

    wrap.querySelector("#mode-simple")?.addEventListener("click", () => { advancedMode = false; render(); });
    wrap.querySelector("#mode-advanced")?.addEventListener("click", () => { advancedMode = true; render(); });
    wrap.querySelector("#btn-cancel-edit-int")?.addEventListener("click", () => { editing = null; render(); });

    wrap.querySelector("#btn-toggle-secret")?.addEventListener("click", (e) => {
      const inp = wrap.querySelector("#int-secret-input");
      if (!inp) return;
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      e.currentTarget.textContent = show ? "Masquer" : "Afficher";
    });

    wrap.querySelector("#btn-test-int")?.addEventListener("click", async () => {
      const fd = new FormData(formEl);
      const resBox = wrap.querySelector("#int-test-result");
      resBox.className = "muted";
      resBox.textContent = "Test de connexion en cours...";
      try {
        const res = await api.testIntegration({
          integration_id: editing?.id || "",
          base_url: fd.get("base_url"),
          auth_type: fd.get("auth_type") || curAuthType,
          auth_header: fd.get("auth_header") ?? curAuthHeader,
          auth_prefix: fd.get("auth_prefix") ?? curAuthPrefix,
          secret: fd.get("secret"),
          skip_tls_verify: formEl.querySelector('[name="skip_tls_verify"]').checked,
          test_path: fd.get("test_path") || preset?.endpoints?.[0]?.path || "/",
        });
        if (res.ok) {
          resBox.className = "form-stack";
          resBox.innerHTML = `
            <span class="status-pill"><span class="status-dot"></span>Connexion réussie (${res.latency_ms} ms)</span>
            ${advancedMode ? `<pre class="json-preview"></pre>` : ""}
          `;
          if (advancedMode) resBox.querySelector("pre").textContent = res.preview || "{}";
        } else {
          resBox.className = "form-error";
          resBox.textContent = `Échec (${res.latency_ms} ms) : ${res.error}`;
        }
      } catch (err) {
        resBox.className = "form-error";
        resBox.textContent = err.message;
      }
    });

    formEl.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(formEl);
      const payload = {
        type: fd.get("type") || curType,
        name: fd.get("name") || curName || curType,
        base_url: fd.get("base_url"),
        auth_type: fd.get("auth_type") || curAuthType,
        auth_header: fd.get("auth_header") ?? curAuthHeader,
        auth_prefix: fd.get("auth_prefix") ?? curAuthPrefix,
        cache_ttl_sec: Number(fd.get("cache_ttl_sec") || curTTL || 120),
        skip_tls_verify: formEl.querySelector('[name="skip_tls_verify"]').checked,
      };
      const sec = fd.get("secret");
      if (editing) {
        if (sec) payload.secret = sec;
      } else {
        payload.secret = sec || "";
      }

      try {
        if (editing) {
          await api.updateIntegration(editing.id, payload);
          toast("Intégration mise à jour");
          healthMap.delete(editing.id);
          editing = null;
          state.integrations = await api.listIntegrations();
          activeTab = "connected";
          render();
        } else {
          const created = await api.createIntegration(payload);
          state.integrations = await api.listIntegrations();
          const autoWidget = formEl.querySelector('[name="auto_create_widget"]')?.checked;
          if (autoWidget && created?.id) {
            await createWidgetForIntegration(created, fd.get("target_tab_id"));
            closeModal();
            toast(`Intégration et widget "${payload.name}" ajoutés`);
            await loadDashboard();
            return;
          }
          toast("Intégration enregistrée");
          activeTab = "connected";
          render();
        }
      } catch (err) {
        toast(err.message);
      }
    });
  };

  render();
  openModal("Intégrations & Applications", wrap, { wide: true });
}

function openCategoryModal(widgetId, existing = null) {
  const isEdit = Boolean(existing?.id);
  const form = document.createElement("form");
  form.className = "form-stack";
  form.innerHTML = `
    <div class="field">
      <label>Nom de la catégorie</label>
      <input class="input" name="name" value="${escHTML(existing?.name || "")}" placeholder="Infrastructure, Médias, Domotique..." required />
    </div>
    <div class="form-actions">
      <button type="submit" class="btn btn-primary">${isEdit ? "Renommer" : "Créer"}</button>
    </div>
  `;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = new FormData(form).get("name");
    if (isEdit) {
      await api.updateCategory(existing.id, { name });
      toast("Catégorie renommée");
    } else {
      await api.createCategory({ widget_id: widgetId, name });
      toast("Catégorie créée");
    }
    closeModal();
    renderGrid();
  });
  openModal(isEdit ? "Renommer la catégorie" : "Nouvelle catégorie", form);
}

function openBookmarkModal(widgetId, categories, existing = {}) {
  const isEdit = Boolean(existing.id);
  const layoutSnap = getCanvasLayout();
  const isLegacyFree = Boolean(isEdit && layoutSnap[`b:${existing.id}`]?.free);
  const currentCatId = isLegacyFree ? "" : (existing.category_id || "");
  const catList = Array.isArray(categories) ? categories : [];
  const categoryFieldHTML = catList.length > 0
    ? `
    <div class="field">
      <label>Emplacement</label>
      <select class="input" name="category_id">
        <option value="" ${!currentCatId ? "selected" : ""}>Libre (hors catégorie)</option>
        ${catList.map((c) => `<option value="${escHTML(c.id)}" ${currentCatId === c.id ? "selected" : ""}>${escHTML(c.name || "Catégorie")}</option>`).join("")}
      </select>
    </div>`
    : `<input type="hidden" name="category_id" value="${escHTML(currentCatId)}" />`;

  const form = document.createElement("form");
  form.className = "form-stack";
  form.innerHTML = `
    ${categoryFieldHTML}
    <div class="field">
      <label>Nom de l'application</label>
      <input class="input" name="name" value="${escHTML(existing.name || "")}" placeholder="Ex: Immich, Komga, Proxmox VE" required />
    </div>
    <div class="field">
      <label>URL</label>
      <input class="input" name="url" value="${escHTML(existing.url || "")}" placeholder="https://..." required />
    </div>
    <div class="field">
      <label>Icône (auto-match dashboard-icons, slug, URL ou upload local PNG/SVG/WebP)</label>
      <div class="form-row">
        <div class="bm-icon-wrap" id="bm-preview-wrap">
          <img id="bm-preview-img" src="" alt="" />
          <span id="bm-preview-init" class="bm-initials hidden"></span>
        </div>
        <input class="input" name="icon_override" value="${escHTML(existing.icon_override || "")}" placeholder="ex: proxmox ou https://..." />
        <label class="btn btn-ghost btn-sm" style="cursor:pointer;white-space:nowrap;" title="Uploader un fichier SVG, PNG ou WebP">
          ${iconSVG("upload", 14)} Upload
          <input type="file" id="bm-icon-upload" accept=".svg,.png,.webp,image/svg+xml,image/png,image/webp" class="hidden" />
        </label>
      </div>
    </div>
    <label class="checkbox-row">
      <input type="checkbox" name="ping_enabled" ${existing.ping_enabled ? "checked" : ""} />
      <span>Activer la pastille de statut (ping serveur)</span>
    </label>
    <div class="form-actions">
      <button type="submit" class="btn btn-primary">${isEdit ? "Mettre à jour" : "Ajouter"}</button>
    </div>
  `;

  const nameInput = form.querySelector('[name="name"]');
  const iconInput = form.querySelector('[name="icon_override"]');
  const img = form.querySelector("#bm-preview-img");
  const init = form.querySelector("#bm-preview-init");

  const updatePreview = () => {
    const n = nameInput.value.trim();
    const o = iconInput.value.trim();
    init.textContent = appInitials(n || "?");
    if (!n && !o) {
      img.classList.add("hidden");
      init.classList.remove("hidden");
      return;
    }
    img.classList.remove("hidden");
    init.classList.add("hidden");
    img.src = resolveAppIconURL(n, o);
  };
  img.addEventListener("error", () => {
    img.classList.add("hidden");
    init.classList.remove("hidden");
  });
  nameInput.addEventListener("input", updatePreview);
  iconInput.addEventListener("input", updatePreview);
  form.querySelector("#bm-icon-upload").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadIcon(file, nameInput.value.trim() || file.name);
      iconInput.value = res.slug;
      updatePreview();
      toast(`Icône uploadée (${res.slug})`);
    } catch (err) {
      toast(err.message);
    }
  });
  updatePreview();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const catId = String(fd.get("category_id") || "");
    const targetCat = catList.find((c) => c.id === catId);
    const payload = {
      widget_id: targetCat?.widget_id || widgetId,
      category_id: catId,
      name: fd.get("name"),
      url: fd.get("url"),
      icon_override: fd.get("icon_override"),
      ping_enabled: form.querySelector('[name="ping_enabled"]').checked,
    };
    try {
      if (isEdit) {
        await api.updateBookmark(existing.id, payload);
        const lmap = getCanvasLayout();
        if (!catId || lmap[`b:${existing.id}`]) {
          lmap[`b:${existing.id}`] = { ...(lmap[`b:${existing.id}`] || {}), free: !catId };
          await saveCanvasLayout(lmap);
        }
      } else {
        await api.createBookmark(payload);
      }
      closeModal();
      renderGrid();
    } catch (err) {
      toast(err.message);
    }
  });

  openModal(isEdit ? "Éditer le favori" : "Nouveau favori", form);
}

function openSettingsModal() {
  if (isSettingsPanelOpen()) {
    closeSettingsPanel(true);
    return;
  }
  const form = document.createElement("form");
  form.className = "form-stack";
  const authOn = state.settings.auth_enabled === "true";
  const tabsOn = state.settings.tabs_enabled === "true";
  const infobarOn = state.settings.infobar_enabled === "true";
  const infobarCfg = getInfobarConfig();
  const pinnableWidgets = state.widgets.filter((w) => ["jellyfin", "immich", "komga", "audiobookshelf", "radarr", "sonarr", "seerr", "downloads", "dns", "pbs", "proxmox", "sysinfo", "customapi"].includes(w.type));
  let selectedAccent = state.settings.accent_color || "indigo";
  let selectedThemeMode = ["dark", "light", "auto"].includes(state.settings.theme) ? state.settings.theme : "dark";
  const antiCoilOn = state.settings.anti_coil_whine === "true";
  const currentEngine = state.settings.search_engine || "duckduckgo";
  const customURL = state.settings.search_custom_url || "";
  let prefixes = getSearchPrefixes().map((p) => ({ ...p }));

  const accents = [
    ["indigo", "#6366f1"],
    ["cyan", "#06b6d4"],
    ["emerald", "#10b981"],
    ["amber", "#f59e0b"],
    ["rose", "#f43f5e"],
    ["violet", "#8b5cf6"],
  ];

  form.innerHTML = `
    <div class="settings-shell">
      <nav class="settings-nav" aria-label="Sections des paramètres">
        <button type="button" class="settings-nav-btn active" data-set-tab="appearance">${iconSVG("sun", 16)}<span>Apparence</span></button>
        <button type="button" class="settings-nav-btn" data-set-tab="tabs">${iconSVG("folder", 16)}<span>Onglets</span></button>
        <button type="button" class="settings-nav-btn" data-set-tab="infobar">${iconSVG("activity", 16)}<span>Barre d'info</span></button>
        <button type="button" class="settings-nav-btn" data-set-tab="search">${iconSVG("search", 16)}<span>Recherche</span></button>
        <button type="button" class="settings-nav-btn" data-set-tab="security">${iconSVG("key", 16)}<span>Sécurité &amp; Accès</span></button>
        <button type="button" class="settings-nav-btn" data-set-tab="alerts">${iconSVG("zap", 16)}<span>Alertes</span></button>
        <button type="button" class="settings-nav-btn" data-set-tab="icons">${iconSVG("image", 16)}<span>Icônes</span></button>
        <button type="button" class="settings-nav-btn" data-set-tab="backups">${iconSVG("download", 16)}<span>Sauvegardes</span></button>
      </nav>
      <div class="settings-main">
        <div class="settings-panes">
    <div class="modal-section settings-pane active" data-set-pane="appearance">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Apparence &amp; Thème</div>
        <div class="settings-pane-sub">Nom du dashboard, thème visuel, transparence des tuiles et fond d'écran.</div>
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <label>Nom du dashboard</label>
          <input class="input" name="title" value="${escHTML(state.settings.title || "DaDash")}" required />
        </div>
        <div class="field" style="flex:1;">
          <label>Sous-titre</label>
          <input class="input" name="subtitle" value="${escHTML(state.settings.subtitle || "")}" />
        </div>
      </div>
      <div class="field">
        <label>Mode d'affichage</label>
        <div class="theme-mode-group" role="group" aria-label="Mode d'affichage">
          <button type="button" class="theme-mode-btn ${selectedThemeMode === "dark" ? "active" : ""}" data-theme-mode="dark">${iconSVG("moon", 14)}<span>Sombre</span></button>
          <button type="button" class="theme-mode-btn ${selectedThemeMode === "light" ? "active" : ""}" data-theme-mode="light">${iconSVG("sun", 14)}<span>Clair</span></button>
          <button type="button" class="theme-mode-btn ${selectedThemeMode === "auto" ? "active" : ""}" data-theme-mode="auto">${iconSVG("monitor", 14)}<span>Auto</span></button>
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <label>Thème prêt à l'emploi</label>
          <select class="select" name="theme_preset" id="set-theme-preset">
            <option value="default" ${(state.settings.theme_preset || "default") === "default" ? "selected" : ""}>Par défaut</option>
            <option value="oled" ${state.settings.theme_preset === "oled" ? "selected" : ""}>OLED Noir pur</option>
            <option value="catppuccin" ${state.settings.theme_preset === "catppuccin" ? "selected" : ""}>Catppuccin Mocha</option>
            <option value="nord" ${state.settings.theme_preset === "nord" ? "selected" : ""}>Nord</option>
            <option value="tokyo" ${state.settings.theme_preset === "tokyo" ? "selected" : ""}>Tokyo Night</option>
            <option value="dracula" ${state.settings.theme_preset === "dracula" ? "selected" : ""}>Dracula</option>
            <option value="rose-pine" ${state.settings.theme_preset === "rose-pine" ? "selected" : ""}>Rosé Pine</option>
          </select>
        </div>
        <div class="field" style="flex:1;">
          <label>Couleur d'accentuation</label>
          <div class="accent-swatches" id="accent-swatches">
            ${accents.map(([key, hex]) => `<button type="button" class="accent-swatch ${selectedAccent === key ? "active" : ""}" data-accent-pick="${key}" style="background:${hex};" title="${key}"></button>`).join("")}
          </div>
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <label>Arrière-plan</label>
          <select class="select" name="bg_mode" id="set-bg-mode">
            <option value="orbs" ${(state.settings.bg_mode || "orbs") === "orbs" ? "selected" : ""}>Orbes lumineuses (douces)</option>
            <option value="aurora" ${state.settings.bg_mode === "aurora" ? "selected" : ""}>Aurores boréales (animé)</option>
            <option value="mesh" ${state.settings.bg_mode === "mesh" ? "selected" : ""}>Vagues de couleurs Mesh (animé)</option>
            <option value="nebula" ${state.settings.bg_mode === "nebula" ? "selected" : ""}>Nébuleuse cosmique (animé)</option>
            <option value="waves" ${state.settings.bg_mode === "waves" ? "selected" : ""}>Ondes océaniques (animé)</option>
            <option value="sunset" ${state.settings.bg_mode === "sunset" ? "selected" : ""}>Horizon crépuscule (animé)</option>
            <option value="stars" ${state.settings.bg_mode === "stars" ? "selected" : ""}>Champ d'étoiles scintillantes (animé)</option>
            <option value="particles" ${state.settings.bg_mode === "particles" ? "selected" : ""}>Lucioles flottantes (animé)</option>
            <option value="grid" ${state.settings.bg_mode === "grid" ? "selected" : ""}>Grille cyber perspective (animé)</option>
            <option value="radar" ${state.settings.bg_mode === "radar" ? "selected" : ""}>Ondes radar / sonar (animé)</option>
            <option value="matrix" ${state.settings.bg_mode === "matrix" ? "selected" : ""}>Pluie numérique douce (animé)</option>
            <option value="solid" ${state.settings.bg_mode === "solid" ? "selected" : ""}>Uni épuré</option>
            <option value="image" ${state.settings.bg_mode === "image" ? "selected" : ""}>Image de fond (URL)</option>
          </select>
        </div>
        <div class="field" style="flex:1;">
          <div class="range-head">
            <label>Flou glassmorphism</label>
            <span class="range-val" id="lbl-glass-blur">${state.settings.glass_blur ?? 0} px</span>
          </div>
          <input class="range-slider" type="range" name="glass_blur" min="0" max="30" value="${state.settings.glass_blur ?? 0}" />
          <div class="range-scale"><span>Net (0 px)</span><span>Flou (30 px)</span></div>
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <label>Effet d'ambiance</label>
          <select class="select" name="bg_effect" id="set-bg-effect">
            <option value="none" ${(state.settings.bg_effect || "none") === "none" ? "selected" : ""}>Aucun</option>
            <option value="vignette" ${state.settings.bg_effect === "vignette" ? "selected" : ""}>Vignettage doux</option>
            <option value="grain" ${state.settings.bg_effect === "grain" ? "selected" : ""}>Grain cinéma subtil</option>
            <option value="scanlines" ${state.settings.bg_effect === "scanlines" ? "selected" : ""}>Trame rétro discrète</option>
            <option value="dots" ${state.settings.bg_effect === "dots" ? "selected" : ""}>Trame de points subtile</option>
            <option value="glow_frame" ${state.settings.bg_effect === "glow_frame" ? "selected" : ""}>Halo de bordure discret</option>
            <option value="top_spotlight" ${state.settings.bg_effect === "top_spotlight" ? "selected" : ""}>Projecteur zénithal</option>
            <option value="crt" ${state.settings.bg_effect === "crt" ? "selected" : ""}>Atmosphère CRT (vignettage + trame)</option>
          </select>
        </div>
        <div class="field" style="flex:1;">
          <label>Effet au survol des tuiles</label>
          <select class="select" name="card_hover_effect" id="set-card-hover">
            <option value="lift" ${(state.settings.card_hover_effect || "lift") === "lift" ? "selected" : ""}>Élévation douce (défaut)</option>
            <option value="glow" ${state.settings.card_hover_effect === "glow" ? "selected" : ""}>Halo lumineux d'accentuation</option>
            <option value="border" ${state.settings.card_hover_effect === "border" ? "selected" : ""}>Bordure lumineuse</option>
            <option value="none" ${state.settings.card_hover_effect === "none" ? "selected" : ""}>Aucun</option>
          </select>
        </div>
      </div>
      <div id="set-bg-anim-opts" class="field ${["aurora", "mesh", "nebula", "waves", "sunset", "stars", "particles", "grid", "radar", "matrix"].includes(state.settings.bg_mode) ? "" : "hidden"}">
        <div class="range-head">
          <label>Vitesse de l'animation de fond</label>
          <span class="range-val" id="lbl-bg-speed">${state.settings.bg_anim_speed || 100}%</span>
        </div>
        <input class="range-slider" type="range" name="bg_anim_speed" min="40" max="200" step="10" value="${state.settings.bg_anim_speed || 100}" />
        <div class="range-scale"><span>Lent</span><span>Normal</span><span>Rapide</span></div>
      </div>
      <div id="set-bg-image-opts" class="form-stack ${state.settings.bg_mode === "image" ? "" : "hidden"}" style="gap:8px;">
        <div class="field">
          <label>URL de l'image de fond</label>
          <input class="input" name="bg_image_url" value="${escHTML(state.settings.bg_image_url || "")}" placeholder="https://... ou /api/icons/..." />
        </div>
        <div class="form-row">
          <div class="field" style="flex:1;">
            <div class="range-head">
              <label>Flou du fond</label>
              <span class="range-val" id="lbl-bg-blur">${state.settings.bg_blur || 0} px</span>
            </div>
            <input class="range-slider" type="range" name="bg_blur" min="0" max="24" value="${state.settings.bg_blur || 0}" />
            <div class="range-scale"><span>0 px</span><span>24 px</span></div>
          </div>
          <div class="field" style="flex:1;">
            <div class="range-head">
              <label>Assombrissement</label>
              <span class="range-val" id="lbl-bg-dim">${state.settings.bg_dim || 45}%</span>
            </div>
            <input class="range-slider" type="range" name="bg_dim" min="0" max="85" value="${state.settings.bg_dim || 45}" />
            <div class="range-scale"><span>Clair</span><span>Sombre</span></div>
          </div>
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <div class="range-head">
            <label>Rayon des cartes</label>
            <span class="range-val" id="lbl-card-radius">${state.settings.card_radius ?? 18} px</span>
          </div>
          <input class="range-slider" type="range" name="card_radius" min="0" max="32" value="${state.settings.card_radius ?? 18}" />
          <div class="range-scale"><span>Carré</span><span>Arrondi</span></div>
        </div>
        <div class="field" style="flex:1;">
          <div class="range-head">
            <label>Transparence — Widgets &amp; catégories</label>
            <span class="range-val" id="lbl-card-transparency">${Math.max(0, Math.min(100, 100 - Number(state.settings.card_opacity ?? 90)))}%</span>
          </div>
          <input class="range-slider" type="range" name="card_transparency" min="0" max="100" value="${Math.max(0, Math.min(100, 100 - Number(state.settings.card_opacity ?? 90)))}" />
          <div class="range-scale"><span>Opaque</span><span>Sans cadre</span></div>
        </div>
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <div class="range-head">
            <label>Transparence — Pastille derrière l'icône</label>
            <span class="range-val" id="lbl-icon-bg-transparency">${Math.max(0, Math.min(100, 100 - Number(state.settings.icon_bg_opacity ?? 50)))}%</span>
          </div>
          <input class="range-slider" type="range" name="icon_bg_transparency" min="0" max="100" value="${Math.max(0, Math.min(100, 100 - Number(state.settings.icon_bg_opacity ?? 50)))}" />
          <div class="range-scale"><span>Opaque</span><span>Transparent</span></div>
        </div>
        <div class="field" style="flex:1;">
          <div class="range-head">
            <label>Transparence — Tuiles d'applications</label>
            <span class="range-val" id="lbl-app-tile-transparency">${Math.max(0, Math.min(100, 100 - Number(state.settings.app_tile_opacity ?? state.settings.card_opacity ?? 90)))}%</span>
          </div>
          <input class="range-slider" type="range" name="app_tile_transparency" min="0" max="100" value="${Math.max(0, Math.min(100, 100 - Number(state.settings.app_tile_opacity ?? state.settings.card_opacity ?? 90)))}" />
          <div class="range-scale"><span>Opaque</span><span>Sans cadre</span></div>
        </div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" name="anti_coil_whine" id="chk-anti-coil-whine" ${antiCoilOn ? "checked" : ""} />
        <span>Mode Anti Coil Whine — désactive les animations de fond et le flou GPU (backdrop-filter)</span>
      </label>
      <div class="field">
        <label>CSS personnalisé (optionnel)</label>
        <textarea class="notes-textarea" name="custom_css" style="min-height:70px;" placeholder=".widget-card { /* vos règles CSS */ }">${state.settings.custom_css || ""}</textarea>
      </div>
    </div>

    <div class="modal-section settings-pane" data-set-pane="tabs">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Onglets du dashboard</div>
        <div class="settings-pane-sub">Organisez vos widgets par thème (ex. Accueil, Médias, Infrastructure). Raccourcis : Alt+1, Alt+2…</div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" name="tabs_enabled" id="chk-tabs-enabled" ${tabsOn ? "checked" : ""} />
        <span>Activer les onglets sur le dashboard (raccourcis Alt+1, Alt+2…)</span>
      </label>
      <div id="tabs-manager" class="form-stack ${tabsOn ? "" : "hidden"}" style="gap:8px;">
        <div id="tabs-list" class="form-stack" style="gap:6px;"></div>
        <div class="form-row">
          <input class="input" id="new-tab-name" placeholder="Nouvel onglet (ex: Médias, Infrastructure...)" />
          <button type="button" class="btn btn-ghost" id="btn-add-tab">${iconSVG("plus", 14)} Ajouter</button>
        </div>
      </div>
    </div>

    <div class="modal-section settings-pane" data-set-pane="infobar">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Barre d'informations compacte</div>
        <div class="settings-pane-sub">Bandeau affiché sous les onglets : heure, date, météo, CPU/RAM et résumés de widgets.</div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" name="infobar_enabled" id="chk-infobar-enabled" ${infobarOn ? "checked" : ""} />
        <span>Afficher la barre condensée (heure, date, météo, widgets)</span>
      </label>
      <div id="infobar-manager" class="form-stack ${infobarOn ? "" : "hidden"}" style="gap:10px;">
        <div class="form-row">
          <label class="checkbox-row" style="flex:1;">
            <input type="checkbox" name="ib_show_clock" ${infobarCfg.show_clock ? "checked" : ""} />
            <span>Heure</span>
          </label>
          <label class="checkbox-row" style="flex:1;">
            <input type="checkbox" name="ib_show_date" ${infobarCfg.show_date ? "checked" : ""} />
            <span>Date</span>
          </label>
          <label class="checkbox-row" style="flex:1;">
            <input type="checkbox" name="ib_show_sysinfo" ${infobarCfg.show_sysinfo ? "checked" : ""} />
            <span>CPU / RAM</span>
          </label>
        </div>
        <div class="form-row">
          <div class="field" style="flex:1;">
            <label>Fuseau horaire (ou pays)</label>
            <input class="input" name="ib_clock_tz" value="${escHTML(infobarCfg.clock_tz || "Europe/Paris")}" placeholder="Europe/Paris, Japon..." />
          </div>
          <div class="field" style="flex:1;">
            <label>Météo — Ville</label>
            <input class="input" name="ib_weather_city" value="${escHTML(infobarCfg.weather_city || "Paris")}" placeholder="Paris, Lyon..." />
          </div>
        </div>
        <label class="checkbox-row">
          <input type="checkbox" name="ib_show_weather" ${infobarCfg.show_weather ? "checked" : ""} />
          <span>Afficher la météo condensée</span>
        </label>
        ${pinnableWidgets.length > 0 ? `
          <div class="field">
            <label>Widgets à condenser dans la barre</label>
            <div class="form-stack" style="gap:6px;">
              ${pinnableWidgets.map((w) => `
                <label class="checkbox-row">
                  <input type="checkbox" name="ib_pin_widget" value="${w.id}" ${(infobarCfg.pinned_widgets || []).includes(w.id) ? "checked" : ""} />
                  <span>${escHTML(w.title)} <span class="muted">(${escHTML(w.type)})</span></span>
                </label>
              `).join("")}
            </div>
          </div>
        ` : ""}
      </div>
    </div>

    <div class="modal-section settings-pane" data-set-pane="search">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Barre de recherche unifiée</div>
        <div class="settings-pane-sub">Moteur Web par défaut et raccourcis par préfixe (ex. « w linux », « gh go »).</div>
      </div>
      <div class="field">
        <label>Moteur de recherche Web par défaut</label>
        <select class="select" name="search_engine" id="set-search-engine">
          <option value="duckduckgo" ${currentEngine === "duckduckgo" ? "selected" : ""}>DuckDuckGo</option>
          <option value="searxng" ${currentEngine === "searxng" ? "selected" : ""}>SearXNG (auto-hébergé ou public)</option>
          <option value="google" ${currentEngine === "google" ? "selected" : ""}>Google</option>
          <option value="startpage" ${currentEngine === "startpage" ? "selected" : ""}>Startpage</option>
          <option value="custom" ${currentEngine === "custom" ? "selected" : ""}>URL personnalisée ({query})</option>
        </select>
      </div>
      <div class="field ${currentEngine === "custom" || currentEngine === "searxng" ? "" : "hidden"}" id="set-custom-url-wrap">
        <label>URL de recherche (utiliser {query})</label>
        <input class="input" name="search_custom_url" value="${escHTML(customURL)}" placeholder="https://searx.local/search?q={query}" />
      </div>
      <div class="field">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <label>Préfixes rapides (ex: "w linux", "gh go")</label>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-add-prefix">+ Préfixe</button>
        </div>
        <div id="prefixes-list" class="form-stack" style="gap:7px;"></div>
      </div>
    </div>

    <div class="modal-section settings-pane" data-set-pane="security">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Sécurité &amp; Contrôle d'accès</div>
        <div class="settings-pane-sub">Mot de passe administrateur, mode lecture seule et SSO / Forward Auth.</div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" name="auth_enabled" ${authOn ? "checked" : ""} />
        <span>Protéger le dashboard par mot de passe</span>
      </label>
      <label class="checkbox-row">
        <input type="checkbox" name="readonly_mode" ${state.settings.readonly_mode === "true" ? "checked" : ""} />
        <span>Mode lecture seule (masque l'édition et l'ajout)</span>
      </label>
      <div class="field">
        <label>Nouveau mot de passe (min. 6 caractères, vide = inchangé)</label>
        <input class="input" type="password" name="new_password" autocomplete="new-password" placeholder="••••••••" />
      </div>
      <div class="field">
        <span class="bm-category-title" style="margin-top:6px;">SSO / Forward Auth (Authentik, Authelia, Pocket ID)</span>
        <label class="checkbox-row">
          <input type="checkbox" name="forward_auth_enabled" id="chk-fa-enabled" ${state.settings.forward_auth_enabled === "true" ? "checked" : ""} />
          <span>Activer l'authentification via en-têtes reverse proxy</span>
        </label>
        <div id="fa-opts" class="form-stack ${state.settings.forward_auth_enabled === "true" ? "" : "hidden"}" style="gap:8px;margin-top:6px;">
          <div class="form-row">
            <div class="field" style="flex:1;">
              <label>En-tête utilisateur</label>
              <input class="input" name="forward_auth_user_header" value="${escHTML(state.settings.forward_auth_user_header || "Remote-User")}" />
            </div>
            <div class="field" style="flex:1;">
              <label>En-tête groupes</label>
              <input class="input" name="forward_auth_groups_header" value="${escHTML(state.settings.forward_auth_groups_header || "Remote-Groups")}" />
            </div>
          </div>
          <div class="form-row">
            <div class="field" style="flex:1;">
              <label>Comptes admin (séparés par virgule)</label>
              <input class="input" name="forward_auth_admin_users" value="${escHTML(state.settings.forward_auth_admin_users || "")}" placeholder="admin, alice" />
            </div>
            <div class="field" style="flex:1;">
              <label>Groupes admin (séparés par virgule)</label>
              <input class="input" name="forward_auth_admin_groups" value="${escHTML(state.settings.forward_auth_admin_groups || "")}" placeholder="admins, homelab-admin" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="modal-section settings-pane" data-set-pane="alerts">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Alertes automatiques</div>
        <div class="settings-pane-sub">Notifie uniquement lors d'un changement d'état (<code>up → down</code> ou <code>down → up</code>) détecté par le healthcheck.</div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" name="alerts_enabled" ${state.settings.alerts_enabled === "true" ? "checked" : ""} />
        <span>Activer les notifications automatiques</span>
      </label>
      <div class="field">
        <label>Fournisseur</label>
        <select class="select" name="alerts_provider">
          <option value="ntfy" ${(state.settings.alerts_provider || "ntfy") === "ntfy" ? "selected" : ""}>ntfy (self-hosted ou ntfy.sh)</option>
          <option value="discord" ${state.settings.alerts_provider === "discord" ? "selected" : ""}>Discord (Webhook)</option>
          <option value="gotify" ${state.settings.alerts_provider === "gotify" ? "selected" : ""}>Gotify</option>
          <option value="telegram" ${state.settings.alerts_provider === "telegram" ? "selected" : ""}>Telegram (Bot API)</option>
          <option value="webhook" ${state.settings.alerts_provider === "webhook" ? "selected" : ""}>Webhook JSON générique (POST)</option>
        </select>
      </div>
      <div class="field">
        <label>Seuil anti-faux-positifs (échecs consécutifs avant alerte)</label>
        <select class="select" name="alerts_threshold">
          ${[1, 2, 3, 5].map((n) => `<option value="${n}" ${Number(state.settings.alerts_threshold || 2) === n ? "selected" : ""}>${n} échec${n > 1 ? "s" : ""} consécutif${n > 1 ? "s" : ""}${n === 2 ? " (recommandé)" : ""}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label>URL (topic ntfy, webhook Discord, base URL Gotify)</label>
        <input class="input" type="password" name="alerts_webhook_url" value="" placeholder="${state.settings.alerts_webhook_url_configured === "true" ? "Configurée — laisser vide pour conserver" : "https://ntfy.local/dadash-alerts"}" autocomplete="new-password" />
      </div>
      <div class="form-row">
        <div class="field" style="flex:1;">
          <label>Token (ntfy Bearer / Gotify / Telegram Bot Token)</label>
          <input class="input" type="password" name="alerts_token" value="" placeholder="${state.settings.alerts_token_configured === "true" ? "Configuré — laisser vide pour conserver" : "Optionnel selon le service"}" autocomplete="new-password" />
        </div>
        <div class="field" style="flex:1;">
          <label>Chat ID (Telegram uniquement)</label>
          <input class="input" name="alerts_chat_id" value="${escHTML(state.settings.alerts_chat_id || "")}" placeholder="123456789" />
        </div>
      </div>
      <div>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-test-alert">${iconSVG("zap", 13)} Envoyer une alerte de test</button>
      </div>
    </div>

    <div class="modal-section settings-pane" data-set-pane="icons">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Bibliothèque d'icônes locales</div>
        <div class="settings-pane-sub">
          Les icônes <strong>Importées</strong> sont vos fichiers perso stockés sur le disque (définitifs).
          Les icônes en <strong>Cache GitHub</strong> sont téléchargées automatiquement depuis <code>dashboard-icons</code> : les supprimer force un re-téléchargement si besoin.
        </div>
      </div>
      <div class="field">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span class="muted" id="icons-summary" style="font-size:0.78rem;"></span>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-load-icons">${iconSVG("refresh", 13)} Actualiser</button>
        </div>
        <div id="icons-library" class="preset-grid" style="max-height:300px;overflow-y:auto;"></div>
      </div>
    </div>

    <div class="modal-section settings-pane" data-set-pane="backups">
      <div class="settings-pane-head">
        <div class="settings-pane-title">Sauvegardes &amp; Export</div>
        <div class="settings-pane-sub">Export JSON portable de votre configuration et sauvegardes automatiques de la base SQLite.</div>
      </div>
      <div class="field">
        <span class="bm-category-title">Export / Import JSON</span>
        <label class="checkbox-row" style="margin-bottom:6px;">
          <input type="checkbox" id="chk-export-ints" />
          <span>Inclure les intégrations API (chiffrées)</span>
        </label>
        <input class="input" type="password" id="export-passphrase" placeholder="Phrase de passe portable (min. 6 car., optionnel)" style="margin-bottom:8px;" />
        <div class="form-row" style="flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-export-cfg">${iconSVG("download", 14)} Exporter JSON</button>
          <label class="btn btn-ghost btn-sm" style="cursor:pointer;">
            ${iconSVG("upload", 14)} Importer JSON
            <input type="file" id="input-import-cfg" accept="application/json" class="hidden" />
          </label>
          <a href="/api/system/backup" class="btn btn-ghost btn-sm" style="text-decoration:none;">${iconSVG("download", 14)} Télécharger la base (.db)</a>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-prune-layout" title="Supprime de la disposition les positions de widgets, catégories et apps qui n'existent plus">${iconSVG("trash", 14)} Nettoyer la disposition</button>
        </div>
      </div>
      <div class="field">
        <span class="bm-category-title" style="margin-top:6px;">Sauvegardes automatiques SQLite</span>
        <label class="checkbox-row">
          <input type="checkbox" name="backup_enabled" id="chk-backup-enabled" ${state.settings.backup_enabled === "true" ? "checked" : ""} />
          <span>Activer la sauvegarde planifiée avec rotation</span>
        </label>
        <div class="form-row" style="margin-top:6px;">
          <div class="field" style="flex:1;">
            <div class="range-head">
              <label>Intervalle</label>
              <span class="range-val" id="lbl-backup-interval">${state.settings.backup_interval_hours || 24} h</span>
            </div>
            <input class="range-slider" type="range" min="1" max="168" step="1" name="backup_interval_hours" value="${Math.min(168, Number(state.settings.backup_interval_hours || 24))}" />
            <div class="range-scale"><span>1 h</span><span>7 jours</span></div>
          </div>
          <div class="field" style="flex:1;">
            <div class="range-head">
              <label>Rétention</label>
              <span class="range-val" id="lbl-backup-retention">${state.settings.backup_retention_days || 14} j</span>
            </div>
            <input class="range-slider" type="range" min="1" max="90" step="1" name="backup_retention_days" value="${Math.min(90, Number(state.settings.backup_retention_days || 14))}" />
            <div class="range-scale"><span>1 j</span><span>90 j</span></div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-create-backup" style="align-self:flex-end;">Sauvegarder maintenant</button>
        </div>
        <div id="backups-list" class="form-stack" style="gap:5px;margin-top:6px;"></div>
      </div>
    </div>

        </div>
        <div class="settings-footer">
          <button type="button" class="btn btn-ghost" id="btn-cancel-settings">Annuler</button>
          <button type="submit" class="btn btn-primary">Enregistrer les paramètres</button>
        </div>
      </div>
    </div>
  `;

  form.querySelectorAll("[data-set-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.setTab;
      form.querySelectorAll("[data-set-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      form.querySelectorAll("[data-set-pane]").forEach((p) => p.classList.toggle("active", p.dataset.setPane === target));
      if (target === "icons" && !form.querySelector("#icons-library")?.dataset.loaded) {
        form.querySelector("#btn-load-icons")?.click();
      }
    });
  });
  form.querySelector("#btn-cancel-settings")?.addEventListener("click", () => closeSettingsPanel(true));

  form.querySelectorAll("[data-theme-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedThemeMode = btn.dataset.themeMode;
      applyTheme(selectedThemeMode);
      form.querySelectorAll("[data-theme-mode]").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });
  form.querySelector("#chk-anti-coil-whine")?.addEventListener("change", (e) => {
    applyAntiCoilWhine(e.target.checked);
  });
  form.querySelector("#set-theme-preset")?.addEventListener("change", (e) => {
    applyThemePreset(e.target.value);
  });
  form.querySelectorAll("[data-accent-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedAccent = btn.dataset.accentPick;
      applyAccent(selectedAccent);
      form.querySelectorAll("[data-accent-pick]").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  const bgModeSel = form.querySelector("#set-bg-mode");
  const bgImgOpts = form.querySelector("#set-bg-image-opts");
  const bgAnimOpts = form.querySelector("#set-bg-anim-opts");
  const bgEffectSel = form.querySelector("#set-bg-effect");
  const cardHoverSel = form.querySelector("#set-card-hover");
  const previewBg = () => {
    bgImgOpts.classList.toggle("hidden", bgModeSel.value !== "image");
    bgAnimOpts?.classList.toggle("hidden", !["aurora", "mesh", "nebula", "waves", "sunset", "stars", "particles", "grid", "radar", "matrix"].includes(bgModeSel.value));
    const gb = form.querySelector('[name="glass_blur"]').value;
    const bb = form.querySelector('[name="bg_blur"]').value;
    const bd = form.querySelector('[name="bg_dim"]').value;
    const bs = form.querySelector('[name="bg_anim_speed"]')?.value || 100;
    form.querySelector("#lbl-glass-blur").textContent = `${gb} px`;
    form.querySelector("#lbl-bg-blur").textContent = `${bb} px`;
    form.querySelector("#lbl-bg-dim").textContent = `${bd}%`;
    const speedLbl = form.querySelector("#lbl-bg-speed");
    if (speedLbl) speedLbl.textContent = `${bs}%`;
    applyBackground({
      bg_mode: bgModeSel.value,
      bg_image_url: form.querySelector('[name="bg_image_url"]').value,
      bg_blur: Number(bb),
      bg_dim: Number(bd),
      glass_blur: Number(gb),
      bg_effect: bgEffectSel?.value || "none",
      bg_anim_speed: Number(bs),
      card_hover_effect: cardHoverSel?.value || "lift",
    });
  };
  bgModeSel.addEventListener("change", previewBg);
  bgEffectSel?.addEventListener("change", previewBg);
  cardHoverSel?.addEventListener("change", previewBg);
  ['[name="glass_blur"]', '[name="bg_blur"]', '[name="bg_dim"]', '[name="bg_image_url"]', '[name="bg_anim_speed"]'].forEach((sel) => {
    form.querySelector(sel)?.addEventListener("input", previewBg);
  });
  ['[name="card_radius"]', '[name="card_transparency"]', '[name="icon_bg_transparency"]', '[name="app_tile_transparency"]'].forEach((sel) => {
    form.querySelector(sel)?.addEventListener("input", () => {
      const r = form.querySelector('[name="card_radius"]').value;
      const tr = Number(form.querySelector('[name="card_transparency"]').value);
      const op = Math.max(0, Math.min(100, 100 - tr));
      const itr = Number(form.querySelector('[name="icon_bg_transparency"]')?.value ?? 50);
      const iop = Math.max(0, Math.min(100, 100 - itr));
      const atr = Number(form.querySelector('[name="app_tile_transparency"]')?.value ?? tr);
      const aop = Math.max(0, Math.min(100, 100 - atr));
      form.querySelector("#lbl-card-radius").textContent = `${r} px`;
      form.querySelector("#lbl-card-transparency").textContent = `${tr}%`;
      const ilbl = form.querySelector("#lbl-icon-bg-transparency");
      if (ilbl) ilbl.textContent = `${itr}%`;
      const albl = form.querySelector("#lbl-app-tile-transparency");
      if (albl) albl.textContent = `${atr}%`;
      document.documentElement.style.setProperty("--radius-lg", `${r}px`);
      document.documentElement.style.setProperty("--card-opacity", String(op / 100));
      document.documentElement.dataset.cardFrameless = op === 0 ? "1" : "0";
      document.documentElement.style.setProperty("--icon-bg-opacity", String(iop / 100));
      document.documentElement.style.setProperty("--app-tile-opacity", String(aop / 100));
      document.documentElement.dataset.appFrameless = aop === 0 ? "1" : "0";
    });
  });
  form.querySelector('[name="backup_interval_hours"]')?.addEventListener("input", (e) => {
    const lbl = form.querySelector("#lbl-backup-interval");
    if (lbl) lbl.textContent = `${e.target.value} h`;
  });
  form.querySelector('[name="backup_retention_days"]')?.addEventListener("input", (e) => {
    const lbl = form.querySelector("#lbl-backup-retention");
    if (lbl) lbl.textContent = `${e.target.value} j`;
  });

  form.querySelector("#btn-test-alert")?.addEventListener("click", async () => {
    const btn = form.querySelector("#btn-test-alert");
    btn.disabled = true;
    try {
      await api.testAlert();
      toast("Alerte de test envoyée !");
    } catch (err) {
      toast("Échec : " + err.message);
    } finally {
      setTimeout(() => { btn.disabled = false; }, 1000);
    }
  });

  form.querySelector("#btn-load-icons")?.addEventListener("click", async () => {
    const lib = form.querySelector("#icons-library");
    const summary = form.querySelector("#icons-summary");
    lib.classList.remove("hidden");
    lib.dataset.loaded = "1";
    lib.innerHTML = `<span class="muted">Chargement...</span>`;
    try {
      const icons = await api.listIcons();
      if (!icons.length) {
        if (summary) summary.textContent = "0 icône sur le disque";
        lib.innerHTML = `<span class="muted">Aucune icône locale pour le moment.</span>`;
        return;
      }
      const uploaded = icons.filter((ic) => ic.source === "uploaded");
      const cached = icons.filter((ic) => ic.source !== "uploaded");
      if (summary) {
        summary.innerHTML = `<strong>${uploaded.length}</strong> importée${uploaded.length > 1 ? "s" : ""} (en dur) · <strong>${cached.length}</strong> en cache GitHub`;
      }
      const sorted = [...uploaded, ...cached];
      lib.innerHTML = sorted.map((ic) => {
        const isUp = ic.source === "uploaded";
        const kb = Math.max(1, Math.round((ic.size || 0) / 1024));
        const badge = isUp
          ? `<span class="wg-badge" style="background:var(--accent-soft);color:var(--accent-hover);">Importée</span>`
          : `<span class="wg-badge">Cache</span>`;
        return `
        <div class="preset-tile" style="flex-direction:column;align-items:stretch;gap:6px;padding:8px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;">
              <img src="${ic.url}" alt="" style="width:20px;height:20px;object-fit:contain;flex-shrink:0;" />
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:0.78rem;font-weight:500;">${ic.slug}</span>
            </span>
            <button type="button" class="widget-ctrl-btn danger" data-del-icon="${ic.slug}" title="${isUp ? "Supprimer définitivement" : "Vider du cache (re-téléchargée au besoin)"}">${iconSVG("trash", 12)}</button>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            ${badge}
            <span class="mono muted" style="font-size:0.68rem;">${(ic.ext || "").replace(".", "").toUpperCase()} · ${kb} Ko</span>
          </div>
        </div>`;
      }).join("");
      lib.querySelectorAll("[data-del-icon]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const slug = btn.dataset.delIcon;
          await api.deleteIcon(slug);
          btn.closest(".preset-tile")?.remove();
          toast(`Icône "${slug}" supprimée`);
        });
      });
    } catch (err) {
      lib.innerHTML = `<span class="muted">${err.message}</span>`;
    }
  });

  const tabsChk = form.querySelector("#chk-tabs-enabled");
  const tabsMgr = form.querySelector("#tabs-manager");
  tabsChk.addEventListener("change", () => tabsMgr.classList.toggle("hidden", !tabsChk.checked));

  const ibChk = form.querySelector("#chk-infobar-enabled");
  const ibMgr = form.querySelector("#infobar-manager");
  ibChk.addEventListener("change", () => ibMgr.classList.toggle("hidden", !ibChk.checked));

  const tabsListEl = form.querySelector("#tabs-list");
  let draggedSettingsTabId = null;
  const moveTabOrder = async (order) => {
    await api.reorderTabs(order);
    state.tabs = await api.listTabs();
    renderTabsBar();
    renderTabsList();
    toast("Ordre des onglets enregistré");
  };
  const renderTabsList = () => {
    tabsListEl.innerHTML = "";
    state.tabs.forEach((t, idx) => {
      const row = document.createElement("div");
      row.className = "form-row tab-mgr-row";
      row.draggable = true;
      row.dataset.tabId = t.id;
      row.innerHTML = `
        <span class="tab-drag-handle" title="Glisser pour réordonner" aria-hidden="true">⋮⋮</span>
        <div class="tab-move-btns">
          <button type="button" class="widget-ctrl-btn" data-move-up="${t.id}" title="Monter" ${idx === 0 ? "disabled" : ""}>▲</button>
          <button type="button" class="widget-ctrl-btn" data-move-down="${t.id}" title="Descendre" ${idx === state.tabs.length - 1 ? "disabled" : ""}>▼</button>
        </div>
        <input class="input" value="${escHTML(t.name)}" data-tab-name="${t.id}" />
        <button type="button" class="btn btn-ghost btn-sm" data-save-tab="${t.id}">Renommer</button>
        ${state.tabs.length > 1 ? `<button type="button" class="widget-ctrl-btn danger" data-del-tab="${t.id}" title="Supprimer">${iconSVG("trash", 14)}</button>` : ""}
      `;
      row.addEventListener("dragstart", (e) => {
        if (e.target.closest("input, button")) {
          e.preventDefault();
          return;
        }
        draggedSettingsTabId = t.id;
        row.classList.add("tab-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", t.id);
      });
      row.addEventListener("dragend", () => {
        draggedSettingsTabId = null;
        tabsListEl.querySelectorAll(".tab-mgr-row").forEach((r) => r.classList.remove("tab-dragging", "tab-drag-over"));
      });
      row.addEventListener("dragover", (e) => {
        if (!draggedSettingsTabId || draggedSettingsTabId === t.id) return;
        e.preventDefault();
        row.classList.add("tab-drag-over");
      });
      row.addEventListener("dragleave", () => row.classList.remove("tab-drag-over"));
      row.addEventListener("drop", async (e) => {
        if (!draggedSettingsTabId || draggedSettingsTabId === t.id) return;
        e.preventDefault();
        row.classList.remove("tab-drag-over");
        const rect = row.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        const order = state.tabs.map((x) => x.id).filter((id) => id !== draggedSettingsTabId);
        const targetIdx = order.indexOf(t.id);
        if (targetIdx >= 0) order.splice(after ? targetIdx + 1 : targetIdx, 0, draggedSettingsTabId);
        else order.push(draggedSettingsTabId);
        draggedSettingsTabId = null;
        try {
          await moveTabOrder(order);
        } catch (err) {
          toast(err.message);
        }
      });
      row.querySelector("[data-move-up]")?.addEventListener("click", async () => {
        if (idx <= 0) return;
        const order = state.tabs.map((x) => x.id);
        [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
        await moveTabOrder(order);
      });
      row.querySelector("[data-move-down]")?.addEventListener("click", async () => {
        if (idx >= state.tabs.length - 1) return;
        const order = state.tabs.map((x) => x.id);
        [order[idx], order[idx + 1]] = [order[idx + 1], order[idx]];
        await moveTabOrder(order);
      });
      row.querySelector("[data-save-tab]").addEventListener("click", async () => {
        const newName = row.querySelector(`[data-tab-name="${t.id}"]`).value.trim();
        if (!newName) return;
        await api.updateTab(t.id, { name: newName, icon: t.icon });
        state.tabs = await api.listTabs();
        renderTabsBar();
        renderTabsList();
        toast("Onglet renommé");
      });
      row.querySelector("[data-del-tab]")?.addEventListener("click", async () => {
        if (!confirm(`Supprimer l'onglet "${t.name}" ? Ses widgets seront déplacés vers le 1er onglet.`)) return;
        await api.deleteTab(t.id);
        state.tabs = await api.listTabs();
        state.widgets = await api.listWidgets();
        renderTabsBar();
        renderGrid();
        renderTabsList();
        toast("Onglet supprimé");
      });
      tabsListEl.appendChild(row);
    });
  };
  renderTabsList();

  form.querySelector("#btn-add-tab").addEventListener("click", async () => {
    const inp = form.querySelector("#new-tab-name");
    const name = inp.value.trim();
    if (!name) return;
    await api.createTab({ name, icon: "folder" });
    inp.value = "";
    state.tabs = await api.listTabs();
    renderTabsBar();
    renderTabsList();
    toast(`Onglet "${name}" créé`);
  });

  const engineSel = form.querySelector("#set-search-engine");
  const customWrap = form.querySelector("#set-custom-url-wrap");
  engineSel.addEventListener("change", () => {
    const show = engineSel.value === "custom" || engineSel.value === "searxng";
    customWrap.classList.toggle("hidden", !show);
  });

  const prefixesList = form.querySelector("#prefixes-list");
  const renderPrefixes = () => {
    prefixesList.innerHTML = "";
    prefixes.forEach((p, idx) => {
      const row = document.createElement("div");
      row.className = "prefix-row";
      row.innerHTML = `
        <input class="input" data-k="prefix" value="${escHTML(p.prefix || "")}" placeholder="gh" />
        <input class="input" data-k="name" value="${escHTML(p.name || "")}" placeholder="GitHub" />
        <input class="input" data-k="url" value="${escHTML(p.url || "")}" placeholder="https://...?q={query}" />
        <button type="button" class="widget-ctrl-btn danger" title="Supprimer">${iconSVG("trash", 14)}</button>
      `;
      row.querySelectorAll("input").forEach((inp) => {
        inp.addEventListener("input", () => {
          prefixes[idx][inp.dataset.k] = inp.value;
        });
      });
      row.querySelector("button").addEventListener("click", () => {
        prefixes.splice(idx, 1);
        renderPrefixes();
      });
      prefixesList.appendChild(row);
    });
  };
  form.querySelector("#btn-add-prefix").addEventListener("click", () => {
    prefixes.push({ prefix: "", name: "", url: "" });
    renderPrefixes();
  });
  renderPrefixes();

  const faChk = form.querySelector("#chk-fa-enabled");
  const faOpts = form.querySelector("#fa-opts");
  faChk?.addEventListener("change", () => faOpts?.classList.toggle("hidden", !faChk.checked));

  const renderBackupsList = async () => {
    const bl = form.querySelector("#backups-list");
    if (!bl) return;
    try {
      const list = await api.listBackups();
      if (!list.length) {
        bl.innerHTML = `<span class="muted" style="font-size:0.78rem;">Aucune sauvegarde enregistrée.</span>`;
        return;
      }
      bl.innerHTML = list.slice(0, 6).map((b) => `
        <div class="rss-item" style="cursor:default;font-size:0.78rem;">
          <span class="mono">${escHTML(b.name)}</span>
          <a href="/api/system/backups/${encodeURIComponent(b.name)}" class="muted" style="text-decoration:none;">${Math.round(b.size / 1024)} Ko · Télécharger</a>
        </div>
      `).join("");
    } catch {}
  };
  renderBackupsList();
  form.querySelector("#btn-create-backup")?.addEventListener("click", async () => {
    try {
      const b = await api.createBackup();
      toast(`Sauvegarde créée : ${b.name}`);
      renderBackupsList();
    } catch (err) {
      toast(err.message);
    }
  });

  form.querySelector("#btn-prune-layout")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const layoutMap = getCanvasLayout();
      const widgets = await api.listWidgets();
      const live = new Set(["cd:null"]);
      for (const w of widgets) {
        live.add(`w:${w.id}`);
        if (w.type !== "bookmarks") continue;
        // En cas d'échec de lecture d'un widget de favoris, on annule tout pour ne rien supprimer par erreur
        const payload = await api.widgetData(w.id, false);
        const cats = payload?.data?.categories;
        if (!Array.isArray(cats)) throw new Error(`Lecture des catégories impossible pour "${w.title}", nettoyage annulé`);
        for (const c of cats) {
          live.add(`c:${c.id}`);
          live.add(`cd:${c.id}`);
          (c.items || []).forEach((i) => live.add(`b:${i.id}`));
        }
        (payload?.data?.free_items || []).forEach((i) => live.add(`b:${i.id}`));
      }
      const prunable = new Set(["w", "c", "cd", "b"]);
      const orphans = Object.keys(layoutMap).filter((k) => prunable.has(k.split(":")[0]) && !live.has(k));
      if (orphans.length === 0) {
        toast("Disposition déjà propre : aucune entrée obsolète");
        return;
      }
      if (!confirm(`${orphans.length} entrée(s) obsolète(s) sur ${Object.keys(layoutMap).length} seront supprimées de la disposition (elles correspondent à des éléments déjà supprimés). Continuer ?`)) return;
      orphans.forEach((k) => delete layoutMap[k]);
      await saveCanvasLayout(layoutMap);
      toast(`${orphans.length} entrée(s) obsolète(s) supprimée(s)`);
    } catch (err) {
      toast(err.message || "Nettoyage impossible");
    } finally {
      btn.disabled = false;
    }
  });

  form.querySelector("#btn-export-cfg").addEventListener("click", async () => {
    try {
      const incInts = form.querySelector("#chk-export-ints")?.checked || false;
      const pass = form.querySelector("#export-passphrase")?.value?.trim() || "";
      if (incInts && pass && pass.length < 6) {
        toast("La phrase de passe doit faire au moins 6 caractères");
        return;
      }
      const data = await api.exportConfig(incInts, incInts ? pass : "");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "dashdash-config.json";
      a.click();
      URL.revokeObjectURL(url);
      toast("Configuration exportée");
    } catch (err) {
      toast(err.message);
    }
  });

  form.querySelector("#input-import-cfg").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm("Importer ce fichier remplacera la disposition actuelle des widgets et favoris. Continuer ?")) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.integrations_encrypted && !parsed.passphrase) {
        const pass = prompt("Cette sauvegarde contient des intégrations chiffrées. Entrez la phrase de passe d'export :") || "";
        parsed.passphrase = pass;
      }
      await api.importConfig(parsed);
      closeModal();
      toast("Configuration importée");
      await loadDashboard();
    } catch (err) {
      toast("Import impossible : " + err.message);
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const cleanedPrefixes = prefixes
      .map((p) => ({ prefix: (p.prefix || "").trim(), name: (p.name || "").trim(), url: (p.url || "").trim() }))
      .filter((p) => p.prefix && p.url);

    try {
      const pinned = Array.from(form.querySelectorAll('input[name="ib_pin_widget"]:checked')).map((el) => el.value);
      const nextInfobarCfg = {
        show_clock: form.querySelector('[name="ib_show_clock"]').checked,
        show_date: form.querySelector('[name="ib_show_date"]').checked,
        clock_tz: (fd.get("ib_clock_tz") || "Europe/Paris").trim(),
        show_weather: form.querySelector('[name="ib_show_weather"]').checked,
        weather_city: (fd.get("ib_weather_city") || "Paris").trim(),
        weather_unit: "celsius",
        show_sysinfo: form.querySelector('[name="ib_show_sysinfo"]').checked,
        pinned_widgets: pinned,
      };
      const updated = await api.updateSettings({
        title: fd.get("title"),
        subtitle: fd.get("subtitle"),
        theme: selectedThemeMode,
        accent_color: selectedAccent,
        anti_coil_whine: form.querySelector('[name="anti_coil_whine"]')?.checked || false,
        tabs_enabled: tabsChk.checked,
        infobar_enabled: ibChk.checked,
        infobar_config: JSON.stringify(nextInfobarCfg),
        bg_mode: fd.get("bg_mode"),
        bg_image_url: fd.get("bg_image_url") || "",
        bg_blur: Number(fd.get("bg_blur") || 0),
        bg_dim: Number(fd.get("bg_dim") || 45),
        bg_effect: fd.get("bg_effect") || "none",
        bg_anim_speed: Number(fd.get("bg_anim_speed") || 100),
        card_hover_effect: fd.get("card_hover_effect") || "lift",
        glass_blur: Number(fd.get("glass_blur") ?? 0),
        search_engine: fd.get("search_engine"),
        search_custom_url: fd.get("search_custom_url") || "",
        search_prefixes: JSON.stringify(cleanedPrefixes),
        auth_enabled: form.querySelector('[name="auth_enabled"]').checked,
        readonly_mode: form.querySelector('[name="readonly_mode"]').checked,
        forward_auth_enabled: form.querySelector('[name="forward_auth_enabled"]')?.checked || false,
        forward_auth_user_header: fd.get("forward_auth_user_header") || "Remote-User",
        forward_auth_groups_header: fd.get("forward_auth_groups_header") || "Remote-Groups",
        forward_auth_admin_users: fd.get("forward_auth_admin_users") || "",
        forward_auth_admin_groups: fd.get("forward_auth_admin_groups") || "",
        backup_enabled: form.querySelector('[name="backup_enabled"]')?.checked || false,
        backup_interval_hours: Number(fd.get("backup_interval_hours") || 24),
        backup_retention_days: Number(fd.get("backup_retention_days") || 14),
        alerts_enabled: form.querySelector('[name="alerts_enabled"]')?.checked || false,
        alerts_provider: fd.get("alerts_provider") || "ntfy",
        alerts_webhook_url: (fd.get("alerts_webhook_url") || "").trim() || undefined,
        alerts_token: (fd.get("alerts_token") || "").trim() || undefined,
        alerts_chat_id: fd.get("alerts_chat_id") || "",
        alerts_threshold: Number(fd.get("alerts_threshold") || 2),
        theme_preset: fd.get("theme_preset") || "default",
        layout_mode: "canvas",
        card_radius: Number(fd.get("card_radius") ?? 18),
        card_opacity: Math.max(0, Math.min(100, 100 - Number(fd.get("card_transparency") ?? 10))),
        icon_bg_opacity: Math.max(0, Math.min(100, 100 - Number(fd.get("icon_bg_transparency") ?? 50))),
        app_tile_opacity: Math.max(0, Math.min(100, 100 - Number(fd.get("app_tile_transparency") ?? 10))),
        custom_css: fd.get("custom_css") || "",
        new_password: fd.get("new_password") || undefined,
      });
      state.settings = updated;
      $("app-title").textContent = updated.title || "DaDash";
      $("app-subtitle").textContent = updated.subtitle;
      document.title = `${updated.title || "DaDash"} — Homelab`;
      applyTheme(updated.theme || "dark");
      applyAccent(updated.accent_color || "indigo");
      applyBackground(updated);
      applyAppearance(updated);
      saveThemeCache({
        theme: updated.theme || state.settings.theme || "dark",
        theme_preset: updated.theme_preset || "default",
        accent: updated.accent_color || "indigo",
        anti_coil_whine: updated.anti_coil_whine === "true",
      });
      $("btn-logout").classList.toggle("hidden", updated.auth_enabled !== "true");
      renderTabsBar();
      renderInfobar();
      renderGrid();
      closeSettingsPanel(false);
      toast("Paramètres enregistrés");
    } catch (err) {
      toast(err.message);
    }
  });

  openSettingsPanel("Configuration de DaDash", form);
}

function bindGlobalEvents() {
  $("modal-close").addEventListener("click", closeModal);

  // Ne ferme la modale au clic extérieur que si mousedown ET mouseup ont lieu sur le backdrop
  // (évite la fermeture accidentelle lors d'une sélection de texte qui déborde hors de la modale)
  let backdropMouseDown = false;
  $("modal-backdrop").addEventListener("mousedown", (e) => {
    backdropMouseDown = e.target === $("modal-backdrop");
  });
  $("modal-backdrop").addEventListener("mouseup", (e) => {
    if (backdropMouseDown && e.target === $("modal-backdrop")) {
      closeModal();
    }
    backdropMouseDown = false;
  });

  const brandEl = document.querySelector(".topbar .brand");
  if (brandEl) {
    brandEl.setAttribute("role", "button");
    brandEl.setAttribute("tabindex", "0");
    brandEl.title = "Retour à l'accueil du dashboard";
    const goHome = () => {
      if (settingsPanelOpen) closeSettingsPanel(false);
      const searchEl = $("unified-search");
      if (searchEl && searchEl.value) {
        searchEl.value = "";
        searchEl.dispatchEvent(new Event("input"));
      }
      if (isTabsEnabled() && state.tabs.length > 0 && state.activeTabId !== state.tabs[0].id) {
        state.activeTabId = state.tabs[0].id;
        renderTabsBar();
        renderGrid();
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    brandEl.addEventListener("click", goHome);
    brandEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        goHome();
      }
    });
  }

  $("btn-add-widget").addEventListener("click", openAddWidgetModal);
  $("btn-integrations").addEventListener("click", openIntegrationsModal);
  $("btn-settings").addEventListener("click", openSettingsModal);
  $("btn-kiosk")?.addEventListener("click", () => setKioskMode(true));
  $("btn-exit-kiosk")?.addEventListener("click", () => setKioskMode(false));

  const toggleEdit = () => {
    state.editMode = !state.editMode;
    $("btn-edit-mode").classList.toggle("active", state.editMode);
    $("edit-banner").classList.toggle("hidden", !state.editMode);
    renderGrid();
  };
  $("btn-edit-mode").addEventListener("click", toggleEdit);
  $("btn-done-edit").addEventListener("click", toggleEdit);

  $("btn-theme").addEventListener("click", async () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    saveThemeCache({ theme: next });
    state.settings.theme = next;
    await api.updateSettings({ theme: next }).catch(() => {});
  });

  $("btn-logout").addEventListener("click", async () => {
    await api.logout();
    showLogin();
  });

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("login-error");
    errEl.classList.add("hidden");
    try {
      await api.login($("login-password").value);
      $("login-password").value = "";
      $("btn-logout").classList.remove("hidden");
      await loadDashboard();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    }
  });

  window.addEventListener("dashdash:unauthorized", showLogin);

  // --- Barre de recherche unifiée & raccourcis clavier ---
  const searchInput = $("unified-search");
  const searchClear = $("search-clear");

  searchInput?.addEventListener("input", (e) => applyUnifiedSearch(e.target.value));
  searchClear?.addEventListener("click", () => clearUnifiedSearch(false));

  searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      clearUnifiedSearch(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      updateSelectedMatch(1);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      updateSelectedMatch(-1);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const q = searchInput.value.trim();
      if (!q) return;

      // 1. Préfixe rapide (ex: "gh react") -> recherche web directe
      const prefixMatch = detectSearchPrefix(q);
      if (prefixMatch) {
        openWebSearch(prefixMatch.url, prefixMatch.term);
        clearUnifiedSearch(true);
        return;
      }

      // 2. Favori local sélectionné (sauf si Shift+Entrée pour forcer le web)
      if (!e.shiftKey && state.searchSelectedIdx >= 0 && state.searchMatches[state.searchSelectedIdx]) {
        const href = state.searchMatches[state.searchSelectedIdx].dataset.bmHref;
        if (href) {
          window.open(href, "_blank", "noopener,noreferrer");
          clearUnifiedSearch(true);
          return;
        }
      }

      // 3. Fallback recherche Web
      const engine = getDefaultSearchEngine();
      openWebSearch(engine.url, q);
      clearUnifiedSearch(true);
    }
  });

  document.addEventListener("keydown", (e) => {
    const modalOpen = !$("modal-backdrop").classList.contains("hidden");
    const loginOpen = !$("login-screen").classList.contains("hidden");
    if (modalOpen) {
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      const inField = tag === "input" || tag === "textarea" || tag === "select";
      if (e.key === "Escape" && !inField) closeModal();
      return;
    }
    if (isSettingsPanelOpen()) {
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      const inField = tag === "input" || tag === "textarea" || tag === "select";
      if (e.key === "Escape" && !inField) closeSettingsPanel(true);
      return;
    }
    if (loginOpen) return;

    const tag = (document.activeElement?.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || tag === "select";

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (state.kioskMode) setKioskMode(false);
      searchInput?.focus();
      searchInput?.select();
    } else if (e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setKioskMode(!state.kioskMode);
    } else if (e.altKey && e.key >= "1" && e.key <= "9" && isTabsEnabled()) {
      const idx = Number(e.key) - 1;
      if (state.tabs[idx]) {
        e.preventDefault();
        state.activeTabId = state.tabs[idx].id;
        localStorage.setItem("dashdash_active_tab", state.activeTabId);
        renderTabsBar();
        renderGrid();
      }
    } else if (e.key === "/" && !typing) {
      e.preventDefault();
      searchInput?.focus();
    } else if (e.key === "Escape" && state.searchQuery) {
      clearUnifiedSearch(true);
    }
  });
}

boot();
