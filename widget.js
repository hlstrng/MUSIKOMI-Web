import {relay} from "./relay.js";
const panels = ["track", "requester", "brand"].map(id => document.getElementById(id));
const phaseDurations = [10_000, 5_000, 3_000];
const covers = [...document.querySelectorAll(".cover")];
const preview = new URLSearchParams(location.search).has("preview");
const widget = document.querySelector(".widget");
const shell = document.querySelector(".widget-shell");
const fill = document.querySelector(".widget-fill");
const widgetContent = document.querySelector(".widget-content");
const revealDuration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 760;
const animations = [
  shell.animate([
    { offset: 0, opacity: 0, transform: "scale(.004, .028)" },
    { offset: .1, opacity: 1, transform: "scale(.004, .028)", easing: "ease-in-out" },
    { offset: .36, opacity: 1, transform: "scale(.004, 1)", easing: "ease-in-out" },
    { offset: .73, opacity: 1, transform: "scale(1, 1)" },
    { offset: 1, opacity: 1, transform: "scale(1, 1)" }
  ], { duration: revealDuration, fill: "both" }),
  fill.animate([
    { offset: 0, opacity: 0 },
    { offset: .39, opacity: 0 },
    { offset: .73, opacity: 1 },
    { offset: 1, opacity: 1 }
  ], { duration: revealDuration, fill: "both" }),
  widgetContent.animate([
    { offset: 0, opacity: 0 },
    { offset: .73, opacity: 0 },
    { offset: 1, opacity: 1 }
  ], { duration: revealDuration, fill: "both" })
];
for (const animation of animations) {
  animation.pause();
  animation.currentTime = 0;
}
let hideTimer;
let wantsVisible = false;
let currentOrder = null;
let phase = 2;
let phaseStarted = performance.now();
let coverKey;
let coverRequest = 0;


animations[0].onfinish = () => {
  widget.classList.toggle("is-open", wantsVisible && animations[0].playbackRate > 0);
};

function setVisible(visible, showIdleLogo = false) {
  if (visible === wantsVisible) return;
  wantsVisible = visible;
  clearTimeout(hideTimer);
  if (visible) animateVisibility(1);
  else if (showIdleLogo) hideTimer = setTimeout(() => animateVisibility(-1), 350);
  else animateVisibility(-1);
}

function animateVisibility(direction) {
  widget.classList.remove("is-open");
  for (const animation of animations) {
    if (direction === -1 && animation.currentTime === 0) continue;
    animation.updatePlaybackRate(direction);
    animation.play();
  }
}

function showPhase(index, glitch = false) {
  phase = index;
  phaseStarted = performance.now();
  panels.forEach((panel, panelIndex) => {
    const active = panelIndex === index;
    panel.classList.toggle("phase-glitch", active && glitch);
    panel.hidden = !active;
  });
}

async function updateCovers(trackCover, albumCover) {
  const key = JSON.stringify([trackCover, albumCover]);
  if (key === coverKey) return;
  coverKey = key;
  const request = ++coverRequest;
  covers.forEach(cover => { cover.hidden = true; });

  for (const url of new Set([trackCover, albumCover].filter(Boolean))) {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      continue;
    }
    if (request !== coverRequest) return;
    covers.forEach(cover => {
      cover.src = image.src;
      cover.hidden = false;
    });
    return;
  }
}

function render(order) {
  if (order && !order.is_playing) {
    setVisible(false);
    return;
  }
  const resumed = order !== null && !wantsVisible;
  setVisible(order !== null, order === null);
  const orderId = order?.order_id ?? null;
  const title = document.getElementById("title");
  const name = order?.title ?? "";
  if (title.textContent !== name) title.textContent = name;
  const artists = (order?.artists ?? "").trim();
  const artistLine = document.getElementById("artists");
  if (artistLine.textContent !== artists) artistLine.textContent = artists;
  if (artistLine.hidden !== !artists) artistLine.hidden = !artists;
  document.getElementById("track").classList.toggle("single-title", !artists);
  const login = document.getElementById("login");
  const requester = order?.twitch_display_name || order?.twitch_login || "";
  if (login.textContent !== requester) login.textContent = requester;
  if (orderId !== currentOrder || resumed) {
    currentOrder = orderId;
    showPhase(order ? 0 : 2);
  }
  void updateCovers(order?.cover_url, order?.album_cover_url);
}


function appearance(colors) {
    for (const [field, variable] of [
      ["WidgetBackground", "--widget-background"], ["WidgetText", "--widget-text"],
      ["WidgetSecondaryText", "--widget-secondary-text"], ["WidgetBorder", "--widget-border"],
      ["LogoAccent", "--widget-logo-accent"], ["LogoText", "--widget-logo-text"]
    ]) {
      if (/^#[0-9A-Fa-f]{6}$/.test(colors[field])) widget.style.setProperty(variable, colors[field]);
    }
    widget.classList.toggle("no-border", colors.ShowBorder === false);
    widget.classList.toggle("no-background", colors.ShowBackground === false);
    widget.classList.toggle("no-covers", colors.ShowCovers === false);
    for (const [index, field] of ["TrackSeconds", "RequesterSeconds", "LogoSeconds"].entries()) {
      if (Number.isSafeInteger(colors[field]) && colors[field] >= 1)
        phaseDurations[index] = colors[field] * 1000;
    }

}
setInterval(() => {
  if (wantsVisible && currentOrder !== null && performance.now() - phaseStarted >= phaseDurations[phase]) {
    showPhase((phase + 1) % panels.length, true);
  }
}, 100);


let timeout;
function receive(data) {
  if(!data?.style)return;
  appearance(data.style);
  const t=data.track;
  const cover=preview?"81e78.png":/^https:\/\/(?:i\.ytimg\.com|avatars\.(?:mds\.)?yandex\.(?:net|ru))\//.test(t?.cover)?t.cover:null;
  render(t?{order_id:JSON.stringify([t.title,t.artist,t.user]),is_playing:true,
    title:t.title,artists:t.artist,twitch_login:preview?"Имя заказчика":t.user,cover_url:cover}:null);
  clearTimeout(timeout);
  if(!preview)timeout=setTimeout(()=>render(null),16000);
}
if(preview && parent!==window) {
  document.body.style.background="#16171d";
  window.addEventListener("message",e=>{
    if(e.origin===location.origin && e.source===parent)receive(e.data);
  });
} else if(location.hash)relay(location.hash.slice(1),{receive});
