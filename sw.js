const VERSION = "tutee-v1.3.0";
const FILES = [
  "./", "index.html", "style.css", "app.js", "config.js", "topics.js", "provider.js", "turn.js", "tts.js", "jargon.js", "sources.js", "images.js",
  "asr/index.js", "asr/webspeech.js", "asr/groq-whisper.js", "modes/learn.js", "modes/teach.js", "modes/card.js",
  "topics/science.js", "topics/civic.js", "manifest.webmanifest", "icon.svg", "fonts/inter-tight.woff2", "fonts/krona-one.woff2",
];

self.addEventListener("install", (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html"))));
});
