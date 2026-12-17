import {openLibrary} from "./sync.js";

const $ = id => document.getElementById(id);
const content = $("content");
const tabs = ["Плейлисты","История","Статистика","Бан-лист","Настройки"];
let tab = 0, profile, update, current;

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
  const message = error.name === "NotFoundError" ? "Выберите папку MUSIKOMI Sync с файлом desktop.json" : error.message;
  $("state").textContent = message;
  $("info").textContent = message;
}
function save(edit) {
  update(edit).catch(report);
}
function records(group) {
  return Object.entries(profile.data[group]).filter(([,r])=>r.value!==null)
    .map(([k,r])=>[k,r.value]);
}
function media(link) {
  const u = new URL(link);
  const host = u.hostname.replace(/^(www|m)\./,"");
  const path = u.pathname;
  if (["youtube.com","youtu.be","music.youtube.com"].includes(host)) {
    const id = host==="youtu.be" ? path.slice(1) : u.searchParams.get("v") || path.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
    if (id && /^[\w-]{11}$/.test(id)) return {VideoId:"youtube:"+id,
      VideoUrl:"https://www.youtube.com/watch?v="+id, EmbedUrl:"https://www.youtube.com/embed/"+id};
  }
  const track = path.match(/^(?:\/album\/(\d+))?\/track\/(\d+)\/?$/);
  if (host==="music.yandex.ru" && track) {
    return {MusicUrl:"https://music.yandex.ru"+path, frame:"https://music.yandex.ru/iframe/#track/"+track[2]+(track[1]?"/"+track[1]:"")};
  }
  const vk = path.match(/^\/(?:video|clip)(-?\d+)_(\d+)/);
  if (["vk.com","vkvideo.ru","vk.ru"].includes(host) && vk) {
    return {VideoId:"vk:"+vk[1]+"_"+vk[2],VideoUrl:"https://vkvideo.ru/video"+vk[1]+"_"+vk[2],
      EmbedUrl:"https://vkvideo.ru/video_ext.php?oid="+vk[1]+"&id="+vk[2]};
  }
  throw Error("Нужна ссылка на отдельный трек или видео");
}
function play(link,name,embed) {
  try {
    const track = media(link);
    const frame = element("iframe");
    frame.title = name || "Плеер";
    frame.allow = "autoplay; encrypted-media; fullscreen";
    frame.src = track.frame || track.EmbedUrl;
    if (track.VideoId?.startsWith("vk:") && /^https:\/\/(vk\.com|vkvideo\.ru)\/video_ext\.php\?/.test(embed))
      frame.src = embed;
    $("player").replaceChildren(frame);
    $("pinbar").hidden = false;
    $("link").value = track.MusicUrl || track.VideoUrl;
    $("title").value = name || track.VideoId || "Яндекс Музыка";
    delete track.frame;
    current = track;
  } catch { alert("Проверьте ссылку. Поддерживаются отдельные треки Яндекс Музыки и видео YouTube или VK."); }
}
$("add").onsubmit = event=>{event.preventDefault();play($("link").value.trim());};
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
  ["Volume","Громкость Desktop",100,0,100],["reward_title","Название награды","Заказать трек"],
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
  }
}
function ban(kind,id,label) {
  if (confirm("Добавить в бан-лист для будущих заказов? "+label))
    save(set=>set("bans",kind+":"+id,label));
}
function render() {
  document.body.classList.toggle("glass",profile.data.settings.LiquidGlass?.value===true);
  const nav = document.querySelector("nav");
  nav.replaceChildren(...tabs.map((label,i)=>{
    const item = button(label,()=>{tab=i;render();});
    item.setAttribute("aria-current",String(i===tab));
    return item;
  }));
  content.replaceChildren(element("h2",tabs[tab]));
  if (tab===4) return showSettings();
  if (tab===0) {
    for (const [link,album] of records("albums")) {
      const open = button("Треки",()=>{
        content.replaceChildren(button("← Плейлисты",render),element("h2",album.Name));
        for (const track of album.Tracks) {
          const url = track.VideoUrl || track.MusicUrl;
          row(track.Name,track.Artist || "",...(url?[button("Открыть",()=>play(url,track.Name,track.EmbedUrl))]:[element("span","Только Desktop")]));
        }
      });
      row(album.Name,"Треков · "+album.Tracks.length,open,button("Открепить",()=>{
        if (confirm("Открепить «"+album.Name+"» в обеих версиях?")) save(set=>set("albums",link,null));
      }));
    }
  }
  if (tab===1 || tab===2) {
    const history = records("history").sort((a,b)=>b[1].date.localeCompare(a[1].date));
    if (tab===1 && history.length) {
      content.append(button("Очистить историю",()=>{
        if (confirm("Удалить показанную историю, включая все страницы, в Web и при следующем запуске Desktop?"))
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
  const hints = ["Откройте трек по ссылке и нажмите «Закрепить» или подключите папку Desktop.",
    "Здесь появятся завершённые заказы из Desktop.","Статистика появится после переноса истории.","Заблокированных треков и зрителей пока нет."];
  if (content.children.length===1) content.append(element("p",hints[tab],"empty"));
}
function refresh(local) {
  profile = local;
  $("connect").textContent = local.dir?"Синхронизация":"Подключить папку";
  $("state").textContent = local.dir ? (local.pending?"Запись в папку…":"Сохранено · "+new Date(local.updated).toLocaleTimeString("ru")) : "Локально в браузере";
  $("info").textContent = local.dir ? local.dir.name+" · "+new Date(local.updated).toLocaleString("ru") :
    "Без папки изменения сохраняются в браузере.";
  $("now").disabled = $("off").disabled = !local.dir;
  if (!content.contains(document.activeElement) || document.activeElement.tagName !== "INPUT") render();
  document.body.classList.toggle("glass",local.data.settings.LiquidGlass?.value===true);
}
$("connect").onclick = $("help").onclick = ()=>$("sync").showModal();
document.querySelector(".close").onclick = ()=>$("sync").close();
async function connect(select) {
  try {
    const dir = select ? await window.showDirectoryPicker({mode:"readwrite"}) : profile.dir;
    await update(null,dir,true);
    $("sync").close();
  } catch(error) { report(error); }
}
$("pick").onclick = ()=>connect(true);
$("now").onclick = ()=>connect(false);
$("off").onclick = ()=>update(null,null).catch(report);
if (!window.showDirectoryPicker) {
  $("pick").disabled=true;
  $("pick").textContent="Для выбора папки откройте сайт в Chrome или Edge на ПК";
}
try {
  update = await openLibrary(refresh);
  if (profile.dir) await update();
} catch(error) { report(error); }
