const groups = ["settings", "albums", "bans", "history"];
const permission = {mode:"readwrite"};
const limit = 64 * 1024 * 1024;

export function empty() {
  return Object.fromEntries(groups.map(group => [group, Object.create(null)]));
}

export function merge(...sources) {
  const data = empty();
  for (const source of sources) {
    for (const group of groups) {
      const rows = source[group];
      if (!rows || typeof rows !== "object" || Array.isArray(rows)) throw Error("Повреждён раздел " + group);
      for (const [key, record] of Object.entries(rows)) {
        if (!Number.isSafeInteger(record?.time) || record.time <= 0 ||
            record.time > Date.now()+300000 || !Object.hasOwn(record,"value"))
          throw Error("Проверьте формат файла и системные часы");
        if (!data[group][key] || data[group][key].time < record.time) data[group][key] = record;
      }
    }
  }
  return data;
}

async function read(dir, name) {
  const file = await (await dir.getFileHandle(name)).getFile();
  if (file.size > limit) throw Error("Файл обмена превышает 64 МБ");
  const parsed = JSON.parse(await file.text());
  if (parsed.version !== 1 || !/^[0-9a-f]{32}$/.test(parsed.id))
    throw Error("Неизвестный формат обмена");
  return parsed;
}

export async function exchange(local, dir) {
  const desktop = await read(dir,"desktop.json");
  if (local.id && local.id !== desktop.id) throw Error("Подключите прежнюю папку. Для другого профиля используйте отдельный профиль браузера.");
  let web;
  try { web = await read(dir,"web.json"); }
  catch (error) { if (error.name !== "NotFoundError") throw error; }
  if (web && web.id !== desktop.id) throw Error("Файлы из разных профилей");
  const data = merge(desktop.data, web?.data ?? empty(), local.data);
  const updated = Date.now();
  // Only publish Web changes, never echo the full desktop history.
  const changes = empty();
  for (const group of groups) {
    for (const [key, record] of Object.entries(data[group])) {
      if (record.time > (desktop.data[group][key]?.time ?? 0)) changes[group][key] = record;
    }
  }
  const blob = new Blob([JSON.stringify({version:1,id:desktop.id,updated,data:changes})]);
  if (blob.size > limit) throw Error("Изменения превышают 64 МБ");
  const handle = await dir.getFileHandle("web.json",{create:true});
  const stream = await handle.createWritable();
  try {
    await stream.write(blob);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(()=>{});
    throw error;
  }
  return {...local,dir, id:desktop.id, data, updated,pending:false};
}

function transaction(db, value) {
  return new Promise((resolve,reject)=>{
    const tx = db.transaction("state",value ? "readwrite" : "readonly");
    const store = tx.objectStore("state");
    const request = value ? store.put(value,"profile") : store.get("profile");
    tx.oncomplete = ()=>resolve(request.result);
    tx.onabort = ()=>reject(tx.error);
  });
}

export async function openLibrary(onChange) {
  const db = await new Promise((resolve,reject)=>{
    const request = indexedDB.open("musikomi-web",1);
    request.onupgradeneeded = ()=>request.result.createObjectStore("state");
    request.onsuccess = ()=>resolve(request.result);
    request.onerror = ()=>reject(request.error);
  });
  const channel = new BroadcastChannel("musikomi-changes");
  channel.onmessage = async ()=>onChange(await transaction(db));
  async function update(edit, dir, interactive=false, mutateOrders) {
    if (dir && interactive && await dir.requestPermission(permission) !== "granted")
      throw Error("Разрешите запись в папку");
    await navigator.locks.request("musikomi-web-sync",async ()=>{
      let local = await transaction(db) ?? {data:empty()};
      if (mutateOrders) {
        local.orders ??= [];
        mutateOrders(local.orders,local.data);
        if (!edit) {
          await transaction(db,local);
          onChange(local);
          channel.postMessage(true);
          return;
        }
      }
      if (edit) {
        const data = merge(local.data);
        edit((group,key,value)=>{
          const time = Math.max(Date.now(), (data[group][key]?.time ?? 0)+1);
          data[group][key] = {time,value};
        });
        local = {...local,data,pending:true};
        await transaction(db,local);
        onChange(local);
        channel.postMessage(true);
      }
      if (dir === null) {
        local.dir = null;
        local.updated = null;
      } else {
        const folder = dir ?? local.dir;
        if (!folder) return;
        if (await folder.queryPermission(permission) !== "granted")
          throw Error("Нажмите «Синхронизировать» для доступа к папке");
        local = await exchange(local,folder);
      }
      await transaction(db,local);
      onChange(local);
      channel.postMessage(true);
    });
  }
  onChange(await transaction(db) ?? {data:empty()});
  return update;
}