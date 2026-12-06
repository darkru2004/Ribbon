// Static PWA: catalog.json is the single wardrobe source.
function resolveRibbonCatalog(catalog) {
  if (catalog.canvas.join("x") !== "1024x1536") throw Error("Invalid canvas");
  const slots=new Set(["top","bottom","outfit"]), ids=new Set();
  for(const item of catalog.items) {
    if(ids.has(item.id))throw Error("Duplicate item "+item.id);
    ids.add(item.id);
    if(!slots.has(item.slot)||item.id===catalog.separateOutfit)continue;
    const master=catalog.silhouettes[item.silhouette];
    if(!master||master.slot!==item.slot)throw Error("Invalid silhouette "+item.id);
    item.layers=master.layers.map(layer=>({...layer,path:item.variantLayers?.[layer.id]||layer.path}));
    item.masks=master.masks||{};
    if(item.slot==="outfit")item.hidesSlots=["top","bottom"];
  }
  for(const [slot,id] of Object.entries(catalog.defaults))if(!catalog.items.some(i=>i.id===id&&i.slot===slot&&i.price===0))throw Error("Invalid default "+id);
  return catalog;
}
(async()=>{
  try {
    const res=await fetch("./catalog.json",{cache:"no-cache"});
    if(!res.ok)throw Error("Catalog HTTP "+res.status);
    document.getElementById("catalog").textContent=JSON.stringify(resolveRibbonCatalog(await res.json()));
    await new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="./app.js";script.onload=resolve;script.onerror=()=>reject(Error("App unavailable"));
      document.body.append(script);
    });
    if("serviceWorker" in navigator && (location.protocol==="https:"||["localhost","127.0.0.1"].includes(location.hostname))) {
      navigator.serviceWorker.register("./sw.js").then(async()=>{
        const reg=await navigator.serviceWorker.ready;
        reg.active?.postMessage({type:"CACHE_CATALOG"});
      }).catch(console.warn);
    }
  } catch(error) {
    console.error(error);
    const status=document.getElementById("boot-status");status.hidden=false;
    status.textContent="앱 파일을 불러오지 못했어. 인터넷 연결을 확인하고 새로고침해 줘.";
  }
})();
