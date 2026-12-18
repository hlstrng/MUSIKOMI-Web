// Public identifier of the MUSIKOMI Twitch application.
const client = "znq358h2kutxnzd0sjcawnynveaxub";
const scopes = "channel:manage:redemptions channel:read:redemptions user:write:chat user:read:chat";
const auth = "https://id.twitch.tv/oauth2/";
const rewards = "channel_points/custom_rewards";
const redemptions = rewards+"/redemptions";
const points = "channel.channel_points_custom_reward_redemption.add";
const chat = "channel.chat.message";
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function request(url,options={}) {
  const response = await fetch(url,{...options,signal:AbortSignal.timeout(15000)});
  const data = response.status===204 ? {} : await response.json();
  if (!response.ok) throw Object.assign(Error(data.message || data.error || "Twitch "+response.status),{status:response.status});
  return data;
}

function oauth(endpoint,params) {
  return request(auth+endpoint,{method:"POST",body:new URLSearchParams({client_id:client,...params})});
}

const chatPrefix="-MUSIKOMI- ";
const messageLimit=495;
function ratingLine(label,entries) {
  if(!entries.length)return label+"пока нет заказов";
  const names=entries.map(([name])=>name.replace(/\s+/g," ").trim());
  const format=values=>label+values.map((name,i)=>(i+1)+" - "+name+" ("+entries[i][1]+")").join(", ");
  const budget=messageLimit-chatPrefix.length;
  const line=format(names);
  if(line.length<=budget)return line;
  const width=Math.floor((budget-format(names.map(()=>"")).length)/names.length);
  return format(names.map(name=>name.length<=width?name:name.slice(0,width-1).replace(/[\uD800-\uDBFF]$/,"")+"…"));
}

export function command(text,user,queue,current,orders) {
  const cmd=text.trim().toLowerCase();
  if (cmd==="!м.трек") return current ? "«"+current.title+"»"+(current.artists?" — "+current.artists:"")+
    ". Заказчик: "+current.twitch_login : "Сейчас в плеере нет трека";
  if (cmd==="!м.очередь") return "Сейчас в очереди "+queue.length+" треков";
  if (cmd==="!м.место") {
    const positions=queue.flatMap((o,i)=>o.twitch_user_id===user?[i+1]:[]);
    return positions.length ? "Место в очереди: "+positions.join(", ") : "У вас нет треков в очереди";
  }
  if (!["!м.рейтинг","!м.профиль"].includes(cmd)) return "";
  const personal=cmd==="!м.профиль";
  const list=orders.filter(o=>!personal || o.twitch_user_id===user);
  const tracks=new Map(), people=new Map();
  let total=0, completed=0;
  for (const o of list) {
    const person=people.get(o.twitch_user_id) || {name:o.twitch_login,count:0,points:0};
    if (!personal && o.status!=="completed") continue;
    person.count++;
    if (o.status==="completed") completed++;
    if (o.status!=="cancelled") {person.points+=o.points;total+=o.points;}
    if (personal || o.status==="completed") people.set(o.twitch_user_id,person);
    tracks.set(o.title,(tracks.get(o.title)||0)+1);
  }
  const top=[...tracks].sort((a,b)=>b[1]-a[1]).slice(0,3);
  if(personal) {
    const titles=top.map(([name,n])=>name+" ("+n+")");
    return "Ваш профиль: всего заказов — "+list.length+", выполнено — "+completed+", баллов — "+total+
      ". Топ треков: "+(titles.join(", ")||"пока нет заказов");
  }
  const users=[...people.values()].sort((a,b)=>b.points-a.points||b.count-a.count).slice(0,3);
  return [
    ratingLine("Пользователи: ",users.map(p=>[p.name,p.count+" заказов, "+p.points+" баллов"])),
    ratingLine("Треки: ",top.map(([name,n])=>[name,n+" заказов"]))
  ];
}

export class Twitch {
  constructor(callbacks) {
    this.ui=callbacks;
    this.generation=0;
    this.messages=new Set();
    this.receipts=new Set();
    this.events=Promise.resolve();
    this.tokens=JSON.parse(sessionStorage.getItem("musikomi.twitch")||"null");
  }
  setTokens(value) {
    this.tokens=value;
    if (value) sessionStorage.setItem("musikomi.twitch",JSON.stringify(value));
    else sessionStorage.removeItem("musikomi.twitch");
  }
  async login(show) {
    const info=await oauth("device",{scopes});
    show(info.user_code,info.verification_uri);
    const until=Date.now()+info.expires_in*1000;
    let interval=info.interval*1000;
    while (Date.now()<until) {
      await wait(interval);
      try {
        this.setTokens(await oauth("token",{scopes,device_code:info.device_code,grant_type:"urn:ietf:params:oauth:grant-type:device_code"}));
        return await this.validate();
      } catch(error) {
        if (error.message.includes("slow_down")) interval+=5000;
        else if (!error.message.includes("authorization_pending")) throw error;
      }
    }
    throw Error("Код истёк. Повторите вход.");
  }
  async refresh() {
    if (!this.renew) this.renew=oauth("token",{grant_type:"refresh_token",refresh_token:this.tokens.refresh_token})
      .then(t=>this.setTokens(t)).finally(()=>this.renew=null);
    return this.renew;
  }
  async validate(retry=true) {
    if (!this.tokens) throw Error("Подключите Twitch");
    try {
      const me=await request(auth+"validate",{headers:{Authorization:"OAuth "+this.tokens.access_token}});
      if (me.client_id!==client || !scopes.split(" ").every(s=>me.scopes.includes(s))) throw Error("Переподключите Twitch с правами чата и наград");
      this.id=me.user_id;
      this.loginName=me.login;
      this.ui.state();
    } catch(e) {
      if (retry && e.status===401 && this.tokens.refresh_token) {await this.refresh();return this.validate(false);}
      throw e;
    }
  }
  async api(path,params={},method="GET",body,retry=true) {
    if (!this.tokens) throw Error("Подключите Twitch");
    const headers={"Client-Id":client,Authorization:"Bearer "+this.tokens.access_token};
    if (body) headers["Content-Type"]="application/json";
    try {
      const url="https://api.twitch.tv/helix/"+path+"?"+new URLSearchParams(params);
      return await request(url,{headers,method,body:JSON.stringify(body),keepalive:method==="PATCH"});
    } catch(e) {
      if (e.status!==401 || !retry || !this.tokens?.refresh_token) throw e;
      await this.refresh();
      return this.api(path,params,method,body,false);
    }
  }
  async pages(path,query) {
    const rows=[];
    let after;
    do {
      const page=await this.api(path,after?{...query,after}:query);
      rows.push(...page.data);
      after=page.pagination?.cursor;
    } while (after);
    return rows;
  }
  async owner() {
    const rows=await this.pages("eventsub/subscriptions",{type:points});
    const live=rows.filter(s=>s.status==="enabled" && s.transport.session_id && s.condition.broadcaster_user_id===this.id);
    live.sort((a,b)=>a.created_at===b.created_at ? (a.transport.session_id<b.transport.session_id?-1:1) :
      a.created_at<b.created_at?-1:1);
    return live[0]?.transport.session_id || null;
  }
  async guard() {
    const session=this.session;
    if (!this.running || !session || await this.owner()!==session || session!==this.session || !this.running)
      throw Error("Бот уже работает в другом окне или подписка Twitch потеряна");
  }
  async configure() {
    await this.guard();
    const params={broadcaster_id:this.id};
    const title=this.ui.setting("reward_title").trim();
    const cost=Number(this.ui.setting("reward_cost"));
    if (!title || title.length>45 || !Number.isInteger(cost) || cost<1 || cost>1e9) throw Error("Проверьте название и цену награды");
    const data=(await this.api(rewards,{...params,only_manageable_rewards:true})).data;
    const key="musikomi.reward."+this.id;
    const old=data.find(r=>r.id===localStorage.getItem(key)) || data.find(r=>r.title===title);
    if(this.ui.setting("RewardEnabled")===false) {
      await this.guard();
      if(old && old.id===localStorage.getItem(key)) await this.api(rewards,{...params,id:old.id},"PATCH",{is_enabled:false});
      this.reward=null;
      return;
    }
    const payload={title,cost,is_enabled:true,is_user_input_required:true,should_redemptions_skip_request_queue:false,
      prompt:"Отправьте ссылку на один трек Яндекс Музыки, YouTube или VK Видео. Отмена последнего ожидающего заказа: !м.отмена."};
    await this.guard();
    const result=await this.api(rewards,old?{...params,id:old.id}:params,old?"PATCH":"POST",payload);
    if (!this.running) return;
    this.reward=result.data[0].id;
    localStorage.setItem(key,this.reward);
  }
  async send(text,parent) {
    await this.guard();
    const response=await this.api("chat/messages",{},"POST",{broadcaster_id:this.id,sender_id:this.id,
      message:(chatPrefix+text).slice(0,messageLimit),reply_parent_message_id:parent});
    if (response.data[0]?.is_sent===false) throw Error(response.data[0].drop_reason?.message||"Twitch отклонил сообщение");
  }
  async finish(order,cancel) {
    const guard=async()=>{
      if (!this.id || order.channel!==this.id) throw Error("Подключите канал, который принял заказ");
      if(this.running) await this.guard();
      else if(await this.owner()) throw Error("Заказы обрабатывает другой экземпляр бота");
    };
    await guard();
    const query={broadcaster_id:this.id,reward_id:order.reward,id:order.id};
    const read=async()=>{
      const result=await this.api(redemptions,query);
      const status=result.data.find(o=>o.id===order.id)?.status;
      if(!["UNFULFILLED","FULFILLED","CANCELED"].includes(status)) throw Error("Twitch не подтвердил статус заказа");
      return status;
    };
    const previous=await read();
    if(previous!=="UNFULFILLED") return {status:previous,changed:false};
    await guard();
    const status=cancel?"CANCELED":"FULFILLED";
    try {
      const result=await this.api(redemptions,query,"PATCH",{status});
      if(result?.data?.find(o=>o.id===order.id)?.status!==status) throw Error("Проверьте результат в Twitch");
      return {status,changed:true};
    } catch (e) {
      const actual=await read();
      if(actual==="UNFULFILLED") throw e;
      return {status:actual,changed:false};
    }
  }
  async receive(type,event,session) {
    if (session!==this.session || !this.running || !session) return;
    if (type===chat) {
      if (this.messages.has(event.message_id) || event.chatter_user_id===this.id && event.message.text.startsWith("-MUSIKOMI-")) return;
      const cancel=event.message.text.trim().toLowerCase()==="!м.отмена";
      const reply=cancel||this.ui.answer(event.message.text,event.chatter_user_id);
      if (!reply) return;
      this.messages.add(event.message_id);
      if (this.messages.size>2048) this.messages.delete(this.messages.values().next().value);
      if(cancel) {
        await this.guard();
        const result=await this.ui.cancelLast(event.chatter_user_id);
        await this.send(result,event.message_id);
      } else {
        for(const message of Array.isArray(reply)?reply:[reply]) {
          if(session!==this.session)break;
          await this.send(message,event.message_id);
        }
      }
    } else if (type===points && event.reward.id===this.reward) {
      if (!event.id || this.receipts.has(event.id)) return;
      this.receipts.add(event.id);
      try {
        await this.guard();
        if (session!==this.session) throw Error("Сеанс сменился");
        await this.ui.order(event);
      } catch(error) {
        this.receipts.delete(event.id);
        throw error;
      }
      if (this.receipts.size>2048) this.receipts.delete(this.receipts.values().next().value);
    }
  }
  enqueue(type,event,session) {
    this.events=this.events.then(()=>this.receive(type,event,session)).catch(this.ui.error);
  }
  async recover() {
    if (!this.reward) return;
    const session=this.session;
    const pending=await this.pages(redemptions,{broadcaster_id:this.id,reward_id:this.reward,status:"UNFULFILLED",sort:"OLDEST",first:50});
    await this.guard();
    if (session!==this.session) return;
    if (this.ui.outstanding) {
      const ids=new Set(pending.map(o=>o.id));
      for (const order of this.ui.outstanding(this.id,this.reward)) {
        if (ids.has(order.id)) continue;
        const result=await this.api(redemptions,{broadcaster_id:this.id,reward_id:this.reward,id:order.id});
        const found=result.data.find(o=>o.id===order.id);
        if (session!==this.session || !this.running) return;
        if (["CANCELED","FULFILLED"].includes(found?.status))
          await this.ui.reconcile(order,found.status);
      }
    }
    for (const event of pending) this.enqueue(points,event,session);
  }
  async start() {
    if (this.running) return;
    await this.validate();
    if (await this.owner()) throw Error("Бот уже запущен. Сначала остановите его в лаунчере или другой вкладке.");
    this.running=true;
    this.ui.state();
    try {this.connect(++this.generation);} catch (e) {this.running=false;this.ui.state();throw e;}
  }
  connect(generation,redirect=null,previous=null) {
    if (!this.running || generation!==this.generation) return;
    const socket=new WebSocket(redirect||"wss://eventsub.wss.twitch.tv/ws");
    if (!previous) this.socket=socket;
    let migrating=!!previous;
    let timer=setTimeout(()=>socket.close(),18000);
    socket.onclose=()=>{
      clearTimeout(timer);
      if (generation!==this.generation) return;
      if (migrating && this.socket===previous) previous.close();
      if (socket!==this.socket) return;
      this.session=null;
      this.reward=null;
      this.ui.state();
      if (this.running) setTimeout(()=>this.connect(generation),5000);
    };
    socket.onmessage=async({data})=>{
      if (generation!==this.generation || (socket!==this.socket && (!migrating || previous!==this.socket))) return socket.close();
      clearTimeout(timer);
      timer=setTimeout(()=>socket.close(),35000);
      const {metadata,payload}=JSON.parse(data);
      try {
        switch(metadata.message_type) {
          case "session_welcome": {
            const id=payload.session.id;
            if (migrating) {
              migrating=false;
              this.socket=socket;
              this.session=id;
              previous.close();
              await this.guard();
              await this.recover();
              break;
            }
            const condition={broadcaster_user_id:this.id};
            const subscribe=(type,filter)=>this.api("eventsub/subscriptions",{},"POST",
              {type,version:"1",condition:filter,transport:{method:"websocket",session_id:id}});
            await subscribe(points,condition);
            if (generation!==this.generation || socket!==this.socket) return;
            this.session=id;
            await this.guard();
            await subscribe(chat,{...condition,user_id:this.id});
            if (generation!==this.generation) return;
            this.ui.state();
            try { await this.configure();await this.recover(); }
            catch(e) { this.ui.error(Error("Чат подключён. Проверьте награду: "+e.message)); }
            this.ui.state();
            break;
          }
          case "notification":this.enqueue(payload.subscription.type,payload.event,payload.subscription.transport?.session_id||this.session);break;
          case "session_reconnect": {
            const next=new URL(payload.session.reconnect_url);
            if (next.protocol!=="wss:" || next.hostname!=="eventsub.wss.twitch.tv") socket.close();
            else this.connect(generation,next.href,socket);
            break;
          }
          case "revocation":throw Error("Twitch отозвал доступ. Подключите аккаунт заново.");
        }
      } catch(e) {
        if (generation!==this.generation || socket!==this.socket) return;
        this.ui.error(e);
        if (!this.session && (e.status===409 || e.status>=500 || e.name==="TypeError")) {
          socket.close();
          return;
        }
        await this.stop().catch(this.ui.error);
      }
    };
  }
  async stop() {
    this.running=false;
    this.generation++;
    try {
      if (this.reward && this.session && await this.owner()===this.session)
        await this.api(rewards,{broadcaster_id:this.id,id:this.reward},"PATCH",{is_enabled:false});
    } finally {
      this.socket?.close();
      this.session=null;
      this.reward=null;
      this.ui.state();
    }
  }
}
