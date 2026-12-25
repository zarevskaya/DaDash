self.addEventListener("install", (e) => {
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", () => {
  // Pass-through: keeps live homelab APIs always fresh while enabling PWA installability.
});
