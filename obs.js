const channel = new BroadcastChannel("musikomi-overlay");
const bytes = new TextEncoder();
async function hash(text) {
  const digest = await crypto.subtle.digest("SHA-256",bytes.encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

export class Overlay {
  constructor(log) {
    this.log=log;
    channel.onmessage=()=>this.publish();
  }
  show(track,style) {
    this.data={track:track && {title:track.title,artist:track.artists,user:track.twitch_login,
      cover:track.cover_url},style};
    this.publish();
  }
  publish() {
    if (!this.data) return;
    channel.postMessage(this.data);
    if(this.data.track || this.hadTrack) this.remote?.send(this.data);
    this.hadTrack=!!this.data.track;
    if (this.ready && this.ws?.readyState===1) {
      this.ws.send(JSON.stringify({op:6,d:{requestType:"CallVendorRequest",requestId:crypto.randomUUID(),
        requestData:{vendorName:"obs-browser",requestType:"emit_event",
        requestData:{event_name:"musikomiTrack",event_data:this.data}}}}));
    }
  }
  connect(password) {
    this.disconnect();
    const ws=this.ws=new WebSocket("ws://127.0.0.1:4455");
    ws.onmessage=async({data})=>{
      if (this.ws!==ws) return;
      const {op,d}=JSON.parse(data);
      if (op===0) {
        const a=d.authentication;
        const authentication=a?await hash(await hash(password+a.salt)+a.challenge):undefined;
        password="";
        if (ws.readyState===1) ws.send(JSON.stringify({op:1,d:{rpcVersion:1,authentication,eventSubscriptions:0}}));
      } else if (op===2) {
        this.ready=true;
        this.log("OBS подключён");
        this.publish();
        this.timer=setInterval(()=>this.publish(),5000);
      } else if (op===7 && !d.requestStatus.result) {
        this.log("OBS отклонил запрос. Проверьте модуль obs-browser.");
        this.disconnect();
      }
    };
    ws.onclose=()=>{
      if (ws===this.ws) {
        this.disconnect();
        this.log("OBS отключён. Проверьте пароль и порт 4455.");
      }
    };
  }
  disconnect() {
    clearInterval(this.timer);
    this.ready=false;
    this.ws?.close();
    this.ws=null;
  }
}
