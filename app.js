'use strict';
/* 電盤建檔 App — 主程式。資料只存在本機 IndexedDB。 */
const VERSION = '1.1.0'; // 與 sw.js 的 VERSION 保持一致
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const h = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const O = C.OPT;

let S = { panels: [], breakers: [], links: [], photos: [], plans: [] };
let X = C.index(S);
let LOCS = [];            // [{name, floors:[{name, areas:[name]}]}]
let urls = [];            // 需要在換頁時釋放的 objectURL
let ED = null;            // 編輯中的草稿
let LF = { q: '', building: '', floor: '', area: '', status: '', incomplete: false, unsure: false };
let TREE_OPEN = null;     // Set<panelId>
let lastCat = '外觀';

/* ---------- UI 基礎 ---------- */
let toastT;
function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.className = ''; }, err ? 4200 : 2200);
}
function sheetP(html, setup, opts) {
  return new Promise((res) => {
    const full = opts && opts.full;
    const mb = document.createElement('div');
    mb.className = 'mb' + (full ? ' full' : '');
    mb.innerHTML = `<div class="sheet">${html}</div>`;
    document.body.appendChild(mb);
    const done = (v) => { mb.remove(); res(v === undefined ? null : v); };
    if (!full) mb.addEventListener('click', (e) => { if (e.target === mb) done(null); });
    if (setup) setup(mb, done);
  });
}
function askText(title, val, o) {
  o = o || {};
  return sheetP(`<h3>${h(title)}</h3>${o.hint ? `<p class="muted">${h(o.hint)}</p>` : ''}
    ${o.multiline ? `<textarea class="inp" id="ask" placeholder="${h(o.placeholder || '')}">${h(val || '')}</textarea>`
      : `<input class="inp" id="ask" value="${h(val || '')}" placeholder="${h(o.placeholder || '')}" ${o.inputmode ? `inputmode="${o.inputmode}"` : ''}>`}
    <div class="row" style="margin-top:12px"><button class="btn sp" data-x="0">取消</button><button class="btn pri sp" data-x="1">確定</button></div>`,
  (mb, done) => {
    const inp = $('#ask', mb);
    setTimeout(() => { inp.focus(); if (inp.select) inp.select(); }, 60);
    mb.addEventListener('click', (e) => {
      const b = e.target.closest('[data-x]');
      if (b) done(b.dataset.x === '1' ? inp.value : null);
    });
    if (!o.multiline) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(inp.value); });
  });
}
function confirmP(title, msg, o) {
  o = o || {};
  return sheetP(`<h3>${h(title)}</h3>${msg ? `<p style="white-space:pre-wrap">${h(msg)}</p>` : ''}
    <div class="row" style="margin-top:12px"><button class="btn sp" data-x="0">${h(o.cancel || '取消')}</button><button class="btn sp ${o.danger ? 'red' : 'pri'}" data-x="1">${h(o.ok || '確定')}</button></div>`,
  (mb, done) => mb.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === '1'); })).then((v) => !!v);
}
function menuP(title, items) {
  return sheetP(`<h3>${h(title)}</h3>${items.map((it, i) => `<button class="opt ${it.red ? 'red' : ''}" data-i="${i}">${h(it.label)}${it.sub ? `<small>${h(it.sub)}</small>` : ''}</button>`).join('')}
    <button class="opt" data-i="-1" style="color:var(--sub)">取消</button>`,
  (mb, done) => mb.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) { const i = +b.dataset.i; done(i < 0 ? null : items[i].val); } }));
}
/* 電盤選擇器（可搜尋） */
function pickPanel(o) {
  const list = o.list.slice().sort((a, b) => C.natural(C.label(a), C.label(b)));
  return sheetP(`<h3>${h(o.title)}</h3>
    <input class="inp" id="pq" placeholder="搜尋盤名、編號、位置" style="margin-bottom:8px">
    ${o.clear ? '<button class="opt red" data-clear="1">清除選擇</button>' : ''}
    <div id="pl"></div>`,
  (mb, done) => {
    const pl = $('#pl', mb);
    const draw = () => {
      const q = $('#pq', mb).value.trim().toLowerCase();
      const r = list.filter((p) => !q || (C.label(p) + ' ' + C.locText(p)).toLowerCase().includes(q)).slice(0, 80);
      pl.innerHTML = r.length ? r.map((p) => `<button class="opt" data-id="${p.id}">${h(C.label(p))}<small>${h(C.locText(p) || '未填位置')}${p.id === o.selected ? '　（目前選擇）' : ''}</small></button>`).join('')
        : '<div class="empty">沒有符合的電盤</div>';
    };
    draw();
    $('#pq', mb).addEventListener('input', draw);
    mb.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (b) done(b.dataset.id);
      else if (e.target.closest('[data-clear]')) done('');
    });
  });
}
function offerFile(blob, name, note) {
  const kb = blob.size > 1048576 ? (blob.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(blob.size / 1024)) + ' KB';
  return sheetP(`<h3>檔案已產生</h3><p style="word-break:break-all"><b>${h(name)}</b><br><span class="muted">${kb}${note ? '　' + h(note) : ''}</span></p>
    <button class="btn pri blk" data-x="share">儲存／分享</button>
    <p class="muted">在跳出的選單中選「儲存到檔案」，或傳送給電腦（AirDrop、Teams、Email 等）。</p>
    <button class="btn blk" data-x="dl" style="margin-bottom:8px">改用下載連結</button>
    <button class="btn blk" data-x="0">關閉</button>`,
  (mb, done) => mb.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    const x = b.dataset.x;
    if (x === '0') return done();
    const file = new File([blob], name, { type: blob.type });
    if (x === 'share') {
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return done(true); }
        toast('此裝置不支援分享，改用下載', true);
      } catch (err) { if (err && err.name === 'AbortError') return; toast('分享失敗，請改用下載連結', true); }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
  }));
}
const busy = (msg) => {
  const el = document.createElement('div');
  el.className = 'mb';
  el.innerHTML = `<div class="sheet"><h3 id="bmsg">${h(msg)}</h3><div class="progress"><i id="bbar"></i></div><p class="muted">請勿離開此畫面</p></div>`;
  document.body.appendChild(el);
  return { set(m, pct) { $('#bmsg', el).textContent = m; if (pct != null) $('#bbar', el).style.width = pct + '%'; }, end() { el.remove(); } };
};
const todayStr = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
const stamp = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const optHtml = (arr, val, ph) => `<option value="">${h(ph || '請選擇')}</option>` + arr.map((o) => `<option ${o === val ? 'selected' : ''}>${h(o)}</option>`).join('')
  + (val && !arr.includes(val) ? `<option selected>${h(val)}</option>` : '');

const voltSel = (p, key, phase, label) => `<label class="f">${h(label)}<select class="inp" data-k="${key}">${optHtml(key === 'priV' ? O.priV : C.voltOptions(phase), p[key], '請選擇')}<option value="__custom">＋ 自行輸入…</option></select></label>`;
const edCtx = () => ({ nBreakers: ED.breakers.length, photoCats: new Set((X.phBy.get(ED.panel.id) || []).filter((x) => !ED.delPh.includes(x.id)).map((x) => (ED.catEdits && ED.catEdits[x.id]) || x.cat).concat(ED.newPhotos.map((x) => x.cat))) });

/* ---------- 資料層 ---------- */
async function reload() {
  S = await DB.loadAll();
  X = C.index(S);
}
async function saveLocs() { await DB.setKV('locs', LOCS); }
let draftT;
function saveDraftSoon() {
  clearTimeout(draftT);
  draftT = setTimeout(() => { if (ED) DB.setKV('draft', ED).catch(() => {}); }, 600);
}
function usedValues(key, filt) {
  const s = new Set();
  S.panels.forEach((p) => { if (p[key] && (!filt || filt(p))) s.add(p[key]); });
  return s;
}
/* 位置選項 = 設定清單 ∪ 已使用過的值 */
function locChoices(level, b, f) {
  const set = new Set();
  if (level === 'building') {
    LOCS.forEach((x) => set.add(x.name));
    usedValues('building').forEach((v) => set.add(v));
  } else if (level === 'floor') {
    if (!b) return [];
    const L = LOCS.find((x) => x.name === b);
    if (L) L.floors.forEach((x) => set.add(x.name));
    usedValues('floor', (p) => p.building === b).forEach((v) => set.add(v));
  } else {
    if (!b || !f) return [];
    const L = LOCS.find((x) => x.name === b);
    const F = L && L.floors.find((x) => x.name === f);
    if (F) F.areas.forEach((x) => set.add(x));
    usedValues('area', (p) => p.building === b && p.floor === f).forEach((v) => set.add(v));
  }
  return [...set];
}
const splitList = (s) => String(s || '').split(/[,，、\n;；]+/).map((x) => x.trim()).filter(Boolean);

/* ---------- 照片處理 ---------- */
function loadImg(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); res(im); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('無法讀取這張圖片')); };
    im.src = u;
  });
}
const canvasBlob = (cv, q) => new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('圖片轉檔失敗'))), 'image/jpeg', q));
async function scaleImg(img, max, q) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  const k = Math.min(1, max / Math.max(w0, h0));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w0 * k));
  cv.height = Math.max(1, Math.round(h0 * k));
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await canvasBlob(cv, q);
  return { blob, w: cv.width, h: cv.height };
}
function getGPS() {
  return new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    const t = setTimeout(() => res(null), 9000);
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(t); res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }); },
      () => { clearTimeout(t); res(null); },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
  });
}
async function addPhotos(panelId, cat, files, gpsP) {
  const t = Date.now();
  const gps = await gpsP;
  let n = 0;
  for (const f of files) {
    try {
      const img = await loadImg(f);
      const full = await scaleImg(img, 1600, 0.82);
      const th = await scaleImg(img, 360, 0.7);
      const id = C.uid();
      const meta = { id, panelId, cat, time: t + n, w: full.w, h: full.h };
      if (gps) { meta.lat = gps.lat; meta.lon = gps.lon; meta.acc = gps.acc; }
      await DB.batch([{ s: 'photoData', put: { id, blob: full.blob, thumb: th.blob } }, { s: 'photos', put: meta }]);
      S.photos.push(meta);
      n++;
    } catch (e) { toast(e.message || '照片儲存失敗', true); }
  }
  X = C.index(S);
  return n;
}
async function loadThumbs(root) {
  const imgs = $$('img[data-ph]', root || document);
  for (const im of imgs) {
    const rec = await DB.getPhoto(im.dataset.ph);
    if (rec && im.isConnected) { const u = URL.createObjectURL(rec.thumb || rec.blob); urls.push(u); im.src = u; }
  }
}

/* ---------- 路由 / 外框 ---------- */
let route = { name: 'list' };
let navStack = [];
const TABS = [['list', '📋', '電盤'], ['plans', '🗺️', '平面圖'], ['tree', '🌲', '供電圖'], ['export', '📤', '匯出'], ['settings', '⚙️', '設定']];
function go(name, params, push) {
  if (push) navStack.push(route);
  route = Object.assign({ name }, params || {});
  render();
  window.scrollTo(0, 0);
}
function back() {
  route = navStack.pop() || { name: 'list' };
  render();
}
function setHdr(title, left, right) {
  $('#hdr').innerHTML = `${left || ''}<h1>${h(title)}</h1>${right || ''}`;
}
let renderSeq = 0;
function render() {
  renderSeq++;
  { const v0 = $('#view'); v0.oninput = null; v0.onchange = null; v0.onclick = null; }
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  document.body.classList.toggle('ed', route.name === 'edit' || route.name === 'guide');
  const tab = { list: 'list', detail: 'list', impact: 'list', plans: 'plans', plan: 'plans', tree: 'tree', export: 'export', settings: 'settings' }[route.name];
  $('#tabs').innerHTML = TABS.map(([k, ic, t]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}"><b>${ic}</b>${t}</button>`).join('');
  const v = { list: vList, detail: vDetail, impact: vImpact, plans: vPlans, plan: vPlan, guide: vGuide, tree: vTree, edit: vEdit, export: vExport, settings: vSettings }[route.name];
  try { v(); } catch (e) { console.error(e); window.__lastErr = e; $('#view').innerHTML = `<div class="card"><b>畫面發生錯誤</b><p class="muted">${h(e.message)}</p><button class="btn" id="errb">回到清單</button></div>`; $('#errb').onclick = () => go('list'); }
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]');
  if (t) { if (ED && (route.name === 'edit' || route.name === 'guide')) return; navStack = []; go(t.dataset.tab); }
});

/* ---------- 清單 ---------- */
function panelItem(p, extra) {
  const miss = C.missing(p, X);
  const us = C.unsureLeft(p, X);
  const st = p.status;
  return `<a class="item" data-open="${p.id}">
    <div class="t1">${h(C.label(p))}</div>
    <div class="t2">${h(C.locText(p) || '未填位置')}${C.voltText(p) ? '　' + h(C.voltText(p)) : ''}${C.isTr(p) && p.capacityKva ? '　' + h(p.capacityKva) + 'kVA' : p.mainRating ? '　' + h(p.mainRating) + 'A' : ''}</div>
    <div>${p.kind ? `<span class="tag">${h(p.kind)}</span>` : ''}${st ? `<span class="tag ${st === '異常' ? 'red' : st === '運轉中' ? 'grn' : ''}">${h(st)}</span>` : ''}${C.isSrc(p) && p.kind !== '台電受電盤' ? '<span class="tag">電源端</span>' : ''}${p.pin && X.planById.has(p.pin.planId) ? '<span class="tag grn">📍</span>' : ''}${us.length ? `<span class="tag red">待確認 ${us.length}</span>` : ''}${miss.length ? `<span class="tag amb">資料不完整 ${miss.length}</span>` : ''}${extra || ''}</div>
  </a>`;
}
function vList() {
  setHdr('電盤建檔', '', '<button class="hbtn" id="addb">＋ 新增</button>');
  const res = C.filter(X, LF);
  const nInc = S.panels.filter((p) => C.missing(p, X).length).length;
  const bs = locChoices('building');
  const fs = LF.building ? locChoices('floor', LF.building) : [];
  const as = LF.building && LF.floor ? locChoices('area', LF.building, LF.floor) : [];
  const nf = [LF.building, LF.floor, LF.area, LF.status, LF.incomplete, LF.unsure].filter(Boolean).length;
  const nU = S.panels.filter((p) => C.unsureLeft(p, X).length).length;
  $('#view').innerHTML = `
    <input class="inp" id="q" type="search" placeholder="搜尋盤名、編號、位置、負載、備註" value="${h(LF.q)}" style="margin-bottom:8px">
    <details class="flt" ${nf ? 'open' : ''}><summary>篩選${nf ? `（${nf}）` : ''}</summary>
      <div class="g2">
        <select class="inp" id="fb">${optHtml(bs, LF.building, '全部棟別')}</select>
        <select class="inp" id="ff" ${LF.building ? '' : 'disabled'}>${optHtml(fs, LF.floor, '全部樓層')}</select>
        <select class="inp" id="fa" ${LF.floor ? '' : 'disabled'}>${optHtml(as, LF.area, '全部區域')}</select>
        <select class="inp" id="fs">${optHtml(O.status, LF.status, '全部狀況')}</select>
      </div>
      <label class="rowx" style="margin-top:10px"><input type="checkbox" id="fi" ${LF.incomplete ? 'checked' : ''} style="width:22px;height:22px"> 只看資料不完整（${nInc}）</label>
      <label class="rowx" style="margin-top:10px"><input type="checkbox" id="fu" ${LF.unsure ? 'checked' : ''} style="width:22px;height:22px"> 只看待確認（${nU}）</label>
      ${nf ? '<button class="btn sm" id="fc" style="margin-top:8px">清除篩選</button>' : ''}
    </details>
    <div class="muted" style="margin:0 2px 8px">共 ${S.panels.length} 面${res.length !== S.panels.length ? `，符合 ${res.length} 面` : ''}</div>
    <div class="plist" id="pl">${res.length ? res.slice(0, 150).map((p) => panelItem(p)).join('') + (res.length > 150 ? `<div class="empty">僅顯示前 150 筆，請用搜尋縮小範圍</div>` : '')
      : S.panels.length ? '<div class="empty">沒有符合條件的電盤</div>'
        : '<div class="empty"><p>還沒有電盤資料</p><button class="btn pri" id="add2">＋ 新增第一面電盤</button><p class="muted">建議先到「設定」建立棟別／樓層／區域清單</p></div>'}</div>`;
  $('#addb').onclick = $('#add2') ? () => startEdit() : () => startEdit();
  if ($('#add2')) $('#add2').onclick = () => startEdit();
  let t;
  $('#q').oninput = (e) => {
    LF.q = e.target.value;
    clearTimeout(t);
    t = setTimeout(() => {
      const r = C.filter(X, LF);
      $('#pl').innerHTML = r.length ? r.slice(0, 150).map((p) => panelItem(p)).join('') : '<div class="empty">沒有符合條件的電盤</div>';
    }, 150);
  };
  $('#fb').onchange = (e) => { LF.building = e.target.value; LF.floor = ''; LF.area = ''; vList(); };
  $('#ff').onchange = (e) => { LF.floor = e.target.value; LF.area = ''; vList(); };
  $('#fa').onchange = (e) => { LF.area = e.target.value; vList(); };
  $('#fs').onchange = (e) => { LF.status = e.target.value; vList(); };
  $('#fi').onchange = (e) => { LF.incomplete = e.target.checked; vList(); };
  $('#fu').onchange = (e) => { LF.unsure = e.target.checked; vList(); };
  if ($('#fc')) $('#fc').onclick = () => { LF = { q: LF.q, building: '', floor: '', area: '', status: '', incomplete: false, unsure: false }; vList(); };
  $('#pl').onclick = (e) => { const a = e.target.closest('[data-open]'); if (a) go('detail', { id: a.dataset.open }, true); };
}

/* ---------- 詳細 ---------- */
function vDetail() {
  const p = X.byId.get(route.id);
  if (!p) { setHdr('找不到電盤', '<button class="hbtn" id="bk">‹ 返回</button>'); $('#view').innerHTML = '<div class="empty">此電盤已不存在</div>'; $('#bk').onclick = back; return; }
  const miss = C.missing(p, X);
  const unsure = C.unsureLeft(p, X);
  const tr = C.isTr(p);
  const pinPlan = p.pin ? X.planById.get(p.pin.planId) : null;
  const par = p.parentId ? X.byId.get(p.parentId) : null;
  const pb = p.parentBreakerId ? X.bkById.get(p.parentBreakerId) : null;
  const kids = (X.kids.get(p.id) || []).map((k) => X.byId.get(k)).sort((a, b) => C.natural(C.label(a), C.label(b)));
  const bks = (X.bkBy.get(p.id) || []).slice().sort((a, b) => C.natural(a.no, b.no));
  const lks = X.lkBy.get(p.id) || [];
  const phs = (X.phBy.get(p.id) || []).slice().sort((a, b) => a.time - b.time);
  const im = C.impact(p.id, X);
  setHdr(p.name || '電盤', '<button class="hbtn" id="bk">‹ 返回</button>', '<button class="hbtn" id="ed">編輯</button>');
  const row = (k, v) => (v ? `<span>${k}</span><span>${h(v)}</span>` : '');
  $('#view').innerHTML = `
    ${unsure.length ? `<div class="banner" style="background:var(--redbg);color:var(--red)">待確認：${h(unsure.map((k) => C.fieldLabel(k, p)).join('、'))}　<a data-guide style="text-decoration:underline;font-weight:700">用引導補填</a></div>` : ''}
    ${miss.length ? `<div class="banner amb">資料不完整，缺：${h(miss.join('、'))}　<a data-fix style="text-decoration:underline;font-weight:700">立即補填</a>　<a data-guide style="text-decoration:underline;font-weight:700">引導補填</a></div>` : ''}
    <div class="card"><h2>基本資料 ${p.status ? `<span class="tag ${p.status === '異常' ? 'red' : p.status === '運轉中' ? 'grn' : ''}">${h(p.status)}</span>` : ''}</h2>
      <div class="kv">${row('編號', p.code)}${row('盤名', p.name)}${row('類型', p.kind)}${row('位置', C.locText(p))}
      ${tr ? row('一次側電壓', p.priV) + row('二次側電壓', p.voltage) + row('二次側相數', p.phase) + row('容量', p.capacityKva ? p.capacityKva + ' kVA' : '') + row('接線方式', p.conn) + row('變壓器型式', p.tType) + row('阻抗', p.impedance ? p.impedance + ' %' : '') : row('電壓', p.voltage) + row('相數', p.phase)}
      ${C.isSrc(p) && p.kind !== '台電受電盤' ? row('電源端', '是（無上級電盤）') : ''}${p.kind === '台電受電盤' ? row('電源端', '是（台電進線）') : ''}
      ${tr ? '' : row('主開關', p.mainRating ? p.mainRating + ' A' : '') + row('短路容量', p.scRating ? p.scRating + ' kA' : '')}${row('盤體型式', p.panelType)}${row('廠牌', p.brand)}${row('型號', p.model)}
      ${row('巡檢日期', p.inspectDate)}${row('備註', p.note)}${p.abnormal ? `<span>異常紀錄</span><span style="color:var(--red)">${h(p.abnormal)}</span>` : ''}</div>
    </div>
    <div class="card"><h2>供電關係</h2>
      <div class="kv"><span>上級電盤</span><span>${par ? `<a class="chip" data-open="${par.id}">${h(C.label(par))}</a>${pb ? `<br><span class="muted">經迴路 ${h(pb.no)}${pb.rating ? '（' + h(pb.rating) + 'A）' : ''}</span>` : ''}` : C.isSrc(p) ? '電源端' : '<span style="color:var(--amb)">未設定</span>'}</span>
      <span>下級電盤</span><span>${kids.length ? kids.map((k) => { const b = X.bkById.get(k.parentBreakerId); return `<a class="chip" data-open="${k.id}">${h(C.label(k))}${b ? `<i>${h(b.no)}</i>` : ''}</a>`; }).join('') : '<span class="muted">無</span>'}</span></div>
      <div class="row" style="margin-top:8px">${pinPlan ? `<button class="btn sm" id="onplan">📍 在平面圖上看（${h(pinPlan.building)} ${h(pinPlan.floor)}）</button>` : ''}<button class="btn sm" id="imp">⚡ 停電影響範圍（${im.total - 1} 面下游）</button></div>
    </div>
    <div class="card"><h2>電盤間關聯</h2>
      ${lks.length ? lks.map((l) => { const o = X.byId.get(l.a === p.id ? l.b : l.a); if (!o) return ''; const me = l.a === p.id ? l.aRole : (l.aRole === '主用' ? '備用' : l.aRole === '備用' ? '主用' : ''); return `<div class="item" data-open="${o.id}"><div class="t1">${h(C.label(o))}</div><div class="t2">${h(l.type)}${me ? '　本盤：' + h(me) : ''}${l.normal ? '　' + h(l.normal) : ''}</div>${l.note ? `<div class="t2">${h(l.note)}</div>` : ''}</div>`; }).join('') : '<div class="muted">無</div>'}
    </div>
    <div class="card"><h2>迴路明細（${bks.length}）</h2>
      ${bks.length ? `<table class="t"><tr><th>編號</th><th>容量</th><th>負載</th></tr>${bks.map((b) => { const cs = kids.filter((k) => k.parentBreakerId === b.id); return `<tr><td>${h(b.no)}</td><td>${b.rating ? h(b.rating) + 'A' : ''}</td><td>${h(b.loadName)}${b.loadCat ? ` <span class="tag">${h(b.loadCat)}</span>` : ''}${cs.map((c) => `<br><a class="chip" data-open="${c.id}">→ ${h(C.label(c))}</a>`).join('')}${b.note ? `<br><span class="muted">${h(b.note)}</span>` : ''}</td></tr>`; }).join('')}</table>` : '<div class="muted">尚未填寫</div>'}
    </div>
    <div class="card"><h2>照片（${phs.length}）</h2>
      ${phs.length ? O.photoCat.concat(['其他']).map((c) => { const L = phs.filter((x) => (O.photoCat.includes(x.cat) ? x.cat : '其他') === c); return L.length ? `<div class="muted" style="margin:6px 0 4px">${c}</div><div class="pgrid">${L.map((x) => `<div class="ph" data-ph="${x.id}"><img data-ph="${x.id}" alt="${h(c)}"></div>`).join('')}</div>` : ''; }).join('') : '<div class="muted">尚無照片</div>'}
    </div>
    <div class="card"><div class="muted">建立 ${h(C.fmtT(p.createdAt))}　更新 ${h(C.fmtT(p.updatedAt))}</div></div>
    <button class="btn red blk" id="del">刪除此電盤</button>`;
  $('#bk').onclick = back;
  $('#ed').onclick = () => startEdit(p.id);
  const fx = $('[data-fix]'); if (fx) fx.onclick = () => startEdit(p.id);
  $$('[data-guide]').forEach((g) => { g.onclick = () => startEdit(p.id, { guide: true }); });
  if ($('#onplan')) $('#onplan').onclick = () => go('plan', { id: pinPlan.id, focus: p.id }, true);
  $('#imp').onclick = () => go('impact', { id: p.id }, true);
  $('#view').onclick = (e) => {
    const a = e.target.closest('[data-open]');
    if (a) return go('detail', { id: a.dataset.open }, true);
    const ph = e.target.closest('.ph[data-ph]');
    if (ph) viewPhoto(ph.dataset.ph, phs.map((x) => x.id));
  };
  $('#del').onclick = () => delPanel(p.id);
  loadThumbs($('#view'));
}
async function delPanel(id) {
  const p = X.byId.get(id);
  const kids = (X.kids.get(id) || []).length;
  const nb = (X.bkBy.get(id) || []).length, np = (X.phBy.get(id) || []).length;
  const ok = await confirmP('刪除電盤？', `${C.label(p)}\n將一併刪除 ${nb} 個迴路與 ${np} 張照片。${kids ? `\n\n注意：它有 ${kids} 面下級電盤，刪除後下級會變成「上級未設定」。` : ''}\n\n此動作無法復原，建議先備份。`, { ok: '刪除', danger: true });
  if (!ok) return;
  const ops = [{ s: 'panels', del: id }];
  (X.bkBy.get(id) || []).forEach((b) => ops.push({ s: 'breakers', del: b.id }));
  (X.phBy.get(id) || []).forEach((x) => { ops.push({ s: 'photos', del: x.id }); ops.push({ s: 'photoData', del: x.id }); });
  S.links.filter((l) => l.a === id || l.b === id).forEach((l) => ops.push({ s: 'links', del: l.id }));
  const bkIds = new Set((X.bkBy.get(id) || []).map((b) => b.id));
  S.panels.forEach((q) => {
    if (q.parentId === id || bkIds.has(q.parentBreakerId)) {
      const n = Object.assign({}, q, { updatedAt: Date.now() });
      if (q.parentId === id) n.parentId = '';
      n.parentBreakerId = '';
      ops.push({ s: 'panels', put: n });
    }
  });
  try { await DB.batch(ops); await reload(); toast('已刪除'); navStack = []; go('list'); } catch (e) { toast('刪除失敗：' + e.message, true); }
}

/* ---------- 停電影響範圍 ---------- */
function vImpact() {
  const p = X.byId.get(route.id);
  if (!p) return back();
  const im = C.impact(p.id, X);
  setHdr('停電影響範圍', '<button class="hbtn" id="bk">‹ 返回</button>');
  const cats = Object.entries(im.byCat).sort((a, b) => b[1] - a[1]);
  $('#view').innerHTML = `
    <div class="card"><h2>若停電的電盤</h2><div class="t1" style="font-weight:700;font-size:17px">${h(C.label(p))}</div><div class="muted">${h(C.locText(p))}</div>
      <div class="stat" style="margin-top:10px"><div><b>${im.downstream.length}</b><span>下游電盤</span></div><div><b>${im.loads.length}</b><span>下游負載</span></div><div><b>${im.backup.length}</b><span>可能有備援</span></div></div>
      <p class="muted" style="margin-bottom:0">僅依「正常供電路徑」計算。備援只做提示，不代表實際可切換。</p></div>
    ${im.backup.length ? `<div class="banner amb"><b>可能有備援</b>${im.backup.map((b) => `<div style="margin-top:6px">${h(C.label(b.panel))} ↔ ${h(C.label(b.other))}（${h(b.link.type)}${b.link.normal ? '、' + h(b.link.normal) : ''}）</div>`).join('')}</div>` : ''}
    <div class="card"><h2>下游電盤（${im.downstream.length}）</h2>${im.downstream.length ? im.downstream.map((d) => `<a class="item" data-open="${d.id}"><div class="t1">${h(C.label(d))}${im.backupIds.has(d.id) ? ' <span class="tag amb">可能有備援</span>' : ''}</div><div class="t2">${h(C.locText(d))}</div></a>`).join('') : '<div class="muted">沒有下游電盤</div>'}</div>
    <div class="card"><h2>下游負載（${im.loads.length}）</h2>
      ${cats.length ? `<div>${cats.map(([c, n]) => `<span class="tag">${h(c)} ${n}</span>`).join('')}</div>` : ''}
      ${im.loads.length ? `<table class="t" style="margin-top:8px"><tr><th>負載</th><th>電盤／迴路</th></tr>${im.loads.map((l) => `<tr><td>${h(l.breaker.loadName || '(未命名)')}${l.breaker.loadCat ? ` <span class="tag">${h(l.breaker.loadCat)}</span>` : ''}</td><td><a data-open="${l.panel.id}" style="color:var(--pri)">${h(C.label(l.panel))}</a><br><span class="muted">${h(l.breaker.no)}</span></td></tr>`).join('')}</table>` : '<div class="muted">下游沒有填寫負載名稱的迴路</div>'}</div>
    <button class="btn blk" id="xp">匯出此清單（CSV）</button>`;
  $('#bk').onclick = back;
  $('#view').onclick = (e) => { const a = e.target.closest('[data-open]'); if (a) go('detail', { id: a.dataset.open }, true); };
  $('#xp').onclick = async () => {
    const rows = [['類型', '電盤編號', '電盤名稱', '位置', '迴路', '負載名稱', '負載分類', '備註']];
    im.downstream.forEach((d) => rows.push(['下游電盤', d.code, d.name, C.locText(d), '', '', '', im.backupIds.has(d.id) ? '可能有備援' : '']));
    im.loads.forEach((l) => rows.push(['下游負載', l.panel.code, l.panel.name, C.locText(l.panel), l.breaker.no, l.breaker.loadName, l.breaker.loadCat, '']));
    const csv = '\ufeff' + rows.map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    offerFile(new Blob([csv], { type: 'text/csv' }), `停電影響_${(p.code || p.name || 'panel').replace(/[\\/:*?"<>|]/g, '_')}_${stamp()}.csv`);
  };
}

/* ---------- 供電樹 ---------- */
function treeHtml(rows, o) {
  o = o || {};
  return rows.map((r) => {
    const p = X.byId.get(r.id);
    const pb = p.parentBreakerId ? X.bkById.get(p.parentBreakerId) : null;
    const open = !TREE_OPEN || TREE_OPEN.has(r.id);
    const g = r.guides.map((on) => `<span class="g ${on ? 'on' : ''}"></span>`).join('');
    const e = r.depth > 0 ? `<span class="e ${r.isLast ? '' : 'more'}"></span>` : '';
    const lk = (X.lkBy.get(r.id) || []).length;
    return `<div class="trow ${C.isSrc(p) ? 'src' : ''}" data-id="${r.id}">${g}${e}
      <button class="tg ${r.nKids ? '' : 'no'}" data-tg="${r.id}">${open ? '▾' : '▸'}</button>
      <a class="nm" data-open="${r.id}"><b>${h(C.label(p))}${C.missing(p, X).length ? ' <span style="color:var(--amb)">●</span>' : ''}${lk ? ' ⇄' : ''}</b>
      <small>${p.kind ? h(p.kind) + '　' : ''}${h(C.locText(p) || '未填位置')}${pb ? '　◂ ' + h(pb.no) : ''}${C.voltText(p) ? '　' + h(C.voltText(p)) : ''}${r.nKids ? '　↓' + r.nKids : ''}</small></a></div>`;
  }).join('');
}
function vTree() {
  setHdr('供電樹狀圖', '', '<button class="hbtn" id="tgl">全部收合</button>');
  const R = C.roots(X);
  const allIds = new Set(S.panels.map((p) => p.id));
  const hasKids = (id) => (X.kids.get(id) || []).length > 0;
  const anyClosed = TREE_OPEN && [...allIds].some((id) => hasKids(id) && !TREE_OPEN.has(id));
  $('#tgl').textContent = anyClosed ? '全部展開' : '全部收合';
  if (!S.panels.length) { $('#view').innerHTML = '<div class="empty">尚無電盤。新增電盤並設定「上級電盤」後，這裡會顯示供電樹狀圖。</div>'; return; }
  const srcRows = C.treeRows(R.sources, X, TREE_OPEN);
  const orRows = C.treeRows(R.orphans, X, TREE_OPEN);
  $('#view').innerHTML = `
    <div class="muted" style="margin:0 2px 8px">點箭頭展開／收合，點名稱開啟詳細。● 資料不完整　⇄ 有備援／切換關聯　◂ 供電迴路</div>
    ${srcRows.length ? `<div class="thead">電源端（${R.sources.length}）</div><div class="tree">${treeHtml(srcRows)}</div>` : '<div class="banner amb">尚未指定任何「電源端」電盤。將電盤類型設為「台電受電盤」，或勾選「這是電源端」。</div>'}
    ${orRows.length ? `<div class="thead" style="color:var(--amb)">未連接上級的電盤（${R.orphans.length}）</div><div class="tree">${treeHtml(orRows)}</div>` : ''}`;
  $('#tgl').onclick = () => { TREE_OPEN = anyClosed ? null : new Set(); vTree(); };
  $('#view').onclick = (e) => {
    const t = e.target.closest('[data-tg]');
    if (t) {
      if (!TREE_OPEN) TREE_OPEN = new Set([...allIds].filter(hasKids));
      const id = t.dataset.tg;
      TREE_OPEN.has(id) ? TREE_OPEN.delete(id) : TREE_OPEN.add(id);
      const y = window.scrollY; vTree(); window.scrollTo(0, y);
      return;
    }
    const a = e.target.closest('[data-open]');
    if (a) go('detail', { id: a.dataset.open }, true);
  };
}

/* ---------- 編輯（快速建立 / 步驟式） ---------- */
const STEPS = ['識別', '位置與供電', '規格', '迴路', '關聯', '狀態', '照片'];
async function startEdit(id, opts) {
  opts = opts || {};
  let d = null;
  const saved = await DB.getKV('draft');
  if (saved && saved.__id === (id || 'new')) {
    const use = await confirmP('找到未儲存的草稿', '上次編輯此電盤時尚未儲存，要繼續編輯草稿嗎？', { ok: '繼續草稿', cancel: '捨棄草稿' });
    if (use) d = saved; else await DB.delKV('draft');
  } else if (saved) { await DB.delKV('draft'); }
  if (!d) {
    if (id) {
      const p = X.byId.get(id);
      d = {
        __id: id, step: 0, mode: 'full', panel: Object.assign({}, p),
        breakers: (X.bkBy.get(id) || []).map((b) => Object.assign({}, b)).sort((a, b) => C.natural(a.no, b.no)),
        links: (X.lkBy.get(id) || []).map((l) => Object.assign({}, l)),
        delBk: [], delLk: [], delPh: []
      };
    } else {
      const last = S.panels.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] || {};
      d = {
        __id: 'new', step: 0, mode: 'quick',
        panel: { id: C.uid(), name: '', code: '', building: last.building || '', floor: last.floor || '', area: last.area || '', voltage: '', phase: '', parentId: '', parentBreakerId: '', isRoot: false, createdAt: Date.now() },
        breakers: [], links: [], delBk: [], delLk: [], delPh: []
      };
    }
  }
  d.newPhotos = d.newPhotos || [];
  d.isNew = !id && d.__id === 'new';
  d.unsure = d.unsure || [];
  ED = d;
  navStack.push(route);
  if (opts.guide) { d.mode = 'guide'; d.gi = 0; d.guideOnlyMissing = !!id; return go('guide'); }
  if (d.isNew && !d.mode) d.mode = 'quick';
  if (d.isNew && saved && saved.mode === 'guide') return go('guide');
  if (d.isNew && !opts.skipChoose) {
    const m = await menuP('如何建立這面電盤？', [
      { label: '🧭 引導式填寫', sub: '一次一題，附說明與範例，適合不熟機電的人', val: 'guide' },
      { label: '⚡ 快速建立', sub: '只填盤名、位置與上級電盤，其餘之後補', val: 'quick' },
      { label: '📝 完整填寫', sub: '分 7 個步驟，一次填完', val: 'full' }]);
    if (!m) { ED = null; navStack.pop(); return; }
    d.mode = m;
    if (m === 'guide') { d.gi = 0; return go('guide'); }
  }
  go('edit');
}
function edMissingCheck() {
  const p = ED.panel;
  if (!p.name && !p.code) return '請至少填寫「盤名」或「編號」';
  return '';
}
function vEdit() {
  const v0 = $('#view'); v0.oninput = null; v0.onchange = null; v0.onclick = null;
  const d = ED, p = d.panel;
  const quick = d.mode === 'quick';
  setHdr(d.isNew ? '新增電盤' : '編輯電盤', '<button class="hbtn" id="cx">取消</button>', `<button class="hbtn" id="md">${quick ? '改完整填寫' : '改快速模式'}</button>`);
  if (d.mode === 'guide') { d.mode = 'full'; }
  const stepsHtml = quick ? '' : `<div class="steps">${STEPS.map((s, i) => `<button data-st="${i}" class="${i === d.step ? 'on' : ''}">${i + 1} ${s}</button>`).join('')}</div>`;
  $('#view').innerHTML = `${quick ? '<div class="banner pri">快速模式：只填必要資料與照片，其餘之後補。存檔後會標示「資料不完整」。</div>' : ''}${stepsHtml}<div id="ebody"></div>
    <div class="foot">${quick ? '<button class="btn pri" id="sv">儲存</button>' : `${d.step > 0 ? '<button class="btn" id="pv">上一步</button>' : ''}${d.step < STEPS.length - 1 ? '<button class="btn pri" id="nx">下一步</button>' : ''}<button class="btn ${d.step === STEPS.length - 1 ? 'pri' : ''}" id="sv" style="flex:${d.step === STEPS.length - 1 ? 2 : 1}">儲存</button>`}</div>`;
  const body = $('#ebody');
  if (quick) body.innerHTML = secId() + secLoc() + secPin() + secPhoto(true);
  else body.innerHTML = (d.step === 1 ? () => secLoc() + secPin() : [secId, secLoc, secSpec, secBk, secLink, secState, secPhoto][d.step])();
  bindEdit(body);
  const rf = () => readFields(body);
  $('#cx').onclick = async () => {
    rf();
    const ok = await confirmP('離開編輯？', '尚未儲存的內容會保留為草稿，下次編輯時可繼續。', { ok: '離開', cancel: '繼續編輯' });
    if (!ok) return;
    await DB.setKV('draft', ED).catch(() => {});
    ED = null; back();
  };
  $('#md').onclick = () => { rf(); d.mode = quick ? 'full' : 'quick'; vEdit(); };
  $$('[data-st]').forEach((b) => { b.onclick = () => { rf(); d.step = +b.dataset.st; vEdit(); window.scrollTo(0, 0); }; });
  if ($('#pv')) $('#pv').onclick = () => { rf(); d.step--; vEdit(); window.scrollTo(0, 0); };
  if ($('#nx')) $('#nx').onclick = () => { rf(); d.step++; vEdit(); window.scrollTo(0, 0); };
  $('#sv').onclick = saveEdit;
}
const fld = (label, key, o) => {
  o = o || {};
  const v = (o.obj || ED.panel)[key] || '';
  return `<label class="f">${h(label)}${o.req ? ' <em>*</em>' : ''}<input class="inp" data-k="${key}" ${o.obj ? 'data-o="1"' : ''} value="${h(v)}" ${o.ph ? `placeholder="${h(o.ph)}"` : ''} ${o.im ? `inputmode="${o.im}"` : ''} autocomplete="off"></label>`;
};
const sel = (label, key, arr, o) => {
  o = o || {};
  return `<label class="f">${h(label)}<select class="inp" data-k="${key}">${optHtml(arr, (o.obj || ED.panel)[key], o.ph)}</select></label>`;
};
function secId() {
  const p = ED.panel;
  const tr = C.isTr(p);
  return `<div class="card"><h2>識別資訊</h2>
    ${sel('電盤類型', 'kind', O.kind, { ph: '請選擇類型' })}
    ${fld('盤名', 'name', { req: true, ph: '例如：3F 空調分電盤' })}
    ${fld('編號', 'code', { ph: '例如：DB-3F-01' })}
    ${tr ? secTr() : `${sel('相數', 'phase', O.phase)}${voltSel(p, 'voltage', p.phase, '電壓（依相數提供常見標示）')}`}</div>`;
}
function secTr() {
  const p = ED.panel;
  return `<div class="banner pri">變壓器盤：請填一次側（進來的高壓）與二次側（出去的低壓）。盤體銘牌通常標示如「22.8kV / 380-220V」。</div>
    ${voltSel(p, 'priV', '', '一次側電壓（輸入）')}
    ${sel('二次側相數（輸出）', 'phase', O.phase)}
    ${voltSel(p, 'voltage', p.phase, '二次側電壓（輸出）')}
    <div class="g2">${fld('容量 (kVA)', 'capacityKva', { im: 'decimal', ph: '例如 1000' })}${fld('阻抗 (%)', 'impedance', { im: 'decimal', ph: '例如 5.75' })}</div>
    <div class="g2">${sel('接線方式', 'conn', O.conn)}${sel('變壓器型式', 'tType', O.tType)}</div>`;
}
function secLoc() {
  const p = ED.panel;
  const bs = locChoices('building'), fs = locChoices('floor', p.building), as = locChoices('area', p.building, p.floor);
  const par = p.parentId ? X.byId.get(p.parentId) : null;
  const pbks = par ? (X.bkBy.get(par.id) || []).slice().sort((a, b) => C.natural(a.no, b.no)) : [];
  return `<div class="card"><h2>所在位置</h2>
    ${LOCS.length ? '' : '<div class="banner amb">尚未建立棟別／樓層／區域清單。可先到「設定」建立；或在下方先選擇「＋ 新增…」直接加入。</div>'}
    <label class="f">棟別<select class="inp" data-loc="building">${optHtml(bs, p.building)}<option value="__new">＋ 新增棟別…</option></select></label>
    <div class="g2">
    <label class="f">樓層<select class="inp" data-loc="floor" ${p.building ? '' : 'disabled'}>${optHtml(fs, p.floor)}${p.building ? '<option value="__new">＋ 新增樓層…</option>' : ''}</select></label>
    <label class="f">區域<select class="inp" data-loc="area" ${p.floor ? '' : 'disabled'}>${optHtml(as, p.area)}${p.floor ? '<option value="__new">＋ 新增區域…</option>' : ''}</select></label></div></div>
    <div class="card"><h2>供電來源</h2>
    ${p.kind === '台電受電盤' ? '<div class="banner pri">台電受電盤視為電源端，不需要上級電盤。</div>' : `<label class="rowx f" style="margin-bottom:10px"><input type="checkbox" data-root style="width:24px;height:24px" ${p.isRoot ? 'checked' : ''}> <span style="color:var(--tx);font-size:16px">這是電源端（沒有上級電盤，例如發電機獨立電源）</span></label>`}
    ${C.isSrc(p) ? '' : `<label class="f">上級電盤 <em>*</em></label>
      <button class="btn blk" data-pickpar style="text-align:left;margin-top:-6px">${par ? h(C.label(par)) : '選擇上級電盤…'}</button>
      ${par ? `<label class="f" style="margin-top:10px">由上級的哪一路迴路供電（選填）</label>
        <select class="inp" data-k="parentBreakerId" style="margin-top:-6px">${`<option value="">不指定</option>` + pbks.map((b) => `<option value="${b.id}" ${b.id === p.parentBreakerId ? 'selected' : ''}>${h(b.no)}${b.rating ? '　' + h(b.rating) + 'A' : ''}${b.loadName ? '　' + h(b.loadName) : ''}</option>`).join('')}</select>
        ${pbks.length ? '' : '<div class="muted" style="margin-top:6px">上級電盤尚未填寫迴路明細，可之後補填。</div>'}` : '<div class="muted" style="margin-top:6px">必填，樹狀圖與影響範圍靠它建立。已排除自己與下游電盤。</div>'}`}
    </div>`;
}
function secSpec() {
  const tr = C.isTr(ED.panel);
  return `<div class="card"><h2>規格資訊</h2>
    ${tr ? '' : `<div class="g2">${fld('主開關容量 (A)', 'mainRating', { im: 'decimal', ph: '例如 400' })}${fld('短路容量 (kA)', 'scRating', { im: 'decimal', ph: '例如 25' })}</div>`}
    ${sel('盤體型式', 'panelType', O.panelType)}
    <div class="g2">${fld('廠牌', 'brand')}${fld('型號', 'model')}</div></div>`;
}
function bkCard(b, i) {
  const kids = S.panels.filter((q) => q.parentBreakerId === b.id && q.parentId === ED.panel.id);
  const sup = (ED.supply && ED.supply[b.id]) || kids.map((k) => k.id);
  return `<div class="bk" data-bi="${i}">
    <div class="g3">
      <label class="f" style="margin:0">迴路<input class="inp" data-b="no" value="${h(b.no)}" placeholder="CB1"></label>
      <label class="f" style="margin:0">容量(A)<input class="inp" data-b="rating" value="${h(b.rating)}" inputmode="decimal" placeholder="20"></label>
      <label class="f" style="margin:0">分類<select class="inp" data-b="loadCat">${optHtml(O.loadCat, b.loadCat, '—')}</select></label>
    </div>
    <label class="f" style="margin-bottom:8px">負載名稱<input class="inp" data-b="loadName" value="${h(b.loadName)}" placeholder="例如：AHU-01 空調主機"></label>
    <div>${sup.map((id) => { const q = X.byId.get(id); return q ? `<span class="chip">→ ${h(C.label(q))} <i data-unsup="${i}|${id}">✕</i></span>` : ''; }).join('')}</div>
    <div class="row"><button class="btn sm" data-sup="${i}">連結下級電盤</button><button class="btn sm" data-bdup="${i}">複製</button><span class="sp"></span><button class="btn sm red" data-bdel="${i}">刪除</button></div></div>`;
}
function secBk() {
  const d = ED;
  return `<div class="card"><h2>迴路明細（${d.breakers.length}）</h2>
    <div id="bks">${d.breakers.map(bkCard).join('') || '<div class="muted" style="margin-bottom:8px">尚未新增迴路</div>'}</div>
    <div class="row"><button class="btn pri sp" data-badd>＋ 新增迴路</button><button class="btn sp" data-bbulk>批次新增</button></div>
    <p class="muted">「連結下級電盤」可標示此迴路供電給哪面電盤，樹狀圖會精確到迴路。</p></div>`;
}
function secLink() {
  const d = ED;
  return `<div class="card"><h2>電盤間關聯（備援／切換）</h2>
    ${d.links.map((l, i) => { const o = X.byId.get(l.a === d.panel.id ? l.b : l.a); const me = l.a === d.panel.id; return `<div class="bk" data-li="${i}">
      <button class="btn blk" data-lpick="${i}" style="text-align:left;margin-bottom:8px">${o ? h(C.label(o)) : '選擇對方電盤…'}</button>
      <div class="g2"><label class="f" style="margin:0">類型<select class="inp" data-l="type">${optHtml(O.linkType, l.type)}</select></label>
      <label class="f" style="margin:0">本盤角色<select class="inp" data-l="role">${optHtml(O.role, me ? l.aRole : (l.aRole === '主用' ? '備用' : l.aRole === '備用' ? '主用' : ''), '—')}</select></label></div>
      <label class="f" style="margin:8px 0">正常狀態<select class="inp" data-l="normal">${optHtml(O.normal, l.normal, '—')}</select></label>
      <label class="f">備註<input class="inp" data-l="note" value="${h(l.note)}" placeholder="切換條件、連鎖、注意事項"></label>
      <button class="btn sm red" data-ldel="${i}">刪除此關聯</button></div>`; }).join('') || '<div class="muted" style="margin-bottom:8px">尚無關聯</div>'}
    <button class="btn pri blk" data-ladd>＋ 新增關聯</button>
    <p class="muted">只作提示：停電影響範圍仍依正常供電路徑計算。</p></div>`;
}
function secPin() {
  const p = ED.panel;
  const plan = X.planByLoc.get(C.planKey(p.building, p.floor));
  if (!p.building || !p.floor) return '';
  if (!plan) return `<div class="card"><h2>平面圖位置</h2><div class="muted">${h(p.building)} ${h(p.floor)} 尚未匯入平面圖。可到「平面圖」分頁匯入。</div></div>`;
  return `<div class="card"><h2>平面圖位置</h2>
    ${p.pin && p.pin.planId === plan.id ? `<div class="banner pri">已標記在「${h(p.building)} ${h(p.floor)}」平面圖。</div>` : '<div class="muted" style="margin-bottom:8px">尚未在平面圖上標記。</div>'}
    <div class="row"><button class="btn pri sp" data-pinset>📍 ${p.pin && p.pin.planId === plan.id ? '重新標記位置' : '在平面圖上標記'}</button>${p.pin ? '<button class="btn sp red" data-pinclr>清除</button>' : ''}</div></div>`;
}
function secState() {
  const p = ED.panel;
  return `<div class="card"><h2>狀態資訊（只保留最新）</h2>
    ${sel('運轉狀況', 'status', O.status)}
    <label class="f">巡檢日期<input class="inp" type="date" data-k="inspectDate" value="${h(p.inspectDate || '')}"></label>
    <button class="btn sm" data-today style="margin:-4px 0 10px">設為今天</button>
    <label class="f">備註<textarea class="inp" data-k="note">${h(p.note || '')}</textarea></label>
    <label class="f">異常紀錄<textarea class="inp" data-k="abnormal" placeholder="目前的異常狀況；排除後請清空">${h(p.abnormal || '')}</textarea></label></div>`;
}
function secPhoto(quick) {
  const d = ED;
  const exist = d.isNew ? [] : (X.phBy.get(d.panel.id) || []).filter((x) => !d.delPh.includes(x.id)).sort((a, b) => a.time - b.time);
  const nw = d.newPhotos;
  return `<div class="card"><h2>照片（${exist.length + nw.length}）</h2>
    <div class="seg">${O.photoCat.map((c) => `<button data-cat="${c}" class="${c === lastCat ? 'on' : ''}">${c}</button>`).join('')}</div>
    <div class="row"><button class="btn pri sp" data-cam>📷 拍照</button><button class="btn sp" data-lib>🖼 相簿</button></div>
    <input type="file" id="fcam" accept="image/*" capture="environment" hidden>
    <input type="file" id="flib" accept="image/*" multiple hidden>
    <div class="muted" style="margin:8px 0">目前分類：<b>${h(lastCat)}</b>　拍照時自動記錄時間與 GPS（需允許定位）</div>
    <div class="pgrid">${exist.map((x) => `<div class="ph" data-eph="${x.id}"><img data-ph="${x.id}"><span>${h((d.catEdits && d.catEdits[x.id]) || x.cat)}</span></div>`).join('')}${nw.map((x) => `<div class="ph" data-nph="${x.id}"><img data-np="${x.id}"><span>${h(x.cat)}</span></div>`).join('')}</div>
    ${exist.length + nw.length ? '<div class="muted" style="margin-top:6px">點照片可標註、改分類或刪除</div>' : ''}</div>`;
}

function readFields(root) {
  const d = ED, p = d.panel;
  $$('[data-k]', root).forEach((el) => { p[el.dataset.k] = el.value.trim ? el.value.trim() : el.value; });
  $$('.bk[data-bi]', root).forEach((card) => {
    const b = d.breakers[+card.dataset.bi];
    if (!b) return;
    $$('[data-b]', card).forEach((el) => { b[el.dataset.b] = el.value.trim(); });
  });
  $$('.bk[data-li]', root).forEach((card) => {
    const l = d.links[+card.dataset.li];
    if (!l) return;
    const g = (k) => $(`[data-l="${k}"]`, card).value;
    l.type = g('type'); l.normal = g('normal'); l.note = g('note').trim();
    const role = g('role');
    const me = l.a === d.panel.id;
    l.aRole = me ? role : (role === '主用' ? '備用' : role === '備用' ? '主用' : '');
  });
}
function bindEdit(root) {
  const d = ED, p = d.panel;
  root.addEventListener('input', () => { readFields(root); saveDraftSoon(); });
  root.addEventListener('change', async (e) => {
    const el = e.target;
    readFields(root); saveDraftSoon();
    if (el.dataset.loc) {
      const lv = el.dataset.loc;
      let v = el.value;
      if (v === '__new') {
        const nm = await askText({ building: '新增棟別', floor: '新增樓層', area: '新增區域' }[lv], '', { placeholder: lv === 'floor' ? '例如 3F' : '名稱' });
        v = (nm || '').trim();
        if (v) await addLoc(lv, v);
      }
      readFields(root);
      p[lv] = v;
      if (lv === 'building') { p.floor = ''; p.area = ''; }
      if (lv === 'floor') p.area = '';
      saveDraftSoon(); vEdit(); return;
    }
    if (el.dataset.root !== undefined) {
      readFields(root);
      p.isRoot = el.checked;
      if (p.isRoot) { p.parentId = ''; p.parentBreakerId = ''; }
      saveDraftSoon(); vEdit(); return;
    }
    if (el.dataset.k === 'parentBreakerId') { p.parentBreakerId = el.value; saveDraftSoon(); }
    else if (el.dataset.k === 'voltage' || el.dataset.k === 'priV') {
      if (el.value === '__custom') {
        const k = el.dataset.k;
        const v = await askText(k === 'priV' ? '一次側電壓' : '電壓', '', { hint: '請輸入盤體上的標示，例如 380/220V', placeholder: '380/220V' });
        p[k] = (v || '').trim();
        saveDraftSoon(); vEdit();
      }
    } else if (el.dataset.k === 'phase') {
      const opts = C.voltOptions(p.phase);
      if (p.voltage && opts.length && !opts.includes(p.voltage) && C.OPT.VOLT[p.phase] && !(C.OPT.VOLT[p.phase] || []).includes(p.voltage)) { /* 保留已輸入的自訂值 */ }
      saveDraftSoon(); vEdit();
    } else if (el.dataset.k === 'kind') {
      if (p.kind === '台電受電盤') { p.isRoot = false; p.parentId = ''; p.parentBreakerId = ''; }
      if (p.kind === '變壓器盤' && !p.priV && p.parentId) { const pp = X.byId.get(p.parentId); if (pp && pp.voltage) p.priV = pp.voltage; }
      saveDraftSoon(); vEdit();
    }
  });
  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button,i');
    if (!t) return;
    readFields(root);
    const ds = t.dataset;
    if (ds.pickpar !== undefined) {
      const list = C.parentCandidates(d.isNew ? null : p.id, X);
      const r = await pickPanel({ title: '選擇上級電盤', list, selected: p.parentId, clear: !!p.parentId });
      if (r !== null) { p.parentId = r; p.parentBreakerId = ''; saveDraftSoon(); vEdit(); }
    } else if (ds.pinset !== undefined) {
      const plan = X.planByLoc.get(C.planKey(p.building, p.floor));
      if (plan) { const r = await pinPicker(plan, p); if (r) { p.pin = r; saveDraftSoon(); vEdit(); } }
    } else if (ds.pinclr !== undefined) { p.pin = null; saveDraftSoon(); vEdit();
    } else if (ds.today !== undefined) { p.inspectDate = todayStr(); saveDraftSoon(); vEdit(); }
    else if (ds.badd !== undefined) {
      d.breakers.push({ id: C.uid(), panelId: p.id, no: nextBkNo(), rating: '', loadName: '', loadCat: '' });
      saveDraftSoon(); vEdit();
      setTimeout(() => { const c = $$('.bk[data-bi]'); const last = c[c.length - 1]; if (last) { last.scrollIntoView({ block: 'center' }); $('[data-b="loadName"]', last).focus(); } }, 50);
    } else if (ds.bbulk !== undefined) {
      const v = await askText('批次新增迴路', '', { hint: '每行一個迴路，格式：編號, 容量, 負載名稱, 分類（後三項可省略）\n例如：CB1, 20, 一樓日光燈, 照明', multiline: true, placeholder: 'CB1, 20, 一樓日光燈, 照明\nCB2, 30, AHU-01, 空調' });
      if (v) {
        v.split(/\n/).map((x) => x.trim()).filter(Boolean).forEach((line) => {
          const a = line.split(/[,，\t]/).map((x) => x.trim());
          d.breakers.push({ id: C.uid(), panelId: p.id, no: a[0] || nextBkNo(), rating: a[1] || '', loadName: a[2] || '', loadCat: O.loadCat.includes(a[3]) ? a[3] : '' });
        });
        saveDraftSoon(); vEdit();
      }
    } else if (ds.bdel !== undefined) {
      const b = d.breakers[+ds.bdel];
      if (await confirmP('刪除此迴路？', b.no + (b.loadName ? '　' + b.loadName : ''), { ok: '刪除', danger: true })) {
        if (S.breakers.some((x) => x.id === b.id)) d.delBk.push(b.id);
        d.breakers.splice(+ds.bdel, 1);
        saveDraftSoon(); vEdit();
      }
    } else if (ds.bdup !== undefined) {
      const b = d.breakers[+ds.bdup];
      d.breakers.splice(+ds.bdup + 1, 0, { id: C.uid(), panelId: p.id, no: nextBkNo(b.no), rating: b.rating, loadName: b.loadName, loadCat: b.loadCat });
      saveDraftSoon(); vEdit();
    } else if (ds.sup !== undefined) {
      const b = d.breakers[+ds.sup];
      const cur = supplyOf(b);
      const list = C.childCandidates(d.isNew ? null : p.id, X).filter((q) => !cur.includes(q.id));
      const r = await pickPanel({ title: `迴路 ${b.no || ''} 供電給…`, list });
      if (r) {
        d.supply = d.supply || {};
        d.supply[b.id] = cur.concat([r]);
        saveDraftSoon(); vEdit();
      }
    } else if (t.tagName === 'I' && ds.unsup !== undefined) {
      const [i, id] = ds.unsup.split('|');
      const b = d.breakers[+i];
      d.supply = d.supply || {};
      d.supply[b.id] = supplyOf(b).filter((x) => x !== id);
      saveDraftSoon(); vEdit();
    } else if (ds.ladd !== undefined) {
      const r = await pickPanel({ title: '選擇對方電盤', list: X.panels.filter((q) => q.id !== p.id && !d.links.some((l) => l.a === q.id || l.b === q.id)) });
      if (r) { d.links.push({ id: C.uid(), a: p.id, b: r, type: '', aRole: '', normal: '', note: '' }); saveDraftSoon(); vEdit(); }
    } else if (ds.lpick !== undefined) {
      const l = d.links[+ds.lpick];
      const r = await pickPanel({ title: '選擇對方電盤', list: X.panels.filter((q) => q.id !== p.id) });
      if (r) { if (l.a === p.id) l.b = r; else l.a = r; saveDraftSoon(); vEdit(); }
    } else if (ds.ldel !== undefined) {
      const l = d.links[+ds.ldel];
      if (await confirmP('刪除此關聯？', '', { ok: '刪除', danger: true })) {
        if (S.links.some((x) => x.id === l.id)) d.delLk.push(l.id);
        d.links.splice(+ds.ldel, 1);
        saveDraftSoon(); vEdit();
      }
    } else if (ds.cat !== undefined) { lastCat = ds.cat; $$('[data-cat]').forEach((b) => b.classList.toggle('on', b.dataset.cat === lastCat)); vEdit(); }
    else if (ds.cam !== undefined) { $('#fcam').click(); }
    else if (ds.lib !== undefined) { $('#flib').click(); }
  });
  /* 照片 */
  const onFiles = async (inp, gpsWanted) => {
    const files = [...inp.files];
    inp.value = '';
    if (!files.length) return;
    const gpsP = gpsWanted ? getGPS() : Promise.resolve(null);
    const bz = busy('處理照片…');
    let n = 0;
    const gps = await gpsP;
    for (const f of files) {
      try {
        const img = await loadImg(f);
        const full = await scaleImg(img, 1600, 0.82);
        const th = await scaleImg(img, 360, 0.7);
        const rec = { id: C.uid(), panelId: p.id, cat: lastCat, time: Date.now() + n, w: full.w, h: full.h, blob: full.blob, thumb: th.blob };
        if (gps) { rec.lat = gps.lat; rec.lon = gps.lon; rec.acc = gps.acc; }
        d.newPhotos.push(rec); n++;
      } catch (err) { toast(err.message || '照片處理失敗', true); }
    }
    bz.end();
    if (n) { toast(`已加入 ${n} 張照片（儲存後生效）`); saveDraftSoon(); }
    vEdit();
  };
  const fc = $('#fcam'), fl = $('#flib');
  if (fc) { fc.onchange = () => onFiles(fc, true); fl.onchange = () => onFiles(fl, false); }
  $$('[data-eph]', root).forEach((el) => { el.onclick = () => editPhoto(el.dataset.eph, false); });
  $$('[data-nph]', root).forEach((el) => { el.onclick = () => editPhoto(el.dataset.nph, true); });
  loadThumbs(root);
  $$('img[data-np]', root).forEach((im) => { const r = d.newPhotos.find((x) => x.id === im.dataset.np); if (r) { const u = URL.createObjectURL(r.thumb); urls.push(u); im.src = u; } });
}
function supplyOf(b) {
  const d = ED;
  if (d.supply && d.supply[b.id]) return d.supply[b.id];
  return S.panels.filter((q) => q.parentBreakerId === b.id && q.parentId === d.panel.id).map((q) => q.id);
}
function nextBkNo(from) {
  const used = new Set(ED.breakers.map((b) => b.no));
  const m = String(from || (ED.breakers.length ? ED.breakers[ED.breakers.length - 1].no : '')).match(/^(.*?)(\d+)$/);
  let pre = m ? m[1] : 'CB', n = m ? +m[2] : 0, w = m ? m[2].length : 1;
  do { n++; } while (used.has(pre + String(n).padStart(w, '0')));
  return pre + String(n).padStart(w, '0');
}
async function addLoc(level, v) {
  const p = ED.panel;
  if (level === 'building') { if (!LOCS.find((x) => x.name === v)) LOCS.push({ name: v, floors: [] }); }
  else if (level === 'floor') { const L = LOCS.find((x) => x.name === p.building); if (L && !L.floors.find((x) => x.name === v)) L.floors.push({ name: v, areas: [] }); else if (!L) LOCS.push({ name: p.building, floors: [{ name: v, areas: [] }] }); }
  else { let L = LOCS.find((x) => x.name === p.building); if (!L) { L = { name: p.building, floors: [] }; LOCS.push(L); } let F = L.floors.find((x) => x.name === p.floor); if (!F) { F = { name: p.floor, areas: [] }; L.floors.push(F); } if (!F.areas.includes(v)) F.areas.push(v); }
  await saveLocs();
}

/* 儲存 */
async function saveEdit() {
  const d = ED, p = d.panel;
  const fromGuide = d.mode === 'guide';
  if (!fromGuide) readFields($('#view'));
  const err = edMissingCheck();
  if (err) { toast(err, true); if (d.mode === 'full') { d.step = 0; vEdit(); } return; }
  if (!p.isRoot && p.parentId === p.id) { toast('上級電盤不能是自己', true); return; }
  // 重複編號提醒
  if (p.code && S.panels.some((q) => q.id !== p.id && q.code === p.code)) {
    const ok = await confirmP('編號重複', `已有其他電盤使用編號「${p.code}」，仍要儲存嗎？`, { ok: '仍要儲存' });
    if (!ok) return;
  }
  // 迴路編號重複
  const nos = d.breakers.map((b) => b.no).filter(Boolean);
  if (new Set(nos).size !== nos.length) { toast('同一電盤內有重複的迴路編號', true); if (d.mode === 'full') { d.step = 3; vEdit(); } return; }
  // 環狀檢查
  const par = new Map(S.panels.map((q) => [q.id, q.parentId || '']));
  par.set(p.id, C.isSrc(p) ? '' : p.parentId || '');
  d.breakers.forEach((b) => supplyOf(b).forEach((cid) => { if (par.has(cid)) par.set(cid, p.id); }));
  for (const start of par.keys()) {
    let c = start; const seen = new Set();
    while (c && par.has(c)) { if (seen.has(c)) { toast('供電關係形成環狀，請檢查上級電盤與下級電盤的設定', true); return; } seen.add(c); c = par.get(c); }
  }
  const now = Date.now();
  const pn = Object.assign({}, p, { updatedAt: now });
  delete pn.__id;
  if (pn.kind === '台電受電盤') pn.isRoot = false;
  if (C.isSrc(pn)) { pn.parentId = ''; pn.parentBreakerId = ''; }
  const plan0 = X.planByLoc.get(C.planKey(pn.building, pn.floor));
  if (pn.pin && (!plan0 || pn.pin.planId !== plan0.id)) pn.pin = null;
  pn.unsure = (pn.unsure || []).filter((k) => !C.isFilled(pn, k, edCtx()));
  if (pn.kind !== '變壓器盤') { ['priV', 'capacityKva', 'conn', 'tType', 'impedance'].forEach((k) => { delete pn[k]; }); }
  if (!pn.parentId) pn.parentBreakerId = '';
  else if (pn.parentBreakerId && !(X.bkBy.get(pn.parentId) || []).some((b) => b.id === pn.parentBreakerId)) pn.parentBreakerId = '';
  const ops = [{ s: 'panels', put: pn }];
  d.delBk.forEach((id) => ops.push({ s: 'breakers', del: id }));
  const kept = d.breakers.filter((b) => b.no || b.loadName || b.rating || b.loadCat);
  const keptIds = new Set(kept.map((b) => b.id));
  kept.forEach((b) => ops.push({ s: 'breakers', put: Object.assign({}, b, { panelId: p.id }) }));
  // 下級電盤的供電迴路
  const touched = new Map();
  const upd = (cid, fn) => { const q = touched.get(cid) || Object.assign({}, X.byId.get(cid)); fn(q); q.updatedAt = now; touched.set(cid, q); };
  S.panels.forEach((q) => {
    if (q.parentId === p.id && q.parentBreakerId && (!keptIds.has(q.parentBreakerId))) upd(q.id, (z) => { z.parentBreakerId = ''; });
  });
  d.breakers.forEach((b) => {
    if (!keptIds.has(b.id)) return;
    const want = supplyOf(b);
    S.panels.forEach((q) => { if (q.parentBreakerId === b.id && q.parentId === p.id && !want.includes(q.id)) upd(q.id, (z) => { z.parentBreakerId = ''; }); });
    want.forEach((cid) => { const q = X.byId.get(cid); if (q && (q.parentId !== p.id || q.parentBreakerId !== b.id)) upd(cid, (z) => { z.parentId = p.id; z.parentBreakerId = b.id; z.isRoot = false; }); });
  });
  touched.forEach((q, id) => { if (id !== p.id) ops.push({ s: 'panels', put: q }); });
  d.delLk.forEach((id) => ops.push({ s: 'links', del: id }));
  d.links.filter((l) => l.a && l.b && l.type !== undefined).forEach((l) => ops.push({ s: 'links', put: l }));
  Object.keys(d.catEdits || {}).forEach((id) => { const m = S.photos.find((x) => x.id === id); if (m && !d.delPh.includes(id)) ops.push({ s: 'photos', put: Object.assign({}, m, { cat: d.catEdits[id] }) }); });
  d.delPh.forEach((id) => { ops.push({ s: 'photos', del: id }); ops.push({ s: 'photoData', del: id }); });
  (d.editedPh || []).forEach((r) => { if (!d.delPh.includes(r.id)) { ops.push({ s: 'photoData', put: { id: r.id, blob: r.blob, thumb: r.thumb } }); } });
  d.newPhotos.forEach((r) => {
    ops.push({ s: 'photoData', put: { id: r.id, blob: r.blob, thumb: r.thumb } });
    const m = { id: r.id, panelId: p.id, cat: r.cat, time: r.time, w: r.w, h: r.h };
    if (r.lat != null) { m.lat = r.lat; m.lon = r.lon; m.acc = r.acc; }
    ops.push({ s: 'photos', put: m });
  });
  const btn = $('#sv') || { disabled: false }; btn.disabled = true;
  try {
    await DB.batch(ops);
    await DB.delKV('draft');
    await reload();
    const wasNew = d.isNew;
    ED = null;
    toast('已儲存');
    if (wasNew && (d.mode === 'quick' || d.mode === 'guide')) {
      const more = await menuP('已儲存，接下來？', [{ label: '＋ 再新增一面', sub: '位置會帶入上一面的設定', val: 'new' }, { label: '查看此電盤', val: 'view' }, { label: '回到清單', val: 'list' }]);
      navStack = [];
      if (more === 'new') { return startEdit(); }
      if (more === 'view') return go('detail', { id: p.id });
      return go('list');
    }
    navStack = navStack.filter((r) => r.name !== 'edit');
    const prev = navStack[navStack.length - 1];
    if (prev && prev.name === 'detail') { navStack.pop(); go('detail', { id: p.id }); } else { navStack = []; go('detail', { id: p.id }); }
  } catch (e) {
    btn.disabled = false;
    if (fromGuide) { document.body.classList.add('ed'); }
    toast('儲存失敗：' + (e && e.message ? e.message : e), true);
  }
}

/* ---------- 照片：檢視 / 標註 ---------- */
const COLORS = ['#ff2d2d', '#ffd400', '#2dd36f', '#2d8cff', '#ffffff'];
function annotate(blob) {
  return new Promise(async (res) => {
    let img;
    try { img = await loadImg(blob); } catch (e) { toast(e.message, true); return res(null); }
    const W = img.naturalWidth, H = img.naturalHeight;
    const shapes = [];
    let tool = 'circle', color = COLORS[0], cur = null;
    sheetP(`<div class="imgwrap"><canvas id="cv"></canvas></div>
      <div class="bar" id="tb"><button class="btn on" data-t="circle">⭕ 圈選</button><button class="btn" data-t="arrow">➡️ 箭頭</button><button class="btn" data-t="text">🔤 文字</button>
      <button class="btn" data-undo>↩︎ 復原</button></div>
      <div class="bar">${COLORS.map((c, i) => `<button class="dot ${i === 0 ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>
      <div class="bar"><button class="btn" data-x="0">取消</button><button class="btn on" data-x="1">完成</button></div>`,
    (mb, done) => {
      const cv = $('#cv', mb), ctx = cv.getContext('2d');
      cv.width = W; cv.height = H;
      const lw = Math.max(4, Math.round(Math.max(W, H) / 170));
      const fs = Math.max(28, Math.round(Math.max(W, H) / 28));
      const drawShape = (s) => {
        ctx.strokeStyle = ctx.fillStyle = s.c; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        if (s.t === 'circle') {
          const cx = (s.x1 + s.x2) / 2, cy = (s.y1 + s.y2) / 2, rx = Math.abs(s.x2 - s.x1) / 2, ry = Math.abs(s.y2 - s.y1) / 2;
          ctx.beginPath(); ctx.ellipse(cx, cy, Math.max(rx, 2), Math.max(ry, 2), 0, 0, Math.PI * 2); ctx.stroke();
        } else if (s.t === 'arrow') {
          const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1), L = lw * 5;
          ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(s.x2, s.y2); ctx.lineTo(s.x2 - L * Math.cos(a - 0.45), s.y2 - L * Math.sin(a - 0.45)); ctx.lineTo(s.x2 - L * Math.cos(a + 0.45), s.y2 - L * Math.sin(a + 0.45)); ctx.closePath(); ctx.fill();
        } else if (s.t === 'text') {
          ctx.font = `700 ${fs}px -apple-system,"PingFang TC",sans-serif`; ctx.textBaseline = 'top';
          ctx.lineWidth = Math.max(3, fs / 8); ctx.strokeStyle = s.c === '#ffffff' || s.c === '#ffd400' ? '#000' : '#fff';
          ctx.strokeText(s.s, s.x1, s.y1); ctx.fillText(s.s, s.x1, s.y1);
        }
      };
      const redraw = () => { ctx.drawImage(img, 0, 0, W, H); shapes.forEach(drawShape); if (cur) drawShape(cur); };
      redraw();
      const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height]; };
      cv.addEventListener('pointerdown', async (e) => {
        e.preventDefault();
        const [x, y] = pt(e);
        if (tool === 'text') {
          const v = await askText('輸入標註文字', '');
          if (v && v.trim()) { shapes.push({ t: 'text', c: color, x1: x, y1: y, s: v.trim() }); redraw(); }
          return;
        }
        cv.setPointerCapture(e.pointerId);
        cur = { t: tool, c: color, x1: x, y1: y, x2: x, y2: y };
      });
      cv.addEventListener('pointermove', (e) => { if (!cur) return; const [x, y] = pt(e); cur.x2 = x; cur.y2 = y; redraw(); });
      const end = () => { if (!cur) return; if (Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) > lw * 2) shapes.push(cur); cur = null; redraw(); };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
      mb.addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.t) { tool = b.dataset.t; $$('[data-t]', mb).forEach((x) => x.classList.toggle('on', x === b)); }
        else if (b.dataset.c) { color = b.dataset.c; $$('[data-c]', mb).forEach((x) => x.classList.toggle('on', x === b)); }
        else if (b.dataset.undo !== undefined) { shapes.pop(); redraw(); }
        else if (b.dataset.x === '0') { if (!shapes.length || await confirmP('放棄標註？', '', { ok: '放棄', danger: true })) done(null); }
        else if (b.dataset.x === '1') {
          if (!shapes.length) return done(null);
          try {
            const out = await canvasBlob(cv, 0.86);
            const im2 = await loadImg(out);
            const th = await scaleImg(im2, 360, 0.7);
            done({ blob: out, thumb: th.blob, w: W, h: H });
          } catch (er) { toast(er.message, true); done(null); }
        }
      });
    }, { full: true }).then(res);
  });
}
function metaLine(m) {
  return `${C.fmtT(m.time)}${m.lat != null ? `　<a href="https://maps.apple.com/?ll=${m.lat},${m.lon}&q=照片位置" target="_blank" rel="noopener">GPS ${m.lat.toFixed(5)}, ${m.lon.toFixed(5)}（±${m.acc}m）</a>` : '　無 GPS'}`;
}
/* 編輯模式中的照片（尚未存檔或已存在） */
async function editPhoto(id, isNew) {
  const d = ED;
  const rec = isNew ? d.newPhotos.find((x) => x.id === id) : S.photos.find((x) => x.id === id);
  if (!rec) return;
  let blob;
  if (isNew) blob = (d.editedMap && d.editedMap[id]) || rec.blob;
  else { const pd = (d.editedPh || []).find((x) => x.id === id); blob = pd ? pd.blob : (await DB.getPhoto(id)).blob; }
  const u = URL.createObjectURL(blob);
  const act = await sheetP(`<div class="imgwrap"><img src="${u}"></div><div class="meta">${metaLine(rec)}<br>分類：${h(rec.cat)}</div>
    <div class="bar"><button class="btn" data-a="close">關閉</button><button class="btn" data-a="ann">✏️ 標註</button><button class="btn" data-a="cat">分類</button><button class="btn red" data-a="del">刪除</button></div>`,
  (mb, done) => mb.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b) done(b.dataset.a); }), { full: true });
  URL.revokeObjectURL(u);
  if (act === 'ann') {
    const r = await annotate(blob);
    if (r) {
      if (isNew) { rec.blob = r.blob; rec.thumb = r.thumb; rec.w = r.w; rec.h = r.h; }
      else { d.editedPh = (d.editedPh || []).filter((x) => x.id !== id); d.editedPh.push({ id, blob: r.blob, thumb: r.thumb }); }
      toast('標註完成（儲存後生效）'); saveDraftSoon(); vEdit();
    } else editPhoto(id, isNew);
  } else if (act === 'cat') {
    const c = await menuP('照片分類', O.photoCat.map((x) => ({ label: x, val: x })));
    if (c) { if (isNew) rec.cat = c; else { d.catEdits = d.catEdits || {}; d.catEdits[id] = c; } saveDraftSoon(); }
    vEdit();
  } else if (act === 'del') {
    if (await confirmP('刪除這張照片？', '', { ok: '刪除', danger: true })) {
      if (isNew) d.newPhotos = d.newPhotos.filter((x) => x.id !== id); else d.delPh.push(id);
      saveDraftSoon();
    }
    vEdit();
  } else vEdit();
}
/* 詳細頁照片檢視（直接寫入資料庫） */
async function viewPhoto(id, ids) {
  let i = Math.max(0, ids.indexOf(id));
  for (;;) {
    const m = S.photos.find((x) => x.id === ids[i]);
    if (!m) return;
    const rec = await DB.getPhoto(m.id);
    const u = rec ? URL.createObjectURL(rec.blob) : '';
    const act = await sheetP(`<div class="imgwrap"><img src="${u}"></div><div class="meta">${i + 1} / ${ids.length}　${h(m.cat)}<br>${metaLine(m)}</div>
      <div class="bar"><button class="btn" data-a="prev" ${i === 0 ? 'disabled' : ''}>‹</button><button class="btn" data-a="close">關閉</button><button class="btn" data-a="next" ${i === ids.length - 1 ? 'disabled' : ''}>›</button></div>
      <div class="bar"><button class="btn" data-a="ann">✏️ 標註</button><button class="btn" data-a="cat">分類</button><button class="btn" data-a="share">分享</button><button class="btn red" data-a="del">刪除</button></div>`,
    (mb, done) => mb.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) done(b.dataset.a); }), { full: true });
    if (u) URL.revokeObjectURL(u);
    if (act === 'prev') i--;
    else if (act === 'next') i++;
    else if (act === 'ann' && rec) {
      const r = await annotate(rec.blob);
      if (r) { try { await DB.batch([{ s: 'photoData', put: { id: m.id, blob: r.blob, thumb: r.thumb } }]); toast('已儲存標註'); } catch (e) { toast('儲存失敗：' + e.message, true); } }
    } else if (act === 'cat') {
      const c = await menuP('照片分類', O.photoCat.map((x) => ({ label: x, val: x })));
      if (c) { m.cat = c; await DB.batch([{ s: 'photos', put: m }]); X = C.index(S); }
    } else if (act === 'share' && rec) {
      try { const f = new File([rec.blob], `${(X.byId.get(m.panelId) || {}).code || 'photo'}_${m.cat}_${m.id.slice(-4)}.jpg`, { type: 'image/jpeg' }); await navigator.share({ files: [f] }); } catch (e) { /* 取消 */ }
    } else if (act === 'del') {
      if (await confirmP('刪除這張照片？', '', { ok: '刪除', danger: true })) {
        await DB.batch([{ s: 'photos', del: m.id }, { s: 'photoData', del: m.id }]);
        await reload(); ids = ids.filter((x) => x !== m.id);
        if (!ids.length) { render(); return; }
        i = Math.min(i, ids.length - 1);
      }
    } else { render(); return; }
  }
}

/* ---------- 匯出 / 備份 ---------- */
async function doExcel() {
  if (!S.panels.length) return toast('目前沒有資料', true);
  try {
    const blob = await U.xlsx(C.sheets(X));
    offerFile(blob, `電盤清單_${stamp()}.xlsx`, `${S.panels.length} 面電盤`);
  } catch (e) { toast('匯出失敗：' + e.message, true); }
}
async function doCSV() {
  if (!S.panels.length) return toast('目前沒有資料', true);
  const sh = C.sheets(X);
  const which = await menuP('匯出哪一份 CSV？', sh.map((s, i) => ({ label: s.name, sub: `${s.rows.length - 1} 列`, val: i })));
  if (which === null) return;
  const csv = '\ufeff' + sh[which].rows.map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  offerFile(new Blob([csv], { type: 'text/csv' }), `${sh[which].name}_${stamp()}.csv`);
}
async function doBackup() {
  const bz = busy('準備備份…');
  try {
    const all = await DB.loadAll();
    const locs = (await DB.getKV('locs')) || [];
    const entries = [];
    entries.push({ name: 'manifest.json', data: JSON.stringify({ app: 'panel-app', version: VERSION, created: Date.now(), panels: all.panels.length, photos: all.photos.length, plans: (all.plans || []).length }) });
    entries.push({ name: 'data.json', data: JSON.stringify({ panels: all.panels, breakers: all.breakers, links: all.links, photos: all.photos, plans: all.plans || [], locs }) });
    let n = 0;
    for (const ph of all.photos) {
      const rec = await DB.getPhoto(ph.id);
      if (rec) { entries.push({ name: `photos/${ph.id}.jpg`, data: rec.blob }); if (rec.thumb) entries.push({ name: `thumbs/${ph.id}.jpg`, data: rec.thumb }); }
      if (++n % 10 === 0) { bz.set(`讀取照片 ${n} / ${all.photos.length}`, n / all.photos.length * 80); await sleep(0); }
    }
    for (const pl of all.plans || []) { const r = await DB.getPlanData(pl.id); if (r) { entries.push({ name: `plans/${pl.id}.jpg`, data: r.blob }); if (r.thumb) entries.push({ name: `planthumbs/${pl.id}.jpg`, data: r.thumb }); } }
    bz.set('打包中…', 90);
    const blob = await U.zipBuild(entries);
    bz.end();
    await DB.setKV('lastBackup', Date.now());
    await offerFile(blob, `電盤備份_${stamp()}.panelbak`, `${all.panels.length} 面電盤、${all.photos.length} 張照片`);
    render();
  } catch (e) { bz.end(); toast('備份失敗：' + (e && e.message ? e.message : e), true); }
}
async function doRestore(file) {
  if (!file) return;
  const bz = busy('讀取備份檔…');
  try {
    const z = await U.zipRead(file);
    const dj = await z.get('data.json');
    if (!dj) throw new Error('備份檔缺少資料，可能不是本 APP 的備份');
    const data = JSON.parse(await dj.text());
    if (!Array.isArray(data.panels)) throw new Error('備份檔格式不正確');
    bz.end();
    const mode = await menuP(`備份內容：${data.panels.length} 面電盤、${(data.photos || []).length} 張照片${(data.plans || []).length ? '、' + data.plans.length + ' 張平面圖' : ''}`, [
      { label: '合併匯入', sub: '保留目前資料，相同項目以備份檔為準', val: 'merge' },
      { label: '取代全部資料', sub: '先清空目前資料再還原（建議先備份目前資料）', val: 'replace', red: true }]);
    if (!mode) return;
    if (mode === 'replace' && !(await confirmP('確定取代全部？', '目前手機內的所有電盤與照片都會被刪除，無法復原。', { ok: '取代', danger: true }))) return;
    const b2 = busy('還原中…');
    try {
      if (mode === 'replace') await DB.clearAll();
      const ops = [];
      ['panels', 'breakers', 'links', 'photos', 'plans'].forEach((s) => (data[s] || []).forEach((x) => ops.push({ s, put: x })));
      for (let i = 0; i < ops.length; i += 500) await DB.batch(ops.slice(i, i + 500));
      const ph = data.photos || [];
      for (let i = 0; i < ph.length; i++) {
        const blob = await z.get(`photos/${ph[i].id}.jpg`);
        if (!blob) continue;
        const th = await z.get(`thumbs/${ph[i].id}.jpg`);
        const typed = new Blob([blob], { type: 'image/jpeg' });
        await DB.batch([{ s: 'photoData', put: { id: ph[i].id, blob: typed, thumb: th ? new Blob([th], { type: 'image/jpeg' }) : typed } }]);
        if (i % 5 === 0) { b2.set(`還原照片 ${i + 1} / ${ph.length}`, (i + 1) / ph.length * 100); await sleep(0); }
      }
      for (const pl of data.plans || []) {
        const blob = await z.get(`plans/${pl.id}.jpg`); if (!blob) continue;
        const th = await z.get(`planthumbs/${pl.id}.jpg`);
        const typed = new Blob([blob], { type: 'image/jpeg' });
        await DB.batch([{ s: 'planData', put: { id: pl.id, blob: typed, thumb: th ? new Blob([th], { type: 'image/jpeg' }) : typed } }]);
      }
      if (Array.isArray(data.locs)) {
        if (mode === 'replace') LOCS = data.locs;
        else data.locs.forEach((L) => { const e = LOCS.find((x) => x.name === L.name); if (!e) LOCS.push(L); else L.floors.forEach((F) => { const ef = e.floors.find((x) => x.name === F.name); if (!ef) e.floors.push(F); else F.areas.forEach((a) => { if (!ef.areas.includes(a)) ef.areas.push(a); }); }); });
        await saveLocs();
      }
      await reload();
      b2.end();
      toast('還原完成');
      go('list');
    } catch (e) { b2.end(); toast('還原失敗：' + (e && e.message ? e.message : e), true); await reload().catch(() => {}); }
  } catch (e) { bz.end(); toast(e.message || '無法讀取備份檔', true); }
}

/* 供電樹狀圖輸出（Canvas 繪製） */
function treeLayout() {
  const R = C.roots(X);
  const rows = C.treeRows(R.sources, X, null);
  const orows = C.treeRows(R.orphans, X, null);
  const items = [];
  if (rows.length) { items.push({ head: `電源端（${R.sources.length}）` }); rows.forEach((r) => items.push({ r })); }
  if (orows.length) { items.push({ head: `未連接上級的電盤（${R.orphans.length}）` }); orows.forEach((r) => items.push({ r })); }
  return items;
}
function drawTreeItems(ctx, items, W, y0, RH, title) {
  const FONT = '-apple-system,"PingFang TC","Noto Sans TC",sans-serif';
  let y = y0;
  if (title) { ctx.fillStyle = '#111'; ctx.font = `700 30px ${FONT}`; ctx.textBaseline = 'middle'; ctx.fillText(title, 40, y + 28); y += 64; }
  items.forEach((it) => {
    if (it.head) { ctx.fillStyle = '#0b5cab'; ctx.font = `700 22px ${FONT}`; ctx.textBaseline = 'middle'; ctx.fillText(it.head, 40, y + RH / 2); y += RH; return; }
    const r = it.r, p = X.byId.get(r.id), IND = 34;
    const x = 40 + r.depth * IND, cy = y + RH / 2;
    ctx.strokeStyle = '#b8c2cf'; ctx.lineWidth = 2;
    r.guides.forEach((on, gi) => { if (on) { const gx = 40 + (gi + 1) * IND - IND / 2 + 0; ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + RH); ctx.stroke(); } });
    if (r.depth > 0) {
      const gx = x - IND / 2;
      ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, cy); ctx.lineTo(x - 4, cy); ctx.stroke();
      if (!r.isLast) { ctx.beginPath(); ctx.moveTo(gx, cy); ctx.lineTo(gx, y + RH); ctx.stroke(); }
    }
    const pb = p.parentBreakerId ? X.bkById.get(p.parentBreakerId) : null;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.isSrc(p) ? '#0b5cab' : '#111'; ctx.font = `600 22px ${FONT}`;
    const t1 = C.label(p);
    ctx.fillText(t1, x, cy - 9);
    const w1 = ctx.measureText(t1).width;
    ctx.fillStyle = '#6b7686'; ctx.font = `18px ${FONT}`;
    ctx.fillText([p.kind, C.locText(p), pb ? '◂' + pb.no : '', C.voltText(p)].filter(Boolean).join('  '), x, cy + 14);
    if ((X.lkBy.get(r.id) || []).length) { ctx.fillStyle = '#b26a00'; ctx.font = `600 18px ${FONT}`; ctx.fillText('⇄', x + w1 + 8, cy - 9); }
    y += RH;
  });
  return y;
}
async function doTreeImage() {
  const items = treeLayout();
  if (!S.panels.length) return toast('目前沒有資料', true);
  const RH = 54, W = 1240, H = 64 + items.length * RH + 40;
  if (H > 14000) return toast('電盤太多，單張圖片放不下，請改用 PDF', true);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  drawTreeItems(ctx, items, W, 10, RH, `供電樹狀圖　${todayStr()}`);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  if (!blob) return toast('圖片產生失敗', true);
  offerFile(blob, `供電樹狀圖_${stamp()}.png`);
}
async function doTreePDF() {
  if (!S.panels.length) return toast('目前沒有資料', true);
  const items = treeLayout();
  const RH = 54, W = 1240, PH = 1754, per = Math.floor((PH - 120) / RH);
  const pages = [];
  const bz = busy('產生 PDF…');
  try {
    for (let i = 0, pg = 0; i < items.length; i += per, pg++) {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = PH;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, PH);
      const slice = items.slice(i, i + per);
      drawTreeItems(ctx, slice, W, 30, RH, pg === 0 ? `供電樹狀圖　${todayStr()}` : `供電樹狀圖（續）`);
      ctx.fillStyle = '#999'; ctx.font = '18px sans-serif'; ctx.fillText(`第 ${pg + 1} 頁`, W - 120, PH - 30);
      const jb = await canvasBlob(cv, 0.9);
      pages.push({ jpeg: new Uint8Array(await jb.arrayBuffer()), w: W, h: PH });
      bz.set(`第 ${pg + 1} 頁`, Math.min(95, (i + per) / items.length * 100)); await sleep(0);
    }
    bz.end();
    offerFile(U.pdfFromJpegs(pages), `供電樹狀圖_${stamp()}.pdf`, `${pages.length} 頁`);
  } catch (e) { bz.end(); toast('PDF 產生失敗：' + e.message, true); }
}

function backupAge(last) { return last ? Math.floor((Date.now() - last) / 86400000) : null; }
async function vExport() {
  const seq = renderSeq;
  setHdr('匯出與備份');
  const last = await DB.getKV('lastBackup');
  if (seq !== renderSeq) return;
  const age = backupAge(last);
  $('#view').innerHTML = `
    <div class="card"><h2>完整備份（含照片）</h2>
      <p class="muted" style="margin-top:0">資料只存在這支手機。換手機、重裝 APP 或清除 Safari 資料前，一定要先備份。</p>
      <p style="margin:0 0 10px">上次備份：<b style="color:${last && age <= 7 ? 'var(--grn)' : 'var(--red)'}">${last ? C.fmtT(last) + `（${age === 0 ? '今天' : age + ' 天前'}）` : '從未備份'}</b></p>
      <button class="btn pri blk" id="xb">產生備份檔</button>
      <button class="btn blk" id="xr" style="margin-top:8px">從備份檔還原…</button><input type="file" id="xf" hidden></div>
    <div class="card"><h2>Excel／CSV</h2>
      <button class="btn blk" id="xx">Excel（電盤清單、迴路明細、電盤關聯）</button>
      <button class="btn blk" id="xc" style="margin-top:8px">CSV（單一表格）</button></div>
    <div class="card"><h2>供電樹狀圖</h2>
      <button class="btn blk" id="xi">匯出為圖片（PNG）</button>
      <button class="btn blk" id="xp" style="margin-top:8px">匯出為 PDF</button></div>`;
  $('#xb').onclick = doBackup;
  $('#xx').onclick = doExcel;
  $('#xc').onclick = doCSV;
  $('#xi').onclick = doTreeImage;
  $('#xp').onclick = doTreePDF;
  $('#xr').onclick = () => $('#xf').click();
  $('#xf').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; doRestore(f); };
}

/* ---------- 平面圖 ---------- */
async function vPlans() {
  setHdr('廠區平面圖', '', '');
  const rows = [];
  LOCS.forEach((L) => L.floors.forEach((F) => rows.push({ b: L.name, f: F.name })));
  S.plans.forEach((pl) => { if (!rows.find((r) => r.b === pl.building && r.f === pl.floor)) rows.push({ b: pl.building, f: pl.floor }); });
  const nPin = (pl) => S.panels.filter((p) => p.pin && p.pin.planId === pl.id).length;
  const nHere = (b, f) => S.panels.filter((p) => p.building === b && p.floor === f).length;
  $('#view').innerHTML = !rows.length
    ? '<div class="empty"><p>還沒有棟別／樓層清單</p><p class="muted">平面圖是依「棟別＋樓層」綁定。請先到「設定」建立棟別與樓層。</p><button class="btn pri" id="gs">前往設定</button></div>'
    : `<div class="muted" style="margin:0 2px 8px">每個「棟別＋樓層」可匯入一張平面圖（PNG／JPG），再在圖上標記電盤位置。</div>
      ${LOCS.map((L) => `<div class="card"><h2>${h(L.name)}</h2>${L.floors.map((F) => { const pl = X.planByLoc.get(C.planKey(L.name, F.name)); return `<div class="item" data-pl="${h(L.name)}|${h(F.name)}"><div class="t1">${h(F.name)}</div><div class="t2">${pl ? `已匯入平面圖　📍 ${nPin(pl)} / ${nHere(L.name, F.name)} 面已標記` : `尚未匯入平面圖　此樓層 ${nHere(L.name, F.name)} 面電盤`}</div></div>`; }).join('') || '<div class="muted">此棟尚無樓層</div>'}</div>`).join('')}`;
  if ($('#gs')) $('#gs').onclick = () => go('settings');
  $('#view').onclick = async (e) => {
    const it = e.target.closest('[data-pl]'); if (!it) return;
    const [b, f] = it.dataset.pl.split('|');
    const pl = X.planByLoc.get(C.planKey(b, f));
    if (pl) go('plan', { id: pl.id }, true);
    else importPlan(b, f);
  };
}
function importPlan(b, f, replaceId) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/*';
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    const bz = busy('處理平面圖…');
    try {
      const img = await loadImg(file);
      const full = await scaleImg(img, 3200, 0.86);
      const th = await scaleImg(img, 360, 0.7);
      const id = replaceId || C.uid();
      const meta = { id, building: b, floor: f, w: full.w, h: full.h, time: Date.now() };
      await DB.batch([{ s: 'planData', put: { id, blob: full.blob, thumb: th.blob } }, { s: 'plans', put: meta }]);
      await reload();
      bz.end();
      toast('平面圖已匯入');
      if (route.name === 'plans') go('plan', { id }, true); else render();
    } catch (e) { bz.end(); toast('匯入失敗：' + (e && e.message ? e.message : e), true); }
  };
  inp.click();
}
/* 平面圖檢視器（縮放、平移、釘選）。mode: 'view' | 'pick'（挑選位置，回傳 {planId,x,y}） */
async function planViewer(pl, o) {
  o = o || {};
  const rec = await DB.getPlanData(pl.id);
  if (!rec) { toast('找不到平面圖檔案', true); return null; }
  const url = URL.createObjectURL(rec.blob);
  const pick = o.mode === 'pick';
  const pinsHere = () => S.panels.filter((p) => p.pin && p.pin.planId === pl.id && (!pick || p.id !== o.panel.id));
  return new Promise((resolve) => {
    sheetP(`<div class="pvhead"><b>${h(pl.building)} ${h(pl.floor)}</b><span class="muted" id="pvhint" style="color:#bbb"></span></div>
      <div class="imgwrap pv" id="pvbox"><div id="pvstage" style="position:relative;transform-origin:0 0;touch-action:none"><img id="pvimg" src="${url}" draggable="false" style="display:block;max-width:none"><div id="pvpins"></div></div></div>
      <div class="bar">${pick ? '<button class="btn" data-a="cancel">取消</button><button class="btn on" data-a="ok" disabled id="pvok">確定位置</button>'
        : '<button class="btn" data-a="close">關閉</button>'}<button class="btn" data-a="fit">全圖</button></div>`,
    (mb, done) => {
      const box = $('#pvbox', mb), stage = $('#pvstage', mb), img = $('#pvimg', mb), pins = $('#pvpins', mb), hint = $('#pvhint', mb);
      let sc = 1, tx = 0, ty = 0, minSc = 1, sel = pick && o.panel.pin && o.panel.pin.planId === pl.id ? { x: o.panel.pin.x, y: o.panel.pin.y } : null, focus = o.focus || null, cardId = null;
      hint.textContent = pick ? '　點圖放置釘選，雙指縮放' : '　雙指縮放、點釘選看電盤';
      const apply = () => { stage.style.transform = `translate(${tx}px,${ty}px) scale(${sc})`; pins.querySelectorAll('.pin').forEach((el) => { el.style.transform = `translate(-50%,-100%) scale(${sc > 0 ? 1 / sc : 1})`; }); };
      const clamp = () => {
        const bw = box.clientWidth || 360, bh = box.clientHeight || 480, W = pl.w * sc, H = pl.h * sc;
        tx = W <= bw ? (bw - W) / 2 : Math.min(0, Math.max(bw - W, tx));
        ty = H <= bh ? (bh - H) / 2 : Math.min(0, Math.max(bh - H, ty));
      };
      const fit = () => { const bw = box.clientWidth || 360, bh = box.clientHeight || 480; sc = minSc = Math.max(0.01, Math.min(bw / pl.w, bh / pl.h)); clamp(); apply(); };
      const drawPins = () => {
        pins.innerHTML = pinsHere().map((p) => `<div class="pin ${p.id === focus ? 'foc' : ''} ${C.unsureLeft(p, X).length || C.missing(p, X).length ? 'inc' : ''} ${p.status === '異常' ? 'bad' : ''}" data-pid="${p.id}" style="left:${p.pin.x * 100}%;top:${p.pin.y * 100}%"><span>${h(p.code || p.name || '?')}</span></div>`).join('')
          + (sel ? `<div class="pin me" style="left:${sel.x * 100}%;top:${sel.y * 100}%"><span>${h(pick ? (o.panel.code || o.panel.name || '本盤') : '')}</span></div>` : '');
        apply();
      };
      img.style.width = pl.w + 'px'; img.style.height = pl.h + 'px'; stage.style.width = pl.w + 'px'; stage.style.height = pl.h + 'px';
      const start = () => { fit(); drawPins(); if (focus) { const p = X.byId.get(focus); if (p && p.pin && p.pin.planId === pl.id) { sc = Math.max(minSc, Math.min(minSc * 3, 1)); tx = box.clientWidth / 2 - p.pin.x * pl.w * sc; ty = box.clientHeight / 2 - p.pin.y * pl.h * sc; clamp(); apply(); } } };
      // 圖片尺寸已知（pl.w / pl.h），不必等圖片載入完成就可排版與畫釘選
      setTimeout(start, 30);
      const pts = new Map(); let moved = false, g0 = null;
      box.addEventListener('pointerdown', (e) => { box.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = false; g0 = null; });
      box.addEventListener('pointermove', (e) => {
        if (!pts.has(e.pointerId)) return;
        const prev = pts.get(e.pointerId), cur = { x: e.clientX, y: e.clientY };
        if (pts.size === 1) { const dx = cur.x - prev.x, dy = cur.y - prev.y; if (Math.abs(dx) + Math.abs(dy) > 0) { if (Math.hypot(cur.x - (g0 ? g0.sx : prev.x), cur.y - (g0 ? g0.sy : prev.y)) > 6 || moved) moved = true; if (!g0) g0 = { sx: prev.x, sy: prev.y }; tx += dx; ty += dy; clamp(); apply(); } pts.set(e.pointerId, cur); }
        else if (pts.size === 2) {
          const other = [...pts.entries()].find(([id]) => id !== e.pointerId)[1];
          const d0 = Math.hypot(prev.x - other.x, prev.y - other.y), d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
          if (d0 > 0) {
            const r = box.getBoundingClientRect(), cx = (cur.x + other.x) / 2 - r.left, cy = (cur.y + other.y) / 2 - r.top;
            const ns = Math.min(minSc * 12, Math.max(minSc, sc * d1 / d0));
            tx = cx - (cx - tx) * ns / sc; ty = cy - (cy - ty) * ns / sc; sc = ns; clamp(); apply();
          }
          moved = true; pts.set(e.pointerId, cur);
        }
      });
      const up = (e) => {
        if (!pts.has(e.pointerId)) return;
        const wasSingle = pts.size === 1;
        pts.delete(e.pointerId);
        if (wasSingle && !moved) {
          const pin = e.target.closest && e.target.closest('.pin[data-pid]');
          if (pin && !pick) { showCard(pin.dataset.pid); return; }
          if (pick) {
            const r = stage.getBoundingClientRect();
            const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
            if (x >= 0 && x <= 1 && y >= 0 && y <= 1) { sel = { x, y }; drawPins(); $('#pvok', mb).disabled = false; }
          } else hideCard();
        }
      };
      box.addEventListener('pointerup', up); box.addEventListener('pointercancel', (e) => pts.delete(e.pointerId));
      box.addEventListener('wheel', (e) => { e.preventDefault(); const r = box.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top; const ns = Math.min(minSc * 12, Math.max(minSc, sc * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); tx = cx - (cx - tx) * ns / sc; ty = cy - (cy - ty) * ns / sc; sc = ns; clamp(); apply(); }, { passive: false });
      function showCard(id) {
        const p = X.byId.get(id); if (!p) return;
        focus = id; cardId = id; drawPins();
        let c = $('#pvcard', mb);
        if (!c) { c = document.createElement('div'); c.id = 'pvcard'; mb.querySelector('.sheet').insertBefore(c, $('.bar', mb)); }
        const miss = C.missing(p, X).length, us = C.unsureLeft(p, X).length;
        c.innerHTML = `<div class="pvcard"><div style="flex:1;min-width:0"><b>${h(C.label(p))}</b><div class="muted" style="color:#bbb">${h(p.kind || '')}${C.voltText(p) ? '　' + h(C.voltText(p)) : ''}${us ? '　待確認 ' + us : miss ? '　不完整 ' + miss : ''}</div></div><button class="btn on" data-a="open" data-id="${p.id}">詳細</button></div>`;
      }
      function hideCard() { const c = $('#pvcard', mb); if (c) c.innerHTML = ''; focus = null; cardId = null; drawPins(); }
      if (focus) setTimeout(() => showCard(focus), 80);
      mb.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
        const a = b.dataset.a;
        if (a === 'fit') return fit();
        if (a === 'open') return done({ open: b.dataset.id });
        if (a === 'ok') return done(sel ? { planId: pl.id, x: Math.round(sel.x * 10000) / 10000, y: Math.round(sel.y * 10000) / 10000 } : null);
        done(null);
      });
    }, { full: true }).then((r) => { URL.revokeObjectURL(url); resolve(r); });
  });
}
async function pinPicker(plan, panel) { return planViewer(plan, { mode: 'pick', panel }); }

async function vPlan() {
  const seq = renderSeq;
  const pl = X.planById.get(route.id);
  if (!pl) return back();
  setHdr(`${pl.building} ${pl.floor}`, '<button class="hbtn" id="bk">‹ 返回</button>', '<button class="hbtn" id="pm">⋯</button>');
  const here = S.panels.filter((p) => p.building === pl.building && p.floor === pl.floor);
  const pinned = here.filter((p) => p.pin && p.pin.planId === pl.id);
  const unp = here.filter((p) => !(p.pin && p.pin.planId === pl.id));
  $('#view').innerHTML = `<div class="card" style="padding:8px"><div class="planthumb" id="pt"><img id="ptimg" alt="平面圖"><div class="pthint">點擊開啟全螢幕平面圖</div></div></div>
    <div class="stat" style="margin-bottom:12px"><div><b>${here.length}</b><span>此樓層電盤</span></div><div><b>${pinned.length}</b><span>已標記</span></div><div><b>${unp.length}</b><span>未標記</span></div></div>
    ${pinned.length ? `<div class="card"><h2>已標記（${pinned.length}）</h2>${pinned.map((p) => panelItem(p)).join('')}</div>` : ''}
    <div class="card"><h2>未標記（${unp.length}）</h2>${unp.length ? unp.map((p) => `<div class="item"><div class="t1">${h(C.label(p))}</div><div class="t2">${h(p.area || '未填區域')}</div><div class="row" style="margin-top:6px"><button class="btn sm pri" data-pin="${p.id}">📍 標記位置</button><button class="btn sm" data-open="${p.id}">詳細</button></div></div>`).join('') : '<div class="muted">此樓層的電盤都已標記</div>'}</div>`;
  const rec = await DB.getPlanData(pl.id);
  if (seq !== renderSeq) return;
  if (rec) { const u = URL.createObjectURL(rec.thumb || rec.blob); urls.push(u); $('#ptimg').src = u; }
  $('#bk').onclick = back;
  const openViewer = async (focus) => {
    const r = await planViewer(pl, { mode: 'view', focus });
    if (r && r.open) go('detail', { id: r.open }, true);
  };
  $('#pt').onclick = () => openViewer(route.focus);
  if (route.focus) { const f = route.focus; route.focus = null; setTimeout(() => openViewer(f), 50); }
  $('#view').onclick = async (e) => {
    const a = e.target.closest('[data-open]'); if (a) return go('detail', { id: a.dataset.open }, true);
    const b = e.target.closest('[data-pin]');
    if (b) {
      const p = X.byId.get(b.dataset.pin);
      const r = await pinPicker(pl, p);
      if (r && r.planId) { try { await DB.batch([{ s: 'panels', put: Object.assign({}, p, { pin: r, updatedAt: Date.now() }) }]); await reload(); toast('已標記'); render(); } catch (er) { toast('儲存失敗：' + er.message, true); } }
    }
  };
  $('#pm').onclick = async () => {
    const m = await menuP('平面圖', [{ label: '更換平面圖', sub: '電盤的標記位置會保留（以圖上的相對位置），請確認圖面大致相同', val: 'rep' }, { label: '清除全部標記', val: 'clr', red: true }, { label: '刪除此平面圖', val: 'del', red: true }]);
    if (m === 'rep') importPlan(pl.building, pl.floor, pl.id);
    else if (m === 'clr') { if (await confirmP('清除此樓層全部標記？', '電盤資料不受影響，只清除圖上的位置。', { ok: '清除', danger: true })) { await DB.batch(pinned.map((p) => ({ s: 'panels', put: Object.assign({}, p, { pin: null, updatedAt: Date.now() }) }))); await reload(); render(); } }
    else if (m === 'del') { if (await confirmP('刪除平面圖？', `將一併清除 ${pinned.length} 個標記。電盤資料不受影響。`, { ok: '刪除', danger: true })) { await DB.batch([{ s: 'plans', del: pl.id }, { s: 'planData', del: pl.id }].concat(pinned.map((p) => ({ s: 'panels', put: Object.assign({}, p, { pin: null, updatedAt: Date.now() }) })))); await reload(); toast('已刪除'); navStack = []; go('plans'); } }
  };
}

/* ---------- 引導式填寫 ---------- */
/* 每題：key, 標題, 白話說明, 去哪看, 示意（簡圖 SVG key）, 型態 */
const WHERE = {
  front: '盤體正面：門板上通常貼有一張標籤，或用噴漆／貼紙寫著盤名與編號。',
  plate: '盤體銘牌：金屬或貼紙標籤，常在門板內側、側面或最上方，會有廠牌、型號、電壓、容量等。',
  inside: '打開盤門後：最上面或最大的那顆開關是「主開關」，下方一排小開關是「分路開關（迴路）」。',
  sld: '盤門內側常夾有一張「單線圖」或「迴路表」，記載每一路開關接去哪裡。'
};
const GUIDE = [
  { key: 'kind', t: '這是哪一種電盤？', say: '先判斷電盤的角色，後面的問題會依此調整。不確定可選「其他」，或按「不知道」。', where: 'front', ex: '台電進來的第一個盤＝台電受電盤；裡面有大型變壓器＝變壓器盤；一般樓層插座燈具配電＝分電盤。',
    type: 'choice', opts: () => [
      ['台電受電盤', '台電電錶或接戶線進來的第一個盤'], ['高壓盤', '電壓很高（kV 等級）的開關盤'], ['變壓器盤', '裡面有變壓器，把高壓降成低壓'],
      ['低壓主盤', '變壓器後面的大型總配電盤（MDB）'], ['分電盤', '再往下分配到各區域的盤（DB）'], ['動力／控制盤', '馬達、空調、設備專用的盤'], ['發電機／UPS 盤', '備用電源相關'], ['其他', '']] },
  { key: 'name', t: '這面盤叫什麼名字？', say: '請照盤體上看到的名稱填寫。找不到就用「位置＋用途」自己取名，例如「3F 東側分電盤」。', where: 'front', ex: '3F 空調分電盤、低壓主盤 MDB-1', type: 'text', req: true, ph: '例如：3F 空調分電盤' },
  { key: 'code', t: '盤體上有編號嗎？', say: '編號通常是英文加數字，貼在盤體上。沒有編號可以按「不知道」，之後再補。', where: 'front', ex: 'DB-3F-01、MDB-1、T1', type: 'text', ph: '例如：DB-3F-01' },
  { key: 'location', t: '這面盤在哪裡？', say: '依序選棟別、樓層與區域。選項來自「設定」頁建立的清單，也可以現場新增。', where: null, ex: 'A棟 / 2F / 產線A', type: 'location' },
  { key: 'parent', t: '這面盤的電從哪裡來？', say: '找出它的「上一級」電盤。常見做法：沿著進入盤體的粗電纜（或電纜槽）往上追，看接到哪面盤。', where: 'inside', ex: '分電盤的電通常來自低壓主盤的某一個開關。台電進來的盤不需要上級。', type: 'parent' },
  { key: 'phase', t: '這是什麼供電方式？（相數）', say: '看銘牌或盤內單線圖。不確定時：工廠大型盤多為「三相四線」，一般插座照明小盤多為「單相三線」。', where: 'plate', ex: '銘牌上寫 3Φ4W ＝ 三相四線；1Φ3W ＝ 單相三線；1Φ2W ＝ 單相二線', type: 'choice', opts: () => [['三相四線', '3Φ4W，最常見'], ['三相三線', '3Φ3W'], ['單相三線', '1Φ3W'], ['單相二線', '1Φ2W'], ['直流', 'DC'], ['其他', '']] },
  { key: 'priV', t: '變壓器「進來」的電壓是多少？（一次側）', say: '看變壓器盤銘牌，通常標示 HV 或 Primary，數字較大。', where: 'plate', ex: '22.8kV、11.4kV', type: 'volt', only: (p) => C.isTr(p), pri: true },
  { key: 'voltage', t: '電壓是多少？', say: '看銘牌上標示的電壓。三相四線常標示成「線間電壓/相電壓」，例如 380/220V。', where: 'plate', ex: '', type: 'volt' },
  { key: 'capacityKva', t: '變壓器容量是多少 kVA？', say: '看變壓器銘牌上的 kVA 或 Capacity。', where: 'plate', ex: '500、1000、2000', type: 'text', im: 'decimal', only: (p) => C.isTr(p), ph: '例如：1000', unit: 'kVA' },
  { key: 'mainRating', t: '主開關是多大？（A）', say: '打開盤門，找最大、最上方的那顆開關，開關面板上會印數字加 A。', where: 'inside', ex: '100A、400A、1600A', type: 'text', im: 'decimal', only: (p) => !C.isTr(p), ph: '例如：400', unit: 'A' },
  { key: 'scRating', t: '短路容量是多少？（kA）', say: '看盤體銘牌或開關上標示的 kA。這項專業，看不懂可按「不知道」，請機電人員補。', where: 'plate', ex: '25kA、35kA、50kA', type: 'text', im: 'decimal', only: (p) => !C.isTr(p), ph: '例如：25', unit: 'kA' },
  { key: 'panelType', t: '盤體是哪一種外型？', say: '依盤的外觀選擇。', where: 'front', ex: '', type: 'choice', opts: () => [['落地式', '站在地上、人高'], ['壁掛式', '掛在牆上'], ['嵌入式', '嵌在牆裡，只露出門板'], ['抽出式', '開關可整個抽出來'], ['其他', '']] },
  { key: 'brandModel', t: '廠牌與型號？', say: '看銘牌。只填得出一項也可以。', where: 'plate', ex: '士林 SC-400、ABB、Schneider', type: 'brandModel' },
  { key: 'breakers', t: '分路開關（迴路）有哪些？', say: '盤內主開關下方的一排小開關。每個開關通常貼有編號與用途。可以先只填幾個重要的，其餘之後補，也可以拍迴路表照片之後再看。', where: 'sld', ex: 'CB1 / 20A / 一樓日光燈 / 照明', type: 'breakers', only: (p) => !C.isTr(p) },
  { key: 'photo:外觀', t: '拍一張盤體外觀', say: '站遠一點，讓整面盤與周圍環境都入鏡，方便日後辨認。', where: 'front', ex: '', type: 'photo', cat: '外觀', pose: 'front' },
  { key: 'photo:銘牌', t: '拍銘牌', say: '靠近、對焦，確保文字清楚。反光時換個角度。', where: 'plate', ex: '', type: 'photo', cat: '銘牌', pose: 'plate' },
  { key: 'photo:盤內', t: '拍盤內（需打開盤門）', say: '⚠ 若盤門上鎖、貼有高壓警告，請勿自行開啟，按「跳過」。', where: 'inside', ex: '', type: 'photo', cat: '盤內', pose: 'inside', warn: true },
  { key: 'status', t: '目前運轉狀況？', say: '看盤上的指示燈或詢問現場人員。', where: null, ex: '', type: 'choice', opts: () => [['運轉中', ''], ['備用', ''], ['停用', ''], ['異常', '有異音、發熱、跳電等']] }
];
/* 盤體示意圖（SVG），並以紅框標出該看的位置 */
function poseSvg(pose) {
  const body = '<rect x="30" y="14" width="100" height="132" rx="6" fill="#e9edf2" stroke="#6b7686" stroke-width="3"/>';
  const hl = (x, y, w, h2) => `<rect x="${x}" y="${y}" width="${w}" height="${h2}" rx="4" fill="rgba(229,57,53,.15)" stroke="#e53935" stroke-width="4" stroke-dasharray="6 4"/>`;
  let inner = '', mark = '';
  if (pose === 'front') { inner = '<rect x="46" y="28" width="68" height="22" fill="#fff" stroke="#9aa5b4"/><text x="80" y="43" font-size="11" text-anchor="middle" fill="#333">DB-3F-01</text><rect x="46" y="62" width="68" height="70" fill="#dfe5ec" stroke="#9aa5b4"/><circle cx="106" cy="98" r="4" fill="#6b7686"/>'; mark = hl(42, 24, 76, 30); }
  else if (pose === 'plate') { inner = '<rect x="46" y="28" width="68" height="104" fill="#dfe5ec" stroke="#9aa5b4"/><rect x="52" y="104" width="56" height="24" fill="#fff" stroke="#9aa5b4"/><line x1="56" y1="112" x2="104" y2="112" stroke="#999"/><line x1="56" y1="120" x2="96" y2="120" stroke="#999"/>'; mark = hl(48, 100, 64, 32); }
  else { inner = '<rect x="44" y="26" width="72" height="108" fill="#f6f8fa" stroke="#9aa5b4"/><rect x="52" y="32" width="56" height="26" fill="#444"/><text x="80" y="49" font-size="11" text-anchor="middle" fill="#fff">主開關</text>'
      + [0, 1, 2, 3].map((i) => `<rect x="${52 + (i % 2) * 30}" y="${68 + Math.floor(i / 2) * 26}" width="26" height="20" fill="#666"/>`).join('') + '<line x1="52" y1="62" x2="108" y2="62" stroke="#bbb"/>'; mark = hl(48, 28, 64, 34); }
  return `<svg viewBox="0 0 160 160" width="120" height="120" aria-hidden="true">${body}${inner}${mark}</svg>`;
}
const WHERE_POSE = { front: 'front', plate: 'plate', inside: 'inside', sld: 'inside' };

function guideSteps(d) {
  const p = d.panel;
  let steps = GUIDE.filter((s) => !s.only || s.only(p));
  if (d.guideOnlyMissing) {
    const ctx = edCtx();
    steps = steps.filter((s) => !C.isFilled(p, s.key, ctx) || (p.unsure || []).includes(s.key));
  }
  return steps;
}
function vGuide() {
  const d = ED, p = d.panel;
  const steps = guideSteps(d);
  if (!steps.length) { $('#view').innerHTML = '<div class="empty">這面電盤的資料都已填寫完整。</div><button class="btn blk" id="gbk">返回</button>'; setHdr('引導補填'); $('#gbk').onclick = () => { ED = null; back(); }; return; }
  if (d.gi >= steps.length) d.gi = steps.length - 1;
  const s = steps[d.gi];
  const first = d.gi === 0 && !d.guideStarted;
  const pct = Math.round((d.gi / steps.length) * 100);
  setHdr(d.isNew ? '引導式建檔' : '引導補填', '<button class="hbtn" id="gx">離開</button>', `<span class="muted" style="padding:0 8px">${d.gi + 1}/${steps.length}</span>`);
  document.body.classList.add('ed');
  let input = '';
  const val = p[s.key];
  if (s.type === 'choice') input = `<div class="choices">${s.opts().map(([v, sub]) => `<button class="ch ${val === v ? 'on' : ''}" data-ch="${h(v)}">${h(v)}${sub ? `<small>${h(sub)}</small>` : ''}</button>`).join('')}</div>`;
  else if (s.type === 'text') input = `<div class="rowx"><input class="inp" id="gin" data-gk="${s.key}" value="${h(val || '')}" placeholder="${h(s.ph || '')}" ${s.im ? `inputmode="${s.im}"` : ''} autocomplete="off">${s.unit ? `<b>${h(s.unit)}</b>` : ''}</div>`;
  else if (s.type === 'volt') {
    const opts = s.pri ? O.priV : C.voltOptions(p.phase);
    const cur = p[s.key] || '';
    input = `${!s.pri && p.phase ? `<div class="muted" style="margin-bottom:6px">依您選的「${h(p.phase)}」列出常見標示：</div>` : ''}<div class="choices">${opts.map((v) => `<button class="ch ${cur === v ? 'on' : ''}" data-ch="${h(v)}">${h(v)}</button>`).join('')}<button class="ch ${cur && !opts.includes(cur) ? 'on' : ''}" data-custom="${s.key}">${cur && !opts.includes(cur) ? h(cur) : '＋ 自行輸入'}</button></div>`;
  } else if (s.type === 'location') {
    const bs = locChoices('building'), fs = locChoices('floor', p.building), as = locChoices('area', p.building, p.floor);
    input = `<label class="f">棟別<select class="inp" data-loc="building">${optHtml(bs, p.building)}<option value="__new">＋ 新增棟別…</option></select></label>
      <label class="f">樓層<select class="inp" data-loc="floor" ${p.building ? '' : 'disabled'}>${optHtml(fs, p.floor)}${p.building ? '<option value="__new">＋ 新增樓層…</option>' : ''}</select></label>
      <label class="f">區域<select class="inp" data-loc="area" ${p.floor ? '' : 'disabled'}>${optHtml(as, p.area)}${p.floor ? '<option value="__new">＋ 新增區域…</option>' : ''}</select></label>`;
  } else if (s.type === 'parent') {
    const par = p.parentId ? X.byId.get(p.parentId) : null;
    const pbks = par ? (X.bkBy.get(par.id) || []).slice().sort((a, b) => C.natural(a.no, b.no)) : [];
    input = `${p.kind === '台電受電盤' ? '<div class="banner pri">台電受電盤是電源起點，不需要上級電盤。</div>' : `
      <button class="btn blk" data-gpar style="text-align:left">${par ? h(C.label(par)) : '選擇上一級電盤…'}</button>
      ${par && pbks.length ? `<label class="f" style="margin-top:10px">接在上一級的哪個開關？（選填）</label><select class="inp" data-gpb style="margin-top:-6px"><option value="">不確定</option>${pbks.map((b) => `<option value="${b.id}" ${b.id === p.parentBreakerId ? 'selected' : ''}>${h(b.no)}${b.rating ? '　' + h(b.rating) + 'A' : ''}${b.loadName ? '　' + h(b.loadName) : ''}</option>`).join('')}</select>` : ''}
      <label class="rowx" style="margin-top:12px"><input type="checkbox" id="groot" ${p.isRoot ? 'checked' : ''} style="width:24px;height:24px"> 這是獨立電源（沒有上級，例如發電機）</label>`}`;
  } else if (s.type === 'brandModel') input = `<label class="f">廠牌<input class="inp" data-gk="brand" value="${h(p.brand || '')}"></label><label class="f">型號<input class="inp" data-gk="model" value="${h(p.model || '')}"></label>`;
  else if (s.type === 'breakers') input = `<div id="gbks">${d.breakers.map((b, i) => `<div class="bk" data-bi="${i}"><div class="g3"><label class="f" style="margin:0">編號<input class="inp" data-b="no" value="${h(b.no)}"></label><label class="f" style="margin:0">容量(A)<input class="inp" data-b="rating" value="${h(b.rating)}" inputmode="decimal"></label><label class="f" style="margin:0">分類<select class="inp" data-b="loadCat">${optHtml(O.loadCat, b.loadCat, '—')}</select></label></div><label class="f" style="margin:0 0 6px">用途<input class="inp" data-b="loadName" value="${h(b.loadName)}" placeholder="例如：一樓日光燈"></label><button class="btn sm red" data-bdel="${i}">刪除</button></div>`).join('')}</div>
      <div class="row"><button class="btn pri sp" data-badd>＋ 新增一個迴路</button><button class="btn sp" data-bbulk>一次貼多筆</button></div>`;
  else if (s.type === 'photo') {
    const n = edCtx().photoCats.has(s.cat);
    input = `<div class="row"><button class="btn pri sp" data-cam>📷 拍照</button><button class="btn sp" data-lib>🖼 相簿</button></div>
      <input type="file" id="fcam" accept="image/*" capture="environment" hidden><input type="file" id="flib" accept="image/*" multiple hidden>
      ${n ? `<div class="banner pri" style="margin-top:10px">已有「${h(s.cat)}」照片 ✓　可再拍更多</div>` : ''}
      <div class="pgrid" style="margin-top:8px">${(X.phBy.get(p.id) || []).filter((x) => x.cat === s.cat && !d.delPh.includes(x.id)).map((x) => `<div class="ph"><img data-ph="${x.id}"></div>`).join('')}${d.newPhotos.filter((x) => x.cat === s.cat).map((x) => `<div class="ph"><img data-np="${x.id}"></div>`).join('')}</div>`;
  }
  const isUnsure = (p.unsure || []).includes(s.key);
  $('#view').innerHTML = `<div class="progress"><i style="width:${pct}%"></i></div>
    ${first ? '<div class="banner amb">⚠ 安全提醒：請勿開啟上鎖或貼有高壓警告的盤門。只拍外觀、看得到的標示即可，不確定就按「不知道」。</div>' : ''}
    <div class="card gcard">
      <div class="gq">${h(s.t)}${s.req ? ' <em style="color:var(--red)">*</em>' : ''}</div>
      <p class="gsay">${h(s.say)}</p>
      ${s.where ? `<div class="gwhere">${poseSvg(WHERE_POSE[s.where])}<div><b>去哪裡看？</b><br>${h(WHERE[s.where])}${s.ex ? `<div class="muted" style="margin-top:6px">例：${h(s.ex)}</div>` : ''}</div></div>` : s.ex ? `<div class="muted" style="margin:0 0 10px">例：${h(s.ex)}</div>` : ''}
      ${s.warn ? '<div class="banner amb">⚠ 若盤門上鎖或貼有高壓警告，請勿開啟，按「跳過」。</div>' : ''}
      ${s.type === 'photo' ? `<div class="gpose">${poseSvg(s.pose)}<div class="muted">拍攝時，請對準紅框標示的位置</div></div>` : ''}
      ${input}
      ${isUnsure ? '<div class="tag red" style="margin-top:10px">已標記為「待確認」</div>' : ''}
    </div>
    <div class="foot"><button class="btn" id="gpv" ${d.gi === 0 ? 'disabled' : ''}>上一題</button><button class="btn" id="gun">不知道／跳過</button><button class="btn pri" id="gnx">${d.gi === steps.length - 1 ? '完成' : '下一題'}</button></div>`;
  bindGuide(s, steps);
}
function guideRead() {
  if (!ED) return;
  const p = ED.panel;
  $$('[data-gk]').forEach((el) => { p[el.dataset.gk] = el.value.trim(); });
  $$('#gbks .bk').forEach((card) => { const b = ED.breakers[+card.dataset.bi]; if (b) $$('[data-b]', card).forEach((el) => { b[el.dataset.b] = el.value.trim(); }); });
}
function bindGuide(s, steps) {
  const d = ED, p = d.panel, root = $('#view');
  d.guideStarted = true;
  const mark = (unsure) => { d.unsure = d.unsure || []; p.unsure = p.unsure || d.unsure; const set = new Set(p.unsure); unsure ? set.add(s.key) : set.delete(s.key); p.unsure = [...set]; d.unsure = p.unsure; };
  const rerender = () => { saveDraftSoon(); vGuide(); };
  const next = async (skipped) => {
    if (!ED || d.finishing) return;
    guideRead();
    if (skipped) mark(true); else if (C.isFilled(p, s.key, edCtx())) mark(false);
    if (s.req && !skipped && !p.name) return toast('這題需要填寫（找不到就自己取一個名字）', true);
    if (d.gi >= steps.length - 1) return guideFinish();
    d.gi++; saveDraftSoon(); vGuide(); window.scrollTo(0, 0);
  };
  $('#gnx').onclick = () => next(false);
  $('#gun').onclick = () => { if (!ED) return; if (s.req) { toast('這題必須填寫，請自己取一個名字', true); return; } next(true); };
  $('#gpv').onclick = () => { if (!ED) return; guideRead(); d.gi = Math.max(0, d.gi - 1); vGuide(); window.scrollTo(0, 0); };
  $('#gx').onclick = async () => {
    guideRead();
    const ok = await confirmP('離開引導？', '已填的內容會保留為草稿，下次再新增或補填時可繼續。', { ok: '離開', cancel: '繼續填寫' });
    if (!ok) return;
    d.mode = 'guide'; await DB.setKV('draft', ED).catch(() => {});
    ED = null; document.body.classList.remove('ed'); back();
  };
  root.oninput = () => { guideRead(); saveDraftSoon(); };
  root.onclick = async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    const ds = t.dataset;
    if (ds.ch !== undefined) { guideRead(); p[s.key] = ds.ch; if (s.key === 'kind' && ds.ch === '台電受電盤') { p.isRoot = false; p.parentId = ''; p.parentBreakerId = ''; } mark(false); rerender(); }
    else if (ds.custom !== undefined) { const v = await askText('自行輸入', p[ds.custom] || '', { hint: '請照盤體上的標示輸入，例如 380/220V', placeholder: '380/220V' }); if (v && v.trim()) { p[ds.custom] = v.trim(); mark(false); rerender(); } }
    else if (ds.gpar !== undefined) {
      guideRead();
      const r = await pickPanel({ title: '選擇上一級電盤', list: C.parentCandidates(d.isNew ? null : p.id, X), selected: p.parentId, clear: !!p.parentId });
      if (r !== null) { p.parentId = r; p.parentBreakerId = ''; if (r) { p.isRoot = false; const pp = X.byId.get(r); if (pp && C.isTr(p) && !p.priV && pp.voltage) p.priV = pp.voltage; if (pp && !p.voltage && pp.voltage && !C.isTr(pp) === false) { /* 變壓器下級電壓建議 */ } if (pp && C.isTr(pp) && !p.voltage && pp.voltage) { p.voltage = pp.voltage; p.phase = p.phase || pp.phase || ''; } } mark(false); rerender(); }
    } else if (ds.badd !== undefined) { guideRead(); d.breakers.push({ id: C.uid(), panelId: p.id, no: nextBkNo(), rating: '', loadName: '', loadCat: '' }); rerender(); }
    else if (ds.bdel !== undefined) { guideRead(); const b = d.breakers[+ds.bdel]; if (S.breakers.some((x) => x.id === b.id)) d.delBk.push(b.id); d.breakers.splice(+ds.bdel, 1); rerender(); }
    else if (ds.bbulk !== undefined) {
      guideRead();
      const v = await askText('一次貼多筆迴路', '', { hint: '每行一個：編號, 容量, 用途, 分類（後三項可省略）\n例如：CB1, 20, 一樓日光燈, 照明', multiline: true });
      if (v) { v.split(/\n/).map((x) => x.trim()).filter(Boolean).forEach((line) => { const a = line.split(/[,，\t]/).map((x) => x.trim()); d.breakers.push({ id: C.uid(), panelId: p.id, no: a[0] || nextBkNo(), rating: a[1] || '', loadName: a[2] || '', loadCat: O.loadCat.includes(a[3]) ? a[3] : '' }); }); rerender(); }
    } else if (ds.cam !== undefined) $('#fcam').click();
    else if (ds.lib !== undefined) $('#flib').click();
  };
  root.onchange = async (e) => {
    const el = e.target;
    if (el.dataset.loc) {
      guideRead();
      const lv = el.dataset.loc; let v = el.value;
      if (v === '__new') { const nm = await askText({ building: '新增棟別', floor: '新增樓層', area: '新增區域' }[lv], '', { placeholder: lv === 'floor' ? '例如 3F' : '名稱' }); v = (nm || '').trim(); if (v) await addLoc(lv, v); }
      p[lv] = v; if (lv === 'building') { p.floor = ''; p.area = ''; } if (lv === 'floor') p.area = '';
      mark(false); rerender();
    } else if (el.dataset.gpb !== undefined) { p.parentBreakerId = el.value; saveDraftSoon(); }
    else if (el.id === 'groot') { p.isRoot = el.checked; if (p.isRoot) { p.parentId = ''; p.parentBreakerId = ''; } mark(false); rerender(); }
    else if (el.dataset.b === 'loadCat') { guideRead(); saveDraftSoon(); }
  };
  if (s.type === 'photo') {
    const onFiles = async (inp, gpsWanted) => {
      const files = [...inp.files]; inp.value = ''; if (!files.length) return;
      const gpsP = gpsWanted ? getGPS() : Promise.resolve(null);
      const bz = busy('處理照片…'); let n = 0; const gps = await gpsP;
      for (const f of files) {
        try {
          const img = await loadImg(f); const full = await scaleImg(img, 1600, 0.82); const th = await scaleImg(img, 360, 0.7);
          const rec = { id: C.uid(), panelId: p.id, cat: s.cat, time: Date.now() + n, w: full.w, h: full.h, blob: full.blob, thumb: th.blob };
          if (gps) { rec.lat = gps.lat; rec.lon = gps.lon; rec.acc = gps.acc; }
          d.newPhotos.push(rec); n++;
        } catch (er) { toast(er.message || '照片處理失敗', true); }
      }
      bz.end(); if (n) { mark(false); toast(`已加入 ${n} 張照片`); saveDraftSoon(); } vGuide();
    };
    $('#fcam').onchange = () => onFiles($('#fcam'), true); $('#flib').onchange = () => onFiles($('#flib'), false);
    loadThumbs(root);
    $$('img[data-np]', root).forEach((im) => { const r = d.newPhotos.find((x) => x.id === im.dataset.np); if (r) { const u = URL.createObjectURL(r.thumb); urls.push(u); im.src = u; } });
  }
}
async function guideFinish() {
  const d = ED, p = d.panel;
  if (d.finishing) return;
  d.finishing = true;
  guideRead();
  const ctx = edCtx();
  const left = GUIDE.filter((s) => (!s.only || s.only(p)) && !C.isFilled(p, s.key, ctx)).map((s) => s.key);
  p.unsure = [...new Set((p.unsure || []).concat(left.filter((k) => k !== 'name')))].filter((k) => !C.isFilled(p, k, ctx));
  if (!p.name && !p.code) { d.finishing = false; toast('請至少填寫盤名', true); d.gi = 1; return vGuide(); }
  const plan = X.planByLoc.get(C.planKey(p.building, p.floor));
  let pinAsk = null;
  if (plan && !(p.pin && p.pin.planId === plan.id)) pinAsk = await confirmP('要在平面圖上標記位置嗎？', `${p.building} ${p.floor} 已有平面圖，標記後可在圖上找到這面盤。`, { ok: '現在標記', cancel: '稍後再說' });
  if (pinAsk) { const r = await pinPicker(plan, p); if (r) p.pin = r; }
  document.body.classList.remove('ed');
  d.mode = 'guide';
  await saveEdit();
  if (ED) d.finishing = false;
}

/* ---------- 設定 ---------- */
async function vSettings() {
  const seq = renderSeq;
  setHdr('設定');
  const last = await DB.getKV('lastBackup');
  const age = backupAge(last);
  let est = '';
  try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); est = `已用 ${(e.usage / 1048576).toFixed(1)} MB／可用約 ${(e.quota / 1048576).toFixed(0)} MB`; } } catch (e) { /* ignore */ }
  let persisted = null;
  try { if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted(); } catch (e) { /* ignore */ }
  if (seq !== renderSeq) return;
  const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const nI = S.panels.filter((p) => C.missing(p, X).length).length;
  $('#view').innerHTML = `
    <div class="card"><h2>棟別 → 樓層 → 區域</h2>
      <div id="locs">${LOCS.map((L, bi) => `<div class="locb"><div class="row"><b class="sp">${h(L.name)}</b><button class="btn sm" data-lren="${bi}">改名</button><button class="btn sm red" data-ldel="${bi}">刪除</button></div>
        ${L.floors.map((F, fi) => `<div class="locf"><div class="row"><span class="sp">${h(F.name)}　<span class="muted">${F.areas.length ? h(F.areas.join('、')) : '尚無區域'}</span></span><button class="btn sm" data-fedit="${bi}|${fi}">區域</button><button class="btn sm red" data-fdel="${bi}|${fi}">✕</button></div></div>`).join('')}
        <div class="row" style="margin-top:8px"><button class="btn sm" data-fadd="${bi}">＋ 樓層</button></div></div>`).join('') || '<div class="muted" style="margin-bottom:8px">尚未建立。建議先建立，建檔時用下拉選擇可避免資料分散。</div>'}</div>
      <button class="btn pri blk" id="badd">＋ 新增棟別</button>
      <button class="btn blk" id="bbulk" style="margin-top:8px">用文字批次建立</button>
      <p class="muted">改名或刪除清單項目不會修改已建檔電盤上的文字。</p></div>
    <div class="card"><h2>資料與儲存</h2>
      <div class="kv"><span>電盤</span><span>${S.panels.length} 面（${nI} 面資料不完整）</span><span>迴路</span><span>${S.breakers.length}</span><span>照片</span><span>${S.photos.length} 張</span><span>平面圖</span><span>${S.plans.length} 張</span><span>儲存空間</span><span>${h(est || '無法取得')}</span>
      <span>持久儲存</span><span>${persisted === null ? '不支援' : persisted ? '已啟用' : '未啟用'}</span><span>安裝狀態</span><span>${standalone ? '已加入主畫面' : '<span style="color:var(--red)">尚未加入主畫面，iOS 較可能清除資料</span>'}</span>
      <span>上次備份</span><span style="color:${last && age <= 7 ? 'var(--grn)' : 'var(--red)'}">${last ? C.fmtT(last) : '從未備份'}</span></div>
      ${persisted === false ? '<button class="btn blk" id="pst" style="margin-top:10px">要求持久儲存</button>' : ''}</div>
    <div class="card"><h2>關於</h2><div class="kv"><span>版本</span><span>${VERSION}</span></div>
      <button class="btn blk" id="upd" style="margin-top:10px">檢查更新</button>
      <p class="muted" style="margin-bottom:0">更新只會換程式，不會動您的資料。更新前建議先備份。</p></div>
    <div class="card"><h2>危險區</h2><button class="btn red blk" id="wipe">清除全部資料</button></div>`;
  $('#badd').onclick = async () => { const v = await askText('新增棟別', ''); if (v && v.trim()) { if (!LOCS.find((x) => x.name === v.trim())) LOCS.push({ name: v.trim(), floors: [] }); await saveLocs(); vSettings(); } };
  $('#bbulk').onclick = async () => {
    const v = await askText('批次建立', '', { multiline: true, hint: '每行一棟：棟名: 樓層1, 樓層2…\n區域用「樓層=區域1/區域2」。\n例如：\nA棟: 1F=大廳/倉庫, 2F=產線A/產線B, 3F', placeholder: 'A棟: 1F, 2F, 3F\nB棟: 1F=機房/辦公室, 2F' });
    if (!v) return;
    v.split(/\n/).map((x) => x.trim()).filter(Boolean).forEach((line) => {
      const m = line.split(/[:：]/); const bn = m[0].trim(); if (!bn) return;
      let L = LOCS.find((x) => x.name === bn); if (!L) { L = { name: bn, floors: [] }; LOCS.push(L); }
      splitList(m.slice(1).join(':')).forEach((fx) => {
        const [fn, ar] = fx.split('='); const fname = fn.trim(); if (!fname) return;
        let F = L.floors.find((x) => x.name === fname); if (!F) { F = { name: fname, areas: [] }; L.floors.push(F); }
        if (ar) ar.split(/[\/／]/).map((x) => x.trim()).filter(Boolean).forEach((a) => { if (!F.areas.includes(a)) F.areas.push(a); });
      });
    });
    await saveLocs(); vSettings();
  };
  $('#locs').onclick = async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    const ds = t.dataset;
    if (ds.lren !== undefined) { const L = LOCS[+ds.lren]; const v = await askText('棟別改名', L.name); if (v && v.trim()) { L.name = v.trim(); await saveLocs(); vSettings(); } }
    else if (ds.ldel !== undefined) { const L = LOCS[+ds.ldel]; if (await confirmP(`刪除「${L.name}」？`, '只刪除清單，不影響已建檔的電盤。', { ok: '刪除', danger: true })) { LOCS.splice(+ds.ldel, 1); await saveLocs(); vSettings(); } }
    else if (ds.fadd !== undefined) { const L = LOCS[+ds.fadd]; const v = await askText(`${L.name} 新增樓層`, '', { hint: '可一次輸入多個，用逗號分隔，例如：1F, 2F, 3F' }); if (v) { splitList(v).forEach((n) => { if (!L.floors.find((x) => x.name === n)) L.floors.push({ name: n, areas: [] }); }); await saveLocs(); vSettings(); } }
    else if (ds.fedit !== undefined) { const [bi, fi] = ds.fedit.split('|').map(Number); const F = LOCS[bi].floors[fi]; const v = await askText(`${LOCS[bi].name} ${F.name} 的區域`, F.areas.join('、'), { hint: '用逗號或頓號分隔，會取代目前清單' }); if (v !== null) { F.areas = [...new Set(splitList(v))]; await saveLocs(); vSettings(); } }
    else if (ds.fdel !== undefined) { const [bi, fi] = ds.fdel.split('|').map(Number); if (await confirmP(`刪除樓層「${LOCS[bi].floors[fi].name}」？`, '', { ok: '刪除', danger: true })) { LOCS[bi].floors.splice(fi, 1); await saveLocs(); vSettings(); } }
  };
  if ($('#pst')) $('#pst').onclick = async () => { try { const ok = await navigator.storage.persist(); toast(ok ? '已啟用持久儲存' : '系統未同意，請務必定期備份', !ok); } catch (e) { toast('無法啟用', true); } vSettings(); };
  $('#upd').onclick = async () => {
    if (!('serviceWorker' in navigator)) return toast('此環境不支援離線更新', true);
    if (!navigator.onLine) return toast('目前離線，無法檢查更新', true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return toast('尚未註冊離線功能', true);
      await reg.update();
      if (reg.installing || reg.waiting) { toast('找到新版本，更新中…'); (reg.waiting || reg.installing).postMessage('SKIP_WAITING'); setTimeout(() => location.reload(), 1500); }
      else toast('已是最新版本');
    } catch (e) { toast('檢查失敗：' + e.message, true); }
  };
  $('#wipe').onclick = async () => {
    if (!(await confirmP('清除全部資料？', '所有電盤、迴路、照片、棟樓層清單都會被刪除，無法復原。\n\n請先確認已完成備份。', { ok: '繼續', danger: true }))) return;
    const t = await askText('請輸入「清除」以確認', '');
    if (t !== '清除') return toast('已取消');
    await DB.clearAll(); await DB.delKV('locs'); await DB.delKV('draft'); LOCS = [];
    await reload(); toast('已清除'); go('list');
  };
}

/* ---------- 啟動 ---------- */
async function init() {
  try {
    await DB.open();
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><b>無法開啟本機資料庫</b><p class="muted">${h(e.message)}</p><p>請確認未使用「無痕瀏覽」，並從主畫面圖示開啟。</p></div>`;
    return;
  }
  LOCS = (await DB.getKV('locs')) || [];
  await reload();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('有新版本，請到「設定」按「檢查更新」'); });
      });
    }).catch(() => {});
  }
  const last = await DB.getKV('lastBackup');
  if (S.panels.length >= 5 && backupAge(last) !== 0) {
    const a = backupAge(last);
    if (a === null || a >= 7) setTimeout(() => toast(a === null ? '尚未備份，建議到「匯出」做完整備份' : `已 ${a} 天未備份，建議備份`, true), 800);
  }
  render();
}
window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });
init();
