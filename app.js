import {sourceURL,sendFrame,readFrame,validOrigin} from "./players.js";
import {service,callback,donationLogin,donationLogout} from "./services.js";
import {icon} from "./icons.js";
import {newSecret,relay} from "./relay.js";
import {Twitch,command} from "./twitch.js?v=5";
import {Overlay} from "./obs.js?v=4";
import {media,identify,checkOrder,insert,enrich,playlist,diskAudio,isDisk} from "./orders.js";
import {openLibrary,archive,settle,unresolved,reorder} from "./library.js?v=4";

const $ = id => document.getElementById(id);
const content = $("content");
const tabs = ["Плейлисты","История","Статистика","Бан-лист","Настройки","Очередь","Аккаунты и OBS","Журнал"];
let tab = 5, profile, update;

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
  for(const field of item.querySelectorAll('input[type="number"]')) stepper(field);
  content.append(item);
  return item;
}
function stepper(input) {
  const box=element("div",undefined,"stepper");
  input.replaceWith(box);
  box.append(input);
  for(const up of [true,false]) {
    const b=button("",()=>{
      if(up)input.stepUp();else input.stepDown();
      input.dispatchEvent(new Event("input",{bubbles:true}));
      input.dispatchEvent(new Event("change",{bubbles:true}));
    });
    b.type="button";
    b.setAttribute("aria-label",(up?"Увеличить · ":"Уменьшить · ")+input.getAttribute("aria-label"));
    box.append(b);
  }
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
  document.querySelector(".visual").classList.toggle("video",/^(youtube|vk):/.test(order?.yandex_track_id));
  document.querySelector(".visual").classList.toggle("ya",!!order && !order.widget && /^\d+$/.test(order.yandex_track_id));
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
  if(message && !message.startsWith("Громкость") && message!==$("mediaHint").textContent) log("Плеер · "+message);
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
  $("complete").hidden=$("cancel").hidden=!order?.id || !unresolved(order);
  $("song").disabled=!order;
  $("requester").disabled=!order?.twitch_login;
  $("currentLink").hidden=!order;
  $("currentLink").href=order?.url||"";
  $("currentLink").textContent=order?.url||"";
  $("requester").textContent=order?.twitch_login||"";
  cover(order);
  position(null,null,true);
}
$("toggle").onclick=()=>{
  if (!playing) return;
  log(paused?"Продолжение воспроизведения":"Пауза");
  control(paused?"play":"pause");
};
$("complete").onclick=()=>finish(playing?.id,false).catch(report);
$("cancel").onclick=()=>finish(playing?.id,true).catch(report);
seek.oninput=()=>{
  seek.style.setProperty("--progress",100*seek.value/seek.max+"%");
  $("time").textContent=clock(+seek.value)+" / "+clock(+seek.max);
};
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
        else helpPlayer("YouTube не отвечает. нажмите ▶ в MUSIKOMI или откройте ссылку трека.");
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
  frame.tabIndex=-1;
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
          helpPlayer("Если плеер не запустился, нажмите ▶ в MUSIKOMI или откройте ссылку трека.");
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
  $("song").textContent=order.title;
  $("source").textContent=order.origin||(order.background?"Плейлист":"Заказ");
  log("Плеер · "+$("source").textContent+" · "+order.title);
  $("artist").textContent=order.artists||new URL(order.url).hostname;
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
  $("source").textContent="";
  log("Плеер остановлен");
  overlay();
}
function queued() {return (profile.orders||[]).filter(o=>o.status==="queued" && !cancelling.has(o.id) && (!o.channel || (bot.running && o.channel===bot.id)));}
function ordersEdit(fn) {return update(null,fn);}
let releasePlayback;
function holdPlayback() {
  if(releasePlayback) return;
  const held=new Promise(resolve=>releasePlayback=resolve);
  navigator.locks.request("musikomi-playback",{mode:"shared"},()=>held).catch(report);
}
async function leaveCurrent() {
  if (!playing?.id) return;
  const id=playing.id;
  await ordersEdit((list,data)=>archive(list,data,id));
  log("Перенесено в историю · "+playing?.title);
  releasePlayback?.();releasePlayback=null;
}
async function play(link,name,embed,origin="Заказ") {
  try {
    const order=identify(link);
    order.origin=origin;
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
      Object.assign(order,enriched);
      if (playing===order) cover(order);
      if (playing===order) {
        $("song").textContent=order.title;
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
const starting=new Set();
async function startOrder(id) {
  if(cancelling.has(id)||starting.has(id))return;
  starting.add(id);
  try {await loadOrder(id);} finally {starting.delete(id);}
}
async function loadOrder(id) {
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
  const before=playing?.id;
  let selected;
  await ordersEdit((list,data)=>{
    selected=list.find(o=>o.id===id);
    if(!selected) return;
    if(before && before!==id) archive(list,data,before);
    selected.status="playing";
  });
  if(selected) {
    if(before && before!==id) log("Перенесено в историю · "+playing?.title);
    holdPlayback();
    display(selected);
    if(tab===5) render();
  }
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
  const title=e.origin==="https://www.youtube.com" && m?.info?.videoData?.title;
  if(playing && typeof title==="string" && title.trim() && title!==playing.title) {
    playing.title=title.trim();
    $("song").textContent=playing.title;
    overlay();
    if(playing.id) {
      const current=playing;
      ordersEdit(list=>{
        const item=list.find(o=>o.id===current.id);
        if(item)item.title=current.title;
      }).catch(report);
    }
  }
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
  if(state?.blocked) helpPlayer("нажмите ▶ в MUSIKOMI или откройте ссылку трека.");
  if(state) position(state.at,state.duration,state.paused);
  if(state?.ended && playing?.widget) return;
  if(e.origin==="https://www.youtube.com" && m?.event==="onError") helpPlayer("YouTube не разрешил воспроизведение этого видео.");
  if(e.origin==="https://www.youtube.com" && m?.event==="onAutoplayBlocked") helpPlayer("нажмите ▶ в MUSIKOMI или откройте ссылку трека.");
  if(e.origin==="https://www.youtube.com" && ["initialDelivery","onReady","infoDelivery"].includes(m?.event)) {
    if(!frame.dataset.ready && (m.event!=="infoDelivery" || m.info?.duration>0)) {
      frame.dataset.ready=e.origin;
      for(const event of ["onStateChange","onError","onAutoplayBlocked"])
        frame.contentWindow.postMessage(JSON.stringify({event:"command",func:"addEventListener",args:[event]}),e.origin);
      control(frame.dataset.started?"volume":"play");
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
    $("link").value="";
    tab=5;
    await ordersEdit(list=>insert(list,order));
    log("В очередь вручную · "+order.title);
    await autoStart();
  } catch(e){report(e);}
};
$("add").onsubmit = event=>{event.preventDefault();play($("link").value.trim());};
async function autoStart() {
  if(autoplay && !playing?.id && queued().length) await next();
}
$("autoplay").onchange=()=>{
  autoplay=$("autoplay").checked;
  log("Автозапуск "+(autoplay?"включён":"выключен"));
  localStorage.setItem("musikomi.autoplay",String(autoplay));
  autoStart().catch(report);
};
const settings = [
  ["RewardEnabled","Принимать заказы за баллы",true],["CueVolume","Громкость сигнала",25,0,100],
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
let audioContext;
const cues={"Капля":[784,1175],"Колокольчик":[1047,1319,1568],"Мягкий аккорд":[392,494,587],"Без звука":[]};
function unlockAudio() {
  try {
    audioContext??=new AudioContext();
    if(audioContext.state==="suspended") audioContext.resume().catch(()=>{});
  } catch {}
}
for(const type of ["pointerdown","keydown"]) document.addEventListener(type,unlockAudio,{passive:true});
function sound(name=setting("Cue")||"Капля",volume=setting("CueVolume")) {
  if(!volume || !cues[name]?.length || !audioContext || audioContext.state!=="running") return;
  const ctx=audioContext;
  cues[name].forEach((frequency,i)=>{
    const at=ctx.currentTime+(name==="Мягкий аккорд"?0:i*.085);
    const tone=ctx.createOscillator(),gain=ctx.createGain();
    tone.frequency.value=frequency;
    gain.gain.setValueAtTime(0,at);
    gain.gain.linearRampToValueAtTime(volume*.0016,at+.012);
    gain.gain.exponentialRampToValueAtTime(.00001,at+.49);
    tone.connect(gain).connect(ctx.destination);
    tone.start(at);tone.stop(at+.5);
  });
}
function group(title,...nodes) {
  const box=element("section",undefined,"group");
  box.append(element("h3",title),...nodes);
  content.append(box);
  return box;
}
function showSettings() {
  const fields={};
  const cards=[
    ["Плеер и оформление","LiquidGlass","WheelVolume","Volume"],
    ["Сигнал заказа","CueVolume"],
    ["Награда Twitch","RewardEnabled","reward_title","reward_cost"],
    ["YouTube","source_youtube","youtube_min_views","youtube_max_minutes"],
    ["Яндекс Музыка","source_yandex"],
    ["VK Видео","source_vk","vk_max_minutes"],
    ["Виджет OBS",...settings.slice(settings.findIndex(([k])=>k==="TrackSeconds")).map(([k])=>k)]
  ];
  for (const [key,label,initial,min,max] of settings) {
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
      log("Настройки · "+label+" · "+(typeof next==="boolean"?(next?"вкл.":"выкл."):next));
    };
    fields[key]=row(label,"",input);
    input.name=key;
    const logo={source_yandex:"Yander_logo.svg",source_youtube:"YouTube_logo.svg",source_vk:"VK_logo.svg"}[key];
    if(logo) {
      const img=element("img");
      img.alt="";img.src="assets/"+logo;img.width=24;img.height=22;
      content.lastElementChild.firstElementChild.prepend(img);
    }
    if(input.type==="checkbox") input.setAttribute("role","switch");
  }
  for(const [title,...keys] of cards) {
    const box=group(title,...keys.map(k=>fields[k]));
    if(keys.includes("RewardEnabled")) {
      box.append(button("Применить награду",async()=>{
        if(!bot.session) return notify("Параметры применятся при запуске бота Twitch");
        try {await bot.configure();state();await bot.recover();notify("Награда Twitch обновлена");}
        catch(e){report(e);}
      }),element("p","При запуске бота настройки применяются автоматически.","sub"));
    }
    if(keys.includes("CueVolume")) {
      const choices=element("select");
      choices.setAttribute("aria-label","Сигнал заказа");
      for(const name of Object.keys(cues)) choices.append(element("option",name));
      choices.value=setting("Cue")||"Капля";
      const listen=()=>sound(choices.value,+fields.CueVolume.querySelector("input").value);
      choices.onchange=()=>{listen();save(set=>set("settings","Cue",choices.value));};
      const controls=element("div",undefined,"cueControls");
      controls.append(choices,button("Прослушать",listen));
      box.append(controls);
    }
    if(keys.includes("TrackSeconds")) {
      box.classList.add("widgetSettings");
      const preview=element("iframe");
      preview.title="Предпросмотр виджета";
      const draw=()=>{
        const style={};
        for(const key of keys) {
          const field=fields[key].querySelector("input");
          style[key]=field.type==="checkbox"?field.checked:field.type==="number"?(field.valueAsNumber||setting(key)):field.value;
        }
        preview.contentWindow?.postMessage({track:{title:"Название трека",artist:"Исполнитель",user:"Зритель",cover:"assets/app-icon.svg"},style},location.origin);
      };
      preview.onload=draw;
      preview.src="widget.html?preview";
      box.addEventListener("input",draw);
      box.prepend(preview);
      box.append(button("Подключить к OBS",$("obsLink").onclick));
    }
  }
}
let donationBusy=false, releaseLock, runningTask=false;
const journal=[];
function notify(text) {
  $("notice").textContent=text;
  $("notice").hidden=false;
  clearTimeout(notify.timeout);
  notify.timeout=setTimeout(()=>$("notice").hidden=true,9000);
  log(text);
}
function log(text) {
  journal.unshift([new Date().toLocaleTimeString("ru"),text]);
  if (journal.length>500) journal.pop();
  if (tab===7) render();
}
function setting(key) {
  if (key==="donationMinimum") return Number(localStorage.daMin||50);
  return profile?.data.settings[key]?.value ?? settings.find(([name])=>name===key)?.[2];
}
let lastState;
function state() {
  $("account").textContent=bot.loginName?"Twitch · "+bot.loginName:"Twitch";
  $("auth").textContent=bot.id?"Выйти":"Войти в Twitch";
  $("auth").disabled=bot.running;
  $("run").disabled=!bot.id || runningTask;
  $("run").classList.toggle("stopping",bot.running);
  $("run").replaceChildren(icon(bot.running?"HgiStop":"HgiPlay"),bot.running?"Остановить":"Запустить");
  $("botState").textContent=!bot.running?"Бот остановлен":!bot.session?"Подключение…":bot.reward?"Чат и заказы активны":"Чат подключён";
  const summary=$("account").textContent+" · "+$("botState").textContent;
  if(summary!==lastState){lastState=summary;log(summary);}
  $("botState").dataset.on=String(!!bot.session);
  if(profile && (tab===6 || tab===5)) render();
  if(bot.session && profile && !playing?.id) autoStart().catch(report);
  if (!bot.running && !runningTask) {releaseLock?.();releaseLock=null;}
}
const bot=new Twitch({state,setting,error:report,order:receiveOrder,
  cancelLast,
  outstanding:(channel,reward)=>[...profile.orders,...records("history").map(([,o])=>o)]
    .filter(o=>unresolved(o) && o.channel===channel && o.reward===reward),
  reconcile:async(order,status)=>{
    await recordStatus(order.id,status);
    notify("Статус заказа обновлён из Twitch · "+order.title);
  },
  answer:(text,user)=>{
  if (!text.trim().toLowerCase().startsWith("!м.")) return "";
  return command(text,user,queued().filter(o=>!o.channel||o.channel===bot.id),playing?.id && (!playing.channel || playing.channel===bot.id)?playing:null,
    [...records("history").map(([,v])=>v),...(profile.orders||[])].filter(o=>!o.channel||o.channel===bot.id));
}});
const obs=new Overlay();
let demoTimer,demo=false;
const widgetKey="musikomi.widget.secret";
function remoteStatus(message) {
  if($("relayStatus").textContent!==message)log("OBS · "+message);
  $("relayStatus").textContent=message;
}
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
const cancelling=new Set();
async function cancelLast(userId) {
  const order=profile.orders.slice().reverse().filter(o=>o.channel===bot.id && o.reward && o.twitch_user_id===userId &&
    o.status==="queued" && unresolved(o)).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date))[0];
  if(!order) return "У вас нет ожидающих заказов за баллы.";
  if(busy.has(order.id)||starting.has(order.id))return "Заказ уже обрабатывается.";
  busy.add(order.id);
  cancelling.add(order.id);
  try {
    const result=await bot.finish(order,true);
    const cancelled=result.status==="CANCELED";
    await ordersEdit((list,data)=>{
      settle(list,data,order.id,cancelled?"cancelled":"completed");
      if(cancelled)archive(list,data,order.id);
    });
    log("!м.отмена · "+order.twitch_login+" · "+order.title+" · "+result.status);
    return cancelled?"Заказ «"+order.title+"» отменён. Баллы возвращены.":"Заказ «"+order.title+"» уже выполнен в Twitch.";
  } catch(e) {
    report(e);
    return "Не удалось подтвердить отмену. Проверьте заказ в Twitch.";
  } finally {busy.delete(order.id);cancelling.delete(order.id);}
}
async function recordStatus(id,status) {
  const resolution=status==="FULFILLED"?"completed":"cancelled";
  const o=profile.orders.find(o=>o.id===id)||profile.data.history[id]?.value;
  await ordersEdit((list,data)=>settle(list,data,id,resolution));
  log(statusName(resolution)+" · "+o?.title+" · "+o?.twitch_login);
}
async function finish(id,cancel) {
  const order=profile.orders.find(o=>o.id===id)||profile.data.history[id]?.value;
  if(!unresolved(order)||busy.has(id)) return;
  busy.add(id);
  try {
    const result=order.reward?await bot.finish(order,cancel):{status:cancel?"CANCELED":"FULFILLED"};
    await recordStatus(id,result.status);
    if(result.changed && cancel && bot.running) await bot.send("@"+order.twitch_login+", заказ отменён. Баллы возвращены.").catch(report);
    if(order.reward && !result.changed) notify("Twitch уже обработал заказ · "+statusName(result.status==="FULFILLED"?"completed":"cancelled"));
  } finally {busy.delete(id);}
}
async function receiveOrder(event,donation=false) {
  const id=event.id;
  if (profile.data.history[id] || profile.orders?.some(o=>o.id===id)) return;
  const order={id,channel:donation?null:bot.id,twitch_user_id:event.user_id,twitch_login:event.user_login,
    points:donation?0:event.reward.cost,reward:donation?null:event.reward.id,donation:donation||null,
    date:event.redeemed_at||new Date().toISOString(),status:"queued"};
  log((donation?"DonationAlerts":"Twitch")+" · проверка заказа · "+order.twitch_login);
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
    log("Отклонён заказ · "+order.twitch_login+" · "+reason);
    if (donation) {notify("DonationAlerts · "+reason);return;}
    if(!(await bot.finish(order,true)).changed) return;
    await bot.send("@"+order.twitch_login+", "+reason+". Баллы возвращены.").catch(report);
    return;
  }
  if (order.reward) await bot.guard();
  let added=false;
  await ordersEdit((list,data)=>{if (!data.history[id]) added=insert(list,order);});
  if (!added) return;
  try {sound();} catch {}
  notify("Заказ от "+order.twitch_login+" · "+order.title);
  await autoStart();
  if (order.reward) await bot.send("@"+order.twitch_login+", трек добавлен: "+order.title);
}
function statusName(status) {
  return ({completed:"Выполнен",cancelled:"Отменён"})[status]||"Не погашен";
}
const historyOrders=()=>records("history").map(([,o])=>o);
const allOrders=()=>[...historyOrders(),...profile.orders];
function infoButton(o,user=false) {
  const b=button(user?o.twitch_login:o.title,()=>details(o,user));
  b.className="textButton";
  return b;
}
$("song").onclick=()=>details(playing);
$("requester").onclick=()=>details(playing,true);
function details(o,user=false) {
  if(!o) return;
  const dialog=$("info");
  const field=user?"twitch_user_id":"yandex_track_id";
  const label=user?o.twitch_login:o.title;
  const matches=allOrders().filter(x=>x[field] && x[field]===o[field]);
  const close=button("×",()=>dialog.close());
  close.className="close";
  close.setAttribute("aria-label","Закрыть");
  dialog.replaceChildren(close,element("small",user?"ЗАКАЗЧИК":"ТРЕК"),element("h2",label));
  if(!user) {
    const link=element("a",o.url);
    link.href=o.url;link.target="_blank";link.rel="noopener noreferrer";
    dialog.append(element("p",o.artists||""),link);
    if(!o.disk && !o.widget) {
      const pin=button("Закрепить в плейлистах",()=>{
        const {frame,...source}=media(o.url);
        const Link=o.url,Name=o.title;
        if(profile.data.albums[Link]?.value && !confirm("Обновить закреплённый трек?"))return;
        save(set=>set("albums",Link,{Link,Name,Tracks:[{Name,Path:"",Artist:o.artists,...source,EmbedUrl:o.embed||source.EmbedUrl}]}));
        dialog.close();notify("Трек добавлен в плейлисты");
      });
      const tools=element("div",undefined,"actions");
      tools.append(pin);
      dialog.append(tools);
    }
    if(o.twitch_login) dialog.append(element("p","Заказчик"),infoButton(o,true));
  }
  dialog.append(element("p","Заказов · "+matches.length+"   Баллов · "+points(matches)));
  for(const item of matches.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5)) {
    const line=element("p",new Date(item.date).toLocaleDateString("ru")+" · "+statusName(item.resolution||item.status)+" · ","sub");
    line.append(infoButton(item,!user));
    dialog.append(line);
  }
  if(o[field] && o[field]!=="manual") dialog.append(button(user?"Заблокировать зрителя":"Заблокировать трек",()=>{
    dialog.close();ban(user?"user":"track",o[field],label);
  }));
  if(!dialog.open) dialog.showModal();
}
function points(items) {
  return items.reduce((sum,o)=>sum+(o.status==="cancelled"||o.resolution==="cancelled"?0:Number(o.points)||0),0);
}
function orderRow(o,badge,...actions) {
  const item=row("","",...actions);
  const title=item.firstChild;
  const sub=element("div",undefined,"sub");
  sub.append(infoButton(o,true)," · "+[badge,o.donation||o.points+" баллов",statusName(o.resolution||o.status)].filter(Boolean).join(" · "));
  title.replaceChildren(infoButton(o),sub);
  if(unresolved(o)) for(const cancel of [false,true]) {
    const b=button(cancel?"Отменить":"Выполнить",()=>finish(o.id,cancel).catch(report));
    b.disabled=settlingAll && tab===1;
    item.append(b);
  }
  return item;
}
function draggable(item,id) {
  item.dataset.waiting=id;
  item.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0 || e.target.closest("button:not(.textButton)")) return;
    let active=false, target, suppress=false;
    const start=e.clientY;
    const timer=setTimeout(()=>{
      item.setPointerCapture(e.pointerId);
      item.classList.add("dragging");
      active=true;
    },260);
    item.onpointermove=event=>{
      if(!active) {
        if(Math.abs(event.clientY-start)>8) clearTimeout(timer);
        return;
      }
      const y=event.clientY;
      if(y<55||y>innerHeight-55) window.scrollBy(0,y<55?-16:16);
      item.style.transform="translateY("+(y-start)+"px)";
      target?.classList.remove("target");
      target=Array.from(content.querySelectorAll("[data-waiting]")).find(el=>{
        const r=el.getBoundingClientRect();
        return el!==item && y>=r.top-4 && y<=r.bottom+4;
      });
      target?.classList.add("target");
    };
    item.onpointercancel=item.onpointerup=event=>{
      clearTimeout(timer);
      item.onpointermove=item.onpointercancel=item.onpointerup=null;
      item.style.transform="";
      item.classList.remove("dragging");
      target?.classList.remove("target");
      if(!active || event.type==="pointercancel") return;
      suppress=true;
      const block=e=>{if(suppress)e.stopImmediatePropagation();};
      item.addEventListener("click",block,true);
      setTimeout(()=>item.removeEventListener("click",block,true),300);
      if(target) ordersEdit(list=>reorder(list,id,target.dataset.waiting)).catch(report);
    };
  };
}
function showQueue() {
  const orders=profile.orders;
  if (!orders.length) content.append(element("p","Очередь пуста. Добавьте ссылку или запустите бота Twitch.","empty"));
  let n=0;
  for(const o of orders) {
    const active=o.id===playing?.id;
    const badge=active?"В плеере":o.channel && (!bot.running || o.channel!==bot.id)?"Подключите канал заказа":"№ "+(++n);
    const item=orderRow(o,badge,...(active?[]:[button("▶",()=>startOrder(o.id).catch(report))]));
    if(o.status==="queued") {
      draggable(item,o.id);
      for(const delta of [-1,1]) {
        const move=button(delta<0?"↑":"↓",()=>ordersEdit(list=>{
          const waiting=list.filter(x=>x.status==="queued");
          reorder(list,o.id,waiting[waiting.findIndex(x=>x.id===o.id)+delta]?.id);
        }).catch(report));
        move.title=delta<0?"Выше":"Ниже";
        item.append(move);
      }
    }
  }
}
let settlingAll=false;
async function finishHistory(cancel) {
  const pending=historyOrders().filter(unresolved);
  if(settlingAll||!pending.length||!confirm((cancel?"Отменить":"Выполнить")+" непогашенные заказы в истории ("+pending.length+")? Статусы наград будут проверены в Twitch.")) return;
  settlingAll=true;
  render();
  let errors=0;
  try {
    for(const order of pending) {
      try {await finish(order.id,cancel);}
      catch(e){errors++;report(e);}
    }
  } finally {settlingAll=false;render();}
  notify(errors?"Не удалось обработать заказов · "+errors+". Подробности в журнале.":"Статусы заказов в истории обновлены");
}
let byTrack=false;
function statistics() {
  const switcher=element("div",undefined,"actions");
  for(const value of [false,true]) {
    const b=button(value?"Треки":"Зрители",()=>{byTrack=value;render();});
    b.classList.toggle("gold",byTrack===value);
    switcher.append(b);
  }
  content.append(switcher);
  const groups=new Map();
  for(const o of allOrders()) {
    const key=byTrack?o.yandex_track_id:o.twitch_user_id;
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(o);
  }
  if(!groups.size) content.append(element("p","Статистика появится после первого заказа.","empty"));
  const ranking=[...groups.values()].map(items=>({items,total:points(items)}));
  for(const {items,total} of ranking.sort((a,b)=>byTrack?b.items.length-a.items.length:b.total-a.total||b.items.length-a.items.length)) {
    const o=items[0];
    const line=row("","Заказов · "+items.length+"     Баллов · "+total);
    line.firstChild.prepend(infoButton(o,!byTrack));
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
  const twitchCard=group("Twitch",element("p",bot.loginName?"Подключён · "+bot.loginName:"Аккаунт не подключён"),
    button(bot.id?"Выйти":"Войти в Twitch",()=>{if(bot.running)return notify("Сначала остановите бота");$("auth").click();}),
    element("p","Команды чата · !м.трек · !м.очередь · !м.место · !м.рейтинг · !м.профиль · !м.отмена","sub"));
  twitchCard.append(twitchCard.querySelector("button"));
  const input=(placeholder,type="text")=>{
    const field=element("input");
    field.type=type;
    field.placeholder=placeholder;
    field.setAttribute("aria-label",placeholder);
    return field;
  };
  const obsCard=group("OBS Studio",element("p","Персональная ссылка для источника «Браузер». Размер 2100 × 300."),
    button("Настроить подключение",$("obsLink").onclick),button("Оформление",()=>{tab=4;render();content.querySelector(".widgetSettings").scrollIntoView();}));
  for(const box of [twitchCard,obsCard]) {
    const actions=element("div",undefined,"actions");
    actions.append(...box.querySelectorAll("button"));
    box.append(actions);
    box.classList.add("accountCard");
  }
  const donations=group("DonationAlerts");
  const id=input("Client ID");
  id.value=localStorage.daClient||"";
  const registration=element("a","Настройки приложения DonationAlerts");
  registration.href="https://www.donationalerts.com/application/clients";
  registration.target="_blank";registration.rel="noopener noreferrer";
  if(sessionStorage.daToken && sessionStorage.daAccount) {
    const minimum=input("Минимум ₽","number");
    minimum.min=1;minimum.value=setting("donationMinimum");
    donations.append(row("Минимум в рублях","Донаты в рублях с подходящей ссылкой идут перед обычными заказами.",minimum,
      button("Сохранить",()=>{if(minimum.value && minimum.reportValidity()){localStorage.daMin=minimum.value;notify("Минимальная сумма обновлена");}})));
    donations.append(row(sessionStorage.daName||"DonationAlerts","Получение новых донатов включено",button("Выйти",()=>{donationLogout();log("DonationAlerts отключён");render();})));
    return;
  }
  donations.append(registration);
  const redirect=row("Адрес возврата для DonationAlerts",callback(),button("Скопировать",()=>navigator.clipboard.writeText(callback()).then(()=>notify("Адрес скопирован")).catch(report)));
  donations.append(redirect);
  {
    row("Вход в DonationAlerts","Укажите адрес возврата в настройках своего приложения, затем введите Client ID. Пароль и Client Secret не нужны. При входе и получении донатов токен передаётся серверу MUSIKOMI, который не записывает его в базу.",id,
      button("Войти",async e=>{
        const target=e.currentTarget;
        target.disabled=true;
        try {await donationLogin(id.value.trim());await pollDonations();render();}
        catch(e){report(e);}
        finally {target.disabled=false;}
      }));
  }
  donations.append(content.lastElementChild);
}

async function ban(kind,id,label) {
  const targets=queued().filter(o=>(kind==="user"?o.twitch_user_id:o.yandex_track_id)===id);
  if (!confirm("Заблокировать «"+label+"»?"+(targets.length?" Отменить ожидающие заказы ("+targets.length+") и вернуть баллы Twitch?":""))) return;
  try {
    await update(set=>set("bans",kind+":"+id,label));
    log("Блокировка · "+label);
    for (const o of targets) if (queued().some(q=>q.id===o.id)) {
      await finish(o.id,true);
      await ordersEdit((list,data)=>{
        if(list.some(x=>x.id===o.id && x.status==="queued" && !unresolved(x))) archive(list,data,o.id);
      });
    }
  } catch(e) {report(Error("Проверьте бан-лист и оставшиеся заказы. "+e.message));}
}
function render() {
  document.body.classList.toggle("glass",profile.data.settings.LiquidGlass?.value===true);
  const nav = document.querySelector("nav");
  $("add").hidden=tab!==5;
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
    else content.append(button("Сохранить журнал",()=>{
      const link=element("a");
      link.download="MUSIKOMI-"+new Date().toISOString().slice(0,10)+".txt";
      link.href=URL.createObjectURL(new Blob(["\uFEFF",journal.map(r=>r.join(" ")).join("\r\n")],{type:"text/plain;charset=utf-8"}));
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }));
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
    linkInput.placeholder="Ссылка на трек, плейлист или видео";
    linkInput.setAttribute("aria-label",linkInput.placeholder);
    const add=button("Добавить",async()=>{
      add.disabled=true;
      try {
        const url=linkInput.value.trim();
        let track,album;
        try {track=identify(url);} catch {}
        if(track) {
          await enrich(track).catch(()=>{});
          const {frame,...source}=media(track.url);
          const Name=track.title;
          album={Name,Link:track.url,Tracks:[{Name,Path:"",Artist:track.artists,...source,EmbedUrl:track.embed||source.EmbedUrl}]};
        } else album=await playlist(url);
        if (profile.data.albums[album.Link]?.value && !confirm("Обновить список треков?")) return;
        await update(set=>set("albums",album.Link,album));
        notify(album.widget?"Плейлист добавлен для воспроизведения в виджете Яндекса":"Добавлено треков · "+album.Tracks.length);
      } catch(e) {report(e.name==="TypeError"?Error("Проверьте ссылку и доступ по ней."):e);}
      finally {add.disabled=false;}
    });
    row("Добавить по ссылке","Трек или плейлист Яндекс Музыки, видео VK или YouTube",linkInput,add);
    for (const [link,album] of records("albums")) {
      if(album.widget) {
        const embedded=row("","Встроенный плейлист",button("Включить",()=>{
          suspended?.frame.remove();suspended=null;
          background={link,name:album.Name,widget:album.widget};
          if(!playing?.id) playBackground();
          else notify("Плейлист начнётся после заказов");
        }),button("Открепить",()=>{if(confirm("Открепить плейлист?")) save(set=>set("albums",link,null));}));
        const title=button(album.Name,embedded.querySelector("button").onclick);
        title.className="textButton";
        embedded.firstChild.prepend(title);
        continue;
      }
      const open = button(album.Name,()=>{
        content.replaceChildren(button("← Плейлисты",render),element("h2",album.Name));
        for (const track of album.Tracks) {
          const url = track.VideoUrl || track.MusicUrl;
          row(track.Name,track.Artist || "",...(url?[button("Открыть",()=>play(url,track.Name,track.EmbedUrl,"Плейлист"))]:isDisk(link)?[button("Открыть",async()=>{await leaveCurrent();suspended?.frame.remove();suspended=null;background=null;display({origin:"Плейлист",disk:track.Path,url:link,title:track.Name,artists:"Яндекс Диск"});})]:[element("span","Только лаунчер")]));
        }
      });
      open.className="textButton";
      const albumRow=row("","Треков · "+album.Tracks.length,button("По кругу",async()=>{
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
      albumRow.firstChild.prepend(open);
    }
  }
  if (tab===1 || tab===2) {
    const history = records("history").sort((a,b)=>b[1].date.localeCompare(a[1].date));
    if (tab===1 && history.length) {
      const actions=element("div",undefined,"actions");
      for(const cancel of [false,true]) {
        const b=button(cancel?"Отменить все":"Выполнить все",()=>finishHistory(cancel));
        b.disabled=settlingAll||!history.some(([,o])=>unresolved(o));
        actions.append(b);
      }
      actions.append(button("Очистить историю",()=>{
        if(confirm("Удалить все закрытые заказы? Непогашенные останутся в истории."))
          save(set=>history.forEach(([key,o])=>{if(!unresolved(o))set("history",key,null);}));
      }));
      content.append(actions);
      let offset=0;
      const more = button("Показать ещё",page);
      function page() {
        more.remove();
        for (const [,order] of history.slice(offset,offset+50)) {
          orderRow(order,new Date(order.date).toLocaleString("ru"),button("Открыть",()=>play(order.url,order.title,order.embed,"История")));
        }
        offset+=50;
        if (offset<history.length) content.append(more);
      }
      page();
    } else if (tab===2) statistics();
  }
  if(tab===3) {
    for(const [kind,name] of [["user","Пользователи"],["track","Треки"]]) {
      const entries=records("bans").filter(([k])=>k.startsWith(kind+":"));
      content.append(element("h3",name+" · "+entries.length));
      if(!entries.length)content.append(element("p","Список пуст","empty"));
      for(const [key,label] of entries) row(label,"",button("Разблокировать",()=>{
        save(set=>set("bans",key,null));log("Снята блокировка · "+label);
      }));
    }
  }
  const hints = ["Добавьте трек, видео или публичный плейлист.",
    "Здесь появятся сыгранные заказы.","Статистика появится после первого заказа.","Заблокированных треков и зрителей пока нет."];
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
  if(playing?.id) {
    const active=local.orders.find(o=>o.id===playing.id);
    $("complete").hidden=$("cancel").hidden=!unresolved(active);
  }
  slider.value=setting("Volume");
  slider.oninput();
  overlay();
  if (!content.contains(document.activeElement) || !document.activeElement.matches("input,select")) render();
  document.body.classList.toggle("glass",local.data.settings.LiquidGlass?.value===true);
}
try {
  autoplay=localStorage.getItem("musikomi.autoplay")!=="false";
  log("MUSIKOMI Web запущен");
  $("autoplay").checked=autoplay;
  update = await openLibrary(refresh);
  if(profile.orders.some(o=>o.status==="playing")) {
    await navigator.locks.request("musikomi-playback",{ifAvailable:true},async lock=>{
      if(lock) await ordersEdit(list=>{for(const o of list) if(o.status==="playing") o.status="queued";});
    });
  }
  state();
  if (bot.tokens) bot.validate().catch(report);
  pollDonations();
  setInterval(pollDonations,12000);
  
  setInterval(()=>{obs.publish();},5000);

} catch(error) { report(error); }
