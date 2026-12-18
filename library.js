export function empty() {
  return {settings:{},albums:{},bans:{},history:{}};
}
export function localProfile(saved) {
  return {data:saved?.data??empty(),orders:saved?.orders??[]};
}
export async function openLibrary(onChange) {
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open("musikomi-web",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("state");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const channel=new BroadcastChannel("musikomi-changes");
  function transaction(write,edit,mutateOrders) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("state",write?"readwrite":"readonly");
      const store=tx.objectStore("state");
      const req=store.get("profile");
      let profile,problem;
      req.onsuccess=()=>{
        try {
          profile=localProfile(req.result);
          mutateOrders?.(profile.orders,profile.data);
          edit?.((group,key,value)=>{
            const rows=profile.data[group];
            if (value===null) delete rows[key];
            else rows[key]={time:Date.now(),value};
          });
          if(write) store.put(profile,"profile");
        } catch(e) {problem=e;tx.abort();}
      };
      tx.onabort=()=>reject(problem||tx.error);
      tx.oncomplete=()=>{onChange(profile);resolve();};
    });
  }
  channel.onmessage=()=>transaction(false);
  // Drop the former directory handle without reading or writing any external files.
  await transaction(true);
  return async (edit,mutateOrders)=>{
    await transaction(true,edit,mutateOrders);
    channel.postMessage(true);
  };
}
