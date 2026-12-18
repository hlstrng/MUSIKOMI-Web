import {relay} from "./relay.js";
const card=document.querySelector("main"), image=document.querySelector("img");
const label=document.querySelector("#title"), sub=document.querySelector("#caption");
let last="",start,model,timeout;
function display() {
  const {track,style:s}=model;
  card.hidden=!track;
  if (!track) return;
  const phase=Math.floor((Date.now()-start)/1000)%(s.TrackSeconds+s.RequesterSeconds+s.LogoSeconds);
  const title=phase<s.TrackSeconds, logo=phase>=s.TrackSeconds+s.RequesterSeconds;
  label.textContent=title?track.title:logo?"MUSIKOMI":track.user;
  sub.textContent=title?track.artist:logo?"":"Заказчик";
  if (logo) {
    const accent=document.createElement("span");
    accent.textContent="KOMI";
    accent.style.color=s.LogoAccent;
    label.replaceChildren("MUSI",accent);
  }
  label.style.color=logo?s.LogoText:s.WidgetText;
  sub.style.color=s.WidgetSecondaryText;
  card.style.background=s.ShowBackground?s.WidgetBackground:"transparent";
  card.style.borderColor=s.ShowBorder?s.WidgetBorder:"transparent";
  card.style.setProperty("--glow",s.ShowBorder?s.WidgetBorder:"transparent");
  image.hidden=logo||!s.ShowCovers||!track.cover||!(location.search==="?preview"&&track.cover==="assets/app-icon.svg")&&!/^https:\/\/(?:i\.ytimg\.com|avatars\.(?:mds\.)?yandex\.(?:net|ru))\//.test(track.cover);
  if (!image.hidden && image.src!==track.cover) image.src=track.cover;
}
function receive(data) {
  if (!data?.style) return;
  const key=JSON.stringify(data.track);
  if (last!==key) {last=key;start=Date.now();}
  model=data;
  clearTimeout(timeout);
  timeout=setTimeout(()=>{model=null;card.hidden=true;},16000);
  display();
}
if(location.search==="?preview" && parent!==window) {
  document.body.style.background="#16171d";
  window.addEventListener("message",e=>{
    if(e.origin!==location.origin || e.source!==parent) return;
    receive(e.data);
    clearTimeout(timeout);
  });
} else if (location.hash) {
  relay(location.hash.slice(1),{receive});
} else if(parent===window) {
  card.hidden=true;
}
setInterval(()=>{if(model) display();},500);
