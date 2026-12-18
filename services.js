export const api="https://musikomi-web-api.fullebony512.chatgpt.site/api/";
export async function service(action,id,token) {
  if(!["user","donations","playlist","track"].includes(action)) throw Error("Неизвестный запрос");
  const personal=["user","donations"].includes(action);
  const url=new URL(action,api);
  if(!personal) url.searchParams.set("id",id);
  const res=await fetch(url,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
    cache:"no-store",signal:AbortSignal.timeout(16000),
    ...(personal?{method:"POST",body:new URLSearchParams({token,page:id||1})}:{})});
  if (!res.ok) throw Object.assign(Error(res.status===401?"Войдите в DonationAlerts заново":
    res.status===429?"Слишком много запросов. Повторите позже.":"Сервис временно недоступен ("+res.status+")"),{status:res.status});
  return res.json();
}
export const callback=()=>new URL("donation.html",location.href).href;
export function donationLogin(client) {
  if(!/^\d{1,15}$/.test(client)) throw Error("Введите Client ID своего приложения DonationAlerts");
  const state=crypto.randomUUID();
  const query=new URLSearchParams({client_id:client,redirect_uri:callback(),response_type:"token",state,
    scope:"oauth-user-show oauth-donation-index"});
  const ch=new BroadcastChannel("musikomi-da-"+state);
  const popup=window.open("about:blank","_blank","popup,width=600,height=720");
  if(!popup) {ch.close();throw Error("Разрешите всплывающие окна для входа в DonationAlerts");}
  popup.opener=null;
  return new Promise((resolve,reject)=>{
    const limit=Date.now()+300000;
    const stop=()=>{clearInterval(timer);ch.close();};
    const timer=setInterval(()=>{
      if(Date.now()>limit) {stop();reject(Error("Время авторизации истекло"));}
    },1000);
    ch.onmessage=async({data})=>{
      if(data?.state!==state) return;
      ch.postMessage("received");
      stop();
      try {
        if(!data.token) throw Error("Авторизация DonationAlerts отменена");
        const me=await service("user",1,data.token);
        if(!/^\d+$/.test(me.id)) throw Error("Не удалось подтвердить аккаунт DonationAlerts");
        sessionStorage.daToken=data.token;
        sessionStorage.daAccount=me.id;
        sessionStorage.daName=me.name||"DonationAlerts";
        localStorage.daClient=client;
        resolve(me);
      } catch(e) {reject(e);}
    };
    popup.location.replace("https://www.donationalerts.com/oauth/authorize?"+query);
  });
}
export function donationLogout() {
  for(const key of ["daToken","daAccount","daName"]) sessionStorage.removeItem(key);
}
