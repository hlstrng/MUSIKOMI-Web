import test from "node:test";
import assert from "node:assert/strict";
import {command,Twitch} from "../twitch.js";
import {identify,insert,checkOrder} from "../orders.js";
import {empty,localProfile,archive,settle,unresolved,reorder} from "../library.js";
globalThis.sessionStorage={getItem:()=>null};
const chat="channel.chat.message", points="channel.channel_points_custom_reward_redemption.add";
const msg={message_id:"message",message:{text:"!м.трек"},chatter_user_id:"viewer"};
const redemption={id:"one",reward:{id:"reward"}};
function client(session,rows,log) {
  const b=new Twitch({state(){},answer:(t,u)=>command(t,u,[],null,[]),order:()=>log.push(session+" order")});
  Object.assign(b,{id:"42",running:true,session,reward:"reward"});
  b.api=async(path,q)=>{
    if (path==="eventsub/subscriptions") {
      assert.equal(q.type,points);
      return q.after?{data:rows.slice(1)}:{data:rows.slice(0,1),pagination:{cursor:"next"}};
    }
    log.push(session+" "+path);
    return {data:[{is_sent:true}]};
  };
  return b;
}
const row=(session_id,created_at)=>({transport:{session_id},created_at,status:"enabled",condition:{broadcaster_user_id:"42"}});
for (const [first,second,winner] of [["01","02","web"],["02","01","desktop"],["01","01","desktop"]]) {
  test("Единственный ответ и заказ "+first+"/"+second,async()=>{
    const rows=[{...row("old","00"),status:"disabled"},row("web",first),row("desktop",second),{...row("other","00"),condition:{broadcaster_user_id:"99"}}];
    const log=[];
    for (const id of ["web","desktop"]) {
      const b=client(id,rows,log);
      await Promise.allSettled([1,2].flatMap(()=>[b.receive(chat,msg,id),b.receive(points,redemption,id)]));
      await b.receive(chat,msg,"stale");
      if (id!==winner) await b.stop();
    }
    assert.deepEqual(log.sort(),[winner+" chat/messages",winner+" order"]);
  });
}
test("Потеря подписки и сбой API блокируют действия",async()=>{
  const log=[], b=client("web",[],log);
  await assert.rejects(b.receive(chat,msg,"web"));
  b.api=async()=>{throw Error("offline")};
  await assert.rejects(b.receive(points,redemption,"web"));
  assert.deepEqual(log,[]);
});
test("Пять команд, бан, лимиты и приоритет",()=>{
  const order={...identify("https://youtu.be/abcdefghijk"),twitch_user_id:"5",twitch_login:"test",id:"a",duration:301,views:5000,points:5,status:"completed"};
  for(const name of ["трек","очередь","рейтинг","профиль","место"]) assert.ok(command("!М."+name,"5",[order],order,[order]));
  assert.equal(command("!м.тест","5",[],null,[]),"");
  assert.throws(()=>identify("https://youtube.com.example.org/watch?v=abcdefghijk"));
  const setting=k=>({source_youtube:"1",youtube_min_views:1000,youtube_max_minutes:5})[k];
  assert.ok(checkOrder(order,setting,()=>false));
  order.duration=300;
  assert.ok(checkOrder(order,setting,()=>true));
  assert.equal(checkOrder(order,setting,()=>false),"");
  order.status="queued";
  const list=[];
  assert.ok(insert(list,order));
  assert.equal(insert(list,order),false);
  insert(list,{id:"b",donation:true});
  assert.equal(list[0].id,"b");
});
test("Удаление связи с папкой сохраняет локальную очередь и историю",()=>{
  const data=empty(), orders=[{id:"pending"}];
  data.history.x={time:1,value:{id:"x"}};
  assert.deepEqual(localProfile({dir:{},id:"desktop",pending:true,data,orders}),{data,orders});
});
import {cipher,newSecret,packet} from "../relay.js";
test("Виджет расшифровывает данные только по персональной ссылке",async()=>{
  const key=newSecret();
  const writer=await cipher(key),reader=await cipher(key),other=await cipher(newSecret());
  assert.equal(writer.topic,reader.topic);
  assert.ok(!writer.topic.includes(key));
  const model={track:{title:"Тест виджета",user:"Зритель"},style:{WidgetBorder:"#FFB72F"}};
  const bytes=await writer.seal(model);
  assert.deepEqual((await reader.open(bytes)).data,model);
  await assert.rejects(other.open(bytes));
  bytes[18]^=1;
  await assert.rejects(reader.open(bytes));
  assert.deepEqual([...packet(48,new Uint8Array(128)).slice(0,3)],[48,128,1]);
});

import {sourceURL,sendFrame,readFrame,vkURL} from "../players.js";
import {service} from "../services.js";
import {media,seconds,playlist,enrich} from "../orders.js";
test("Яндекс Музыка — загрузка, пауза, продолжение и окончание",()=>{
  const track=media("https://music.yandex.ru/album/419460/track/71263");
  const origin="https://hlstrng.github.io";
  const url=sourceURL(track,{},origin);
  assert.equal(url.searchParams.get("parentOrigin"),origin);
  assert.equal(url.hash,"#track/71263/419460");
  const sent=[];
  const frame={src:url.href,dataset:{},contentWindow:{postMessage:(data,target)=>sent.push([data.type,target])}};
  sendFrame(frame,"play",70);
  assert.equal(sent.length,0);
  assert.equal(readFrame(frame,"https://wrong.invalid",{source:"YANDEX_MUSIC",type:"READY"}),undefined);
  frame.dataset.ready=url.origin;
  const state=status=>readFrame(frame,url.origin,{source:"YANDEX_MUSIC",type:"STATE",payload:{status}});
  assert.equal(state("ENDED"),undefined);
  sendFrame(frame,"play",70);
  assert.equal(state("PLAYING").paused,false);
  sendFrame(frame,"pause",70);
  sendFrame(frame,"play",70);
  assert.equal(state("ENDED").ended,true);
  assert.deepEqual(sent.map(x=>x[0]),["PLAY_SOURCE","PAUSE","RESUME"]);
  assert.ok(sent.every(x=>x[1]===url.origin));
});
test("VK — проверка источника и кода ролика, управление и событие конца",()=>{
  const url=vkURL("https://vk.com/video_ext.php?oid=-50&id=12&hash=abc&__ref=x","vk:-50_12",true);
  assert.ok(!url.searchParams.has("__ref"));
  assert.equal(url.searchParams.get("js_api"),"1");
  assert.throws(()=>vkURL(url,"vk:-50_13",false));
  assert.throws(()=>vkURL("https://example.org/video_ext.php?oid=-50&id=12","vk:-50_12",true));
  const sent=[],frame={src:url.href,dataset:{ready:url.origin},contentWindow:{postMessage:m=>sent.push(m)}};
  sendFrame(frame,"seek",42,15);
  assert.deepEqual(sent,[{method:"set_volume",volume:0.42},{method:"seek",time:15}]);
  assert.ok(readFrame(frame,url.origin,{event:"ended"}).ended);
});
test("Каталог недоступен — сохраняется плейлист в виджете",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json({fallback:"embed"}));
  const album=await playlist("https://music.yandex.ru/users/test/playlists/1036");
  assert.equal(album.widget,"playlist/test/1036");
  assert.equal(seconds("PT1H2M3S"),3723);
});
test("Запрос DonationAlerts передаёт токен только в теле POST",async t=>{
  const sample="test-placeholder";
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url.pathname,"/api/donations");
    assert.ok(!url.href.includes(sample));
    assert.equal(options.body.get("token"),sample);
    assert.equal(options.method,"POST");
    assert.equal(options.redirect,"error");
    return Response.json({rows:[]});
  });
  assert.deepEqual(await service("donations",1,sample),{rows:[]});
  await assert.rejects(service("https://example.org/",1,sample));
});
test("VK — получение длительности через сервер",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json({duration:1186,title:"Лекция"}));
  const order=identify("https://vkvideo.ru/video-29960786_456239043");
  await enrich(order,true);
  assert.equal(order.duration,1186);
});

test("Решение по награде не меняет очередь, пропуск сохраняет непогашенный заказ",()=>{
  const data=empty();
  const list=[{id:"a",status:"playing"},{id:"b",status:"queued"}];
  settle(list,data,"b","cancelled");
  assert.equal(list[1].status,"queued");
  assert.equal(unresolved(list[1]),false);
  archive(list,data,"a");
  archive(list,data,"b");
  assert.equal(list.length,0);
  assert.equal(data.history.a.value.status,"pending");
  assert.equal(data.history.b.value.status,"cancelled");
  settle(list,data,"a","completed");
  assert.equal(data.history.a.value.status,"completed");
  const old=localProfile({orders:[{id:"old",status:"played"}]});
  assert.equal(old.orders.length,0);
  assert.equal(old.data.history.old.value.status,"pending");
});

test("Донаты идут первыми в порядке прихода, перетаскивание не затрагивает воспроизведение",()=>{
  const list=[{id:"a",status:"playing"},{id:"b",status:"queued"}];
  for(const id of ["c","d"]) insert(list,{id,status:"queued",donation:"100 RUB"});
  assert.deepEqual(list.map(o=>o.id),["a","c","d","b"]);
  reorder(list,"b","c");
  assert.deepEqual(list.map(o=>o.id),["a","b","c","d"]);
});

test("Twitch проверяется до PATCH, включая внешнее решение и конфликт",async()=>{
  for(const before of ["CANCELED","FULFILLED","UNFULFILLED","UNKNOWN","RACE"]) {
    const bot=new Twitch({});
    bot.id="channel";bot.owner=async()=>null;
    const calls=[];
    bot.api=async(path,q,method="GET",body)=>{
      assert.equal(q.reward_id,"r");
      calls.push(method);
      if(before==="RACE" && method==="PATCH") throw Error("Conflict");
      const status=before==="RACE"?(calls.length===1?"UNFULFILLED":"FULFILLED"):body?.status||before;
      return {data:[{id:q.id,status}]};
    };
    const result=bot.finish({channel:"channel",reward:"r",id:"id"},true);
    if(before==="UNKNOWN") await assert.rejects(result);
    else assert.equal((await result).status,["FULFILLED","RACE"].includes(before)?"FULFILLED":"CANCELED");
    assert.deepEqual(calls,before==="RACE"?["GET","PATCH","GET"]:before==="UNFULFILLED"?["GET","PATCH"]:["GET"]);
  }
});

test("Повторная доставка !м.отмена не отменяет второй заказ",async()=>{
  const owners=[],answers=[];
  const bot=new Twitch({cancelLast:async id=>{owners.push(id);return "Заказ отменён";}});
  Object.assign(bot,{running:true,id:"42",session:"active",owner:async()=>"active",send:async text=>answers.push(text)});
  for(const id of ["first","first","second"]) {
    await bot.receive(chat,{message_id:id,chatter_user_id:"viewer",message:{text:" !М.Отмена "}},"active");
  }
  assert.deepEqual(owners,["viewer","viewer"]);
  assert.equal(answers.length,2);
});

test("!м.рейтинг отправляет две отдельные реплики даже при длинных названиях",async()=>{
  for(const size of [0,3]) {
    const orders=Array.from({length:size},(_,i)=>({status:"completed",twitch_user_id:String(i),
      twitch_login:"viewer"+i,points:200,title:"song"+i+"🎵".repeat(250)}));
    const replies=[];
    const bot=new Twitch({answer:(t,u)=>command(t,u,[],null,orders)});
    Object.assign(bot,{running:true,id:"42",session:"active",owner:async()=>"active",
      api:async(path,q,method,body)=>{replies.push(body);return {data:[{is_sent:true}]};}});
    const event={...msg,message:{text:"!М.Рейтинг"}};
    await bot.receive(chat,event,"active");
    await bot.receive(chat,event,"active");
    assert.equal(replies.length,2);
    for(const [i,label] of ["Пользователи: ","Треки: "].entries()) {
      const reply=replies[i];
      assert.equal(reply.reply_parent_message_id,event.message_id);
      assert.ok(reply.message.startsWith("-MUSIKOMI- "+label));
      assert.ok(reply.message.length<=495);
      assert.ok(reply.message.includes(size?"3 - ":"пока нет заказов"));
      assert.ok(reply.message.isWellFormed());
    }
  }
});
