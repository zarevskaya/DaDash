async function request(url, options = {}) {
  const opts = {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  };
  if (opts.body && typeof opts.body !== "string") {
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent("dashdash:unauthorized"));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Erreur HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  health: () => request("/api/health"),
  authStatus: () => request("/api/auth/status"),
  login: (password) => request("/api/auth/login", { method: "POST", body: { password } }),
  logout: () => request("/api/auth/logout", { method: "POST" }),

  getSettings: () => request("/api/settings"),
  updateSettings: (payload) => request("/api/settings", { method: "PUT", body: payload }),
  infobarData: () => request("/api/infobar/data"),
  exportConfig: (includeIntegrations = false, passphrase = "") => {
    const params = new URLSearchParams();
    if (includeIntegrations) params.set("include_integrations", "true");
    const qs = params.toString();
    const headers = passphrase ? { "X-Export-Passphrase": passphrase } : {};
    return request(`/api/config/export${qs ? "?" + qs : ""}`, { headers });
  },
  importConfig: (payload) => request("/api/config/import", { method: "POST", body: payload }),
  listBackups: () => request("/api/system/backups"),
  createBackup: () => request("/api/system/backups", { method: "POST" }),

  listPresets: () => request("/api/presets"),
  listTabs: () => request("/api/tabs"),
  createTab: (payload) => request("/api/tabs", { method: "POST", body: payload }),
  updateTab: (id, payload) => request(`/api/tabs/${id}`, { method: "PUT", body: payload }),
  deleteTab: (id) => request(`/api/tabs/${id}`, { method: "DELETE" }),
  reorderTabs: (order) => request("/api/tabs/reorder", { method: "PUT", body: { order } }),
  getCatalog: () => request("/api/widgets/catalog"),
  listWidgets: () => request("/api/widgets"),
  createWidget: (payload) => request("/api/widgets", { method: "POST", body: payload }),
  updateWidget: (id, payload) => request(`/api/widgets/${id}`, { method: "PUT", body: payload }),
  duplicateWidget: (id) => request(`/api/widgets/${id}/duplicate`, { method: "POST" }),
  deleteWidget: (id) => request(`/api/widgets/${id}`, { method: "DELETE" }),
  executeAction: (payload) => request("/api/actions/execute", { method: "POST", body: payload }),
  dockerAction: (id, action) => request(`/api/docker/containers/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, { method: "POST" }),
  dockerLogs: (id, tail = 100) => request(`/api/docker/containers/${encodeURIComponent(id)}/logs?tail=${tail}`),
  reorderWidgets: (order) => request("/api/widgets/reorder", { method: "PUT", body: { order } }),
  saveLayout: (items) => request("/api/widgets/layout", { method: "PUT", body: { items } }),
  widgetData: (id, refresh = false) => request(`/api/widgets/${id}/data${refresh ? "?refresh=true" : ""}`),
  widgetAction: (id, action, target = "") => request(`/api/widgets/${encodeURIComponent(id)}/action`, { method: "POST", body: { action, target } }),

  listIntegrations: () => request("/api/integrations"),
  createIntegration: (payload) => request("/api/integrations", { method: "POST", body: payload }),
  updateIntegration: (id, payload) => request(`/api/integrations/${id}`, { method: "PUT", body: payload }),
  deleteIntegration: (id) => request(`/api/integrations/${id}`, { method: "DELETE" }),
  testIntegration: (payload) => request("/api/integrations/test", { method: "POST", body: payload }),
  testAllIntegrations: () => request("/api/integrations/test-all", { method: "POST" }),

  createCategory: (payload) => request("/api/bookmark-categories", { method: "POST", body: payload }),
  updateCategory: (id, payload) => request(`/api/bookmark-categories/${id}`, { method: "PUT", body: payload }),
  deleteCategory: (id) => request(`/api/bookmark-categories/${id}`, { method: "DELETE" }),
  reorderCategories: (order) => request("/api/bookmark-categories/reorder", { method: "PUT", body: { order } }),

  listAllBookmarks: () => request("/api/bookmarks/all"),
  createBookmark: (payload) => request("/api/bookmarks", { method: "POST", body: payload }),
  updateBookmark: (id, payload) => request(`/api/bookmarks/${id}`, { method: "PUT", body: payload }),
  deleteBookmark: (id) => request(`/api/bookmarks/${id}`, { method: "DELETE" }),
  reorderBookmarks: (payload) => request("/api/bookmarks/reorder", { method: "PUT", body: payload }),
  servicesHealth: () => request("/api/services/health"),
  servicesHealthHistory: (hours = 24) => request(`/api/services/health/history?hours=${hours}`),
  refreshServicesHealth: () => request("/api/services/health/refresh", { method: "POST" }),
  testAlert: () => request("/api/alerts/test", { method: "POST" }),

  wakeOnLAN: (payload) => request("/api/wol", { method: "POST", body: payload }),

  listIcons: () => request("/api/icons"),
  deleteIcon: (slug) => request(`/api/icons/${encodeURIComponent(slug)}`, { method: "DELETE" }),
  async uploadIcon(file, name = "") {
    const fd = new FormData();
    fd.append("file", file);
    if (name) fd.append("name", name);
    const res = await fetch("/api/icons/upload", { method: "POST", body: fd, credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erreur HTTP ${res.status}`);
    return data;
  },
};
