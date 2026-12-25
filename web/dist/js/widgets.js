import { iconSVG, resolveAppIconURL, appInitials } from "./icons.js";
import { api } from "./api.js";

function esc(str = "") {
  return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtNum(n) {
  return new Intl.NumberFormat("fr-FR").format(Number(n || 0));
}

function renderDegraded(error, widgetId, onRefresh) {
  const wrap = document.createElement("div");
  wrap.className = "degraded-box";
  wrap.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <span class="status-pill degraded"><span class="status-dot"></span>Service indisponible</span>
      <button class="btn btn-ghost btn-sm" data-retry="${esc(widgetId)}">${iconSVG("refresh", 13)} Réessayer</button>
    </div>
    <div class="muted">${esc(error || "Impossible de joindre le service.")}</div>
  `;
  wrap.querySelector("[data-retry]")?.addEventListener("click", () => onRefresh(widgetId, true));
  return wrap;
}

// État partagé entre toutes les tuiles Applications pour permettre le drag & drop inter-tuiles
let sharedDraggedBm = null; // { id, sourceWidgetId }
let sharedDraggedCat = null; // { id, sourceWidgetId }

// Registre modulaire des renderers frontend par type de widget
export const widgetRenderers = {
  clock(container, widget, payload) {
    const tz = payload?.data?.tz || widget.config?.tz || "Europe/Paris";
    const showTime = widget.config?.show_time !== false;
    const showSec = widget.config?.show_seconds !== false;
    const showDate = widget.config?.show_date !== false;
    const showTZ = widget.config?.show_tz !== false;
    const dateFormat = widget.config?.date_format || "long";
    const layoutMode = widget.config?.layout || "stacked"; // "stacked", "auto", "horizontal"
    const is12h = widget.config?.format === "12h";

    const layoutClass = layoutMode === "horizontal"
      ? " clock-layout-horizontal"
      : layoutMode === "auto"
        ? " clock-layout-auto"
        : " clock-layout-stacked";

    container.innerHTML = `
      <div class="clock-widget${is12h ? " clock-12h" : ""}${showSec && showTime ? " clock-has-sec" : ""}${layoutClass}${!showDate ? " clock-no-date" : ""}${!showTZ ? " clock-no-tz" : ""}">
        ${showTime ? `
        <div class="clock-primary">
          <div class="clock-time" data-clock-time>
            <span class="clock-hm" data-clock-hm>--:--</span>${showSec ? `<span class="clock-sec" data-clock-sec></span>` : ""}<span class="clock-ampm" data-clock-ampm></span>
          </div>
        </div>` : ""}
        ${(showDate || showTZ) ? `
        <div class="clock-secondary">
          ${showDate ? `
          <div class="clock-date${dateFormat === "short" ? " clock-force-short" : ""}" data-clock-date>
            <span class="clock-date-full" data-clock-date-full></span>
            <span class="clock-date-short" data-clock-date-short></span>
          </div>` : ""}
          ${showTZ ? `
          <div class="clock-tz" title="${esc(tz)}">
            ${iconSVG("clock", 12)}
            <span class="clock-tz-label">${esc(tz)}</span>
          </div>` : ""}
        </div>` : ""}
      </div>
    `;

    const hmEl = container.querySelector("[data-clock-hm]");
    const secEl = container.querySelector("[data-clock-sec]");
    const ampmEl = container.querySelector("[data-clock-ampm]");
    const dateFullEl = container.querySelector("[data-clock-date-full]");
    const dateShortEl = container.querySelector("[data-clock-date-short]");
    let lastHM = "";
    let lastSec = "";
    let lastAmPm = "";
    let lastDateFull = "";
    let lastDateShort = "";

    const timeFormatter = (() => {
      try {
        return new Intl.DateTimeFormat("fr-FR", {
          timeZone: tz,
          hour: "2-digit",
          minute: "2-digit",
          second: showSec ? "2-digit" : undefined,
          hour12: is12h,
        });
      } catch {
        return null;
      }
    })();

    const dateFullFormatter = (() => {
      try {
        return new Intl.DateTimeFormat("fr-FR", {
          timeZone: tz,
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        });
      } catch {
        return null;
      }
    })();

    const dateShortFormatter = (() => {
      try {
        return new Intl.DateTimeFormat("fr-FR", {
          timeZone: tz,
          weekday: "short",
          day: "numeric",
          month: "short",
        });
      } catch {
        return null;
      }
    })();

    const tick = () => {
      if (document.hidden) return;
      const now = new Date();
      try {
        if (timeFormatter) {
          const parts = timeFormatter.formatToParts(now);
          const hour = parts.find((p) => p.type === "hour")?.value ?? "--";
          const minute = parts.find((p) => p.type === "minute")?.value ?? "--";
          const second = parts.find((p) => p.type === "second")?.value ?? "";
          const dayPeriod = parts.find((p) => p.type === "dayPeriod")?.value ?? "";
          const nextHM = `${hour}:${minute}`;
          const nextSec = showSec && second ? `:${second}` : "";
          const nextAmPm = dayPeriod ? ` ${dayPeriod}` : "";

          if (nextHM !== lastHM) {
            if (hmEl) hmEl.textContent = nextHM;
            lastHM = nextHM;
          }
          if (nextSec !== lastSec) {
            if (secEl) secEl.textContent = nextSec;
            lastSec = nextSec;
          }
          if (nextAmPm !== lastAmPm) {
            if (ampmEl) ampmEl.textContent = nextAmPm;
            lastAmPm = nextAmPm;
          }
        }
        if (dateFullFormatter && dateFullEl) {
          const nextFull = dateFullFormatter.format(now);
          if (nextFull !== lastDateFull) {
            dateFullEl.textContent = nextFull;
            lastDateFull = nextFull;
          }
        }
        if (dateShortFormatter && dateShortEl) {
          const nextShort = dateShortFormatter.format(now);
          if (nextShort !== lastDateShort) {
            dateShortEl.textContent = nextShort;
            lastDateShort = nextShort;
          }
        }
      } catch {
        const fb = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        if (fb !== lastHM) {
          if (hmEl) hmEl.textContent = fb;
          lastHM = fb;
        }
      }
    };

    tick();
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener("visibilitychange", onVis);
    const timer = setInterval(tick, showSec ? 1000 : 10000);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  },

  weather(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const sym = d.unit_symbol || "°C";
    const showTemp = widget.config?.show_temp !== false;
    const showIcon = widget.config?.show_icon !== false;
    const showCity = widget.config?.show_city !== false;
    const showCondition = widget.config?.show_condition !== false;
    const showDetails = widget.config?.show_details !== false;
    const showForecast = widget.config?.show_forecast !== false;
    const showLocation = showCity || (showCondition && d.condition);
    const forecastHTML = showForecast
      ? (d.forecast || [])
          .map((f) => {
            const day = new Date(f.date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short" });
            return `
          <div class="forecast-day">
            <span class="forecast-weekday">${esc(day)}</span>
            <span class="forecast-icon" aria-hidden="true">${iconSVG(f.icon || "cloud", 16)}</span>
            <span class="forecast-temps mono">${Math.round(f.min)}° / ${Math.round(f.max)}°</span>
          </div>
        `;
          })
          .join("")
      : "";

    container.innerHTML = `
      <div class="weather-widget">
        ${(showIcon || showTemp || showLocation) ? `
        <div class="weather-hero">
          ${showIcon ? `<div class="weather-icon" aria-hidden="true">${iconSVG(d.icon || "cloud-sun", 48)}</div>` : ""}
          ${(showTemp || showLocation) ? `
          <div class="weather-primary">
            ${showTemp ? `<div class="weather-temp">${Math.round(d.temperature ?? 0)}<span class="weather-unit">${esc(sym)}</span></div>` : ""}
            ${showLocation ? `
            <div class="weather-location">
              ${showCity ? `<span class="weather-city">${esc(d.city || "Local")}</span>` : ""}
              ${(showCity && showCondition && d.condition) ? `<span class="weather-sep" aria-hidden="true">·</span>` : ""}
              ${(showCondition && d.condition) ? `<span class="weather-condition">${esc(d.condition)}</span>` : ""}
            </div>` : ""}
          </div>` : ""}
        </div>` : ""}
        ${showDetails ? `
          <div class="weather-meta">
            <div class="weather-meta-item">
              <span class="weather-meta-label">Ressenti</span>
              <strong class="mono">${Math.round(d.apparent ?? 0)}${esc(sym)}</strong>
            </div>
            <div class="weather-meta-item">
              <span class="weather-meta-label">Humidité</span>
              <strong class="mono">${d.humidity ?? 0}%</strong>
            </div>
            <div class="weather-meta-item">
              <span class="weather-meta-label">Vent</span>
              <strong class="mono">${Math.round(d.wind_kmh ?? 0)} km/h</strong>
            </div>
          </div>
        ` : ""}
        ${forecastHTML ? `<div class="weather-forecast">${forecastHTML}</div>` : ""}
      </div>
    `;
  },

  immich(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const pct = Math.min(100, Math.max(0, Number(d.disk_percentage || 0)));
    const showStats = widget.config?.show_stats !== false;
    const showStorage = widget.config?.show_storage !== false && d.disk_size;

    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <span class="status-pill ${payload.status === "degraded" ? "degraded" : ""}">
          <span class="status-dot"></span>${payload.status === "degraded" ? "Données en cache" : "En ligne"}
        </span>
        ${d.base_url ? `<a href="${esc(d.base_url)}" target="_blank" rel="noopener" class="muted" style="text-decoration:none;display:inline-flex;align-items:center;gap:4px;">Ouvrir ${iconSVG("external-link", 13)}</a>` : ""}
      </div>
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Photos</div><div class="stat-value">${fmtNum(d.photos)}</div></div>
          <div class="stat-box"><div class="stat-label">Vidéos</div><div class="stat-value">${fmtNum(d.videos)}</div></div>
          <div class="stat-box"><div class="stat-label">Bibliothèque</div><div class="stat-value" style="font-size:1.05rem;">${esc(d.usage_human || "0 o")}</div></div>
        </div>
      ` : ""}
      ${showStorage ? `
        <div style="margin-top:12px;">
          <div style="display:flex;justify-content:space-between;font-size:0.78rem;">
            <span class="muted">Disque (${esc(d.disk_use)} / ${esc(d.disk_size)})</span>
            <span class="mono">${pct.toFixed(0)}%</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      ` : ""}
    `;
  },

  jellyfin(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const streams = d.streams || [];
    const showStats = widget.config?.show_stats !== false;
    const showStreams = widget.config?.show_streams !== false;
    const iconURL = resolveAppIconURL("jellyfin");

    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <img src="${esc(iconURL)}" alt="" style="width:20px;height:20px;object-fit:contain;" onerror="this.style.display='none'" />
          <span class="status-pill ${payload.status === "degraded" ? "degraded" : ""}">
            <span class="status-dot"></span>${d.playing_count > 0 ? `${d.playing_count} lecture${d.playing_count > 1 ? "s" : ""} en cours` : "En ligne"}
          </span>
        </div>
        ${d.base_url ? `<a href="${esc(d.base_url)}" target="_blank" rel="noopener" class="muted" style="text-decoration:none;display:inline-flex;align-items:center;gap:4px;">Ouvrir ${iconSVG("external-link", 13)}</a>` : ""}
      </div>
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Films</div><div class="stat-value">${fmtNum(d.movies)}</div></div>
          <div class="stat-box"><div class="stat-label">Séries</div><div class="stat-value">${fmtNum(d.series)}</div></div>
          <div class="stat-box"><div class="stat-label">Épisodes</div><div class="stat-value">${fmtNum(d.episodes)}</div></div>
        </div>
      ` : ""}
      ${showStreams ? (streams.length > 0 ? `
        <div class="recent-list">
          ${streams.map((s) => `
            <div class="stat-box" style="padding:9px 11px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.82rem;">
                <div class="recent-title">
                  <strong>${esc(s.user)}</strong>
                  <span class="muted"> · ${esc(s.device)}</span>
                </div>
                <span class="status-pill ${s.paused ? "degraded" : ""}" style="font-size:0.7rem;">
                  ${s.playing ? (s.paused ? "Pause" : (s.play_method || "Lecture")) : "Connecté"}
                </span>
              </div>
              <div style="font-size:0.84rem;margin-top:4px;font-weight:500;">
                ${esc(s.title)}${s.subtitle ? ` <span class="muted" style="font-weight:400;">· ${esc(s.subtitle)}</span>` : ""}
              </div>
              ${s.playing ? `
                <div style="display:flex;align-items:center;gap:8px;margin-top:5px;">
                  <div class="progress-track" style="flex:1;margin-top:0;"><div class="progress-fill" style="width:${s.progress_pct}%"></div></div>
                  <span class="mono muted" style="font-size:0.72rem;">${s.progress_pct}%</span>
                </div>
              ` : ""}
            </div>
          `).join("")}
        </div>
      ` : `<p class="muted" style="margin-top:12px;">Aucune lecture en cours.</p>`) : ""}
    `;
  },

  komga(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const limit = Number(widget.config?.recent_limit || 4);
    const showStats = widget.config?.show_stats !== false;
    const showOnDeck = widget.config?.show_ondeck !== false;
    const showLatest = widget.config?.show_latest !== false;
    const recent = (d.recent || []).slice(0, limit);
    const latest = (d.latest || []).slice(0, limit);

    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <span class="status-pill ${payload.status === "degraded" ? "degraded" : ""}">
          <span class="status-dot"></span>${payload.status === "degraded" ? "Données en cache" : "En ligne"}
        </span>
        ${d.base_url ? `<a href="${esc(d.base_url)}" target="_blank" rel="noopener" class="muted" style="text-decoration:none;display:inline-flex;align-items:center;gap:4px;">Ouvrir ${iconSVG("external-link", 13)}</a>` : ""}
      </div>
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Séries</div><div class="stat-value">${fmtNum(d.series_count)}</div></div>
          <div class="stat-box"><div class="stat-label">Livres</div><div class="stat-value">${fmtNum(d.books_count)}</div></div>
          <div class="stat-box"><div class="stat-label">Bibliothèques</div><div class="stat-value">${fmtNum(d.libraries)}</div></div>
        </div>
      ` : ""}
      ${showOnDeck ? `
        <div class="bm-category-title" style="margin-top:12px;margin-bottom:6px;">Lectures en cours</div>
        ${recent.length ? `
          <div class="recent-list" style="margin-top:0;">
            ${recent.map((r) => `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(r.series_title)}</strong> · <span class="muted">${esc(r.book_name)}</span></div>
                <span class="mono muted">${r.progress_pct || 0}%</span>
              </div>
            `).join("")}
          </div>
        ` : `<p class="muted">Aucune lecture en cours.</p>`}
      ` : ""}
      ${showLatest ? `
        <div class="bm-category-title" style="margin-top:12px;margin-bottom:6px;">Derniers ajouts</div>
        ${latest.length ? `
          <div class="recent-list" style="margin-top:0;">
            ${latest.map((r) => `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(r.series_title)}</strong> · <span class="muted">${esc(r.book_name)}</span></div>
                <span class="mono muted">${r.pages_count || 0} p.</span>
              </div>
            `).join("")}
          </div>
        ` : `<p class="muted">Aucun ajout récent.</p>`}
      ` : ""}
    `;
  },

  proxmox(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const fmtUptime = (sec) => {
      const s = Number(sec || 0);
      if (s <= 0) return "—";
      const days = Math.floor(s / 86400);
      const hrs = Math.floor((s % 86400) / 3600);
      return days > 0 ? `${days}j ${hrs}h` : `${hrs}h`;
    };
    const nodesHTML = (d.nodes || [])
      .map((n) => {
        const cpu = Math.min(100, Math.max(0, Number(n.cpu_pct || 0)));
        const mem = Math.min(100, Math.max(0, Number(n.mem_pct || 0)));
        return `
          <div class="stat-box" style="margin-top:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <div><strong>${esc(n.name)}</strong> <span class="muted" style="font-size:0.74rem;">· up ${fmtUptime(n.uptime)}</span></div>
              <span class="status-pill ${n.status === "online" ? "" : "offline"}"><span class="status-dot"></span>${esc(n.status)}</span>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:0.76rem;">
              <div>
                <div style="display:flex;justify-content:space-between;"><span class="muted">CPU</span><span class="mono">${cpu.toFixed(1)}%</span></div>
                <div class="progress-track"><div class="progress-fill" style="width:${cpu}%"></div></div>
              </div>
              <div>
                <div style="display:flex;justify-content:space-between;"><span class="muted">RAM</span><span class="mono">${mem.toFixed(1)}%</span></div>
                <div class="progress-track"><div class="progress-fill" style="width:${mem}%"></div></div>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="stat-grid">
        <div class="stat-box"><div class="stat-label">VMs actives</div><div class="stat-value">${d.vms_running ?? 0} / ${d.vms_total ?? 0}</div></div>
        <div class="stat-box"><div class="stat-label">Conteneurs LXC</div><div class="stat-value">${d.lxc_running ?? 0} / ${d.lxc_total ?? 0}</div></div>
      </div>
      ${nodesHTML}
    `;
  },

  customapi(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const metrics = d.metrics || [];
    const colsClass = metrics.length === 3 ? "cols-3" : "";
    const iconURL = d.icon ? resolveAppIconURL(d.icon) : "";

    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <div style="display:flex;align-items:center;gap:8px;">
          ${iconURL ? `<img src="${esc(iconURL)}" alt="" style="width:20px;height:20px;object-fit:contain;" onerror="this.style.display='none'" />` : ""}
          <span class="status-pill ${payload.status === "degraded" ? "degraded" : ""}">
            <span class="status-dot"></span>${payload.status === "degraded" ? "Données en cache" : "En ligne"}
          </span>
        </div>
        ${d.base_url ? `<a href="${esc(d.base_url)}" target="_blank" rel="noopener" class="muted" style="text-decoration:none;display:inline-flex;align-items:center;gap:4px;">Ouvrir ${iconSVG("external-link", 13)}</a>` : ""}
      </div>
      ${metrics.length === 0 ? `<p class="muted">Aucune métrique configurée. Cliquez sur l'icône d'édition pour choisir un preset ou ajouter des champs JSON.</p>` : `
        <div class="stat-grid ${colsClass}">
          ${metrics.map((m) => `
            <div class="stat-box">
              <div class="stat-label">${esc(m.label)}</div>
              <div class="stat-value" style="font-size:${String(m.display || "").length > 10 ? "1rem" : "1.22rem"};">${esc(m.display)}</div>
              ${m.format === "progress" ? `<div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.max(0, Number(m.percent || 0)))}%"></div></div>` : ""}
            </div>
          `).join("")}
        </div>
      `}
    `;
  },

  notes(container, widget, payload, ctx) {
    const content = payload?.data?.content ?? widget.config?.content ?? "";
    const renderMarkdown = (md) => {
      const lines = String(md || "").split("\n");
      return lines
        .map((line) => {
          const safe = esc(line)
            .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
            .replace(/`([^`]+)`/g, "<code>$1</code>");
          if (safe.startsWith("### ")) return `<h3>${safe.slice(4)}</h3>`;
          if (safe.startsWith("## ")) return `<h3>${safe.slice(3)}</h3>`;
          if (safe.startsWith("- [x] ") || safe.startsWith("- [X] ")) {
            return `<div style="display:flex;gap:7px;align-items:center;"><span style="color:var(--success);">✓</span><span style="text-decoration:line-through;opacity:0.65;">${safe.slice(6)}</span></div>`;
          }
          if (safe.startsWith("- [ ] ")) {
            return `<div style="display:flex;gap:7px;align-items:center;"><span class="muted">○</span><span>${safe.slice(6)}</span></div>`;
          }
          if (safe.startsWith("- ")) return `<div>• ${safe.slice(2)}</div>`;
          if (safe.trim() === "") return `<div style="height:4px;"></div>`;
          return `<div>${safe}</div>`;
        })
        .join("");
    };

    const showView = (text) => {
      container.innerHTML = `
        <div class="notes-view">${text.trim() ? renderMarkdown(text) : `<span class="muted">Cliquez sur Éditer pour écrire une note...</span>`}</div>
        <div style="display:flex;justify-content:flex-end;margin-top:10px;">
          <button type="button" class="btn btn-ghost btn-sm" data-note-edit>${iconSVG("edit", 13)} Éditer</button>
        </div>
      `;
      container.querySelector("[data-note-edit]").addEventListener("click", () => showEditor(text));
    };

    const showEditor = (text) => {
      container.innerHTML = `
        <textarea class="notes-textarea" data-note-input></textarea>
        <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:8px;">
          <button type="button" class="btn btn-ghost btn-sm" data-note-cancel>Annuler</button>
          <button type="button" class="btn btn-primary btn-sm" data-note-save>Sauvegarder</button>
        </div>
      `;
      const ta = container.querySelector("[data-note-input]");
      ta.value = text;
      ta.focus();
      container.querySelector("[data-note-cancel]").addEventListener("click", () => showView(text));
      container.querySelector("[data-note-save]").addEventListener("click", async () => {
        const nextText = ta.value;
        widget.config = { ...(widget.config || {}), content: nextText };
        await api.updateWidget(widget.id, {
          tab_id: widget.tab_id,
          title: widget.title,
          col_span: widget.col_span,
          integration_id: widget.integration_id,
          config: widget.config,
        });
        showView(nextText);
      });
    };

    showView(content);
  },

  rss(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const items = d.items || [];
    const showDate = widget.config?.show_date !== false;
    container.innerHTML = `
      ${d.source ? `<div class="muted" style="font-size:0.76rem;margin-bottom:8px;">${esc(d.source)}</div>` : ""}
      ${items.length === 0 ? `<p class="muted">Aucun article disponible.</p>` : `
        <div class="rss-list">
          ${items.map((it) => `
            <a class="rss-item" href="${esc(it.link)}" target="_blank" rel="noopener noreferrer">
              <span class="rss-title">${esc(it.title)}</span>
              ${showDate && it.date ? `<span class="mono muted" style="font-size:0.72rem;flex-shrink:0;">${esc(it.date)}</span>` : ""}
            </a>
          `).join("")}
        </div>
      `}
    `;
  },

  sysinfo(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const showCPU = widget.config?.show_cpu !== false;
    const showRAM = widget.config?.show_ram !== false;
    const showDisk = widget.config?.show_disk !== false;
    const showDocker = widget.config?.show_docker !== false && d.docker?.available;

    const fmtUptime = (sec) => {
      const s = Number(sec || 0);
      if (s <= 0) return "—";
      const days = Math.floor(s / 86400);
      const hrs = Math.floor((s % 86400) / 3600);
      const mins = Math.floor((s % 3600) / 60);
      if (days > 0) return `${days}j ${hrs}h`;
      return `${hrs}h ${mins}m`;
    };

    const cpu = Math.min(100, Math.max(0, Number(d.cpu_pct || 0)));
    const ram = Math.min(100, Math.max(0, Number(d.mem_pct || 0)));
    const disk = Math.min(100, Math.max(0, Number(d.disk_pct || 0)));

    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font-size:0.78rem;">
        <span class="status-pill"><span class="status-dot"></span>${esc(d.hostname || "Hôte")}</span>
        <span class="mono muted">up ${fmtUptime(d.uptime_sec)}</span>
      </div>
      <div class="form-stack" style="gap:9px;">
        ${showCPU ? `
          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.78rem;">
              <span class="muted">CPU ${d.load_avg ? `(${esc(d.load_avg)})` : ""}</span>
              <span class="mono">${cpu.toFixed(1)}%</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${cpu}%"></div></div>
          </div>
        ` : ""}
        ${showRAM ? `
          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.78rem;">
              <span class="muted">RAM (${esc(d.mem_used_human)} / ${esc(d.mem_total_human)})</span>
              <span class="mono">${ram.toFixed(1)}%</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${ram}%"></div></div>
          </div>
        ` : ""}
        ${showDisk ? `
          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.78rem;">
              <span class="muted">Disque (${esc(d.disk_used_human)} / ${esc(d.disk_total_human)})</span>
              <span class="mono">${disk.toFixed(1)}%</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${disk}%"></div></div>
          </div>
        ` : ""}
      </div>
      ${showDocker ? `
        <div class="stat-grid cols-3" style="margin-top:12px;">
          <div class="stat-box"><div class="stat-label">Docker Actifs</div><div class="stat-value" style="color:var(--success);">${d.docker.running}</div></div>
          <div class="stat-box"><div class="stat-label">Arrêtés</div><div class="stat-value">${d.docker.stopped}</div></div>
          <div class="stat-box"><div class="stat-label">Unhealthy</div><div class="stat-value" style="color:${d.docker.unhealthy > 0 ? "var(--danger)" : "inherit"};">${d.docker.unhealthy}</div></div>
        </div>
      ` : ""}
    `;
  },

  wol(container, widget, payload, ctx) {
    const machines = payload?.data?.machines || widget.config?.machines || [];
    container.innerHTML = "";
    if (machines.length === 0) {
      container.innerHTML = `<p class="muted">Aucune machine configurée. Cliquez sur l'icône d'édition pour ajouter une adresse MAC.</p>`;
      return;
    }
    const list = document.createElement("div");
    list.className = "form-stack";
    list.style.gap = "8px";
    machines.forEach((m) => {
      const row = document.createElement("div");
      row.className = "integration-row";
      row.style.padding = "9px 12px";
      row.innerHTML = `
        <div>
          <strong style="font-size:0.88rem;">${esc(m.name)}</strong>
          <div class="mono muted" style="font-size:0.74rem;">${esc(m.mac)}</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-wake>${iconSVG("power", 14)} Réveiller</button>
      `;
      row.querySelector("[data-wake]").addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          await api.wakeOnLAN({ mac: m.mac, broadcast: m.broadcast || "255.255.255.255" });
          ctx.toast?.(`Magic Packet envoyé à ${m.name}`);
        } catch (err) {
          ctx.toast?.(err.message);
        } finally {
          setTimeout(() => { btn.disabled = false; }, 1200);
        }
      });
      list.appendChild(row);
    });
    container.appendChild(list);
  },

  bookmarks(container, widget, payload, ctx) {
    const categories = payload?.data?.categories || [];
    const colsRaw = widget.config?.columns || "3";
    const colsStyle = colsRaw === "auto"
      ? "grid-template-columns:repeat(auto-fill,minmax(56px,1fr));"
      : `--bm-cols:${Number(colsRaw || 3)};`;
    const displayMode = widget.config?.display_mode || "icon_name_url"; // icon_name_url | icon_name | icon_url | icon_only
    const cardLayout = widget.config?.card_layout || "auto"; // auto | stacked | horizontal
    const showPing = widget.config?.show_ping !== false;
    const showCatTitle = widget.config?.show_category_title !== false;

    container.innerHTML = "";
    const root = document.createElement("div");
    root.className = `bm-categories bm-mode-${displayMode} bm-layout-${cardLayout}`;

    if (categories.length === 0) {
      root.innerHTML = `<p class="muted">Aucune catégorie configurée. Créez votre première catégorie ci-dessous.</p>`;
    }

    categories.forEach((cat) => {
      const section = document.createElement("div");
      section.className = "bm-cat-section";
      section.dataset.catName = (cat.name || "").toLowerCase();
      section.dataset.catId = cat.id;
      section.innerHTML = `
        <div class="bm-category-head ${ctx.editMode ? "draggable-cat" : ""} ${!showCatTitle && !ctx.editMode ? "hidden" : ""}" ${ctx.editMode ? 'draggable="true" title="Glisser pour déplacer la catégorie"' : ""}>
          <span class="bm-category-title">${showCatTitle ? esc(cat.name) : ""}</span>
          <div class="bm-edit-actions">
            ${ctx.editMode ? `
              <button class="widget-ctrl-btn" data-add-spacer="${esc(cat.id)}" title="Ajouter une case vide (espace)">${iconSVG("square", 12)}</button>
              <button class="widget-ctrl-btn" data-add-bm="${esc(cat.id)}" title="Ajouter une application">${iconSVG("plus", 14)}</button>
              <button class="widget-ctrl-btn" data-edit-cat="${esc(cat.id)}" title="Renommer la catégorie">${iconSVG("edit", 13)}</button>
              <button class="widget-ctrl-btn danger" data-del-cat="${esc(cat.id)}" title="Supprimer la catégorie">${iconSVG("trash", 14)}</button>
            ` : ""}
          </div>
        </div>
        <div class="bm-grid" data-cat-grid="${esc(cat.id)}" style="${colsStyle}"></div>
      `;

      const catHead = section.querySelector(".bm-category-head");
      const grid = section.querySelector(".bm-grid");

      if (ctx.editMode) {
        // Drag & drop des catégories entre elles + zone de dépôt d'apps (même entre tuiles différentes)
        catHead.addEventListener("dragstart", (e) => {
          if (e.target.closest("button")) {
            e.preventDefault();
            return;
          }
          e.stopPropagation();
          sharedDraggedCat = { id: cat.id, sourceWidgetId: widget.id };
          section.classList.add("cat-dragging");
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", "cat:" + cat.id);
        });
        catHead.addEventListener("dragend", (e) => {
          e.stopPropagation();
          sharedDraggedCat = null;
          section.classList.remove("cat-dragging");
          document.querySelectorAll(".cat-drag-over").forEach((el) => el.classList.remove("cat-drag-over"));
        });
        section.addEventListener("dragover", (e) => {
          if (sharedDraggedCat && sharedDraggedCat.sourceWidgetId === widget.id && sharedDraggedCat.id !== cat.id) {
            e.preventDefault();
            e.stopPropagation();
            section.classList.add("cat-drag-over");
            return;
          }
          if (sharedDraggedBm) {
            e.preventDefault();
            e.stopPropagation();
            grid.classList.add("bm-drop-target");
          }
        });
        section.addEventListener("dragleave", (e) => {
          if (!section.contains(e.relatedTarget)) {
            section.classList.remove("cat-drag-over");
            grid.classList.remove("bm-drop-target");
          }
        });
        section.addEventListener("drop", async (e) => {
          if (sharedDraggedCat && sharedDraggedCat.sourceWidgetId === widget.id && sharedDraggedCat.id !== cat.id) {
            e.preventDefault();
            e.stopPropagation();
            section.classList.remove("cat-drag-over");
            const movedCatId = sharedDraggedCat.id;
            sharedDraggedCat = null;
            const order = categories.map((c) => c.id).filter((id) => id !== movedCatId);
            const idx = order.indexOf(cat.id);
            if (idx >= 0) order.splice(idx, 0, movedCatId);
            else order.push(movedCatId);
            await api.reorderCategories(order);
            ctx.refreshWidget(widget.id, true);
            return;
          }
          if (sharedDraggedBm) {
            e.preventDefault();
            e.stopPropagation();
            grid.classList.remove("bm-drop-target");
            const { id: movedId, sourceWidgetId } = sharedDraggedBm;
            sharedDraggedBm = null;
            const existingIds = Array.from(grid.querySelectorAll(".bm-card"))
              .map((el) => el.dataset.bmId)
              .filter((id) => id && id !== movedId);
            existingIds.push(movedId);
            await api.reorderBookmarks({ category_id: cat.id, order: existingIds });
            ctx.refreshWidget(widget.id, true);
            if (sourceWidgetId && sourceWidgetId !== widget.id) {
              ctx.refreshWidget(sourceWidgetId, true);
            }
          }
        });
      }

      if ((cat.items || []).length === 0) {
        const emptyDrop = document.createElement("div");
        emptyDrop.className = "bm-empty-drop";
        emptyDrop.textContent = ctx.editMode
          ? "Glissez une application ici ou cliquez sur + pour en ajouter"
          : "Aucune application dans cette catégorie";
        grid.appendChild(emptyDrop);
      }

      (cat.items || []).forEach((item) => {
        const isSpacer = String(item.url || "").startsWith("spacer://");
        const card = document.createElement(ctx.editMode || isSpacer ? "div" : "a");
        card.className = isSpacer ? "bm-card bm-spacer" : "bm-card";
        card.dataset.bmId = item.id;
        card.dataset.bmName = isSpacer ? "" : (item.name || "").toLowerCase();
        card.dataset.bmUrl = isSpacer ? "" : (item.url || "").toLowerCase();
        card.dataset.bmCat = isSpacer ? "" : (cat.name || "").toLowerCase();
        card.dataset.bmHref = isSpacer ? "" : (item.url || "");
        if (isSpacer) card.dataset.bmSpacer = "1";
        if (ctx.editMode) {
          card.draggable = true;
          card.style.cursor = "grab";
          card.addEventListener("dragstart", (e) => {
            if (e.target.closest("button")) {
              e.preventDefault();
              return;
            }
            e.stopPropagation();
            sharedDraggedBm = { id: item.id, sourceWidgetId: widget.id };
            card.classList.add("bm-dragging");
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", "bm:" + item.id);
          });
          card.addEventListener("dragend", (e) => {
            e.stopPropagation();
            sharedDraggedBm = null;
            card.classList.remove("bm-dragging");
            document.querySelectorAll(".bm-drag-over,.bm-drop-target").forEach((el) => el.classList.remove("bm-drag-over", "bm-drop-target"));
          });
          card.addEventListener("dragover", (e) => {
            if (!sharedDraggedBm || sharedDraggedBm.id === item.id) return;
            e.preventDefault();
            e.stopPropagation();
            card.classList.add("bm-drag-over");
            grid.classList.add("bm-drop-target");
          });
          card.addEventListener("dragleave", () => card.classList.remove("bm-drag-over"));
          card.addEventListener("drop", async (e) => {
            if (!sharedDraggedBm || sharedDraggedBm.id === item.id) return;
            e.preventDefault();
            e.stopPropagation();
            card.classList.remove("bm-drag-over");
            grid.classList.remove("bm-drop-target");
            const { id: movedId, sourceWidgetId } = sharedDraggedBm;
            sharedDraggedBm = null;
            const ids = Array.from(grid.querySelectorAll(".bm-card"))
              .map((el) => el.dataset.bmId)
              .filter((id) => id && id !== movedId);
            const targetIdx = ids.indexOf(item.id);
            if (targetIdx >= 0) ids.splice(targetIdx, 0, movedId);
            else ids.push(movedId);
            await api.reorderBookmarks({ category_id: cat.id, order: ids });
            ctx.refreshWidget(widget.id, true);
            if (sourceWidgetId && sourceWidgetId !== widget.id) {
              ctx.refreshWidget(sourceWidgetId, true);
            }
          });
        } else {
          card.href = item.url;
          card.target = "_blank";
          card.rel = "noopener noreferrer";
        }
        if (isSpacer) {
          card.innerHTML = ctx.editMode
            ? `<div class="bm-spacer-inner"><span>Espace</span><button class="widget-ctrl-btn danger" data-del-bm="${esc(item.id)}" title="Supprimer l'espace">${iconSVG("trash", 12)}</button></div>`
            : "";
          card.querySelector("[data-del-bm]")?.addEventListener("click", async (e) => {
            e.stopPropagation();
            await api.deleteBookmark(item.id);
            ctx.refreshWidget(widget.id, true);
          });
          grid.appendChild(card);
          return;
        }

        let host = item.url;
        try { host = new URL(item.url).host; } catch {}

        const iconURL = resolveAppIconURL(item.name, item.icon_override);
        const showName = displayMode === "icon_name_url" || displayMode === "icon_name";
        const showURL = displayMode === "icon_name_url" || displayMode === "icon_url";
        const isIconOnly = displayMode === "icon_only";
        if (isIconOnly) card.classList.add("bm-icon-only");
        card.title = `${item.name} — ${host}`;
        card.innerHTML = `
          <div class="bm-card-inner">
            <div class="bm-icon-wrap">
              <img src="${esc(iconURL)}" alt="${esc(item.name)}" loading="lazy" />
              <span class="bm-initials hidden">${esc(appInitials(item.name))}</span>
            </div>
            ${(showName || showURL) ? `
            <div class="bm-info">
              ${showName ? `<div class="bm-name">${esc(item.name)}</div>` : ""}
              ${showURL ? `<div class="bm-host">${esc(host)}</div>` : ""}
            </div>` : ""}
          </div>
          ${item.ping_enabled && showPing && !ctx.editMode ? `<span class="ping-dot" data-ping-id="${esc(item.id)}" title="Vérification..."></span>` : ""}
          ${ctx.editMode ? `
            <div class="bm-edit-actions">
              <button class="widget-ctrl-btn" data-edit-bm="${esc(item.id)}" title="Éditer">${iconSVG("edit", 13)}</button>
              <button class="widget-ctrl-btn danger" data-del-bm="${esc(item.id)}" title="Supprimer">${iconSVG("trash", 13)}</button>
            </div>
          ` : ""}
        `;

        // Fallback propre vers les initiales si aucune icône SVG trouvée
        const img = card.querySelector("img");
        const initials = card.querySelector(".bm-initials");
        img.addEventListener("error", () => {
          img.classList.add("hidden");
          initials.classList.remove("hidden");
        });

        card.querySelector("[data-edit-bm]")?.addEventListener("click", (e) => {
          e.stopPropagation();
          ctx.openBookmarkModal(widget.id, categories, item);
        });
        card.querySelector("[data-del-bm]")?.addEventListener("click", async (e) => {
          e.stopPropagation();
          await api.deleteBookmark(item.id);
          ctx.refreshWidget(widget.id, true);
        });

        grid.appendChild(card);
      });

      section.querySelector("[data-add-spacer]")?.addEventListener("click", async () => {
        await api.createBookmark({
          category_id: cat.id,
          name: "Espace",
          url: "spacer://blank",
          icon_override: "",
          ping_enabled: false,
        });
        ctx.refreshWidget(widget.id, true);
      });
      section.querySelector("[data-add-bm]")?.addEventListener("click", () => {
        ctx.openBookmarkModal(widget.id, categories, { category_id: cat.id });
      });
      section.querySelector("[data-edit-cat]")?.addEventListener("click", () => {
        ctx.openCategoryModal(widget.id, cat);
      });
      section.querySelector("[data-del-cat]")?.addEventListener("click", async () => {
        if (!confirm(`Supprimer la catégorie "${cat.name}" et ses liens ?`)) return;
        await api.deleteCategory(cat.id);
        ctx.refreshWidget(widget.id, true);
      });

      root.appendChild(section);
    });

    // Place les boutons compacts (+ catégorie & vérifier statuts) dans l'en-tête du widget
    // pour ne jamais ajouter de barre ni de hauteur inutile en bas de la tuile.
    const cardEl = container.closest(".widget-card");
    const hdrControls = cardEl?.querySelector(".widget-header .widget-controls");
    hdrControls?.querySelectorAll("[data-bm-hdr-btn]").forEach((el) => el.remove());

    const hasDots = !ctx.editMode && showPing && root.querySelectorAll("[data-ping-id]").length > 0;
    let refreshPingBtn = null;

    if (hdrControls) {
      if (ctx.editMode || categories.length === 0) {
        const addCatHdrBtn = document.createElement("button");
        addCatHdrBtn.type = "button";
        addCatHdrBtn.className = "widget-ctrl-btn";
        addCatHdrBtn.dataset.bmHdrBtn = "add-cat";
        addCatHdrBtn.title = "Ajouter une catégorie";
        addCatHdrBtn.innerHTML = iconSVG("plus", 14);
        addCatHdrBtn.addEventListener("click", () => ctx.openCategoryModal(widget.id));
        hdrControls.prepend(addCatHdrBtn);
      }
      if (hasDots) {
        refreshPingBtn = document.createElement("button");
        refreshPingBtn.type = "button";
        refreshPingBtn.className = "widget-ctrl-btn";
        refreshPingBtn.dataset.bmHdrBtn = "check-health";
        refreshPingBtn.title = "Vérifier les statuts maintenant";
        refreshPingBtn.innerHTML = iconSVG("activity", 14);
        hdrControls.prepend(refreshPingBtn);
      }
    } else if (categories.length === 0) {
      const addCatBtn = document.createElement("button");
      addCatBtn.className = "btn btn-ghost btn-sm";
      addCatBtn.style.width = "fit-content";
      addCatBtn.innerHTML = `${iconSVG("plus", 14)} Ajouter une catégorie`;
      addCatBtn.addEventListener("click", () => ctx.openCategoryModal(widget.id));
      root.appendChild(addCatBtn);
    }

    container.appendChild(root);

    // Lecture instantanée du snapshot en mémoire (/api/services/health) + polling léger 30s
    // Mise à jour chirurgicale des pastilles uniquement (jamais de re-render de la grille).
    if (hasDots) {
      const dots = container.querySelectorAll("[data-ping-id]");
      const dotMap = new Map();
      dots.forEach((d) => dotMap.set(d.dataset.pingId, d));

      const applyHealth = (services = {}) => {
        Object.entries(services).forEach(([id, st]) => {
          const dot = dotMap.get(id);
          if (!dot || !st) return;
          const isUp = st.status === "up";
          dot.classList.remove("online", "offline");
          dot.classList.add(isUp ? "online" : "offline");
          const checkTime = st.last_check
            ? new Date(st.last_check).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
            : "";
          if (isUp) {
            dot.title = `En ligne · HTTP ${st.http_code || 200} · ${st.latency_ms} ms${checkTime ? ` (${checkTime})` : ""}`;
          } else {
            dot.title = `Hors ligne · ${st.error || "Injoignable"}${checkTime ? ` (${checkTime})` : ""}`;
          }
        });
      };

      const poll = () => {
        if (document.hidden) return;
        api.servicesHealth().then((res) => applyHealth(res?.services)).catch(() => {});
      };

      poll();
      const healthTimer = setInterval(poll, 30000);

      refreshPingBtn?.addEventListener("click", async () => {
        refreshPingBtn.disabled = true;
        try {
          const res = await api.refreshServicesHealth();
          applyHealth(res?.services);
          ctx.toast?.("Vérification des statuts lancée");
          setTimeout(poll, 2200);
          setTimeout(poll, 4500);
        } catch (err) {
          ctx.toast?.(err.message);
        } finally {
          setTimeout(() => { refreshPingBtn.disabled = false; }, 1000);
        }
      });

      return () => clearInterval(healthTimer);
    }
  },

  iframe(container, widget, payload) {
    const url = (payload?.data?.url || widget.config?.url || "").trim();
    const allowFS = payload?.data?.allow_fullscreen !== false;
    const sandbox = Boolean(payload?.data?.sandbox);
    if (!url || (!url.startsWith("http://") && !url.startsWith("https://"))) {
      container.innerHTML = `<p class="muted">Configurez une URL HTTP(S) dans les paramètres de ce widget.</p>`;
      return;
    }
    container.innerHTML = `
      <iframe
        src="${esc(url)}"
        style="width:100%;height:100%;border:0;border-radius:var(--radius-sm);background:var(--bg);"
        loading="lazy"
        ${allowFS ? "allowfullscreen" : ""}
        ${sandbox ? 'sandbox="allow-scripts allow-same-origin allow-forms"' : ""}
        referrerpolicy="no-referrer"
      ></iframe>
    `;
  },

  ical(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const events = payload?.data?.events || [];
    if (events.length === 0) {
      container.innerHTML = `<p class="muted">${widget.config?.url ? "Aucun événement à venir." : "Renseignez l'URL d'un flux .ics dans la configuration du widget."}</p>`;
      return;
    }
    container.innerHTML = `
      <div class="rss-list">
        ${events.map((ev) => {
          const d = new Date(ev.start_iso);
          const dateLabel = isNaN(d.getTime())
            ? ""
            : d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }) +
              (ev.all_day ? "" : " · " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
          return `
            <div class="rss-item" style="cursor:default;">
              <div style="min-width:0;overflow:hidden;">
                <div class="rss-title" style="font-weight:500;">${esc(ev.title)}</div>
                ${ev.location ? `<div class="muted" style="font-size:0.72rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(ev.location)}</div>` : ""}
              </div>
              <span class="mono muted" style="font-size:0.72rem;flex-shrink:0;text-transform:capitalize;">${esc(dateLabel)}</span>
            </div>
          `;
        }).join("")}
      </div>
    `;
  },

  actions(container, widget, payload, ctx) {
    const buttons = payload?.data?.buttons || widget.config?.buttons || [];
    container.innerHTML = "";
    if (!buttons.length) {
      container.innerHTML = `<p class="muted">Aucun bouton configuré. Cliquez sur l'icône d'édition pour ajouter une action HTTP (webhook).</p>`;
      return;
    }
    const grid = document.createElement("div");
    grid.className = "stat-grid";
    buttons.forEach((b) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-ghost";
      btn.style.justifyContent = "flex-start";
      btn.style.padding = "10px 12px";
      btn.innerHTML = `${iconSVG("zap", 14)} <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(b.label || "Action")}</span>`;
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          const res = await api.executeAction({
            url: b.url,
            method: b.method || "POST",
            payload: b.payload || "",
            header: b.header || "",
          });
          if (res.ok) {
            ctx.toast?.(`Action "${b.label}" exécutée (HTTP ${res.status_code})`);
          } else {
            ctx.toast?.(`Échec "${b.label}" : ${res.error || "HTTP " + res.status_code}`);
          }
        } catch (err) {
          ctx.toast?.(err.message);
        } finally {
          setTimeout(() => { btn.disabled = false; }, 600);
        }
      });
      grid.appendChild(btn);
    });
    container.appendChild(grid);
  },

  uptime(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload?.data || {};
    const services = d.services || [];
    if (!services.length) {
      container.innerHTML = `<p class="muted">Aucun service à surveiller. Activez le ping sur vos favoris ou passez en mode liste personnalisée.</p>`;
      return;
    }
    const allOk = Number(d.offline || 0) === 0;
    let histHours = Number(widget.config?.history_hours || 24) === 168 ? 168 : 24;
    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;gap:8px;">
        <span class="status-pill ${allOk ? "" : "degraded"}">
          <span class="status-dot"></span>${d.online ?? 0} / ${d.total ?? 0} en ligne
        </span>
        <div class="mode-switch" style="padding:2px;" role="group" aria-label="Période d'historique">
          <button type="button" data-up-h="24" class="${histHours === 24 ? "active" : ""}" style="padding:2px 8px;font-size:0.7rem;">24h</button>
          <button type="button" data-up-h="168" class="${histHours === 168 ? "active" : ""}" style="padding:2px 8px;font-size:0.7rem;">7j</button>
        </div>
      </div>
      <div class="rss-list">
        ${services.map((s) => {
          const detail = s.online
            ? `En ligne${s.status_code ? ` (HTTP ${s.status_code}, ${s.latency_ms} ms)` : ` (${s.latency_ms} ms)`}`
            : s.error
              ? `Hors ligne (${s.error})`
              : s.status_code
                ? `Hors ligne (HTTP ${s.status_code})`
                : "Hors ligne";
          return `
          <a class="rss-item" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" title="${esc(detail)}">
            <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;flex:1;">
              <span class="ping-dot ${s.online ? "online" : "offline"}"></span>
              <span class="rss-title">${esc(s.name)}</span>
            </span>
            ${s.id ? `<span class="uptime-bars" data-uptime-id="${esc(s.id)}"></span>` : ""}
            <span class="mono muted" style="font-size:0.72rem;flex-shrink:0;">${s.online ? `${s.latency_ms} ms` : (s.status_code ? `HTTP ${s.status_code}` : "HS")}</span>
          </a>
        `;
        }).join("")}
      </div>
    `;
    const barEls = container.querySelectorAll("[data-uptime-id]");
    const loadBars = (hrs) => {
      if (!barEls.length) return;
      api.servicesHealthHistory(hrs).then((hist) => {
        const label = hrs === 168 ? "7j" : "24h";
        barEls.forEach((el) => {
          const pts = hist?.[el.dataset.uptimeId] || [];
          if (!pts.length) {
            el.innerHTML = "";
            return;
          }
          const upCount = pts.filter((p) => p.status === "up").length;
          const pct = Math.round((upCount / pts.length) * 100);
          el.title = `Disponibilité ${label} : ${pct}% (${pts.length} relevés)`;
          el.innerHTML = pts.slice(-24).map((p) => `<span class="uptime-bar ${p.status === "up" ? "up" : "down"}"></span>`).join("");
        });
      }).catch(() => {});
    };
    loadBars(histHours);
    container.querySelectorAll("[data-up-h]").forEach((btn) => {
      btn.addEventListener("click", () => {
        histHours = Number(btn.dataset.upH);
        container.querySelectorAll("[data-up-h]").forEach((b) => b.classList.toggle("active", b === btn));
        loadBars(histHours);
      });
    });
  },

  docker(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload?.data || {};
    if (d.available === false) {
      container.innerHTML = `<p class="muted">${esc(d.message || "Socket Docker non disponible.")}</p>`;
      return;
    }
    const containers = d.containers || [];
    const allowControls = widget.config?.allow_controls !== false;
    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <span class="status-pill"><span class="status-dot"></span>${d.running ?? 0} actifs / ${d.total ?? 0}</span>
        ${d.stopped > 0 ? `<span class="muted" style="font-size:0.76rem;">${d.stopped} arrêté${d.stopped > 1 ? "s" : ""}</span>` : ""}
      </div>
      <div class="rss-list" style="overflow-y:auto;">
        ${containers.map((c) => `
          <div class="rss-item" style="cursor:default;align-items:center;">
            <div style="min-width:0;display:flex;align-items:center;gap:8px;flex:1;">
              <span class="ping-dot ${c.state === "running" ? "online" : "offline"}"></span>
              <div style="min-width:0;">
                <div class="rss-title" style="font-weight:500;">${esc(c.name)}</div>
                <div class="muted" style="font-size:0.7rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.status)}</div>
              </div>
            </div>
            <div style="display:flex;gap:3px;flex-shrink:0;">
              <button type="button" class="widget-ctrl-btn" data-dk-logs="${esc(c.id)}" data-dk-name="${esc(c.name)}" title="Voir les 100 dernières lignes de logs">${iconSVG("file-text", 13)}</button>
              ${allowControls ? (c.state === "running" ? `
                <button type="button" class="widget-ctrl-btn" data-dk-id="${esc(c.id)}" data-dk-act="restart" title="Redémarrer">${iconSVG("refresh", 13)}</button>
                <button type="button" class="widget-ctrl-btn danger" data-dk-id="${esc(c.id)}" data-dk-act="stop" title="Arrêter">${iconSVG("square", 12)}</button>
              ` : `
                <button type="button" class="widget-ctrl-btn" data-dk-id="${esc(c.id)}" data-dk-act="start" title="Démarrer">${iconSVG("play", 13)}</button>
              `) : ""}
            </div>
          </div>
        `).join("")}
      </div>
    `;
    container.querySelectorAll("[data-dk-logs]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.dkLogs;
        const name = btn.dataset.dkName || id;
        const wrap = document.createElement("div");
        wrap.className = "form-stack";
        wrap.innerHTML = `<pre class="docker-logs-pre">Chargement des logs...</pre>`;
        ctx.openModal?.(`Logs · ${name}`, wrap, { wide: true });
        try {
          const res = await api.dockerLogs(id, 100);
          wrap.querySelector("pre").textContent = (res.logs || "").trim() || "(aucun log récent)";
          const pre = wrap.querySelector("pre");
          pre.scrollTop = pre.scrollHeight;
        } catch (err) {
          wrap.querySelector("pre").textContent = `Erreur : ${err.message}`;
        }
      });
    });
    container.querySelectorAll("[data-dk-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.dkId;
        const action = btn.dataset.dkAct;
        btn.disabled = true;
        try {
          await api.dockerAction(id, action);
          ctx.toast?.(`Conteneur ${action} effectué`);
          setTimeout(() => ctx.refreshWidget(widget.id, true), 500);
        } catch (err) {
          ctx.toast?.(err.message);
          btn.disabled = false;
        }
      });
    });
  },
};
