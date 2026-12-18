export function empty() {
  return {settings:{},albums:{},bans:{},history:{}};
}
export function localProfile(saved) {
  const data=saved?.data??empty(), orders=saved?.orders??[];
  for(const item of orders.filter(o=>o.status==="played")) archive(orders,data,item.id);
  return {data,orders};
}
export function archive(list,data,id) {
  const index=list.findIndex(o=>o.id===id);
  if(index<0) return;
  const [order]=list.splice(index,1);
  data.history[id]??={time:Date.now(),value:{...order,status:order.resolution||"pending",date:new Date().toISOString()}};
}
export function unresolved(o) {
  return o && !o.resolution && !["completed","cancelled"].includes(o.status);
}
export function settle(list,data,id,status) {
  const order=list.find(o=>o.id===id);
  if(order) order.resolution=status;
  else if(data.history[id]?.value) {
    data.history[id].value.status=status;
    data.history[id].time=Date.now();
  }
}
export function reorder(list,id,target) {
  const waiting=list.filter(o=>o.status==="queued");
  const from=waiting.findIndex(o=>o.id===id), to=waiting.findIndex(o=>o.id===target);
  if(from<0 || to<0 || from===to) return;
  waiting.splice(to,0,...waiting.splice(from,1));
  let i=0;
  list.forEach((o,j)=>{if(o.status==="queued")list[j]=waiting[i++];});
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
