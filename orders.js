export function media(link) {
  const u=new URL(link);
  if (!["http:","https:"].includes(u.protocol) || u.username || u.password || u.port) throw Error("Нужна публичная ссылка");
  const host=u.hostname.replace(/^(www|m)\./,""), path=u.pathname.replace(/\/$/,"");
  if (["youtube.com","youtu.be","music.youtube.com"].includes(host)) {
    const id=host==="youtu.be"?path.slice(1):path==="/watch"?u.searchParams.get("v"):path.match(/^\/(?:shorts|embed|live)\/([\w-]+)$/)?.[1];
    if (id && /^[\w-]{11}$/.test(id)) return {VideoId:"youtube:"+id,VideoUrl:"https://www.youtube.com/watch?v="+id,
      EmbedUrl:"https://www.youtube.com/embed/"+id};
  }
  const track=path.match(/^(?:\/album\/(\d+))?\/track\/(\d+)$/);
  if (["music.yandex.ru","music.yandex.by","music.yandex.com","music.yandex.kz"].includes(host) && track)
    return {MusicUrl:"https://music.yandex.ru"+path,frame:"https://music.yandex.ru/iframe/#track/"+track[2]+(track[1]?"/"+track[1]:"")};
  const vk=path.match(/^\/(?:video|clip)(-?\d{1,20})_(\d{1,20})$/);
  if (["vk.com","vkvideo.ru","vk.ru"].includes(host) && vk)
    return {VideoId:"vk:"+vk[1]+"_"+vk[2],VideoUrl:"https://vkvideo.ru/video"+vk[1]+"_"+vk[2],
      EmbedUrl:"https://vkvideo.ru/video_ext.php?oid="+vk[1]+"&id="+vk[2]};
  throw Error("Нужна ссылка на один трек или видео");
}
export function identify(link) {
  const item=media(link);
  const id=item.VideoId||item.MusicUrl.match(/track\/(\d+)/)[1];
  return {url:item.VideoUrl||item.MusicUrl,yandex_track_id:id,
    title:item.VideoId||"Яндекс Музыка · "+id,artists:"",
    cover_url:id.startsWith("youtube:")?"https://i.ytimg.com/vi/"+id.slice(8)+"/hqdefault.jpg":null};
}

export function checkOrder(order,setting,banned) {
  const id=order.yandex_track_id;
  const source=id.includes(":")?id.split(":")[0]:"yandex";
  if (banned("user:"+order.twitch_user_id)||banned("track:"+id)) return "Заказчик или трек заблокирован";
  if (String(setting("source_"+source))!=="1" && setting("source_"+source)!==true) return "Этот источник отключён";
  if (source==="yandex") return "";
  if (!(order.duration>0) || source==="youtube" && setting("youtube_min_views")>0 && !Number.isFinite(order.views))
    return "Параметры видео не подтверждены";
  if (source==="youtube" && order.views<Number(setting("youtube_min_views"))) return "Недостаточно просмотров";
  return order.duration>Number(setting(source+"_max_minutes"))*60?"Видео слишком длинное":"";
}

export function bridge(action,params={},timeout=18000) {
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID();
    const timer=setTimeout(()=>done({error:"Расширение MUSIKOMI Web не отвечает"}),timeout);
    function done(response) {
      clearTimeout(timer);
      removeEventListener("message",receive);
      if (response.error) reject(Error(response.error));
      else resolve(response.value);
    }
    function receive({source,origin,data}) {
      if (origin===location.origin && source===window && data?.kind==="musikomi-response" && data.id===id) done(data.response);
    }
    addEventListener("message",receive);
    postMessage({kind:"musikomi-request",request:{action,...params},id},location.origin);
  });
}

export async function enrich(order,extension) {
  const id=order.yandex_track_id;
  if (extension) Object.assign(order,await bridge("track",{id}));
  else if (/^\d+$/.test(id)) {
    const response=await fetch("https://api.music.yandex.ru/tracks",{method:"POST",
      body:new URLSearchParams({trackIds:id}),signal:AbortSignal.timeout(6000)});
    const result=await response.json();
    const item=(result.result?.tracks||result.result||result)[0];
    if (String(item?.id)!==id) throw Error("Нет данных трека");
    order.title=item.title;
    order.artists=item.artists.map(a=>a.name).join(", ");
  } else if (id.startsWith("youtube:") && sessionStorage.youtubeKey) {
    const q=new URLSearchParams({part:"snippet,statistics,contentDetails,status",id:id.slice(8),key:sessionStorage.youtubeKey});
    const result=await (await fetch("https://www.googleapis.com/youtube/v3/videos?"+q,{signal:AbortSignal.timeout(8000)})).json();
    const item=result.items?.[0];
    const duration=item?.contentDetails.duration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    if (!duration || !item.status.embeddable || item.snippet.liveBroadcastContent!=="none") throw Error("Видео недоступно");
    order.duration=Number(duration[1]||0)*3600+Number(duration[2]||0)*60+Number(duration[3]||0);
    order.views=Number(item.statistics.viewCount);
    order.title=item.snippet.title;
  }
}

// Donations go before waiting orders without interrupting the current track.
export function insert(list,order) {
  if (list.some(item=>item.id===order.id)) return false;
  const index=order.donation?list.findIndex(item=>!item.donation && item.status==="queued"):-1;
  if (index===-1) list.push(order);
  else list.splice(index,0,order);
  return true;
}

export async function playlist(value,extension) {
  const u=new URL(value);
  if (isDisk(value)) return diskAlbum(u);
  const match=u.pathname.replace(/\/$/,"").match(/^\/(?:users\/([\w.-]+)\/)?playlists\/((?:[a-zA-Z]{2}\.)?[\da-fA-F-]{36}|\d+)$/);
  if (!match || !/^music\.yandex\.(ru|by|kz|com)$/.test(u.hostname) || u.protocol!=="https:")
    throw Error("Нужна ссылка на открытый плейлист Яндекс Музыки");
  const [,owner,id]=match;
  const path=/^\d+$/.test(id)&&owner?"users/"+owner+"/playlists/"+id:"playlist/"+id;
  const raw=extension?await bridge("playlist",{path}):await (await fetch("https://api.music.yandex.ru/"+path+
    "?resumeStream=false&richTracks=true",{signal:AbortSignal.timeout(14000)})).json();
  const data=raw.result||raw,Tracks=[];
  for(const entry of data.tracks||[]) {
    const track=entry.track||entry;
    if (track.available===false || !/^\d+$/.test(track.id)) continue;
    const album=track.albums?.[0]?.id;
    const MusicUrl="https://music.yandex.ru"+(/^\d+$/.test(album)?"/album/"+album:"")+"/track/"+track.id;
    Tracks.push({Name:String(track.title||track.id),Artist:(track.artists||[]).map(a=>a.name).join(", "),Path:"",MusicUrl});
  }
  if (!Tracks.length || Tracks.length>20000) throw Error("Не удалось получить список треков. Проверьте доступ к плейлисту.");
  return {Link:"https://music.yandex.ru"+match[0],Name:String(data.title||"Яндекс Музыка"),Tracks};
}

export function isDisk(link) {
  try {
    const u=new URL(link);
    return u.protocol==="https:" && !u.username && !u.password && !u.port &&
      ["disk.yandex.ru","disk.yandex.com","yadi.sk"].includes(u.hostname) && u.pathname.startsWith("/d/");
  } catch {return false;}
}
async function diskRequest(link,params,download=false) {
  if (!isDisk(link)) throw Error("Проверьте ссылку на Яндекс Диск");
  const url="https://cloud-api.yandex.net/v1/disk/public/resources"+(download?"/download":"")+"?"+
    new URLSearchParams({public_key:link,...params});
  const response=await fetch(url,{signal:AbortSignal.timeout(15000),credentials:"omit"});
  if (!response.ok) throw Error("Яндекс Диск недоступен. Проверьте доступ по ссылке.");
  return response.json();
}
export async function diskAudio(link,path) {
  const {href}=await diskRequest(link,{path},true);
  const u=new URL(href);
  if (!/^https:$/.test(u.protocol)||!/\.(?:yandex\.(?:net|ru|com)|yandexcloud\.net)$/.test(u.hostname))
    throw Error("Не удалось получить аудио");
  return u.href;
}
async function diskAlbum(u) {
  const Link=u.origin+u.pathname, Tracks=[];
  let Name,offset=0;
  while (offset<20000) {
    const page=await diskRequest(Link,{limit:200,offset});
    Name=page.name;
    const items=page._embedded?.items||[];
    for (const item of items) {
      if (item.type==="file" && /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(item.name))
        Tracks.push({Name:item.name,Artist:"Яндекс Диск",Path:item.path});
    }
    offset+=items.length;
    if (!items.length || offset>=page._embedded.total) break;
  }
  if (!Tracks.length) throw Error("В папке нет аудиофайлов");
  return {Link,Name,Tracks};
}
