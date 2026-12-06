// Network-first static PWA; cache only within this app's scope.
const CACHE="ribbon-static-v2", scope=new URL(self.registration.scope);
const address=file=>new URL(file,scope).href;
const sameScope=u=>u.origin===scope.origin&&u.pathname.startsWith(scope.pathname);
function assetPaths(value,paths=new Set()){
  if(typeof value==="string"&&value.startsWith("assets/")&&sameScope(new URL(value,scope)))paths.add(value);
  else if(value&&typeof value==="object")Object.values(value).forEach(v=>assetPaths(v,paths));
  return paths;
}
async function fillAssets(cache,catalog){
  const files=[...assetPaths(catalog)];let next=0;
  await Promise.all(Array.from({length:Math.min(6,files.length)},async()=>{
    while(next<files.length){
      const url=address(files[next++]);
      if(!await cache.match(url))try{await cache.add(new Request(url,{cache:"reload"}))}catch(e){console.warn("Offline asset unavailable",url,e)}
    }
  }));
}
self.addEventListener("install",e=>e.waitUntil((async()=>{
  const cache=await caches.open(CACHE),res=await fetch(address("precache.json"),{cache:"reload"});
  if(!res.ok)throw Error("Offline manifest unavailable");
  const {files}=await res.json();
  await cache.addAll(files.map(f=>new Request(address(f),{cache:"reload"})));
  await fillAssets(cache,await (await cache.match(address("catalog.json"))).json());
  await self.skipWaiting();
})()));
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("message",e=>{
  if(e.data?.type!=="CACHE_CATALOG")return;
  e.waitUntil((async()=>{const cache=await caches.open(CACHE),res=await cache.match(address("catalog.json"));if(res)await fillAssets(cache,await res.json())})());
});
self.addEventListener("fetch",e=>{
  const req=e.request,url=new URL(req.url);
  if(req.method!=="GET"||!sameScope(url)||url.pathname.endsWith(".apk"))return;
  e.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    try{const res=await fetch(req,{cache:"no-cache"});if(res.ok)await cache.put(req,res.clone()).catch(()=>{});return res}
    catch(error){const hit=await cache.match(req,{ignoreSearch:true});if(hit)return hit;if(req.mode==="navigate"){const idx=await cache.match(address("index.html"));if(idx)return idx}throw error}
  })());
});
