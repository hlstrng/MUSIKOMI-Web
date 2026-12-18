// Restrict playback integration to frames embedded by MUSIKOMI.
(() => {
  const origin="https://hlstrng.github.io";
  if (parent===window || location.ancestorOrigins[0]!==origin) return;
  const watched=new WeakSet();
  let active,volume=1,enabled=false;
  const report=event=>parent.postMessage({kind:"musikomi-media",event,time:active?.currentTime,duration:active?.duration,paused:active?.paused},origin);
  const original=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(...args) {
    active=this;
    if (!watched.has(this)) {
      watched.add(this);
      for(const type of ["pause","timeupdate"]) this.addEventListener(type,()=>{if(active===this && enabled) report(type);});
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
    if (active && e.data.action==="seek" && Number.isFinite(e.data.seconds)) active.currentTime=e.data.seconds;
    if (e.data.action==="pause") active?.pause();
    if (e.data.action==="play") {
      if (active) active.play().catch(()=>report("blocked"));
      else if (location.hostname==="music.yandex.ru")
        document.querySelector('button[class*="_iframe-play_"]')?.click();
    }
  });
})();
