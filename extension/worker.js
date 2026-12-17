const donationOrigin="https://www.donationalerts.com";
async function get(url,options={}) {
  const response=await fetch(url,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(14000),...options});
  if (!response.ok) throw Error("Сервис вернул HTTP "+response.status);
  return response;
}
async function donation(path) {
  const {token}=await chrome.storage.session.get("token");
  if (!token) throw Error("Войдите в DonationAlerts");
  return (await get(donationOrigin+"/api/v1/"+path,{headers:{Authorization:"Bearer "+token}})).json();
}
async function authorize(id) {
  if (!/^\d+$/.test(id)) throw Error("Укажите числовой Client ID DonationAlerts");
  const redirect=chrome.identity.getRedirectURL();
  const state=crypto.randomUUID();
  const query=new URLSearchParams({client_id:id,redirect_uri:redirect,response_type:"token",state,
    scope:"oauth-user-show oauth-donation-index"});
  const callback=new URL(await chrome.identity.launchWebAuthFlow({url:donationOrigin+"/oauth/authorize?"+query,interactive:true}));
  const params=new URLSearchParams(callback.hash.slice(1));
  if (callback.origin!==new URL(redirect).origin || params.get("state")!==state || !params.get("access_token"))
    throw Error("Не удалось подтвердить вход DonationAlerts");
  await chrome.storage.session.set({token:params.get("access_token")});
  const me=(await donation("user/oauth")).data;
  return {id:String(me.id),name:me.name};
}
function playerData(html) {
  const match=/ytInitialPlayerResponse\s*=\s*(?=\{)/.exec(html);
  if (!match) throw Error("Нет данных YouTube");
  const start=match.index+match[0].length;
  let quoted=false,level=0;
  for (let i=start;i<html.length;i++) {
    const ch=html[i];
    if (quoted && ch==="\\") {i++;continue;}
    if (ch==='"') quoted=!quoted;
    if (quoted) continue;
    if (ch==="{") level++;
    if (ch==="}" && --level===0) return JSON.parse(html.slice(start,i+1));
  }
  throw Error("Неполный ответ YouTube");
}
async function playlist(path) {
  if (!/^(?:users\/(?!\.{1,2}\/)[\w.-]+\/playlists\/\d+|playlist\/(?:[a-zA-Z]{2}\.)?[\da-fA-F-]{36})$/.test(path))
    throw Error("Неверный адрес плейлиста");
  const response=await get("https://api.music.yandex.ru/"+path+"?resumeStream=false&richTracks=true",
    {headers:{"X-Yandex-Music-Client":"YandexMusicWebNext/1.0.0"}});
  return response.json();
}
async function metadata(id) {
  if (/^\d+$/.test(id)) {
    const result=await (await get("https://api.music.yandex.ru/tracks",{method:"POST",
      body:new URLSearchParams({trackIds:id}),headers:{"X-Yandex-Music-Client":"YandexMusicWebNext/1.0.0"}})).json();
    const track=(result.result?.tracks||result.result||result)[0];
    if (String(track?.id)!==id) throw Error("Трек не найден");
    return {title:track.title,artists:track.artists.map(a=>a.name).join(", "),
      cover_url:track.coverUri?"https://"+track.coverUri.replace("%%","400x400"):null};
  }
  if (/^youtube:[\w-]{11}$/.test(id)) {
    const html=await (await get("https://www.youtube.com/watch?v="+id.slice(8))).text();
    const data=playerData(html);
    const video=data.videoDetails;
    if (video?.videoId!==id.slice(8) || video.isLiveContent || data.playabilityStatus.status!=="OK" ||
       data.playabilityStatus.playableInEmbed===false || data.microformat?.playerMicroformatRenderer?.isFamilySafe===false)
      throw Error("Видео недоступно");
    return {title:video.title,views:Number(video.viewCount),duration:Number(video.lengthSeconds)};
  }
  if (/^vk:-?\d+_\d+$/.test(id)) {
    const [oid,video]=id.slice(3).split("_");
    const q=new URLSearchParams({url:"https://vkvideo.ru/video"+id.slice(3),v:"5.199"});
    const result=await (await get("https://api.vk.com/method/video.getOembed?"+q)).json();
    const meta=result.response||result;
    const url=new URL(meta.html.match(/src=["']([^"']+)/)[1].replaceAll("&amp;","&"),"https://vkvideo.ru");
    if (!["https://vk.com","https://vkvideo.ru"].includes(url.origin) || url.pathname!=="/video_ext.php" ||
      url.searchParams.get("oid")!==oid || url.searchParams.get("id")!==video) throw Error("Видео недоступно");
    const html=await (await get(url)).text();
    const match=html.match(/"duration"\s*:\s*(\d+)\s*,\s*"video_id"\s*:\s*"?(\d+)/);
    return {title:meta.title,embed:url.href,duration:match?.[2]===video?Number(match[1]):null};
  }
  throw Error("Неизвестный источник");
}
async function handle(request) {
  switch(request.action) {
    case "info":return {redirect:chrome.identity.getRedirectURL()};
    case "login":return authorize(request.id);
    case "logout":await chrome.storage.session.remove("token");return true;
    case "playlist":return playlist(request.path);
    case "track":return metadata(request.id);
    case "donations": {
      if (!Number.isSafeInteger(request.page) || request.page<1) throw Error("Неверная страница");
      const result=await donation("alerts/donations?page="+request.page);
      return {more:!!result.links?.next,rows:result.data.map(({id,amount,currency,username,message})=>({id,amount,currency,username,message}))};
    }
    default:throw Error("Неизвестное действие");
  }
}
chrome.runtime.onMessage.addListener((request,sender,reply)=>{
  if (!sender.url?.startsWith("https://hlstrng.github.io/MUSIKOMI-Web/") || sender.frameId!==0) return;
  handle(request).then(value=>reply({value}),error=>reply({error:error.message}));
  return true;
});