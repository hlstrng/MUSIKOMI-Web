// MQTT 3.1.1 over WSS, clean sessions, QoS 0. No retained messages.
// The URL fragment is the AES key. Only its SHA-256 digest is used for routing.
const utf8=new TextEncoder(), text=new TextDecoder();
const hex=bytes=>Array.from(bytes,n=>n.toString(16).padStart(2,"0")).join("");
export const newSecret=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
function field(s) {
  const b=utf8.encode(s);
  return [b.length>>8,b.length&255,...b];
}
export function packet(type,bytes) {
  const head=[type];
  let n=bytes.length;
  do {head.push((n&127)|(n>127?128:0));n>>>=7;} while(n);
  return new Uint8Array([...head,...bytes]);
}
export async function cipher(secret) {
  if (!/^[0-9a-f]{64}$/.test(secret)) throw Error("Ссылка виджета повреждена");
  const raw=new Uint8Array(secret.match(/../g).map(s=>parseInt(s,16)));
  const topic="musikomi/v1/"+hex(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)));
  const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]);
  return {topic,async seal(data) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const content=utf8.encode(JSON.stringify({at:Date.now(),data}));
    const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,content);
    return new Uint8Array([...iv,...new Uint8Array(encrypted)]);
  },async open(bytes) {
    const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},key,bytes.slice(12));
    return JSON.parse(text.decode(plain));
  }};
}
export function relay(secret,{receive,status=()=>{},ready=()=>{}}) {
  let socket,stopped=false,ping,retry,deadline,session,online=false,last=0;
  function connect() {
    if(stopped) return;
    const ws=socket=new WebSocket("wss://broker.emqx.io:8084/mqtt","mqtt");
    ws.binaryType="arraybuffer";
    let tail=new Uint8Array();
    const watchdog=()=>{clearTimeout(deadline);deadline=setTimeout(()=>ws.close(),45000);};
    deadline=setTimeout(()=>ws.close(),12000);
    ws.onopen=()=>ws.send(packet(16,[...field("MQTT"),4,2,0,60,...field(newSecret().slice(0,22))]));
    ws.onmessage=({data})=>{
      if(stopped || ws!==socket) return;
      if(data.byteLength+tail.length>65536) return ws.close();
      tail=new Uint8Array([...tail,...new Uint8Array(data)]);
      while (tail.length>1) {
        let n=0,i=1,m=1,b;
        do {
          if(i>=tail.length) return;
          if(i>4) return ws.close();
          b=tail[i++]; n+=(b&127)*m;m*=128;
        } while(b&128);
        if(tail.length<n+i) return;
        const type=tail[0],body=tail.slice(i,n+i);
        tail=tail.slice(n+i);
        watchdog();
        if(type===32) {
          if(body[1]!==0) return ws.close();
          online=true;
          if(receive) ws.send(packet(130,[0,1,...field(session.topic),0]));
          ping=setInterval(()=>{if(ws.readyState===1) ws.send(packet(192,[]));},18000);
          status("Соединение с сервером установлено");
          ready();
        } else if(type===144 && body[2]===128) ws.close();
        else if(type===48 && receive && body.length>30) {
          const end=2+body[0]*256+body[1];
          if(text.decode(body.slice(2,end))!==session.topic) continue;
          session.open(body.slice(end)).then(({at,data})=>{
            if(!stopped && at>last && Math.abs(Date.now()-at)<30000) {last=at;receive(data);}
          }).catch(()=>{});
        }
      }
    };
    ws.onclose=()=>{
      online=false;
      clearTimeout(deadline);clearInterval(ping);
      if(!stopped) {
        status("Нет связи с сервером виджета. Повторное подключение…");
        retry=setTimeout(connect,5000);
      }
    };
  }
  cipher(secret).then(c=>{session=c;connect();}).catch(e=>status(e.message));
  return {
    async send(model) {
      if(!online || stopped || socket.readyState!==1) return;
      const bytes=await session.seal(model);
      if(!stopped && socket.readyState===1 && bytes.length<24000)
        socket.send(packet(48,[...field(session.topic),...bytes]));
    },
    close(){stopped=true;clearTimeout(retry);clearInterval(ping);clearTimeout(deadline);socket?.close();}
  };
}
