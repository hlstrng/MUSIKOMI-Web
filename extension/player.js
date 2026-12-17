// Restrict playback integration to frames embedded by MUSIKOMI.
(() => {
  const origin="https://hlstrng.github.io";
  if (parent===window || location.ancestorOrigins[0]!==origin) return;
  let active,volume=1,enabled=false;
  const report=event=>parent.postMessage({kind:"musikomi-media",event},origin);
  const original=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(...args) {
    if (active!==this) {
      active=this;
      this.addEventListener("ended",()=>{if (active===this && enabled) report("end");});
      this.addEventListener("playing",()=>{if(active===this && enabled) report("playing");});
    }
    if (enabled) this.volume=volume;
    return original.apply(this,args);
  };
  window.addEventListener("message",e=>{
    if (e.source!==parent || e.origin!==origin || e.data?.kind!=="musikomi-control") return;
    enabled=true;
    volume=Math.min(1,Math.max(0,Number(e.data.volume)||0));
    if (active) active.volume=volume;
    if (e.data.action==="pause") active?.pause();
    if (e.data.action==="play") {
      if (active) active.play().catch(()=>report("blocked"));
      else if (location.hostname==="music.yandex.ru")
        document.querySelector('button[class*="_iframe-play_"]')?.click();
    }
  });
})();