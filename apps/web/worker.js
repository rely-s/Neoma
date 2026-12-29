import { Serwist } from "serwist";
const sw = new Serwist({
  precacheEntries: [{ url: "/offline.html", revision: "1" }],
  runtimeCaching: [],
});
sw.addEventListeners();
self.addEventListener("fetch", (event) => {
  const r = event.request,
    u = new URL(r.url);
  if (
    r.mode === "navigate" &&
    r.method === "GET" &&
    u.origin === location.origin &&
    /^\/(app(\/.*)?|privacy)?$/.test(u.pathname) &&
    !u.search
  ) {
    event.respondWith(
      fetch(r, { cache: "no-store" }).catch(() =>
        sw.matchPrecache("/offline.html"),
      ),
    );
  }
});
