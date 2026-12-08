'use strict';
/* 核心邏輯（純函式，無 DOM / DB 依賴，可在 Node 測試） */
(function (root) {
  const C = {};

  C.OPT = {
    phase: ['單相二線', '單相三線', '三相三線', '三相四線', '直流', '其他'],
    voltage: ['AC 22.8kV', 'AC 11.4kV', 'AC 3.3kV', 'AC 480V', 'AC 380V', 'AC 220V', 'AC 208V', 'AC 110V', 'DC 48V', 'DC 24V'],
    panelType: ['落地式', '壁掛式', '嵌入式', '抽出式', '其他'],
    status: ['運轉中', '備用', '停用', '異常'],
    loadCat: ['空調', '產線', '照明', '插座', '消防', '其他'],
    photoCat: ['外觀', '盤內', '銘牌', '單線圖'],
    linkType: ['ATS 自動切換', '發電機切換', '雙電源', '聯絡開關', '其他'],
    role: ['主用', '備用'],
    normal: ['常閉', '常開']
  };

  C.natural = (a, b) => String(a || '').localeCompare(String(b || ''), 'zh-Hant', { numeric: true });
  C.locText = (p) => [p.building, p.floor, p.area].filter(Boolean).join(' / ');
  C.label = (p) => (p.code ? p.code + ' ' : '') + (p.name || '(未命名)');

  /* 建立索引。S = {panels:[], breakers:[], links:[], photos:[]} */
  C.index = function (S) {
    const byId = new Map(S.panels.map((p) => [p.id, p]));
    const kids = new Map();
    S.panels.forEach((p) => {
      if (p.parentId && byId.has(p.parentId) && p.parentId !== p.id) {
        if (!kids.has(p.parentId)) kids.set(p.parentId, []);
        kids.get(p.parentId).push(p.id);
      }
    });
    const group = (arr, key) => {
      const m = new Map();
      arr.forEach((x) => { if (!m.has(x[key])) m.set(x[key], []); m.get(x[key]).push(x); });
      return m;
    };
    const bkBy = group(S.breakers, 'panelId');
    const phBy = group(S.photos, 'panelId');
    const lkBy = new Map();
    S.links.forEach((l) => {
      [l.a, l.b].forEach((id) => {
        if (!lkBy.has(id)) lkBy.set(id, []);
        lkBy.get(id).push(l);
      });
    });
    const bkById = new Map(S.breakers.map((b) => [b.id, b]));
    return Object.assign({}, S, { byId, kids, bkBy, phBy, lkBy, bkById });
  };

  C.descendants = function (id, X) {
    const out = new Set();
    const st = [id];
    while (st.length) {
      const c = st.pop();
      (X.kids.get(c) || []).forEach((k) => { if (!out.has(k) && k !== id) { out.add(k); st.push(k); } });
    }
    return out;
  };

  C.ancestors = function (id, X) {
    const out = [];
    const seen = new Set([id]);
    let p = X.byId.get(id);
    while (p && p.parentId && X.byId.has(p.parentId) && !seen.has(p.parentId)) {
      seen.add(p.parentId);
      p = X.byId.get(p.parentId);
      out.push(p.id);
    }
    return out;
  };

  /* 可選作「上級電盤」的清單：排除自己與所有下游（避免環狀供電） */
  C.parentCandidates = function (id, X) {
    const bad = id ? C.descendants(id, X) : new Set();
    if (id) bad.add(id);
    return X.panels.filter((p) => !bad.has(p.id));
  };
  /* 可選作「本盤迴路供電對象」的清單：排除自己與所有上游 */
  C.childCandidates = function (id, X) {
    const bad = new Set(id ? C.ancestors(id, X) : []);
    if (id) bad.add(id);
    return X.panels.filter((p) => !bad.has(p.id));
  };

  /* 資料完整度：回傳缺漏欄位名稱陣列 */
  C.missing = function (p, X) {
    const m = [];
    if (!p.name) m.push('盤名');
    if (!p.code) m.push('編號');
    if (!p.voltage) m.push('電壓');
    if (!p.phase) m.push('相數');
    if (!p.building || !p.floor || !p.area) m.push('位置');
    if (!p.isRoot && !(p.parentId && X.byId.has(p.parentId))) m.push('上級電盤');
    if (!p.mainRating) m.push('主開關容量');
    if (!p.scRating) m.push('短路容量');
    if (!p.panelType) m.push('盤體型式');
    if (!p.brand && !p.model) m.push('廠牌型號');
    if (!(X.bkBy.get(p.id) || []).length) m.push('迴路明細');
    if (!(X.phBy.get(p.id) || []).length) m.push('照片');
    return m;
  };

  /* 停電影響範圍（只按正常供電路徑；備援僅提示） */
  C.impact = function (id, X) {
    const self = X.byId.get(id);
    const desc = C.descendants(id, X);
    const ids = new Set([id, ...desc]);
    const downstream = [...desc].map((i) => X.byId.get(i)).sort((a, b) => C.natural(C.label(a), C.label(b)));
    const loads = [];
    const feeders = [];
    ids.forEach((pid) => {
      const p = X.byId.get(pid);
      (X.bkBy.get(pid) || []).forEach((b) => {
        const cs = (X.kids.get(pid) || []).map((k) => X.byId.get(k)).filter((c) => c.parentBreakerId === b.id);
        if (cs.length) cs.forEach((child) => feeders.push({ panel: p, breaker: b, child }));
        else if (b.loadName || b.loadCat) loads.push({ panel: p, breaker: b });
      });
    });
    loads.sort((a, b) => C.natural(a.breaker.loadCat, b.breaker.loadCat) || C.natural(C.label(a.panel), C.label(b.panel)) || C.natural(a.breaker.no, b.breaker.no));
    const byCat = {};
    loads.forEach((l) => { const c = l.breaker.loadCat || '未分類'; byCat[c] = (byCat[c] || 0) + 1; });
    const backup = [];
    ids.forEach((pid) => {
      (X.lkBy.get(pid) || []).forEach((l) => {
        const other = l.a === pid ? l.b : l.a;
        if (!ids.has(other) && X.byId.has(other)) backup.push({ panel: X.byId.get(pid), other: X.byId.get(other), link: l });
      });
    });
    const backupIds = new Set(backup.map((b) => b.panel.id));
    return { self, downstream, loads, feeders, byCat, backup, backupIds, total: ids.size };
  };

  /* 樹狀列（供畫面與匯出共用）。expanded: Set 或 null(全部展開) */
  C.roots = function (X) {
    const top = X.panels.filter((p) => !(p.parentId && X.byId.has(p.parentId) && p.parentId !== p.id));
    const sort = (a, b) => C.natural(C.label(a), C.label(b));
    const reach = new Set();
    const st = top.map((p) => p.id);
    while (st.length) { const c = st.pop(); if (reach.has(c)) continue; reach.add(c); (X.kids.get(c) || []).forEach((k) => st.push(k)); }
    const loop = [];
    X.panels.forEach((p) => { if (!reach.has(p.id)) { loop.push(p); const q = [p.id]; while (q.length) { const c = q.pop(); if (reach.has(c)) continue; reach.add(c); (X.kids.get(c) || []).forEach((k) => q.push(k)); } } });
    return {
      sources: top.filter((p) => p.isRoot).sort(sort),
      orphans: top.filter((p) => !p.isRoot).concat(loop).sort(sort)
    };
  };
  C.treeRows = function (rootPanels, X, expanded) {
    const rows = [];
    const seen = new Set();
    const sort = (a, b) => C.natural(C.label(X.byId.get(a)), C.label(X.byId.get(b)));
    function walk(id, depth, guides, isLast) {
      if (seen.has(id)) return;
      seen.add(id);
      const kids = (X.kids.get(id) || []).slice().sort(sort);
      rows.push({ id, depth, guides: guides.slice(), isLast, nKids: kids.length });
      if (kids.length && (!expanded || expanded.has(id))) {
        kids.forEach((k, i) => walk(k, depth + 1, depth === 0 ? [] : guides.concat([!isLast]), i === kids.length - 1));
      }
    }
    rootPanels.forEach((p, i) => walk(p.id, 0, [], i === rootPanels.length - 1));
    return rows;
  };

  /* 篩選 + 搜尋 */
  C.filter = function (X, f) {
    const q = (f.q || '').trim().toLowerCase();
    return X.panels.filter((p) => {
      if (f.building && p.building !== f.building) return false;
      if (f.floor && p.floor !== f.floor) return false;
      if (f.area && p.area !== f.area) return false;
      if (f.status && p.status !== f.status) return false;
      if (f.incomplete && !C.missing(p, X).length) return false;
      if (q) {
        const hay = [p.name, p.code, p.building, p.floor, p.area, p.brand, p.model, p.note, p.abnormal,
          ...(X.bkBy.get(p.id) || []).map((b) => (b.loadName || '') + ' ' + (b.no || ''))].join('\n').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => C.natural(a.code || a.name, b.code || b.name));
  };

  const num = (v) => (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v);
  const fmtT = (t) => { if (!t) return ''; const d = new Date(t); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
  C.fmtT = fmtT;

  C.sheets = function (X) {
    const P = X.panels.slice().sort((a, b) => C.natural(a.code || a.name, b.code || b.name));
    const lbl = (id) => X.byId.get(id);
    const s1 = [['編號', '盤名', '棟別', '樓層', '區域', '電壓', '相數', '電源端', '上級電盤編號', '上級電盤名稱', '上級供電迴路',
      '主開關容量(A)', '短路容量(kA)', '盤體型式', '廠牌', '型號', '運轉狀況', '巡檢日期', '備註', '異常紀錄', '迴路數', '照片數', '資料完整', '缺漏項目', '更新時間']];
    P.forEach((p) => {
      const par = p.parentId ? lbl(p.parentId) : null;
      const pb = p.parentBreakerId ? X.bkById.get(p.parentBreakerId) : null;
      const miss = C.missing(p, X);
      s1.push([p.code, p.name, p.building, p.floor, p.area, p.voltage, p.phase, p.isRoot ? '是' : '', par ? par.code : '', par ? par.name : '',
        pb ? pb.no : '', num(p.mainRating), num(p.scRating), p.panelType, p.brand, p.model, p.status, p.inspectDate, p.note, p.abnormal,
        (X.bkBy.get(p.id) || []).length, (X.phBy.get(p.id) || []).length, miss.length ? '否' : '是', miss.join('、'), fmtT(p.updatedAt)]);
    });
    const s2 = [['電盤編號', '電盤名稱', '迴路編號', '容量(A)', '負載名稱', '負載分類', '供電給下級電盤', '備註']];
    P.forEach((p) => {
      (X.bkBy.get(p.id) || []).slice().sort((a, b) => C.natural(a.no, b.no)).forEach((b) => {
        const cs = (X.kids.get(p.id) || []).map((k) => X.byId.get(k)).filter((c) => c.parentBreakerId === b.id);
        s2.push([p.code, p.name, b.no, num(b.rating), b.loadName, b.loadCat, cs.map(C.label).join('、'), b.note]);
      });
    });
    const s3 = [['電盤A編號', '電盤A名稱', '電盤B編號', '電盤B名稱', '關聯類型', 'A角色', 'B角色', '正常狀態', '備註']];
    X.links.forEach((l) => {
      const a = lbl(l.a), b = lbl(l.b);
      if (!a || !b) return;
      const bRole = l.aRole === '主用' ? '備用' : l.aRole === '備用' ? '主用' : '';
      s3.push([a.code, a.name, b.code, b.name, l.type, l.aRole, bRole, l.normal, l.note]);
    });
    return [{ name: '電盤清單', rows: s1 }, { name: '迴路明細', rows: s2 }, { name: '電盤關聯', rows: s3 }];
  };

  C.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

  root.C = C;
  if (typeof module !== 'undefined') module.exports = C;
})(typeof self !== 'undefined' ? self : globalThis);
