'use strict';
/* Refresh UI assets only. IndexedDB, private snapshots, API keys, and accounts
   are never opened, modified or cleared by this worker. */
const VERSION='v10-bill1';
const PREFIX='stockanalyzer-mobile-shell-';
const CACHE=PREFIX+VERSION;
const REQUIRED=['index.html','app.css','app.js','quote-sync.js','history.js','paper.js','features.js','valuation-preview.js'];
const OPTIONAL=['manifest.webmanifest','icon-bill-192.png','icon-bill-512.png','apple-touch-icon-bill.png'];
const SCOPE=self.registration.scope;
const url=name=>new URL(name,SCOPE).href;
async function fetchFresh(cache,name){
 const canonical=url(name),fresh=new URL(canonical);fresh.searchParams.set('shell',VERSION);
 const response=await fetch(fresh.href,{cache:'no-store',credentials:'same-origin',redirect:'follow'});
 if(!response.ok||new URL(response.url||canonical).origin!==self.location.origin)throw Error('Shell file unavailable: '+name);
 if(name==='index.html'){
  const html=await response.clone().text();
  if(!html.includes('id="paper-tab"')||!html.includes('SHELL v10'))throw Error('New index.html not yet deployed');
 }
 if(['app.js','quote-sync.js'].includes(name)&&!(await response.clone().text()).includes('QUOTE_RETRY_V10'))throw Error('New app.js not yet deployed');
 if(['paper.js','features.js','app.css'].includes(name)&&!(await response.clone().text()).includes('PAPER_UI_V8'))throw Error('New paper UI not yet deployed: '+name);
 await cache.put(canonical,response);
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 // A failed installation leaves the active old shell intact.
 const cache=await caches.open(CACHE);
 try{
  await Promise.all(REQUIRED.map(name=>fetchFresh(cache,name)));
  await Promise.allSettled(OPTIONAL.map(name=>fetchFresh(cache,name)));
  await self.skipWaiting();
 }catch(e){await caches.delete(CACHE);throw e;}
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 // Only this application's obsolete UI caches. Never delete other caches or IDB.
 const names=await caches.keys();
 await Promise.all(names.filter(n=>n.startsWith(PREFIX)&&n!==CACHE).map(n=>caches.delete(n)));
 await self.clients.claim();
 const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 for(const client of clients)if(client.url.startsWith(SCOPE))client.postMessage({type:'STOCK_SHELL_READY',version:VERSION});
})()));
self.addEventListener('message',event=>{
 if(event.data?.type==='STOCK_SHELL_VERSION')event.source?.postMessage({type:'STOCK_SHELL_READY',version:VERSION});
});
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url);
 if(req.method!=='GET'||u.origin!==self.location.origin||!u.href.startsWith(SCOPE))return;
 const name=u.pathname.slice(new URL(SCOPE).pathname.length);
 if(req.mode==='navigate'&&(name===''||name==='index.html')){
  event.respondWith(caches.open(CACHE).then(async c=>(await c.match(url('index.html')))||fetch(req)));
  return;
 }
 if([...REQUIRED,...OPTIONAL].includes(name)){
  event.respondWith(caches.open(CACHE).then(async c=>(await c.match(url(name)))||fetch(req)));
 }
});
