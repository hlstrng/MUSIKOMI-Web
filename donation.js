const params=new URLSearchParams(location.hash.slice(1)||location.search.slice(1));
history.replaceState(null,"",location.pathname);
const state=params.get("state");
if (/^[0-9a-f-]{36}$/.test(state||"")) {
  const channel=new BroadcastChannel("musikomi-da-"+state);
  channel.onmessage=({data})=>{
    if(data!=="received") return;
    channel.close();
    document.getElementById("result").textContent="Вернитесь в плеер. Это окно можно закрыть.";
    window.close();
  };
  channel.postMessage({state,token:params.get("access_token")});
}
