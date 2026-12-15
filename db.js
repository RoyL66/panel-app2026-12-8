'use strict';
/* IndexedDB：全部資料只存在本機 */
(function (root) {
  const DB = {};
  let db;
  const STORES = ['panels', 'breakers', 'links', 'photos', 'photoData', 'plans', 'planData', 'kv'];

  DB.open = () => new Promise((res, rej) => {
    const r = indexedDB.open('panel-app', 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      STORES.forEach((s) => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: s === 'kv' ? 'key' : 'id' }); });
    };
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('資料庫被其他分頁占用，請關閉其他分頁後重開'));
  });

  const done = (tx) => new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('寫入失敗（可能是儲存空間不足）'));
  });
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  DB.loadAll = async () => {
    const tx = db.transaction(['panels', 'breakers', 'links', 'photos', 'plans'], 'readonly');
    const out = {};
    for (const s of ['panels', 'breakers', 'links', 'photos', 'plans']) out[s] = await req(tx.objectStore(s).getAll());
    return out;
  };
  DB.getKV = async (key) => { const r = await req(db.transaction('kv').objectStore('kv').get(key)); return r ? r.value : undefined; };
  DB.setKV = async (key, value) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ key, value }); await done(tx); };
  DB.delKV = async (key) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(key); await done(tx); };
  DB.getPlanData = async (id) => (await req(db.transaction('planData').objectStore('planData').get(id))) || null;
  DB.getPhoto = async (id) => (await req(db.transaction('photoData').objectStore('photoData').get(id))) || null;

  /* ops: [{s:'panels', put:obj} | {s:'breakers', del:id}] 於同一個交易內完成 */
  DB.batch = async (ops) => {
    const names = [...new Set(ops.map((o) => o.s))];
    if (!names.length) return;
    const tx = db.transaction(names, 'readwrite');
    ops.forEach((o) => { const st = tx.objectStore(o.s); if ('put' in o) st.put(o.put); else st.delete(o.del); });
    await done(tx);
  };

  DB.clearAll = async () => {
    const tx = db.transaction(['panels', 'breakers', 'links', 'photos', 'photoData', 'plans', 'planData'], 'readwrite');
    ['panels', 'breakers', 'links', 'photos', 'photoData', 'plans', 'planData'].forEach((s) => tx.objectStore(s).clear());
    await done(tx);
  };
  DB.allPhotoIds = async () => req(db.transaction('photos').objectStore('photos').getAllKeys());

  root.DB = DB;
})(self);
