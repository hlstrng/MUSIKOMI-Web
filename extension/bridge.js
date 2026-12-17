window.addEventListener("message",async event=>{
  if (event.source!==window || event.origin!==location.origin || event.data?.kind!=="musikomi-request") return;
  const {request,id}=event.data;
  try {
    const response=await chrome.runtime.sendMessage(request);
    window.postMessage({kind:"musikomi-response",id,response},location.origin);
  } catch { window.postMessage({kind:"musikomi-response",id,response:{error:"Перезагрузите страницу после обновления расширения"}},location.origin); }
});