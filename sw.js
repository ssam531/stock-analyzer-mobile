const CACHE='stockanalyzer-mobile-shell-v5';
const ASSETS=['./','./index.html','./app.css','./app.js','./quote-sync.js','./history.js','./paper.js','./features.js','./valuation-preview.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('stockanalyzer-mobile-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 const req=e.request;if(req.method!=='GET'||new URL(req.url).origin!==self.location.origin)return;
 if(req.mode==='navigate'){e.respondWith(caches.match('./index.html').then(r=>r||fetch(req)));return;}
 if(ASSETS.some(a=>new URL(a,self.registration.scope).href===req.url))e.respondWith(caches.match(req).then(r=>r||fetch(req)));
});
