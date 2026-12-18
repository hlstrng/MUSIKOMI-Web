import {sourceURL,sendFrame,readFrame,validOrigin} from "./players.js";
import {service,callback,donationLogin,donationLogout} from "./services.js";
import {icon} from "./icons.js";
import {newSecret,relay} from "./relay.js";
import {Twitch,command} from "./twitch.js";
import {Overlay} from "./obs.js";
import {media,identify,checkOrder,insert,enrich,playlist,diskAudio,isDisk} from "./orders.js";
import {openLibrary} from "./library.js";

const $ = id => document.getElementById(id);
const content = $("content");
const tabs = ["Плейлисты","История","Статистика","Бан-лист","Настройки","Очередь","Аккаунты и OBS","Журнал"];
let tab = 5, profile, update, current;

function element(tag,text,cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(label,action) {
  const node = element("button",label);
  node.onclick = action;
  return node;
}
function row(title,subtitle,...actions) {
  const item = element("div",undefined,"row");
  const label = element("div",title);
  label.append(element("div",subtitle,"sub"));
  item.append(label,...actions);
  content.append(item);
}
function report(error) {
  if (error.name === "AbortError") return;
  notify(error.message);
}
function save(edit) {
  update(edit).catch(report);
}
function records(group) {
  return Object.entries(profile.data[group]).filter(([,r])=>r.value!==null)
    .map(([k,r])=>[k,r.value]);
}
let playing=null, background=null, suspended=null, autoplay=true, playbackVersion=0;
let paused=true;
const seek=$("seek");
function glyph(id,name) {
  const button=$(id);
  button.replaceChildren(icon(name));
  if(button.title) button.setAttribute("aria-label",button.title);
}
for (const [id,name] of Object.entries({toggle:"PlayerPlayGlyph",next:"PlayerNextGlyph",silence:"HgiStop",
  compact:"HgiPictureInPicture",complete:"HgiCheck",cancel:"HgiCancel01",speaker:"HgiVolumeHigh"})) glyph(id,name);
document.querySelector(".cover").append(icon("HgiMusicNote01"));
$("art").onerror=()=>$("art").hidden=true;
function cover(order) {
  $("art").hidden=!order?.cover_url;
  if(order?.cover_url) $("art").src=order.cover_url;
}
function clock(seconds) {
  return [Math.floor(seconds/60),Math.floor(seconds%60)].map(n=>String(n).padStart(2,"0")).join(":");
}
function position(at,duration,stopped) {
  if(typeof stopped==="boolean" && stopped!==paused) {
    paused=stopped;
    $("toggle").title=paused?"Воспроизвести":"Пауза";
    glyph("toggle",paused?"PlayerPlayGlyph":"PlayerPauseGlyph");
  }
  if(!Number.isFinite(duration)&&!seek.disabled) duration=Number(seek.max);
  if(!Number.isFinite(duration)||duration<=0||!Number.isFinite(at)||seek.matches(":active")) return;
  seek.disabled=false;
  seek.max=duration;
  seek.value=at;
  seek.style.setProperty("--progress",Math.min(100,at*100/duration)+"%");
  $("time").textContent=clock(at)+" / "+clock(duration);
}
function helpPlayer(message) {
  $("mediaHint").textContent=message;
  $("mediaHint").hidden=!message;
}
function resetDeck(order) {
  const ya=!!order && !order.disk && (!!order.widget||/^\d+$/.test(order.yandex_track_id));
  $("level").closest("label").hidden=ya;
  seek.hidden=ya;
  $("time").hidden=ya;
  helpPlayer(ya?"Громкость Яндекс Музыки регулируется в системном микшере для браузера. Перемотка зависит от виджета.":"");
  seek.disabled=true;
  seek.value=0;
  seek.style.setProperty("--progress","0%");
  $("time").textContent="00:00 / 00:00";
  $("toggle").disabled=!order;
  $("complete").hidden=$("cancel").hidden=!order?.id;
  $("requester").textContent=order?.twitch_login||"";
  cover(order);
  position(null,null,true);
}
$("toggle").onclick=()=>{
  if (!playing) return;
  control(paused?"play":"pause");
};
$("complete").onclick=()=>finish(playing?.id,false).catch(report);
$("cancel").onclick=()=>finish(playing?.id,true).catch(report);
seek.onchange=()=>control("seek",undefined,Number(seek.value));

function control(action="volume",level,seconds) {
  const audio=$("player").querySelector("audio");
  if (audio) {
    audio.volume=(level??Number(setting("Volume")))/100;
    if (action==="seek") audio.currentTime=seconds;
    if (action==="pause") audio.pause();
    if (action==="play") audio.play().catch(()=>notify("Запустите аудио вручную"));
    return;
  }
  const frame=$("player").querySelector("iframe");
  if (!frame) return;
  const volume=level??Number(setting("Volume"));
  const origin=new URL(frame.src).origin;
  sendFrame(frame,action,volume,seconds);
  if (origin==="https://www.youtube.com") {
    const send=(func,args=[])=>frame.contentWindow.postMessage(JSON.stringify({event:"command",func,args}),origin);
    if (!frame.dataset.listening) {
      const handshake=crypto.randomUUID();
      frame.dataset.listening=handshake;
      let attempts=0;
      const listen=()=>{
        if(frame.dataset.listening!==handshake || frame.dataset.ready || !frame.isConnected || frame.parentNode!==$("player")) return;
        frame.contentWindow.postMessage(JSON.stringify({event:"listening",id:1}),origin);
        if(++attempts<18) setTimeout(listen,550);
        else helpPlayer("YouTube не отвечает. Проверьте воспроизведение внутри видео.");
      };
      listen();
    }
    send("setVolume",[volume]);
    if (action==="seek") send("seekTo",[seconds,true]);
    if (action==="pause"||action==="play") send(action+"Video");
  }
}
function overlay() {
  const style=Object.fromEntries(settings.slice(settings.findIndex(([k])=>k==="TrackSeconds")).map(([key])=>[key,setting(key)]));
  obs.show(demo?{title:"Проверка виджета",artists:"MUSIKOMI Web",twitch_login:"Зритель"}:playing?.id && !playing.background ? playing:null,style);
}
function display(order,existing=null) {
  const track=order.disk?{}:order.widget?{frame:"https://music.yandex.ru/iframe/#"+order.widget}:media(order.url);
  const version=++playbackVersion;
  playing=order;
  resetDeck(order);
  const frame=existing||element(order.disk?"audio":"iframe");
  frame.title=order.title;
  frame.allow="autoplay; encrypted-media; fullscreen";
  if (!existing && order.disk) {
    frame.controls=true;
    frame.onplay=frame.onpause=frame.ontimeupdate=()=>{
      if(frame.parentNode===$("player")) position(frame.currentTime,frame.duration,frame.paused);
    };
    frame.volume=Number(setting("Volume"))/100;
    frame.onended=()=>next().catch(report);
    frame.onerror=()=>notify("Браузер не смог воспроизвести файл с Диска.");
    diskAudio(order.url,order.disk).then(url=>{
      if(version!==playbackVersion) return;
      frame.src=url;
      control("play");
    }).catch(report);
  } else if (!existing) {
    const url=sourceURL(track,order,location.origin);
    if(order.widget) frame.className="playlistFrame";
    frame.onload=()=>{
      if(version!==playbackVersion) return;
      if(url.hostname==="www.youtube.com" && !frame.dataset.ready) delete frame.dataset.listening;
      if(!frame.dataset.started && !frame.dataset.sent) control("play");
      setTimeout(()=>{
        if(playing===order && !frame.dataset.ready && url.hostname!=="www.youtube.com")
          helpPlayer("Если плеер не запустился, нажмите кнопку воспроизведения внутри сервиса.");
      },5500);
    };
    frame.src=url.href;
  }
  if (!existing) {
    $("player").replaceChildren(frame);
    // YouTube can begin playback while slow secondary resources delay iframe.onload.
    if(track.VideoId?.startsWith("youtube:")) setTimeout(()=>{
      if(playing===order && !frame.dataset.ready) control("volume");
    },220);
  }
  $("pinbar").hidden=!!order.disk||!!order.widget;
  $("link").value=order.url;
  $("title").value=order.title;
  $("song").textContent=order.title;
  $("source").textContent=order.background?"ПЛЕЙЛИСТ":order.id?"ЗАКАЗ":"ПЛЕЕР";
  $("artist").textContent=[order.artists,order.twitch_login].filter(Boolean).join(" · ")||new URL(order.url).hostname;
  delete track.frame;
  if(order.embed && track.VideoId?.startsWith("vk:")) track.EmbedUrl=order.embed;
  current=track;
  overlay();
  if (existing) control("play");
}
function silence() {
  ++playbackVersion;
  playing=null;
  resetDeck(null);
  $("player").replaceChildren();
  $("song").textContent="Что послушаем?";
  $("artist").textContent="Яндекс Музыка · YouTube · VK Видео";
  $("source").textContent="ПЛЕЕР";
  $("pinbar").hidden=true;
  overlay();
}
function queued() {return (profile.orders||[]).filter(o=>o.status==="queued" && (!o.channel || (bot.running && o.channel===bot.id)));}
function ordersEdit(fn) {return update(null,fn);}
async function leaveCurrent() {
  if (!playing?.id) return;
  const id=playing.id;
  await ordersEdit(list=>{
    const item=list.find(o=>o.id===id);
    if (item) item.status="played";
  });
}
async function play(link,name,embed) {
  try {
    const order=identify(link);
    if (name) order.title=name;
    order.embed=embed;
    await leaveCurrent();
    background=null;
    suspended?.frame.remove();
    suspended=null;
    if(order.yandex_track_id.startsWith("vk:") && !order.embed) {
      const currentVersion=playbackVersion;
      await enrich(order).catch(()=>{});
      if(playbackVersion!==currentVersion) return;
    }
    display(order);
    const enriched={...order};
    enrich(enriched).then(()=>{
      if(order.renamed) return;
      Object.assign(order,enriched);
      if (playing===order) cover(order);
      if (playing===order && !name && !order.renamed) {
        $("song").textContent=order.title;
        $("title").value=order.title;
        $("artist").textContent=order.artists||new URL(order.url).hostname;
      }
    }).catch(()=>{});
  } catch(e) {report(e);}
}
function playBackground() {
  if(background.widget) {
    display({url:background.link,widget:background.widget,background:true,title:background.name,artists:"Яндекс Музыка"});
    return;
  }
  const track=background.tracks[background.index];
  const order=isDisk(background.link)?{disk:track.Path,url:background.link}:identify(track.MusicUrl||track.VideoUrl);
  display({...order,background:true,title:track.Name,artists:track.Artist,embed:track.EmbedUrl});
}
async function startOrder(id) {
  const order=profile.orders.find(o=>o.id===id);
  if (!order) return;
  if (order.channel && (order.channel!==bot.id || !bot.running)) throw Error("Запустите бота на канале заказа");
  media(order.url);
  if (playing?.background) {
    control("pause");
    const frame=$("player").querySelector("iframe,audio");
    frame.hidden=true;
    if (document.body.moveBefore) {
      document.body.moveBefore(frame,null);
      suspended={frame,order:playing};
    }
  }
  await ordersEdit(list=>{
    for (const o of list) {
      if (o.id===id) o.status="playing";
      else if (o.status==="playing") o.status="played";
    }
  });
  display(order);
}
let advancing=false;
async function next() {
  if (advancing) return;
  advancing=true;
  try {
    if (queued().length) return await startOrder(queued()[0].id);
    if(playing?.widget && background?.widget && !suspended) {
      const frame=$("player").querySelector("iframe");
      if(frame?.dataset.ready) frame.contentWindow.postMessage({source:"EXTERNAL_PLAYER",type:"NEXT_TRACK"},"https://music.yandex.ru");
      else playBackground();
      return;
    }
    await leaveCurrent();
    if (suspended) {
      const {frame,order}=suspended;
      suspended=null;
      frame.hidden=false;
      $("player").replaceChildren();
      $("player").moveBefore(frame,null);
      display(order,frame);
    } else if (background) {
      if (playing?.background) background.index=(background.index+1)%background.tracks.length;
      playBackground();
    } else silence();
  } finally {advancing=false;}
}
window.addEventListener("message",e=>{
  const frame=$("player").querySelector("iframe");
  if (!frame || e.source!==frame.contentWindow || !validOrigin(frame,e.origin)) return;
  let m=e.data;
  if (typeof m==="string") {try {m=JSON.parse(m);}catch{return;}}
  const state=readFrame(frame,e.origin,m);
  if(state?.ready) {
    const action=frame.dataset.pending||"play";
    delete frame.dataset.pending;
    if(!frame.dataset.ready) {
      frame.dataset.ready=e.origin;
      frame.dataset.sent="yes";
      control(action);
    }
  }
  if(state?.error) helpPlayer("Сервис не смог воспроизвести трек. Проверьте доступность ссылки или перейдите к следующему заказу.");
  if(state?.blocked) helpPlayer("Нажмите воспроизведение внутри плеера, чтобы браузер разрешил звук.");
  if(state) position(state.at,state.duration,state.paused);
  if(state?.ended && playing?.widget) return;
  if(e.origin==="https://www.youtube.com" && m?.event==="onError") helpPlayer("YouTube не разрешил воспроизведение этого видео.");
  if(e.origin==="https://www.youtube.com" && m?.event==="onAutoplayBlocked") helpPlayer("Нажмите воспроизведение в окне YouTube.");
  if(e.origin==="https://www.youtube.com" && ["initialDelivery","onReady","infoDelivery"].includes(m?.event)) {
    if(!frame.dataset.ready && (m.event!=="infoDelivery" || m.info?.duration>0)) {
      frame.dataset.ready=e.origin;
      for(const event of ["onStateChange","onError","onAutoplayBlocked"])
        frame.contentWindow.postMessage(JSON.stringify({event:"command",func:"addEventListener",args:[event]}),e.origin);
      control("volume");
    }
    if(m.info) {
      const sample=m.info.currentTime;
      const delta=sample-Number(frame.dataset.sample);
      const moving=delta>0.02 && delta<2 && m.info.playerState===undefined;
      if(Number.isFinite(sample)) frame.dataset.sample=String(sample);
      if(m.info.playerState===1 || moving) frame.dataset.started="yes";
      if(m.info.playerState===0 && frame.dataset.started) {
        delete frame.dataset.started;
        next().catch(report);
        return;
      }
      position(m.info.currentTime??(seek.disabled?0:undefined),m.info.duration,[1,2].includes(m.info.playerState)?m.info.playerState===2:moving?false:undefined);
    }
  }
  if(e.origin==="https://www.youtube.com" && m?.event==="onStateChange" && [1,2].includes(m.info)) {
    if(m.info===1) frame.dataset.started="yes";
    else delete frame.dataset.sample;
    position(null,null,m.info===2);
  }
  if (state?.ended ||
      (e.origin==="https://www.youtube.com" && m?.event==="onStateChange" && m.info===0)) next().catch(report);
});
$("next").onclick=()=>next().catch(report);
$("silence").onclick=async()=>{
  await leaveCurrent();
  background=null;
  suspended?.frame.remove();
  suspended=null;
  silence();
};
$("compact").onclick=()=>document.body.classList.toggle("mini");
$("queueLink").onclick=async()=>{
  try {
    const order=identify($("link").value.trim());
    order.id="manual:"+crypto.randomUUID();
    order.twitch_login="Вручную";
    order.twitch_user_id="manual";
    order.points=0;
    order.date=new Date().toISOString();
    order.status="queued";
    await enrich(order).catch(()=>{});
    if (playing?.url===order.url && $("title").value) order.title=$("title").value;
    tab=5;
    await ordersEdit(list=>insert(list,order));
    if (autoplay && (!playing || playing.background)) await next();
  } catch(e){report(e);}
};
$("add").onsubmit = event=>{event.preventDefault();play($("link").value.trim());};
$("rename").onclick=async()=>{
  const title=$("title").value.trim();
  const order=playing;
  if(!order||!title) return $("title").focus();
  if(order.id) {
    try {
      await ordersEdit(list=>{
        const item=list.find(x=>x.id===order.id);
        if(item) item.title=title;
      });
    } catch(e) {report(e);return;}
  }
  if(playing!==order) return;
  playing.title=title;
  playing.renamed=true;
  $("song").textContent=title;
  overlay();
};
$("pin").onclick = ()=>{
  const Link = current.MusicUrl || current.VideoUrl;
  const Name = $("title").value.trim();
  if (!Name) return $("title").focus();
  if (profile.data.albums[Link]?.value && !confirm("Обновить закреплённый трек?")) return;
  tab = 0;
  save(set=>set("albums",Link,{Link,Name,Tracks:[{Name,Path:"",Artist:"",...current}]}));
};

const settings = [
  ["LiquidGlass","Жидкое стекло",false],["WheelVolume","Громкость колёсиком",false],
  ["Volume","Громкость",100,0,100],["reward_title","Название награды","Заказать трек"],
  ["reward_cost","Цена в баллах",500,1,1e9],
  ["source_yandex","Заказы Яндекс Музыки",true],["source_youtube","Заказы YouTube",false],
  ["source_vk","Заказы VK",false],["youtube_min_views","YouTube · минимум просмотров",1000,0,1e10],
  ["youtube_max_minutes","YouTube · минут",5,1,1440],["vk_max_minutes","VK · минут",5,1,1440],
  ["TrackSeconds","Трек, сек.",10,1,86400],["RequesterSeconds","Заказчик, сек.",5,1,86400],
  ["LogoSeconds","Логотип, сек.",3,1,86400],["WidgetBorder","Обводка","#ffb72f"],
  ["WidgetBackground","Фон","#17181e"],["WidgetText","Текст","#ffffff"],
  ["WidgetSecondaryText","Подпись","#a6a7b2"],["LogoAccent","Акцент логотипа","#ffb72f"],
  ["LogoText","Текст логотипа","#ffffff"],["ShowBorder","Показывать обводку",true],
  ["ShowBackground","Показывать фон",true],["ShowCovers","Показывать обложки",true]
];
function showSettings() {
  for (const [key,label,initial,min,max] of settings) {
    if (key==="TrackSeconds") content.append(element("h2","Виджет OBS"));
    const input = element("input");
    const value = profile.data.settings[key]?.value ?? initial;
    input.type = typeof initial==="boolean"?"checkbox":min!==undefined?"number":initial.startsWith("#")?"color":"text";
    input.setAttribute("aria-label",label);
    if (input.type==="checkbox") input.checked = value===true || value==="1";
    else input.value = value;
    if (min!==undefined) { input.min=min; input.max=max; }
    if (input.type==="text") input.maxLength=45;
    input.required = input.type!=="checkbox";
    input.onchange = ()=>{
      if (!input.reportValidity() || !input.value.trim()) return;
      let next = input.type==="checkbox"?input.checked:input.type==="number"?input.valueAsNumber:input.value.trim();
      if (key.startsWith("source_")) next = next?"1":"0";
      if (key.includes("_")) next = String(next);
      save(set=>set("settings",key,next));
    };
    row(label,"",input);
    const logo={source_yandex:"Yander_logo.svg",source_youtube:"YouTube_logo.svg",source_vk:"VK_logo.svg"}[key];
    if(logo) {
      const img=element("img");
      img.alt="";img.src="assets/"+logo;img.width=24;img.height=22;
      content.lastElementChild.firstElementChild.prepend(img);
    }
    if(input.type==="checkbox") input.setAttribute("role","switch");
  }
}
let donationBusy=false, releaseLock, runningTask=false;
const journal=[];
function notify(text) {
  $("notice").textContent=text;
  $("notice").hidden=false;
  clearTimeout(notify.timeout);
  notify.timeout=setTimeout(()=>$("notice").hidden=true,9000);
  journal.unshift([new Date().toLocaleTimeString("ru"),text]);
  if (journal.length>250) journal.pop();
  if (tab===7) render();
}
function setting(key) {
  if (key==="donationMinimum") return Number(localStorage.daMin||50);
  return profile?.data.settings[key]?.value ?? settings.find(([name])=>name===key)?.[2];
}
function state() {
  $("account").textContent=bot.loginName?"Twitch · "+bot.loginName:"Twitch";
  $("auth").textContent=bot.id?"Выйти":"Войти в Twitch";
  $("auth").disabled=bot.running;
  $("run").disabled=!bot.id || runningTask;
  $("run").replaceChildren(icon(bot.running?"HgiStop":"HgiPlay"),bot.running?"Остановить":"Запустить");
  $("botState").textContent=!bot.running?"Бот остановлен":!bot.session?"Подключение…":bot.reward?"Чат и заказы активны":"Чат подключён";
  $("botState").dataset.on=String(!!bot.session);
  if (!bot.running && !runningTask) {releaseLock?.();releaseLock=null;}
}
const bot=new Twitch({state,setting,error:report,order:receiveOrder,
  outstanding:(channel,reward)=>(profile.orders||[]).filter(o=>o.channel===channel && o.reward===reward),
  reconcile:async(order,status)=>{
    const closed={...order,status:status==="FULFILLED"?"completed":"cancelled",date:new Date().toISOString()};
    await update(set=>set("history",order.id,closed),list=>{
      const i=list.findIndex(o=>o.id===order.id);
      if (i>=0) list.splice(i,1);
    });
    if (playing?.id===order.id) silence();
    notify("Статус заказа обновлён из Twitch · "+order.title);
  },
  answer:(text,user)=>{
  if (!text.trim().toLowerCase().startsWith("!м.")) return "";
  return command(text,user,queued().filter(o=>!o.channel||o.channel===bot.id),playing?.id && (!playing.channel || playing.channel===bot.id)?playing:null,
    [...records("history").map(([,v])=>v),...(profile.orders||[])].filter(o=>!o.channel||o.channel===bot.id));
}});
const obs=new Overlay(notify);
let demoTimer,demo=false;
const widgetKey="musikomi.widget.secret";
function remoteStatus(message) {$("relayStatus").textContent=message;}
function connectWidget(secret) {
  obs.remote?.close();
  obs.remote=null;
  $("demoWidget").disabled=$("revokeWidget").disabled=!secret;
  remoteStatus(secret?"Подключение к серверу…":"Передача отключена");
  if(secret) obs.remote=relay(secret,{status:remoteStatus,ready:()=>obs.publish()});
}
$("obsLink").onclick=()=>$("widgetDialog").showModal();
document.querySelector(".close").onclick=()=>$("widgetDialog").close();
$("copyWidget").onclick=async()=>{
  try {
    const key=localStorage.getItem(widgetKey)||newSecret();
    const url=new URL("widget.html",location.href);
    url.hash=key;
    await navigator.clipboard.writeText(url.href);
    localStorage.setItem(widgetKey,key);
    if(!obs.remote) connectWidget(key);
    $("copyWidget").textContent="Ссылка скопирована";
    setTimeout(()=>$("copyWidget").textContent="Скопировать ссылку",3000);
  } catch {remoteStatus("Разрешите сайту копирование в буфер обмена.");}
};
$("revokeWidget").onclick=()=>{
  localStorage.removeItem(widgetKey);
  connectWidget(null);
  clearTimeout(demoTimer);
  demo=false;overlay();
};
$("demoWidget").onclick=()=>{
  clearTimeout(demoTimer);
  demo=true;overlay();
  demoTimer=setTimeout(()=>{demo=false;overlay();},12000);
};
window.addEventListener("storage",e=>{
  if(e.key===widgetKey||e.key===null) connectWidget(localStorage.getItem(widgetKey));
});
connectWidget(localStorage.getItem(widgetKey));

async function startBot() {
  if (runningTask) return;
  runningTask=true;
  state();
  try {
    if (bot.running) return await bot.stop();
    await new Promise((resolve,reject)=>{
      navigator.locks.request("musikomi-bot-"+bot.id,{ifAvailable:true},async lock=>{
        if (!lock) return reject(Error("Бот уже запущен в другой вкладке"));
        const held=new Promise(done=>{releaseLock=done;});
        try {await bot.start();resolve();await held;}
        catch(e) {releaseLock=null;reject(e);}
      }).catch(reject);
    });
  } catch(e) {report(e);}
  finally {runningTask=false;state();}
}
$("run").onclick=startBot;
$("auth").onclick=async()=>{
  if (bot.id) {
    bot.setTokens(null);
    bot.id=bot.loginName=null;
    state();
    return;
  }
  $("auth").disabled=true;
  try {
    await bot.login((code,url)=>{
      $("code").textContent=code;
      const target=new URL(url);
      if (target.protocol!=="https:" || !["www.twitch.tv","twitch.tv"].includes(target.hostname)) throw Error("Проверьте адрес Twitch");
      $("activate").href=target.href;
      $("signin").showModal();
    });
    notify("Аккаунт Twitch подключён");
  } catch(e) {report(e);}
  finally {$("signin").close();state();}
};
$("dismiss").onclick=()=>$("signin").close();
setInterval(()=>{if(bot.id)bot.validate().catch(report);},3600000);
window.addEventListener("beforeunload",e=>{
  if (bot.running) {e.preventDefault();e.returnValue=true;}
});
window.addEventListener("pagehide",()=>{
  if (bot.running) bot.stop().catch(()=>{});
  obs.show(null,{});
});
const busy=new Set();
async function finish(id,cancel) {
  const order=profile.orders?.find(o=>o.id===id);
  if (!order || busy.has(id)) return;
  busy.add(id);
  try {
    if (order.reward) await bot.finish(order,cancel);
    const closed={...order,status:cancel?"cancelled":"completed",date:new Date().toISOString()};
    await update(set=>set("history",id,closed),list=>{
      const index=list.findIndex(o=>o.id===id);
      if (index!==-1) list.splice(index,1);
    }).catch(error=>{
      if (!profile.data.history[id]?.value) throw error;
      report(error);
    });
    if (playing?.id===id) {silence();if(autoplay)await next();}
    if (order.reward && cancel) await bot.send("@"+order.twitch_login+", заказ отменён. Баллы возвращены.");
  } finally {busy.delete(id);}
}
async function receiveOrder(event,donation=false) {
  const id=event.id;
  if (profile.data.history[id] || profile.orders?.some(o=>o.id===id)) return;
  const order={id,channel:donation?null:bot.id,twitch_user_id:event.user_id,twitch_login:event.user_login,
    points:donation?0:event.reward.cost,reward:donation?null:event.reward.id,donation:donation||null,
    date:event.redeemed_at||new Date().toISOString(),status:"queued"};
  let reason="";
  try { Object.assign(order,identify(event.user_input.trim())); }
  catch { reason="Укажите ссылку на один трек или видео"; }
  if (!reason) {
    const source=order.yandex_track_id.split(":").length===1?"yandex":order.yandex_track_id.split(":")[0];
    const enabled=setting("source_"+source);
    const banned=key=>!!profile.data.bans[key]?.value;
    if((enabled===true||enabled==="1") && !banned("user:"+order.twitch_user_id) && !banned("track:"+order.yandex_track_id)) {
      try { await enrich(order,true); }
      catch { notify("Не удалось загрузить метаданные. Проверьте доступность трека."); }
    }
    reason=checkOrder(order,setting,banned);
  }
  if (reason) {
    if (donation) {notify("DonationAlerts · "+reason);return;}
    await bot.finish(order,true);
    await bot.send("@"+order.twitch_login+", "+reason+". Баллы возвращены.").catch(report);
    return;
  }
  if (order.reward) await bot.guard();
  let added=false;
  await ordersEdit((list,data)=>{if (!data.history[id]) added=insert(list,order);});
  if (!added) return;
  notify("Заказ от "+order.twitch_login+" · "+order.title);
  if (autoplay && (!playing || playing.background)) await next();
  if (order.reward) await bot.send("@"+order.twitch_login+", трек добавлен: "+order.title);
}
function showQueue() {
  const orders=profile.orders||[];
  const actions=element("div",undefined,"actions");
  actions.append(button(autoplay?"Автопуск ✓":"Автопуск",()=>{
    autoplay=!autoplay;
    localStorage.setItem("musikomi.autoplay",String(autoplay));
    render();
  }));
  if (orders.length) for (const cancel of [false,true]) actions.append(button(cancel?"Отменить все":"Выполнить все",async()=>{
    if (!confirm(cancel?"Отменить все заказы и вернуть баллы Twitch?":"Отметить все заказы выполненными?")) return;
    const previous=autoplay;
    autoplay=false;
    try {
      for (const item of orders) await finish(item.id,cancel);
    } catch(e){report(e);}
    finally {autoplay=previous;render();}
  }));
  content.append(actions);
  if (!orders.length) content.append(element("p","Очередь пуста. Добавьте ссылку или запустите бота Twitch.","empty"));
  for (const o of orders) {
    const buttons=[];
    if (o.status==="queued") for (const delta of [-1,1]) {
      const move=button(delta<0?"↑":"↓",()=>ordersEdit(list=>{
        const i=list.findIndex(item=>item.id===o.id);
        const waiting=list.filter(item=>item.status==="queued");
        const other=waiting[waiting.findIndex(item=>item.id===o.id)+delta];
        const j=list.indexOf(other);
        if (i>=0 && j>=0) [list[i],list[j]]=[list[j],list[i]];
      }).catch(report));
      move.title=delta<0?"Выше":"Ниже";
      buttons.push(move);
    }
    const position=queued().findIndex(item=>item.id===o.id)+1;
    const badge=o.channel && (!bot.running || o.channel!==bot.id)?"Подключите канал заказа":position?"№ "+position:o.status==="playing" && playing?.id===o.id?"В плеере":"Ожидает решения";
    row(o.title,[badge,o.twitch_login,o.donation||o.points+" баллов"].join(" · "),...buttons,
      button("▶",()=>startOrder(o.id).catch(report)),button("Выполнить",()=>finish(o.id,false).catch(report)),
      button("Отменить",()=>finish(o.id,true).catch(report)),button("Бан",()=>ban("user",o.twitch_user_id,o.twitch_login)));
  }
}
async function pollDonations() {
  const account=sessionStorage.daAccount;
  const token=sessionStorage.daToken;
  if (!account || donationBusy || !token) return;
  donationBusy=true;
  try {
    await navigator.locks.request("musikomi-da",{ifAvailable:true},async lock=>{
      if (!lock) return;
      const key="musikomi.donation."+account;
      const cursor=Number(localStorage.getItem(key)||0);
      const pending=[];
      for(let page=1;;page++) {
        const {rows,more}=await service("donations",page,token);
        if(sessionStorage.daToken!==token) return;
        if (!localStorage.getItem(key)) {
          localStorage.setItem(key,String(Math.max(0,...rows.map(o=>Number(o.id)))));
          return;
        }
        pending.push(...rows.filter(o=>Number(o.id)>cursor));
        if (!more || !rows.length || rows.some(o=>Number(o.id)<=cursor)) break;
      }
      for(const d of pending.sort((a,b)=>a.id-b.id)) {
        if(sessionStorage.daToken!==token) return;
        const link=d.message?.match(/https?:\/\/[^\s]+/)?.[0];
        if (link && d.currency==="RUB" && Number.isFinite(Number(d.amount)) && Number(d.amount)>=Number(setting("donationMinimum"))) {
          const user=d.username||"Аноним";
          await receiveOrder({id:"donationalerts:"+account+":"+d.id,user_login:user,user_id:"da:"+user,user_input:link},
            d.amount+" "+d.currency);
        }
        localStorage.setItem(key,String(d.id));
      }
    });
  } catch(e){
    if(sessionStorage.daToken!==token) return;
    if(e.status===401) {donationLogout();if(tab===6) render();}
    report(e);
  } finally {donationBusy=false;}
}
function showAccounts() {
  content.append(element("h3","Twitch"),element("p","Команды чата · !м.трек · !м.очередь · !м.место · !м.рейтинг · !м.профиль"));
  row(bot.loginName||"Вход через Twitch","Остановите бота перед закрытием страницы. Вход действует в этой вкладке.",
    button("Применить награду",()=>bot.configure().then(()=>{state();return bot.recover();}).catch(report)));
  const input=(placeholder,type="text")=>{
    const field=element("input");
    field.type=type;
    field.placeholder=placeholder;
    field.setAttribute("aria-label",placeholder);
    return field;
  };
  content.append(element("h3","OBS Studio"));
  const widgetUrl=new URL("widget.html",location.href).href;
  const password=input("Пароль OBS","password");
  row("Виджет OBS","Персональная ссылка для источника «Браузер» в OBS.",button("Настроить",$("obsLink").onclick));
  row("Локальный виджет","Вариант без внешнего сервера. Используйте эту ссылку вместе с OBS WebSocket.",
    button("Скопировать",()=>navigator.clipboard.writeText(widgetUrl).then(()=>notify("Ссылка скопирована")).catch(report)),
    button("Предпросмотр",()=>window.open(widgetUrl,"_blank","noopener")));
  row("OBS WebSocket","В OBS откройте «Сервис» → «Настройки сервера WebSocket», включите сервер на порту 4455. Пароль используется только при подключении.",password,
    button("Подключить",()=>{obs.connect(password.value);password.value="";}),button("Отключить",()=>obs.disconnect()));
  content.append(element("h3","Проверка видео"));
  const key=input("Ключ YouTube Data API","password");
  row("YouTube","Проверка выполняется автоматически. При лимитах сервиса можно указать ключ YouTube Data API на время сеанса.",key,
    button("Применить",()=>{sessionStorage.youtubeKey=key.value.trim();key.value="";notify("Настройки YouTube сохранены в этой вкладке");}));
  const source=element("a","Return YouTube Dislike");
  source.href="https://returnyoutubedislike.com/";source.target="_blank";source.rel="noopener noreferrer";
  const info=element("p","Дополнительные источники проверки публичных ссылок YouTube — ");
  info.append(source," и Microlink. Статистика может обновляться с задержкой.");
  content.append(info,element("h3","DonationAlerts"));
  const id=input("Client ID");
  const minimum=input("Минимум ₽","number");
  minimum.min=1;minimum.value=setting("donationMinimum");
  row("Минимум в рублях","Донаты в рублях с подходящей ссылкой идут перед обычными заказами.",minimum,
    button("Сохранить",()=>{if(minimum.value && minimum.reportValidity())localStorage.daMin=minimum.value;}));
  id.value=localStorage.daClient||"";
  const registration=element("a","Настройки приложения DonationAlerts");
  registration.href="https://www.donationalerts.com/application/clients";
  registration.target="_blank";registration.rel="noopener noreferrer";
  content.append(registration);
  row("Адрес возврата для DonationAlerts",callback(),button("Скопировать",()=>navigator.clipboard.writeText(callback()).then(()=>notify("Адрес скопирован")).catch(report)));
  if(sessionStorage.daToken) {
    row(sessionStorage.daName||"DonationAlerts","Получение новых донатов включено",button("Выйти",()=>{donationLogout();render();}));
  } else {
    row("Вход в DonationAlerts","Укажите адрес возврата в настройках своего приложения, затем введите Client ID. Пароль и Client Secret не нужны. При входе и получении донатов токен передаётся серверу MUSIKOMI, который не записывает его в базу.",id,
      button("Войти",async e=>{
        const target=e.currentTarget;
        target.disabled=true;
        try {await donationLogin(id.value.trim());await pollDonations();render();}
        catch(e){report(e);}
        finally {target.disabled=false;}
      }));
  }
}

async function ban(kind,id,label) {
  const targets=queued().filter(o=>(kind==="user"?o.twitch_user_id:o.yandex_track_id)===id);
  if (!confirm("Заблокировать «"+label+"»?"+(targets.length?" Отменить ожидающие заказы ("+targets.length+") и вернуть баллы Twitch?":""))) return;
  try {
    await update(set=>set("bans",kind+":"+id,label));
    for (const o of targets) if (queued().some(q=>q.id===o.id)) await finish(o.id,true);
  } catch(e) {report(Error("Проверьте бан-лист и оставшиеся заказы. "+e.message));}
}
function render() {
  document.body.classList.toggle("glass",profile.data.settings.LiquidGlass?.value===true);
  const nav = document.querySelector("nav");
  content.dataset.tab=tab;
  const icons=["HgiMusicNote01","HgiRefresh","HgiChartAnalysis","HgiCancel01","HgiSettings01","HgiHome01","HgiPictureInPicture","HgiFile02"];
  nav.replaceChildren(...[5,0,1,2,3,6,7,4].map(i=>{
    const label=tabs[i];
    const item = button(label,()=>{tab=i;render();});
    item.prepend(icon(icons[i]));
    item.title=label;
    item.setAttribute("aria-current",String(i===tab));
    return item;
  }));
  content.replaceChildren(element("h2",tabs[tab]));
  if (tab===5) return showQueue();
  if (tab===6) return showAccounts();
  if (tab===7) {
    if (!journal.length) content.append(element("p","Событий пока нет.","empty"));
    else content.append(button("Скопировать журнал",()=>navigator.clipboard.writeText(journal.map(r=>r.join(" ")).join("\n")).catch(report)));
    for (const [time,message] of journal) row(message,time);
    return;
  }
  if (tab===4) {
    showSettings();
    content.append(element("h2","Информация"));
    for (const [title,body] of [
      ["Как отделить музыку от звука рабочего стола в OBS?",
       "Откройте MUSIKOMI в отдельном браузере и включите музыку. В OBS в панели «Источники» нажмите + → «Захват аудиопотока приложения» и выберите окно этого браузера. Проверьте индикатор в микшере. Если музыка попадает и в «Аудио рабочего стола», отключите его в настройках звука OBS и добавьте игру и другие приложения отдельными источниками. Звук других вкладок того же браузера может попасть в захват."],
      ["Как оставить музыку в эфире и убрать из записи Twitch?",
       "В OBS откройте «Настройки» → «Вывод» → «Расширенный» → «Трансляция». Выберите дорожку 1 для эфира и включите дорожку Twitch VOD 2. В расширенных свойствах аудио микшера у музыки оставьте только 1, у микрофона, игры и других нужных источников включите 1 и 2. Проверьте короткую тестовую запись эфира на Twitch."],
    ]) {
      const details=element("details");
      details.append(element("summary",title),element("p",body));
      if (title.includes("отделить")) {
        const plugin=element("a","Плагин win-capture-audio для OBS ↗");
        plugin.href="https://github.com/bozbez/win-capture-audio/releases/latest";
        plugin.target="_blank";plugin.rel="noopener noreferrer";
        details.append(plugin);
      }
      content.append(details);
    }
    return;
  }
  if (tab===0) {
    const linkInput=element("input");
    linkInput.type="url";
    linkInput.placeholder="Ссылка на плейлист";
    linkInput.setAttribute("aria-label",linkInput.placeholder);
    const add=button("Добавить",async()=>{
      add.disabled=true;
      try {
        const album=await playlist(linkInput.value.trim());
        if (profile.data.albums[album.Link]?.value && !confirm("Обновить список треков?")) return;
        await update(set=>set("albums",album.Link,album));
        notify(album.widget?"Плейлист добавлен для воспроизведения в виджете Яндекса":"Добавлено треков · "+album.Tracks.length);
      } catch(e) {report(e.name==="TypeError"?Error("Проверьте ссылку и доступ по ней."):e);}
      finally {add.disabled=false;}
    });
    row("Яндекс Музыка и Диск","Публичный плейлист или папка с музыкой",linkInput,add);
    for (const [link,album] of records("albums")) {
      if(album.widget) {
        row(album.Name,"Встроенный плейлист",button("Включить",()=>{
          suspended?.frame.remove();suspended=null;
          background={link,name:album.Name,widget:album.widget};
          if(!playing?.id) playBackground();
          else notify("Плейлист начнётся после заказов");
        }),button("Открепить",()=>{if(confirm("Открепить плейлист?")) save(set=>set("albums",link,null));}));
        continue;
      }
      const open = button("Треки",()=>{
        content.replaceChildren(button("← Плейлисты",render),element("h2",album.Name));
        for (const track of album.Tracks) {
          const url = track.VideoUrl || track.MusicUrl;
          row(track.Name,track.Artist || "",...(url?[button("Открыть",()=>play(url,track.Name,track.EmbedUrl))]:isDisk(link)?[button("Открыть",async()=>{await leaveCurrent();suspended?.frame.remove();suspended=null;background=null;display({disk:track.Path,url:link,title:track.Name,artists:"Яндекс Диск"});})]:[element("span","Только лаунчер")]));
        }
      });
      row(album.Name,"Треков · "+album.Tracks.length,open,button("По кругу",async()=>{
        const tracks=album.Tracks.filter(t=>t.MusicUrl||t.VideoUrl||isDisk(link)&&t.Path);
        if (!tracks.length) return notify("В плейлисте нет доступных браузеру треков");
        suspended?.frame.remove();
        suspended=null;
        background={tracks,index:0,link};
        if (!playing?.id) playBackground();
        else notify("Плейлист начнётся после заказов");
      }),button("Открепить",()=>{
        if (confirm("Открепить «"+album.Name+"»?")) save(set=>set("albums",link,null));
      }));
    }
  }
  if (tab===1 || tab===2) {
    const history = records("history").sort((a,b)=>b[1].date.localeCompare(a[1].date));
    if (tab===1 && history.length) {
      content.append(button("Очистить историю",()=>{
        if (confirm("Удалить показанную историю, включая все страницы,?"))
          save(set=>history.forEach(([key])=>set("history",key,null)));
      }));
      let offset=0;
      const more = button("Показать ещё",page);
      function page() {
        more.remove();
        for (const [,order] of history.slice(offset,offset+50)) {
          const status = {completed:"Выполнен",cancelled:"Отменён",interrupted:"Прерван"}[order.status];
          row(order.title,[order.artists,order.twitch_login,status,new Date(order.date).toLocaleString("ru")].filter(Boolean).join(" · "),
            button("Открыть",()=>play(order.url,order.title)),button("Бан трека",()=>ban("track",order.yandex_track_id,order.title)));
        }
        offset+=50;
        if (offset<history.length) content.append(more);
      }
      page();
    } else if (tab===2) {
      const users = new Map();
      for (const [,o] of history) {
        const user = users.get(o.twitch_user_id) || {name:o.twitch_login,count:0,points:0};
        user.count++;
        if (o.status!=="cancelled") user.points+=o.points;
        users.set(o.twitch_user_id,user);
      }
      for (const [id,u] of [...users].sort((a,b)=>b[1].points-a[1].points))
        row(u.name,"Заказов · "+u.count+"     Баллов · "+u.points,button("Бан",()=>ban("user",id,u.name)));
    }
  }
  if (tab===3) for (const [key,label] of records("bans"))
    row(label,key.startsWith("user:")?"Зритель":"Трек",button("Разблокировать",()=>save(set=>set("bans",key,null))));
  const hints = ["Откройте трек по ссылке и нажмите «Закрепить» или добавьте публичный плейлист.",
    "Здесь появятся выполненные и отменённые заказы.","Статистика появится после первого заказа.","Заблокированных треков и зрителей пока нет."];
  if (content.children.length===1) content.append(element("p",hints[tab],"empty"));
}
const slider=$("level");
slider.oninput=()=>{slider.style.setProperty("--progress",slider.value+"%");$("percent").textContent=slider.value+"%";control("volume",Number(slider.value));};
slider.onchange=()=>save(set=>set("settings","Volume",Number(slider.value)));
document.querySelector(".hero").addEventListener("wheel",event=>{
  if ($("level").closest("label").hidden || !setting("WheelVolume") || event.ctrlKey) return;
  event.preventDefault();
  slider.value=Number(slider.value)-Math.sign(event.deltaY)*5;
  slider.oninput();
  slider.onchange();
},{passive:false});
function refresh(local) {
  profile = local;
  slider.value=setting("Volume");
  slider.oninput();
  overlay();
  if (!content.contains(document.activeElement) || document.activeElement.tagName !== "INPUT") render();
  document.body.classList.toggle("glass",local.data.settings.LiquidGlass?.value===true);
}
try {
  autoplay=localStorage.getItem("musikomi.autoplay")!=="false";
  update = await openLibrary(refresh);
  state();
  if (bot.tokens) bot.validate().catch(report);
  pollDonations();
  setInterval(pollDonations,12000);
  
  setInterval(()=>{if(!obs.ready) obs.publish();},5000);

} catch(error) { report(error); }
