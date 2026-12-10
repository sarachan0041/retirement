/* Retirement: offline cache. Bump CACHE whenever the app changes, matching APP_VERSION in index.html. */
const CACHE="retirement-v1.4.0";
const SHELL=["./","index.html","js/store.js","js/parse.js","manifest.webmanifest","icons/icon-192.png","icons/icon-512.png","icons/apple-touch-icon.png"];
const RUNTIME="retirement-libs";
self.addEventListener("install",e=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:"reload"})))).then(()=>self.skipWaiting())); });
self.addEventListener("activate",e=>{ e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE&&k!==RUNTIME).map(k=>caches.delete(k)))).then(()=>self.clients.claim())); });
self.addEventListener("fetch",e=>{
  const req=e.request; if(req.method!=="GET") return;
  const url=new URL(req.url);
  if(url.hostname==="api.github.com") return; // sync always goes to the network
  if(url.origin===location.origin){
    e.respondWith(caches.open(CACHE).then(async c=>{
      const hit=await c.match(req,{ignoreSearch:true}) || (req.mode==="navigate"?await c.match("index.html"):null);
      const net=fetch(req).then(r=>{ if(r.ok&&!url.pathname.endsWith("sw.js")) c.put(req,r.clone()); return r; }).catch(()=>null);
      return hit || (await net) || new Response("Offline",{status:503});
    }));
    return;
  }
  if(/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|tessdata/.test(url.hostname+url.pathname)){
    e.respondWith(caches.open(RUNTIME).then(async c=>{ const hit=await c.match(req); if(hit) return hit; const r=await fetch(req); if(r.ok||r.type==="opaque") c.put(req,r.clone()); return r; }));
  }
});
