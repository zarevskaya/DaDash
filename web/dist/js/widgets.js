import { iconSVG, resolveAppIconURL, appInitials } from "./icons.js";
import { api } from "./api.js";

function esc(str = "") {
  return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtNum(n) {
  return new Intl.NumberFormat("fr-FR").format(Number(n || 0));
}

function renderDegraded(error, widgetId, onRefresh, container = null) {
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
  if (container) {
    setWidgetHeaderStatus(container, { status: "offline", error }, "Hors ligne", false);
  }
  return wrap;
}

// État partagé entre toutes les tuiles Applications pour permettre le drag & drop inter-tuiles
let sharedDraggedBm = null; // { id, sourceWidgetId }
let sharedDraggedCat = null; // { id, sourceWidgetId }

// Helpers pour le widget météo (ambiance, icônes colorées et animées 100% hors-ligne)
function inferWeatherMood(icon) {
  switch (icon) {
    case "sun": return "clear-day";
    case "moon": return "clear-night";
    case "cloud-sun": return "partly-day";
    case "cloud-moon": return "partly-night";
    case "cloud-fog": return "fog";
    case "cloud-drizzle":
    case "cloud-rain": return "rain";
    case "cloud-snow": return "snow";
    case "cloud-lightning": return "storm";
    default: return "cloudy";
  }
}

function weatherMiniIcon(name) {
  const paths = {
    thermometer: `<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>`,
    droplet: `<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>`,
    wind: `<path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>`,
    sunrise: `<path d="M12 2v8"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 6 4-4 4 4"/><path d="M16 18a4 4 0 0 0-8 0"/>`,
    sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>`,
  };
  return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ""}</svg>`;
}

function weatherIconSVG(name = "cloud-sun", size = 48, animated = true) {
  const anim = animated ? " wi-anim" : "";
  const cloudBack = `<path class="wi-cloud-back" d="M18.5 18.5h-9a5.5 5.5 0 1 1 5.2-7.3h1.3a3.6 3.6 0 1 1 2.5 7.3Z"/>`;
  const cloudFront = `<path class="wi-cloud" d="M17.5 19H9a6 6 0 1 1 5.75-7.7h1.5a3.85 3.85 0 1 1 1.25 7.7Z"/>`;

  let body = "";
  switch (name) {
    case "sun":
      body = `
        <g class="wi-sun-rays">
          <line x1="12" y1="2.2" x2="12" y2="4.6"/><line x1="12" y1="19.4" x2="12" y2="21.8"/>
          <line x1="2.2" y1="12" x2="4.6" y2="12"/><line x1="19.4" y1="12" x2="21.8" y2="12"/>
          <line x1="5.1" y1="5.1" x2="6.8" y2="6.8"/><line x1="17.2" y1="17.2" x2="18.9" y2="18.9"/>
          <line x1="18.9" y1="5.1" x2="17.2" y2="6.8"/><line x1="6.8" y1="17.2" x2="5.1" y2="18.9"/>
        </g>
        <circle class="wi-sun-halo" cx="12" cy="12" r="6.8"/>
        <circle class="wi-sun-core" cx="12" cy="12" r="4.8"/>
      `;
      break;
    case "moon":
      body = `
        <g class="wi-stars">
          <circle class="wi-star wi-star-1" cx="18.5" cy="5.5" r="1.1"/>
          <circle class="wi-star wi-star-2" cx="20.2" cy="10" r="0.75"/>
          <circle class="wi-star wi-star-3" cx="14.5" cy="3.8" r="0.7"/>
        </g>
        <path class="wi-moon" d="M15.5 13.8A6.2 6.2 0 0 1 9.7 5.2a6.6 6.6 0 1 0 9.1 9.1 6.2 6.2 0 0 1-3.3-.5Z"/>
      `;
      break;
    case "cloud-sun":
      body = `
        <g class="wi-sun-peek">
          <circle class="wi-sun-halo" cx="15.8" cy="8.4" r="5"/>
          <circle class="wi-sun-core" cx="15.8" cy="8.4" r="3.4"/>
          <g class="wi-sun-rays-sm">
            <line x1="15.8" y1="2.4" x2="15.8" y2="3.8"/>
            <line x1="20.4" y1="8.4" x2="21.8" y2="8.4"/>
            <line x1="19.1" y1="5.1" x2="20.1" y2="4.1"/>
            <line x1="12.5" y1="5.1" x2="11.5" y2="4.1"/>
          </g>
        </g>
        ${cloudFront}
      `;
      break;
    case "cloud-moon":
      body = `
        <g class="wi-moon-peek">
          <circle class="wi-star wi-star-1" cx="20.5" cy="4.6" r="0.85"/>
          <path class="wi-moon" d="M16.2 10.6a4.4 4.4 0 0 1-3.8-6.4 4.8 4.8 0 1 0 6.8 6.8 4.4 4.4 0 0 1-3-.4Z"/>
        </g>
        ${cloudFront}
      `;
      break;
    case "cloud-fog":
      body = `
        <g class="wi-cloud-group">${cloudFront}</g>
        <g class="wi-fog">
          <line class="wi-fog-1" x1="5" y1="19.5" x2="17" y2="19.5"/>
          <line class="wi-fog-2" x1="7.5" y1="22" x2="19.5" y2="22"/>
        </g>
      `;
      break;
    case "cloud-drizzle":
      body = `
        <g class="wi-cloud-group">${cloudFront}</g>
        <g class="wi-rain">
          <line class="wi-drop wi-drop-1" x1="8.5" y1="19.2" x2="7.8" y2="21.4"/>
          <line class="wi-drop wi-drop-2" x1="12.5" y1="19.8" x2="11.8" y2="22"/>
          <line class="wi-drop wi-drop-3" x1="16.2" y1="19.2" x2="15.5" y2="21.4"/>
        </g>
      `;
      break;
    case "cloud-rain":
      body = `
        <g class="wi-cloud-group">${cloudFront}</g>
        <g class="wi-rain">
          <line class="wi-drop wi-drop-1" x1="8.2" y1="18.2" x2="6.8" y2="22"/>
          <line class="wi-drop wi-drop-2" x1="12.2" y1="18.8" x2="10.8" y2="22.6"/>
          <line class="wi-drop wi-drop-3" x1="16.2" y1="18.2" x2="14.8" y2="22"/>
        </g>
      `;
      break;
    case "cloud-snow":
      body = `
        <g class="wi-cloud-group">${cloudFront}</g>
        <g class="wi-snow">
          <circle class="wi-flake wi-flake-1" cx="8.2" cy="20.6" r="1.2"/>
          <circle class="wi-flake wi-flake-2" cx="12.4" cy="21.8" r="1.2"/>
          <circle class="wi-flake wi-flake-3" cx="16.2" cy="20.4" r="1.15"/>
        </g>
      `;
      break;
    case "cloud-lightning":
      body = `
        <g class="wi-cloud-group">${cloudBack}</g>
        <polygon class="wi-bolt" points="13.2,12.5 9.2,18.2 12.2,18.2 10.8,23.2 15.8,16.8 12.6,16.8"/>
      `;
      break;
    default:
      body = `
        <g class="wi-cloud-group">
          ${cloudBack}
          ${cloudFront}
        </g>
      `;
      break;
  }

  return `<svg class="wi-svg wi-${esc(name)}${anim}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${body}</svg>`;
}

// Registre modulaire des renderers frontend par type de widget
function setWidgetHeaderStatus(container, payload, text = "En ligne", isLive = false) {
  const card = container.closest(".widget-card, .canvas-widget-tile");
  const controls = card?.querySelector(".widget-header .widget-controls");
  if (!controls) return;
  let badge = controls.querySelector(".widget-header-status");
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "widget-header-status";
    controls.prepend(badge);
  }
  const isOffline = payload?.status === "offline";
  const isDegraded = payload?.status === "degraded";
  badge.className = `widget-header-status${isOffline ? " offline" : (isDegraded ? " degraded" : (isLive ? " live" : ""))}`;
  const label = isOffline ? "Hors ligne" : (isDegraded ? "Cache" : text);
  let timeStr = "";
  if (payload?.cached_at) {
    try {
      timeStr = new Date(payload.cached_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch {}
  }
  if (isOffline) {
    badge.title = `Hors ligne${payload?.error ? " · " + payload.error : ""}`;
  } else if (isDegraded) {
    badge.title = `Données en cache${timeStr ? " (" + timeStr + ")" : ""}${payload?.error ? " · " + payload.error : ""}`;
  } else {
    badge.title = `${label}${timeStr ? " · mis à jour à " + timeStr : ""}`;
  }
  badge.innerHTML = `<span class="status-dot"></span><span>${esc(label)}</span>`;
}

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
    const hostCard = container.closest('[data-widget-type="weather"]');
    if (payload.status === "degraded" && !payload.data) {
      if (hostCard) {
        delete hostCard.dataset.weatherMood;
        hostCard.classList.remove("weather-no-bg");
      }
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const sym = d.unit_symbol || "°C";
    const theme = widget.config?.theme === "aurora" ? "aurora" : "ambiance";
    const rawBgStyle = widget.config?.bg_style;
    const bgStyle = (rawBgStyle === "ambiance" || rawBgStyle === "none" || rawBgStyle === "default")
      ? rawBgStyle
      : (widget.config?.show_ambiance === true ? "ambiance" : "default");
    const showTemp = widget.config?.show_temp !== false;
    const showMinMax = widget.config?.show_minmax !== false;
    const showIcon = widget.config?.show_icon !== false;
    const showCity = widget.config?.show_city !== false;
    const showCondition = widget.config?.show_condition !== false;
    const showDetails = widget.config?.show_details !== false;
    const showSun = widget.config?.show_sun === true;
    const showUV = widget.config?.show_uv === true;
    const showForecast = widget.config?.show_forecast !== false;
    const showLocation = showCity || (showCondition && d.condition);
    const hasMinMax = showMinMax && typeof d.today_min === "number" && typeof d.today_max === "number" && (d.today_min !== 0 || d.today_max !== 0);

    const mood = d.mood || inferWeatherMood(d.icon);
    if (hostCard) {
      if (bgStyle === "ambiance" && mood) hostCard.dataset.weatherMood = mood;
      else delete hostCard.dataset.weatherMood;
      hostCard.classList.toggle("weather-no-bg", bgStyle === "none");
    }

    const forecastList = showForecast && Array.isArray(d.forecast) ? d.forecast : [];
    let forecastHTML = "";
    if (forecastList.length > 0) {
      const allMins = forecastList.map((f) => Number(f.min ?? 0));
      const allMaxs = forecastList.map((f) => Number(f.max ?? 0));
      const weekMin = Math.min(...allMins);
      const weekMax = Math.max(...allMaxs);
      const span = Math.max(1, weekMax - weekMin);
      const anyPrecip = forecastList.some((f) => Number(f.precip_prob ?? 0) >= 20);

      forecastHTML = forecastList
        .map((f) => {
          const day = new Date(f.date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short" }).replace(/\.$/, "");
          const fMin = Number(f.min ?? 0);
          const fMax = Number(f.max ?? 0);
          const leftPct = Math.max(0, Math.min(88, ((fMin - weekMin) / span) * 100));
          const widthPct = Math.max(12, Math.min(100 - leftPct, ((fMax - fMin) / span) * 100));
          const pp = Number(f.precip_prob ?? 0);
          const title = f.condition ? `${day} — ${f.condition}${pp > 0 ? ` (${pp}% pluie)` : ""}` : day;
          return `
          <div class="forecast-day" title="${esc(title)}">
            <span class="forecast-weekday">${esc(day)}</span>
            <span class="forecast-icon" aria-hidden="true">${weatherIconSVG(f.icon || "cloud", 20, false)}</span>
            ${anyPrecip ? (pp >= 20 ? `<span class="forecast-precip mono">${pp}%</span>` : `<span class="forecast-precip forecast-precip-empty" aria-hidden="true"></span>`) : ""}
            <div class="forecast-range">
              <span class="forecast-min mono">${Math.round(fMin)}°</span>
              <span class="forecast-bar" aria-hidden="true"><span class="forecast-bar-fill" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></span></span>
              <span class="forecast-max mono">${Math.round(fMax)}°</span>
            </div>
          </div>
        `;
        })
        .join("");
    }

    const windText = `${Math.round(d.wind_kmh ?? 0)} km/h${d.wind_cardinal ? ` ${d.wind_cardinal}` : ""}`;
    const precipProb = Number(d.precip_prob ?? 0);
    const uvVal = typeof d.uv_max === "number" ? d.uv_max : null;
    const uvLevel = uvVal === null ? "" : uvVal >= 8 ? "uv-high" : uvVal >= 6 ? "uv-med" : uvVal >= 3 ? "uv-mod" : "uv-low";
    const hasMeta = showDetails || (showSun && d.sunrise && d.sunset) || (showUV && uvVal !== null);

    container.innerHTML = `
      <div class="weather-widget weather-theme-${esc(theme)}${bgStyle === "ambiance" ? " weather-ambient" : ""}${forecastHTML ? " has-forecast" : ""}" data-mood="${esc(mood || "cloudy")}" data-forecast-count="${forecastList.length}">
        <div class="weather-main">
          ${(showIcon || showTemp || showLocation) ? `
          <div class="weather-hero">
            ${showIcon ? `<div class="weather-icon" aria-hidden="true">${weatherIconSVG(d.icon || "cloud-sun", 54, true)}</div>` : ""}
            ${(showTemp || showLocation) ? `
            <div class="weather-primary">
              <div class="weather-temp-row">
                ${showTemp ? `<div class="weather-temp">${Math.round(d.temperature ?? 0)}<span class="weather-unit">${esc(sym)}</span></div>` : ""}
                ${hasMinMax ? `
                <div class="weather-minmax mono" title="Températures min / max du jour">
                  <span class="weather-minmax-lo">↓${Math.round(d.today_min)}°</span>
                  <span class="weather-minmax-hi">↑${Math.round(d.today_max)}°</span>
                </div>` : ""}
              </div>
              ${showLocation ? `
              <div class="weather-location">
                ${showCity ? `<span class="weather-city">${esc(d.city || "Local")}</span>` : ""}
                ${(showCity && showCondition && d.condition) ? `<span class="weather-sep" aria-hidden="true">·</span>` : ""}
                ${(showCondition && d.condition) ? `<span class="weather-condition">${esc(d.condition)}</span>` : ""}
              </div>` : ""}
            </div>` : ""}
          </div>` : ""}
          ${hasMeta ? `
            <div class="weather-meta">
              ${showDetails ? `
              <div class="weather-meta-item" title="Température ressentie">
                <span class="weather-meta-ico" aria-hidden="true">${weatherMiniIcon("thermometer")}</span>
                <span class="weather-meta-label">Ressenti</span>
                <strong class="mono">${Math.round(d.apparent ?? 0)}${esc(sym)}</strong>
              </div>
              <div class="weather-meta-item" title="Humidité${precipProb > 0 ? ` · Risque de pluie ${precipProb}%` : ""}">
                <span class="weather-meta-ico" aria-hidden="true">${weatherMiniIcon("droplet")}</span>
                <span class="weather-meta-label">Hum.</span>
                <strong class="mono">${d.humidity ?? 0}%</strong>
                ${precipProb >= 20 ? `<span class="weather-rain-badge mono">${precipProb}%</span>` : ""}
              </div>
              <div class="weather-meta-item" title="Vent">
                <span class="weather-meta-ico" aria-hidden="true">${weatherMiniIcon("wind")}</span>
                <span class="weather-meta-label">Vent</span>
                <strong class="mono">${esc(windText)}</strong>
              </div>` : ""}
              ${(showUV && uvVal !== null) ? `
              <div class="weather-meta-item weather-meta-uv ${uvLevel}" title="Indice UV maximal du jour">
                <span class="weather-meta-ico" aria-hidden="true">${weatherMiniIcon("sun")}</span>
                <span class="weather-meta-label">UV</span>
                <strong class="mono">${uvVal.toFixed(1)}</strong>
              </div>` : ""}
              ${(showSun && d.sunrise && d.sunset) ? `
              <div class="weather-meta-item weather-meta-sun" title="Lever et coucher du soleil">
                <span class="weather-meta-ico" aria-hidden="true">${weatherMiniIcon("sunrise")}</span>
                <strong class="mono">${esc(d.sunrise)}–${esc(d.sunset)}</strong>
              </div>` : ""}
            </div>
          ` : ""}
        </div>
        ${forecastHTML ? `<div class="weather-forecast" style="--forecast-cols:${forecastList.length}">${forecastHTML}</div>` : ""}
      </div>
    `;
  },

  immich(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const pct = Math.min(100, Math.max(0, Number(d.disk_percentage || 0)));
    const showStats = widget.config?.show_stats !== false;
    const showStorage = widget.config?.show_storage !== false && d.disk_size;
    setWidgetHeaderStatus(container, payload, "En ligne");

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Photos</div><div class="stat-value">${fmtNum(d.photos)}</div></div>
          <div class="stat-box"><div class="stat-label">Vidéos</div><div class="stat-value">${fmtNum(d.videos)}</div></div>
          <div class="stat-box"><div class="stat-label">Bibliothèque</div><div class="stat-value">${esc(d.usage_human || "0 o")}</div></div>
        </div>
      ` : ""}
      ${showStorage ? `
        <div class="w-section-secondary" style="margin-top:10px;">
          <div style="display:flex;justify-content:space-between;font-size:0.76rem;">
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
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const streams = d.streams || [];
    const showStats = widget.config?.show_stats !== false;
    const showStreams = widget.config?.show_streams !== false;
    setWidgetHeaderStatus(
      container,
      payload,
      d.playing_count > 0 ? `${d.playing_count} en cours` : "En ligne",
      d.playing_count > 0
    );

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Films</div><div class="stat-value">${fmtNum(d.movies)}</div></div>
          <div class="stat-box"><div class="stat-label">Séries</div><div class="stat-value">${fmtNum(d.series)}</div></div>
          <div class="stat-box"><div class="stat-label">Épisodes</div><div class="stat-value">${fmtNum(d.episodes)}</div></div>
        </div>
      ` : ""}
      ${showStreams && streams.length > 0 ? `
        <div class="recent-list">
          ${streams.map((s) => `
            <div class="stat-box" style="padding:8px 10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.8rem;">
                <div class="recent-title">
                  <strong>${esc(s.user)}</strong>
                  <span class="muted"> · ${esc(s.device)}</span>
                </div>
                <span class="status-pill ${s.paused ? "degraded" : ""}" style="font-size:0.68rem;">
                  ${s.playing ? (s.paused ? "Pause" : (s.play_method || "Lecture")) : "Connecté"}
                </span>
              </div>
              <div style="font-size:0.82rem;margin-top:3px;font-weight:500;">
                ${esc(s.title)}${s.subtitle ? ` <span class="muted" style="font-weight:400;">· ${esc(s.subtitle)}</span>` : ""}
              </div>
              ${s.playing ? `
                <div style="display:flex;align-items:center;gap:8px;margin-top:4px;">
                  <div class="progress-track" style="flex:1;margin-top:0;"><div class="progress-fill" style="width:${s.progress_pct}%"></div></div>
                  <span class="mono muted" style="font-size:0.7rem;">${s.progress_pct}%</span>
                </div>
              ` : ""}
            </div>
          `).join("")}
        </div>
      ` : ""}
    `;
  },

  komga(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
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
    setWidgetHeaderStatus(container, payload, "En ligne");

    const sections = [];
    if (showOnDeck && recent.length > 0) {
      sections.push(`
        <div class="w-section">
          <div class="bm-category-title">Lectures en cours</div>
          <div class="recent-list" style="margin-top:0;">
            ${recent.map((r) => `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(r.series_title)}</strong> · <span class="muted">${esc(r.book_name)}</span></div>
                <span class="mono muted">${r.progress_pct || 0}%</span>
              </div>
            `).join("")}
          </div>
        </div>
      `);
    }
    if (showLatest && latest.length > 0) {
      sections.push(`
        <div class="w-section w-section-secondary">
          <div class="bm-category-title">Derniers ajouts</div>
          <div class="recent-list" style="margin-top:0;">
            ${latest.map((r) => `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(r.series_title)}</strong> · <span class="muted">${esc(r.book_name)}</span></div>
                <span class="mono muted">${r.pages_count || 0} p.</span>
              </div>
            `).join("")}
          </div>
        </div>
      `);
    }

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Séries</div><div class="stat-value">${fmtNum(d.series_count)}</div></div>
          <div class="stat-box"><div class="stat-label">Livres</div><div class="stat-value">${fmtNum(d.books_count)}</div></div>
          <div class="stat-box"><div class="stat-label">Bibliothèques</div><div class="stat-value">${fmtNum(d.libraries)}</div></div>
        </div>
      ` : ""}
      ${sections.length ? `<div class="w-sections${sections.length > 1 ? " has-multi" : ""}">${sections.join("")}</div>` : ""}
    `;
  },

  audiobookshelf(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const limit = Number(widget.config?.recent_limit || 5);
    const showStats = widget.config?.show_stats !== false;
    const showListening = widget.config?.show_listening_stats !== false;
    const showSessions = widget.config?.show_sessions !== false;
    const showInProgress = widget.config?.show_in_progress !== false;
    const showRecent = widget.config?.show_recent !== false;
    const baseURL = d.base_url || "";
    setWidgetHeaderStatus(
      container,
      payload,
      d.playing_count > 0 ? `${d.playing_count} en cours` : "En ligne",
      d.playing_count > 0
    );

    const fmtDur = (sec) => {
      const s = Math.max(0, Math.round(Number(sec || 0)));
      if (s < 60) return "0 min";
      const mins = Math.floor(s / 60);
      if (mins < 60) return `${mins} min`;
      const hrs = Math.floor(mins / 60);
      const remM = mins % 60;
      if (hrs < 48) return remM > 0 ? `${hrs}h ${String(remM).padStart(2, "0")}` : `${hrs} h`;
      return `${fmtNum(hrs)} h`;
    };

    const itemLink = (id, innerHTML) =>
      baseURL && id
        ? `<a href="${esc(baseURL)}/item/${encodeURIComponent(id)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit;display:block;">${innerHTML}</a>`
        : innerHTML;

    const sessions = d.active_sessions || [];
    const inProgress = (d.in_progress || []).slice(0, limit);
    const recent = (d.recent || []).slice(0, limit);

    const sections = [];
    if (showSessions && sessions.length > 0) {
      sections.push(`
        <div class="w-section">
          <div class="bm-category-title">Écoutes en temps réel</div>
          <div class="recent-list" style="margin-top:0;">
            ${sessions.map((s) => itemLink(s.item_id, `
              <div class="stat-box" style="padding:7px 9px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.8rem;">
                  <div class="recent-title"><strong>${esc(s.user || "Auditeur")}</strong>${s.device ? `<span class="muted"> · ${esc(s.device)}</span>` : ""}</div>
                  <span class="mono muted" style="font-size:0.72rem;">${s.progress_pct || 0}%</span>
                </div>
                <div style="font-size:0.82rem;margin-top:3px;font-weight:500;">${esc(s.title)}${s.author ? ` <span class="muted" style="font-weight:400;">· ${esc(s.author)}</span>` : ""}</div>
                <div class="progress-track"><div class="progress-fill" style="width:${s.progress_pct || 0}%"></div></div>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }
    if (showInProgress && inProgress.length > 0) {
      sections.push(`
        <div class="w-section">
          <div class="bm-category-title">Lectures en cours</div>
          <div class="recent-list" style="margin-top:0;">
            ${inProgress.map((r) => itemLink(r.id, `
              <div class="stat-box" style="padding:7px 9px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div class="recent-title"><strong>${esc(r.title)}</strong>${r.author ? ` <span class="muted">· ${esc(r.author)}</span>` : ""}</div>
                  <span class="mono muted" style="font-size:0.72rem;white-space:nowrap;">${r.progress_pct || 0}%${r.remaining_sec > 60 ? ` · -${fmtDur(r.remaining_sec)}` : ""}</span>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${r.progress_pct || 0}%"></div></div>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }
    if (showRecent && recent.length > 0) {
      sections.push(`
        <div class="w-section w-section-secondary">
          <div class="bm-category-title">Derniers ajouts</div>
          <div class="recent-list" style="margin-top:0;">
            ${recent.map((r) => itemLink(r.id, `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(r.title)}</strong>${r.author ? ` · <span class="muted">${esc(r.author)}</span>` : ""}</div>
                <span class="mono muted">${r.duration_sec > 0 ? fmtDur(r.duration_sec) : ""}</span>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Livres audio</div><div class="stat-value">${fmtNum(d.books_count)}</div></div>
          <div class="stat-box"><div class="stat-label">${Number(d.podcasts_count || 0) > 0 ? "Podcasts" : "Bibliothèques"}</div><div class="stat-value">${fmtNum(Number(d.podcasts_count || 0) > 0 ? d.podcasts_count : d.libraries_count)}</div></div>
          <div class="stat-box"><div class="stat-label">Durée totale</div><div class="stat-value">${fmtDur(d.total_duration_sec)}</div></div>
        </div>
      ` : ""}
      ${showListening ? `
        <div class="stat-grid w-section-secondary" style="margin-top:8px;">
          <div class="stat-box"><div class="stat-label">Écouté aujourd'hui</div><div class="stat-value">${fmtDur(d.listening_today_sec)}</div></div>
          <div class="stat-box"><div class="stat-label">Temps d'écoute total</div><div class="stat-value">${fmtDur(d.listening_total_sec)}</div></div>
        </div>
      ` : ""}
      ${sections.length ? `<div class="w-sections${sections.length > 1 ? " has-multi" : ""}">${sections.join("")}</div>` : ""}
    `;
  },

  radarr(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const limit = Number(widget.config?.recent_limit || 5);
    const showStats = widget.config?.show_stats !== false;
    const showQueue = widget.config?.show_queue !== false;
    const showUpcoming = widget.config?.show_upcoming !== false;
    const showRecent = widget.config?.show_recent !== false;
    const baseURL = d.base_url || "";
    const queue = (d.queue || []).slice(0, limit);
    const upcoming = (d.upcoming || []).slice(0, limit);
    const recent = (d.recent || []).slice(0, limit);
    setWidgetHeaderStatus(
      container,
      payload,
      d.queue_count > 0 ? `${d.queue_count} en cours` : "En ligne",
      d.queue_count > 0
    );

    const movieLink = (slug, inner) =>
      baseURL && slug
        ? `<a href="${esc(baseURL)}/movie/${encodeURIComponent(slug)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit;display:block;">${inner}</a>`
        : inner;

    const sections = [];
    if (showQueue && queue.length > 0) {
      sections.push(`
        <div class="w-section">
          <div class="bm-category-title">Téléchargements en cours</div>
          <div class="recent-list" style="margin-top:0;">
            ${queue.map((q) => movieLink(q.slug, `
              <div class="stat-box" style="padding:7px 9px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div class="recent-title"><strong>${esc(q.title)}</strong>${q.year ? ` <span class="muted">(${q.year})</span>` : ""}${q.quality ? ` <span class="muted">· ${esc(q.quality)}</span>` : ""}</div>
                  <span class="mono muted" style="font-size:0.72rem;white-space:nowrap;">${q.progress_pct || 0}%</span>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${q.progress_pct || 0}%"></div></div>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }
    if (showUpcoming && upcoming.length > 0) {
      sections.push(`
        <div class="w-section w-section-secondary">
          <div class="bm-category-title">Sorties à venir</div>
          <div class="recent-list" style="margin-top:0;">
            ${upcoming.map((m) => movieLink(m.slug, `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(m.title)}</strong>${m.year ? ` <span class="muted">(${m.year})</span>` : ""}</div>
                <span class="mono muted">${esc(m.release_date || "")}</span>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }
    if (showRecent && recent.length > 0) {
      sections.push(`
        <div class="w-section w-section-secondary">
          <div class="bm-category-title">Derniers ajouts</div>
          <div class="recent-list" style="margin-top:0;">
            ${recent.map((m) => movieLink(m.slug, `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(m.title)}</strong>${m.year ? ` <span class="muted">(${m.year})</span>` : ""}</div>
                <span class="mono muted">${m.has_file ? "Dispo" : "Suivi"}</span>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Films</div><div class="stat-value">${fmtNum(d.movies_count)}</div></div>
          <div class="stat-box"><div class="stat-label">Manquants</div><div class="stat-value">${fmtNum(d.missing_count)}</div></div>
          <div class="stat-box"><div class="stat-label">File active</div><div class="stat-value">${fmtNum(d.queue_count)}</div></div>
        </div>
      ` : ""}
      ${sections.length ? `<div class="w-sections${sections.length > 1 ? " has-multi" : ""}">${sections.join("")}</div>` : ""}
    `;
  },

  sonarr(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const limit = Number(widget.config?.recent_limit || 5);
    const showStats = widget.config?.show_stats !== false;
    const showQueue = widget.config?.show_queue !== false;
    const showUpcoming = widget.config?.show_upcoming !== false;
    const baseURL = d.base_url || "";
    const queue = (d.queue || []).slice(0, limit);
    const upcoming = (d.upcoming || []).slice(0, limit);
    setWidgetHeaderStatus(
      container,
      payload,
      d.queue_count > 0 ? `${d.queue_count} en cours` : "En ligne",
      d.queue_count > 0
    );

    const seriesLink = (slug, inner) =>
      baseURL && slug
        ? `<a href="${esc(baseURL)}/series/${encodeURIComponent(slug)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit;display:block;">${inner}</a>`
        : inner;

    const sections = [];
    if (showQueue && queue.length > 0) {
      sections.push(`
        <div class="w-section">
          <div class="bm-category-title">Téléchargements en cours</div>
          <div class="recent-list" style="margin-top:0;">
            ${queue.map((q) => seriesLink(q.slug, `
              <div class="stat-box" style="padding:7px 9px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div class="recent-title"><strong>${esc(q.series_title)}</strong>${q.episode_code ? ` <span class="mono muted">${esc(q.episode_code)}</span>` : ""}</div>
                  <span class="mono muted" style="font-size:0.72rem;white-space:nowrap;">${q.progress_pct || 0}%</span>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${q.progress_pct || 0}%"></div></div>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }
    if (showUpcoming && upcoming.length > 0) {
      sections.push(`
        <div class="w-section w-section-secondary">
          <div class="bm-category-title">Prochains épisodes</div>
          <div class="recent-list" style="margin-top:0;">
            ${upcoming.map((ep) => seriesLink(ep.slug, `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(ep.series_title)}</strong> <span class="mono muted">${esc(ep.episode_code)}</span>${ep.title ? ` · <span class="muted">${esc(ep.title)}</span>` : ""}</div>
                <span class="mono muted">${esc(ep.air_date || "")}</span>
              </div>
            `)).join("")}
          </div>
        </div>
      `);
    }

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Séries</div><div class="stat-value">${fmtNum(d.series_count)}</div></div>
          <div class="stat-box"><div class="stat-label">Épisodes</div><div class="stat-value">${fmtNum(d.episodes_count)}</div></div>
          <div class="stat-box"><div class="stat-label">File active</div><div class="stat-value">${fmtNum(d.queue_count)}</div></div>
        </div>
      ` : ""}
      ${sections.length ? `<div class="w-sections${sections.length > 1 ? " has-multi" : ""}">${sections.join("")}</div>` : ""}
    `;
  },

  seerr(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const limit = Number(widget.config?.recent_limit || 5);
    const showStats = widget.config?.show_stats !== false;
    const showReqs = widget.config?.show_requests !== false;
    const baseURL = d.base_url || "";
    const reqs = (d.requests || []).slice(0, limit);
    setWidgetHeaderStatus(
      container,
      payload,
      d.pending > 0 ? `${d.pending} en attente` : "En ligne",
      d.pending > 0
    );

    const mediaLink = (r, inner) =>
      baseURL && r.tmdb_id
        ? `<a href="${esc(baseURL)}/${r.media_type === "tv" ? "tv" : "movie"}/${encodeURIComponent(r.tmdb_id)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit;display:block;">${inner}</a>`
        : inner;

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">En attente</div><div class="stat-value">${fmtNum(d.pending)}</div></div>
          <div class="stat-box"><div class="stat-label">Approuvées</div><div class="stat-value">${fmtNum(d.approved)}</div></div>
          <div class="stat-box"><div class="stat-label">Disponibles</div><div class="stat-value">${fmtNum(d.available)}</div></div>
        </div>
      ` : ""}
      ${showReqs && reqs.length > 0 ? `
        <div class="w-sections">
          <div class="w-section w-section-secondary">
            <div class="bm-category-title">Dernières demandes</div>
            <div class="recent-list" style="margin-top:0;">
              ${reqs.map((r) => mediaLink(r, `
                <div class="recent-item">
                  <div class="recent-title"><strong>${esc(r.title)}</strong>${r.requested_by ? ` · <span class="muted">${esc(r.requested_by)}</span>` : ""}</div>
                  <span class="status-pill ${r.status_code === "pending" ? "degraded" : ""}" style="font-size:0.68rem;">${esc(r.status_label)}</span>
                </div>
              `)).join("")}
            </div>
          </div>
        </div>
      ` : ""}
    `;
  },

  downloads(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const limit = Number(widget.config?.recent_limit || 5);
    const showStats = widget.config?.show_stats !== false;
    const showItems = widget.config?.show_items !== false;
    const showControls = widget.config?.show_controls !== false;
    const items = (d.items || []).slice(0, limit);
    const isSab = d.service_type === "sabnzbd";

    const fmtSpeed = (bps) => {
      const n = Number(bps || 0);
      if (n <= 0) return "0 Ko/s";
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko/s`;
      return `${(n / (1024 * 1024)).toFixed(1)} Mo/s`;
    };

    setWidgetHeaderStatus(
      container,
      payload,
      d.paused ? "En pause" : (d.active_count > 0 ? `${d.active_count} actif${d.active_count > 1 ? "s" : ""}` : "En ligne"),
      !d.paused && d.active_count > 0
    );

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Téléchargement</div><div class="stat-value">${fmtSpeed(d.dl_speed_bytes)}</div></div>
          <div class="stat-box"><div class="stat-label">${isSab ? "Restant" : "Envoi (UL)"}</div><div class="stat-value">${isSab ? esc(d.size_left || "0") : fmtSpeed(d.ul_speed_bytes)}</div></div>
          <div class="stat-box"><div class="stat-label">Actifs</div><div class="stat-value">${fmtNum(d.active_count)}</div></div>
        </div>
      ` : ""}
      ${showControls ? `
        <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost btn-sm" data-dl-act="${d.paused ? "resume_all" : "pause_all"}">
            ${d.paused ? "▶ Reprendre tout" : "⏸ Tout mettre en pause"}
          </button>
        </div>
      ` : ""}
      ${showItems && items.length > 0 ? `
        <div class="w-sections">
          <div class="w-section">
            <div class="bm-category-title">Transferts en cours</div>
            <div class="recent-list" style="margin-top:0;">
              ${items.map((it) => `
                <div class="stat-box" style="padding:7px 9px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <div class="recent-title"><strong>${esc(it.name)}</strong></div>
                    <span class="mono muted" style="font-size:0.72rem;white-space:nowrap;">${it.progress_pct || 0}%${it.eta ? ` · ${esc(it.eta)}` : ""}</span>
                  </div>
                  <div class="progress-track"><div class="progress-fill" style="width:${it.progress_pct || 0}%"></div></div>
                </div>
              `).join("")}
            </div>
          </div>
        </div>
      ` : ""}
    `;

    container.querySelectorAll("[data-dl-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await api.widgetAction(widget.id, btn.dataset.dlAct);
          ctx.toast(btn.dataset.dlAct === "pause_all" ? "Téléchargements mis en pause" : "Téléchargements repris");
          ctx.refreshWidget(widget.id, true);
        } catch (err) {
          ctx.toast(err.message || "Action impossible");
          btn.disabled = false;
        }
      });
    });
  },

  dns(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const showStats = widget.config?.show_stats !== false;
    const showControls = widget.config?.show_controls !== false;
    const protOn = d.protection_enabled !== false;

    setWidgetHeaderStatus(container, payload, protOn ? "Protégé" : "En pause", protOn);

    container.innerHTML = `
      ${showStats ? `
        <div class="stat-grid cols-3">
          <div class="stat-box"><div class="stat-label">Requêtes</div><div class="stat-value">${fmtNum(d.queries)}</div></div>
          <div class="stat-box"><div class="stat-label">Bloquées</div><div class="stat-value">${fmtNum(d.blocked)}</div></div>
          <div class="stat-box"><div class="stat-label">% Bloqué</div><div class="stat-value">${Number(d.blocked_pct || 0).toFixed(1)}%</div></div>
        </div>
      ` : ""}
      ${showControls ? `
        <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;">
          ${protOn ? `
            <button type="button" class="btn btn-ghost btn-sm" data-dns-act="pause_5m">⏸ Pause 5 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-dns-act="disable">Désactiver</button>
          ` : `
            <button type="button" class="btn btn-primary btn-sm" data-dns-act="enable">▶ Réactiver la protection</button>
          `}
        </div>
      ` : ""}
    `;

    container.querySelectorAll("[data-dns-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await api.widgetAction(widget.id, btn.dataset.dnsAct);
          ctx.toast(btn.dataset.dnsAct === "enable" ? "Protection DNS activée" : "Protection DNS mise en pause");
          ctx.refreshWidget(widget.id, true);
        } catch (err) {
          ctx.toast(err.message || "Action impossible");
          btn.disabled = false;
        }
      });
    });
  },

  pbs(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const limit = Number(widget.config?.recent_limit || 5);
    const showDS = widget.config?.show_datastores !== false;
    const showTasks = widget.config?.show_tasks !== false;
    const datastores = d.datastores || [];
    const tasks = (d.tasks || []).slice(0, limit);

    setWidgetHeaderStatus(
      container,
      payload,
      d.failed_tasks > 0 ? `${d.failed_tasks} erreur${d.failed_tasks > 1 ? "s" : ""}` : "En ligne",
      d.failed_tasks === 0
    );

    const sections = [];
    if (showDS && datastores.length > 0) {
      sections.push(`
        <div class="w-section">
          <div class="bm-category-title">Datastores</div>
          <div class="recent-list" style="margin-top:0;">
            ${datastores.map((ds) => `
              <div class="stat-box" style="padding:7px 9px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.78rem;">
                  <strong>${esc(ds.name)}</strong>
                  <span class="mono muted">${esc(ds.used_human)} / ${esc(ds.total_human)} (${Number(ds.used_pct || 0).toFixed(0)}%)</span>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.max(0, Number(ds.used_pct || 0)))}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>
      `);
    }
    if (showTasks && tasks.length > 0) {
      sections.push(`
        <div class="w-section w-section-secondary">
          <div class="bm-category-title">Dernières tâches</div>
          <div class="recent-list" style="margin-top:0;">
            ${tasks.map((tk) => `
              <div class="recent-item">
                <div class="recent-title"><strong>${esc(tk.type)}</strong>${tk.target ? ` · <span class="muted">${esc(tk.target)}</span>` : ""}</div>
                <span class="status-pill ${tk.ok ? "" : "degraded"}" style="font-size:0.66rem;">${tk.ok ? "OK" : esc(tk.status || "Err")}</span>
              </div>
            `).join("")}
          </div>
        </div>
      `);
    }

    container.innerHTML = `
      <div class="stat-grid cols-3">
        <div class="stat-box"><div class="stat-label">Datastores</div><div class="stat-value">${fmtNum(d.datastores_count)}</div></div>
        <div class="stat-box"><div class="stat-label">Utilisé</div><div class="stat-value">${esc(d.used_human || "0 o")}</div></div>
        <div class="stat-box"><div class="stat-label">Capacité</div><div class="stat-value">${esc(d.total_human || "0 o")}</div></div>
      </div>
      ${sections.length ? `<div class="w-sections${sections.length > 1 ? " has-multi" : ""}">${sections.join("")}</div>` : ""}
    `;
  },

  proxmox(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    setWidgetHeaderStatus(container, payload, `${d.vms_running ?? 0} VM · ${d.lxc_running ?? 0} LXC`, true);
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
          <div class="stat-box proxmox-node-card">
            <div class="proxmox-node-head">
              <div class="recent-title"><strong>${esc(n.name)}</strong> <span class="muted proxmox-node-up">· up ${fmtUptime(n.uptime)}</span></div>
              <span class="status-pill ${n.status === "online" ? "" : "offline"}"><span class="status-dot"></span>${esc(n.status)}</span>
            </div>
            <div class="proxmox-metrics">
              <div>
                <div class="sysinfo-metric-head"><span class="muted">CPU</span><span class="mono">${cpu.toFixed(1)}%</span></div>
                <div class="progress-track"><div class="progress-fill" style="width:${cpu}%"></div></div>
              </div>
              <div>
                <div class="sysinfo-metric-head"><span class="muted">RAM</span><span class="mono">${mem.toFixed(1)}%</span></div>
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
      ${nodesHTML ? `<div class="proxmox-nodes w-section-secondary">${nodesHTML}</div>` : ""}
    `;
  },

  customapi(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload.data || {};
    const metrics = d.metrics || [];
    const colsClass = metrics.length === 3 ? "cols-3" : "";
    setWidgetHeaderStatus(container, payload, "En ligne");

    container.innerHTML = `
      ${metrics.length === 0 ? `<p class="muted">Aucune métrique configurée. Cliquez sur l'icône d'édition pour choisir un preset ou ajouter des champs JSON.</p>` : `
        <div class="stat-grid ${colsClass}">
          ${metrics.map((m) => `
            <div class="stat-box">
              <div class="stat-label">${esc(m.label)}</div>
              <div class="stat-value">${esc(m.display)}</div>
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
      container.querySelector("[data-note-save]").addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const nextText = ta.value;
        const prevConfig = widget.config;
        widget.config = { ...(widget.config || {}), content: nextText };
        try {
          await api.updateWidget(widget.id, {
            tab_id: widget.tab_id,
            title: widget.title,
            col_span: widget.col_span,
            row_span: widget.row_span,
            enabled: widget.enabled !== false,
            integration_id: widget.integration_id,
            config: widget.config,
          });
          showView(nextText);
          ctx.toast?.("Note enregistrée");
        } catch (err) {
          widget.config = prevConfig;
          btn.disabled = false;
          ctx.toast?.(err.message || "Impossible de sauvegarder la note");
        }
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
          ${items.map((it) => {
            const href = String(it.link || "").trim();
            const safeHref = /^https?:\/\//i.test(href) ? href : "";
            const inner = `
              <span class="rss-title">${esc(it.title)}</span>
              ${showDate && it.date ? `<span class="mono muted" style="font-size:0.72rem;flex-shrink:0;">${esc(it.date)}</span>` : ""}
            `;
            return safeHref
              ? `<a class="rss-item" href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
              : `<div class="rss-item" style="cursor:default;">${inner}</div>`;
          }).join("")}
        </div>
      `}
    `;
  },

  sysinfo(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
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
    const upTxt = fmtUptime(d.uptime_sec);
    setWidgetHeaderStatus(container, payload, `up ${upTxt}`, true);

    container.innerHTML = `
      <div class="sysinfo-widget">
        <div class="sysinfo-meta">
          <span class="status-pill"><span class="status-dot"></span><span class="sysinfo-host">${esc(d.hostname || "Hôte")}</span></span>
          <span class="mono muted sysinfo-uptime">up ${upTxt}</span>
        </div>
        <div class="sysinfo-bars">
          ${showCPU ? `
            <div class="sysinfo-metric" title="CPU ${cpu.toFixed(1)}%${d.load_avg ? ` · load ${esc(d.load_avg)}` : ""}">
              <div class="sysinfo-metric-head">
                <span class="sysinfo-label">CPU${d.load_avg ? `<span class="sysinfo-detail"> (${esc(d.load_avg)})</span>` : ""}</span>
                <span class="mono sysinfo-pct">${cpu.toFixed(1)}%</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${cpu}%"></div></div>
            </div>
          ` : ""}
          ${showRAM ? `
            <div class="sysinfo-metric" title="RAM ${ram.toFixed(1)}% (${esc(d.mem_used_human)} / ${esc(d.mem_total_human)})">
              <div class="sysinfo-metric-head">
                <span class="sysinfo-label">RAM<span class="sysinfo-detail"> (${esc(d.mem_used_human)} / ${esc(d.mem_total_human)})</span></span>
                <span class="mono sysinfo-pct">${ram.toFixed(1)}%</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${ram}%"></div></div>
            </div>
          ` : ""}
          ${showDisk ? `
            <div class="sysinfo-metric" title="Disque ${disk.toFixed(1)}% (${esc(d.disk_used_human)} / ${esc(d.disk_total_human)})">
              <div class="sysinfo-metric-head">
                <span class="sysinfo-label">Disque<span class="sysinfo-detail"> (${esc(d.disk_used_human)} / ${esc(d.disk_total_human)})</span></span>
                <span class="mono sysinfo-pct">${disk.toFixed(1)}%</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${disk}%"></div></div>
            </div>
          ` : ""}
        </div>
        ${showDocker ? `
          <div class="stat-grid cols-3 sysinfo-docker w-section-secondary">
            <div class="stat-box"><div class="stat-label">Actifs</div><div class="stat-value" style="color:var(--success);">${d.docker.running}</div></div>
            <div class="stat-box"><div class="stat-label">Arrêtés</div><div class="stat-value">${d.docker.stopped}</div></div>
            <div class="stat-box"><div class="stat-label">Unhealthy</div><div class="stat-value" style="color:${d.docker.unhealthy > 0 ? "var(--danger)" : "inherit"};">${d.docker.unhealthy}</div></div>
          </div>
        ` : ""}
      </div>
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
          <span class="bm-category-title">${showCatTitle ? esc(cat.name === "__free__" ? "Hors catégorie" : cat.name) : ""}</span>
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
      setWidgetHeaderStatus(container, payload, "Hors ligne");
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
    setWidgetHeaderStatus(container, payload, `${d.online ?? 0}/${d.total ?? 0} en ligne`, allOk);
    let histHours = (widget._uptimeHours === 24 || widget._uptimeHours === 168)
      ? widget._uptimeHours
      : (Number(widget.config?.history_hours || 24) === 168 ? 168 : 24);
    container.innerHTML = `
      <div class="widget-inline-bar">
        <span class="status-pill ${allOk ? "" : "degraded"}">
          <span class="status-dot"></span>${d.online ?? 0} / ${d.total ?? 0} en ligne
        </span>
        <div class="mode-switch" style="padding:2px;" role="group" aria-label="Période d'historique">
          <button type="button" data-up-h="24" class="${histHours === 24 ? "active" : ""}" style="padding:2px 8px;font-size:0.7rem;">24h</button>
          <button type="button" data-up-h="168" class="${histHours === 168 ? "active" : ""}" style="padding:2px 8px;font-size:0.7rem;">7j</button>
        </div>
      </div>
      <div class="rss-list uptime-list">
        ${services.map((s) => {
          const detail = s.online
            ? `En ligne${s.status_code ? ` (HTTP ${s.status_code}, ${s.latency_ms} ms)` : ` (${s.latency_ms} ms)`}`
            : s.error
              ? `Hors ligne (${s.error})`
              : s.status_code
                ? `Hors ligne (HTTP ${s.status_code})`
                : "Hors ligne";
          const safeUrl = /^https?:\/\//i.test(String(s.url || "").trim()) ? s.url : "#";
          return `
          <a class="rss-item" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(detail)}">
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
    let histReqSeq = 0;
    const loadBars = (hrs) => {
      if (!barEls.length) return;
      const seq = ++histReqSeq;
      api.servicesHealthHistory(hrs).then((hist) => {
        if (!container.isConnected || seq !== histReqSeq) return;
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
        widget._uptimeHours = histHours;
        container.querySelectorAll("[data-up-h]").forEach((b) => b.classList.toggle("active", b === btn));
        loadBars(histHours);
      });
    });
  },

  docker(container, widget, payload, ctx) {
    if (payload.status === "degraded" && !payload.data) {
      setWidgetHeaderStatus(container, payload, "Hors ligne");
      container.innerHTML = "";
      container.appendChild(renderDegraded(payload.error, widget.id, ctx.refreshWidget));
      return;
    }
    const d = payload?.data || {};
    if (d.available === false) {
      setWidgetHeaderStatus(container, payload, "Indisponible");
      container.innerHTML = `<p class="muted">${esc(d.message || "Socket Docker non disponible.")}</p>`;
      return;
    }
    const containers = d.containers || [];
    const allowControls = widget.config?.allow_controls !== false;
    setWidgetHeaderStatus(container, payload, `${d.running ?? 0}/${d.total ?? 0} actifs`, Number(d.running || 0) > 0);
    container.innerHTML = `
      <div class="widget-inline-bar">
        <span class="status-pill"><span class="status-dot"></span>${d.running ?? 0} actifs / ${d.total ?? 0}</span>
        ${d.stopped > 0 ? `<span class="muted" style="font-size:0.76rem;">${d.stopped} arrêté${d.stopped > 1 ? "s" : ""}</span>` : ""}
      </div>
      <div class="rss-list docker-list">
        ${containers.map((c) => `
          <div class="rss-item docker-item" style="cursor:default;align-items:center;">
            <div style="min-width:0;display:flex;align-items:center;gap:8px;flex:1;">
              <span class="ping-dot ${c.state === "running" ? "online" : "offline"}"></span>
              <div style="min-width:0;flex:1;">
                <div class="rss-title" style="font-weight:500;">${esc(c.name)}</div>
                <div class="muted docker-status">${esc(c.status)}</div>
              </div>
            </div>
            <div class="docker-acts">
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
        const rowBtns = Array.from(btn.closest(".docker-acts")?.querySelectorAll("[data-dk-id]") || [btn]);
        rowBtns.forEach((b) => { b.disabled = true; });
        try {
          await api.dockerAction(id, action);
          ctx.toast?.(`Conteneur ${action} effectué`);
          setTimeout(() => {
            if (container.isConnected) ctx.refreshWidget(widget.id, true);
          }, 500);
        } catch (err) {
          ctx.toast?.(err.message);
          rowBtns.forEach((b) => { b.disabled = false; });
        }
      });
    });
  },
};
