const vkOrigins=["https://vk.com","https://vkvideo.ru"];
export function sourceURL(track,order,origin) {
  const url=new URL(track.frame||track.EmbedUrl);
  if(track.frame) {
    url.searchParams.set("display","bandlink-wiki");
    url.searchParams.set("parentOrigin",origin);
    if(/^#track\/\d+$/.test(url.hash)&&/^\d+$/.test(order.album)) url.hash+="/"+order.album;
  } else if(track.VideoId.startsWith("youtube:")) {
    url.searchParams.set("enablejsapi","1");
    url.searchParams.set("origin",origin);
    url.searchParams.set("autoplay","1");
    url.searchParams.set("playsinline","1");
  } else return vkURL(order.embed||track.EmbedUrl,track.VideoId,true);
  return url;
}
export function vkURL(src,id,autoplay) {
  const url=new URL(src);
  const [owner,video]=id.slice(3).split("_");
  if(!vkOrigins.includes(url.origin)||url.pathname!=="/video_ext.php"||url.username||url.password||
    url.searchParams.get("oid")!==owner||url.searchParams.get("id")!==video) throw Error("Неверная ссылка плеера VK");
  const hash=url.searchParams.get("hash");
  url.search=new URLSearchParams({oid:owner,id:video});
  if(hash && /^[a-zA-Z0-9_-]{1,256}$/.test(hash)) url.searchParams.set("hash",hash);
  url.searchParams.set("js_api","1");
  url.searchParams.set("autoplay",autoplay?"1":"0");
  return url;
}
export function validOrigin(frame,origin) {
  const expected=new URL(frame.src).origin;
  return expected===origin || (vkOrigins.includes(expected)&&vkOrigins.includes(origin));
}
export function sendFrame(frame,action,volume,seconds) {
  const origin=new URL(frame.src).origin;
  const post=data=>frame.contentWindow?.postMessage(data,origin);
  if(origin==="https://music.yandex.ru") {
    if(action==="volume"||action==="seek") return;
    if(!frame.dataset.ready) {frame.dataset.pending=action;return;}
    const type=action==="pause"?"PAUSE":frame.dataset.started?"RESUME":"PLAY_SOURCE";
    post({source:"EXTERNAL_PLAYER",type});
  } else if(vkOrigins.includes(origin)) {
    if(!frame.dataset.ready) {
      if(action!=="volume") frame.dataset.pending=action;
      for(const host of vkOrigins) frame.contentWindow?.postMessage({method:"init"},host);
      return;
    }
    const send=data=>frame.contentWindow?.postMessage(data,frame.dataset.ready);
    send({method:"set_volume",volume:volume/100});
    if(action==="play"||action==="pause") send({method:action});
    if(action==="seek") send({method:"seek",time:seconds});
  }
}
export function readFrame(frame,origin,m) {
  if(!m || typeof m!=="object" || !validOrigin(frame,origin)) return;
  if(origin==="https://music.yandex.ru" && m.source==="YANDEX_MUSIC") {
    if(m.type==="READY") return {ready:true};
    if(m.type==="ERROR") return {error:true};
    const status=m.payload?.status;
    if(m.type!=="STATE") return;
    if(status==="PLAYING") {frame.dataset.started="yes";return {paused:false};}
    if(status==="PAUSED") return {paused:true};
    if(status==="ERROR") return {error:true};
    if(status==="ENDED" && frame.dataset.started) return {ended:true};
  }
  if(vkOrigins.includes(origin)) {
    if(m.event==="inited") return {ready:true};
    if(m.event==="ended") return {ended:true};
    if(m.event==="error") return {error:true};
    if(m.event==="autoplaySoundProhibited") return {blocked:true};
    return {at:m.time,duration:m.duration,paused:m.event==="paused"||m.state==="paused"?true:
      ["started","resumed"].includes(m.event)||m.state==="playing"?false:undefined};
  }
}
export function probeVK(order) {
  const url=vkURL(order.embed||"https://vkvideo.ru/video_ext.php?oid="+order.yandex_track_id.slice(3).replace("_","&id="),order.yandex_track_id,false);
  return new Promise((resolve,reject)=>{
    const frame=document.createElement("iframe");
    frame.title="Проверка длительности VK";
    frame.className="probe";
    frame.tabIndex=-1;
    frame.allow="autoplay 'none'";
    frame.src=url.href;
    function done(value) {
      removeEventListener("message",read);
      clearTimeout(timer);
      frame.remove();
      if(value>0) resolve(value);
      else reject(Error("Не удалось проверить длительность VK"));
    }
    function read(e) {
      if(e.source!==frame.contentWindow || !validOrigin(frame,e.origin)) return;
      if(e.data?.event==="error") done(0);
      else if(Number.isFinite(e.data?.duration)&&e.data.duration>0) done(e.data.duration);
    }
    const timer=setTimeout(()=>done(0),9500);
    frame.onload=()=>sendFrame(frame,"volume",0);
    addEventListener("message",read);
    document.querySelector('#verification').append(frame);
  });
}

export function probeYoutube(id) {
  if(!/^[\w-]{11}$/.test(id)) throw Error("Неверная ссылка YouTube");
  return new Promise((resolve,reject)=>{
    const origin="https://www.youtube.com";
    const frame=document.createElement("iframe");
    frame.title="Проверка длительности YouTube";
    frame.className="probe";
    frame.allow="autoplay 'none'; encrypted-media";
    frame.src=origin+"/embed/"+id+"?autoplay=0&enablejsapi=1&playsinline=1&origin="+encodeURIComponent(location.origin);
    const listen=()=>frame.contentWindow?.postMessage(JSON.stringify({event:"listening",id:2}),origin);
    const interval=setInterval(listen,650);
    const timer=setTimeout(()=>done(0),9500);
    function done(value) {
      removeEventListener("message",read);
      clearTimeout(timer);
      clearInterval(interval);
      frame.remove();
      if(value>0) resolve(value);
      else reject(Error("Не удалось проверить длительность YouTube"));
    }
    function read(e) {
      if(e.origin!==origin||e.source!==frame.contentWindow) return;
      let m=e.data;
      if(typeof m==="string") {try {m=JSON.parse(m);}catch{return;}}
      if(m?.event==="onError"||m?.info?.videoData?.isLive) return done(0);
      if(!["initialDelivery","infoDelivery"].includes(m?.event)) return;
      if(Number.isFinite(m.info?.duration)&&m.info.duration>0) done(m.info.duration);
    }
    frame.onload=listen;
    addEventListener("message",read);
    document.querySelector("#verification").append(frame);
  });
}
