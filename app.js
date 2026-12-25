import * as C from './core.js';
import { syncOnce, checkRepo, SyncError } from './sync.js';

const $ = (s, r = document) => r.querySelector(s);
const main = $('#main');
const K = { db: 'workout-log.db', cfg: 'workout-log.cfg', draft: 'workout-log.draft', rest: 'workout-log.rest' };
const CAT = { push: '推', pull: '拉', legs: '腿', cardio: '有氧', other: '其他' };
const CAT_HINT = { push: '胸・肩・三頭', pull: '背・二頭', legs: '臀・腿' };

// 樣板字串一律跳脫；只有 h`` 產生的內容才會當成 HTML
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(esc).join('') : v === false || v == null ? '' :
  String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const h = (s, ...v) => new Raw(s.reduce((o, x, i) => o + esc(v[i - 1]) + x));

// ---------- 儲存 ----------
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => {
  try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); }
  catch { toast('這台裝置存不下資料了，請先到設定匯出備份'); }
};
const stored = () => { const d = read(K.db); return C.validDb(d) ? d : C.emptyDb(); };
let db = C.merge(stored(), C.emptyDb());
let cfg = read(K.cfg);
let draft = read(K.draft);
function setDb(next) { db = C.merge(stored(), next); write(K.db, db); refreshNames(); }
function change(list, body = []) { setDb(C.merge(db, { version: 1, workouts: list, body })); scheduleSync(); }
const stamp = (w) => ({ ...w, updatedAt: Math.max(Date.now(), ([...db.workouts, ...db.body].find((x) => x.id === w.id)?.updatedAt || 0) + 1) });
function refreshNames() {
  $('#names').innerHTML = names().map((n) => h`<option value="${n}">`).join('');
}
function names() {
  const c = new Map();
  for (const w of C.live(db)) for (const e of w.exercises) c.set(e.name, (c.get(e.name) || 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
}

// ---------- 同步 ----------
// 正在輸入時不重畫，避免打到一半的字消失
const canRefresh = () => ['log', 'progress'].includes(route().page) || (route().page === 'body' && !bodyEdit && ![...main.querySelectorAll('form input[inputmode]')].some((i) => i.value));
let timer, running = false, again = false, status = { t: '', bad: false };
function setStatus(t, bad = false) {
  status = { t, bad };
  const el = $('#status');
  el.textContent = cfg ? (bad ? '同步失敗' : t) : '';
  el.classList.toggle('bad', bad);
  const d = $('#sync-detail');
  if (d) { d.textContent = t; d.classList.toggle('bad', bad); }
}
function scheduleSync() { if (cfg) { setStatus('等待同步…'); clearTimeout(timer); timer = setTimeout(sync, 1200); } }
async function sync() {
  if (!cfg) return;
  if (running) { again = true; return; }
  running = true; clearTimeout(timer);
  const using = cfg, before = JSON.stringify(db);
  setStatus('同步中…');
  try {
    await syncOnce(using, () => C.merge(stored(), db), (d) => { if (cfg === using) setDb(d); });
    if (cfg === using) setStatus(`已同步 ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`);
  } catch (e) {
    if (!(e instanceof SyncError)) console.error(e);
    if (cfg === using) setStatus(e instanceof SyncError ? e.message : '同步時發生未預期的錯誤', true);
  }
  running = false;
  if (JSON.stringify(db) !== before && canRefresh()) render(true);
  if (again) { again = false; sync(); }
}

// ---------- 共用 ----------
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 3200); }
const num = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
const daysAgo = (d) => Math.round((new Date(C.today() + 'T00:00') - new Date(d + 'T00:00')) / 864e5);
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
const weekday = (d) => '週' + '日一二三四五六'[new Date(d + 'T00:00').getDay()];
const plateClass = (g) => { const k = C.kg(g) / (g.each ? 2 : 1); return 'p' + ([25, 20, 15, 10, 5].find((x) => k >= x) || 0); };
const groups = (sets) => h`<span class="groups">${sets.map((g, i) => h`<span class="g">${(!i || C.loadLabel(g) !== C.loadLabel(sets[i - 1])) && h`<span class="plate ${plateClass(g)}">${g.w == null ? '－' : C.loadLabel(g)}</span>`}${g.r ? `${g.r}×${g.n}` : ''}${g.tag && h`<small>${g.tag}</small>`}</span>`)}</span>`;
const cardio = (e) => h`<span class="g">${e.min}<small>分鐘</small>${e.incline && h`${e.incline}<small>坡度</small>`}${e.speed && h`${e.speed}<small>速度</small>`}</span>`;
const perf = (e) => e.min ? cardio(e) : groups(e.sets);
function workoutCat(w) {
  const c = {};
  for (const e of w.exercises) { const k = C.category(e.name); if (k !== 'cardio') c[k] = (c[k] || 0) + 1; }
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || (w.exercises.length ? 'cardio' : 'other');
}
const exLink = (n) => '#progress/' + encodeURIComponent(n);

// ---------- 紀錄 ----------
let filter = 'all', shown = 20;
function viewLog() {
  const all = C.live(db);
  if (!all.length) return h`<div class="edit stack"><h1>還沒有任何紀錄</h1>
    <p>有舊的文字檔可以整份匯入，或直接開始記今天的訓練。</p>
    <div class="row"><a class="btn main" href="#settings">匯入或連接同步</a><button class="btn" data-act="new">記今天的訓練</button></div></div>`;
  const list = filter === 'all' ? all : all.filter((w) => workoutCat(w) === filter);
  const months = Map.groupBy ? Map.groupBy(list.slice(0, shown), (w) => w.date.slice(0, 7)) :
    list.slice(0, shown).reduce((m, w) => m.set(w.date.slice(0, 7), [...(m.get(w.date.slice(0, 7)) || []), w]), new Map());
  return h`<h1>今天練什麼？</h1><p class="mute small">點一下，帶入上次的動作和重量再修改</p>
  <div class="next">${['push', 'pull', 'legs'].map((c) => {
    const w = all.find((x) => workoutCat(x) === c);
    const d = w && daysAgo(w.date);
    return h`<button data-act="start" data-cat="${c}"><b>${CAT[c]}</b><span class="mute small">${CAT_HINT[c]}</span><span class="days">${!w ? '－' : d <= 0 ? h`<small>今天練過</small>` : h`${d}<small>天前</small>`}</span></button>`;
  })}</div>
  <div class="seg" role="group" aria-label="篩選">${['all', 'push', 'pull', 'legs'].map((c) => h`<button data-act="filter" data-cat="${c}" aria-pressed="${filter === c}">${CAT[c] || '全部'}</button>`)}</div>
  ${[...months].map(([m, ws]) => h`<div class="month"><h2>${+m.slice(0, 4)} 年 ${+m.slice(5)} 月</h2><span class="mute small">${list.filter((w) => w.date.startsWith(m)).length} 次</span></div>
  <div class="days-grid">${ws.map((w) => h`<article class="card day"><header><span class="date">${md(w.date)}</span><span class="mute small">${weekday(w.date)}・${CAT[workoutCat(w)]}</span><span class="tools"><a class="btn plain" href="#done/${encodeURIComponent(w.id)}" aria-label="${md(w.date)} 的回饋">回饋</a><button class="btn plain" data-act="edit" data-id="${w.id}" aria-label="編輯 ${md(w.date)}">編輯</button></span></header>
    ${w.note && h`<p class="mute small">${w.note}</p>`}
    <ul>${w.exercises.map((e) => h`<li><a href="${exLink(e.name)}">${e.name}</a>${perf(e)}${e.note && h`<span class="note mute small">${e.note}</span>`}</li>`)}</ul></article>`)}</div>`)}
  ${!list.length && h`<p class="mute">這個分類還沒有紀錄。</p>`}
  ${list.length > shown && h`<p class="row"><button class="btn" data-act="more">顯示更早的紀錄（還有 ${list.length - shown} 次）</button></p>`}`;
}

// ---------- 編輯 ----------
const blankSet = (g) => g ? { ...g, tag: undefined } : { w: '', u: 'kg', r: '', n: 1 };
const saveDraft = () => write(K.draft, draft);
function begin(d) {
  if (draft?.exercises.length && !confirm('有一筆還沒儲存的訓練，要放棄它嗎？')) { location.hash = '#edit'; return; }
  draft = structuredClone(d); saveDraft();
  if (location.hash === '#edit') render(); else location.hash = '#edit';
}
const newDraft = (from) => ({ id: C.uid(), date: C.today(), note: '', isNew: true,
  exercises: (from?.exercises || []).map(({ note, ...e }) => ({ ...e, sets: e.sets.map((g) => ({ ...g, tag: undefined })) })) });
function lastTime(name) {
  for (const w of C.live(db)) {
    if (w.id === draft.id || w.date > draft.date) continue;
    const e = w.exercises.find((x) => x.name === name);
    if (e) return { date: w.date, e };
  }
}
const lastHtml = (name) => { const l = name && lastTime(name); return l ? h`<span class="row small mute">上次 ${md(l.date)} ${perf(l.e)}${l.e.note}</span>` : ''; };
const UNITS = { kg: 'kg', lb: 'lbs', ekg: '左右各kg', elb: '左右各lbs' };
function exHtml(e, i) {
  const inp = (k, v, label, j = '') => h`<input data-i="${i}" data-j="${j}" data-k="${k}" value="${v}" inputmode="decimal" autocomplete="off" aria-label="${label}">`;
  return h`<section class="card ex"><div class="row"><input class="grow" list="names" data-i="${i}" data-k="name" value="${e.name}" placeholder="動作名稱" aria-label="動作名稱" autocomplete="off">
    <button class="x" data-act="up" data-i="${i}" aria-label="上移" ${i ? '' : 'disabled'}>↑</button><button class="x" data-act="del-ex" data-i="${i}" aria-label="刪除動作">✕</button></div>
    <div data-last="${i}">${lastHtml(e.name)}</div>
    ${C.isCardio(e.name) ? h`<div class="sets"><div class="set cardio labels"><span>分鐘</span><span>坡度</span><span>速度</span></div><div class="set cardio">${inp('min', e.min, '分鐘')}${inp('incline', e.incline, '坡度')}${inp('speed', e.speed, '速度')}</div></div>` :
    h`<div class="sets"><div class="set labels"><span>重量</span><span>單位</span><span>次數</span><span>×</span><span>組數</span><span></span></div>
    ${e.sets.map((g, j) => h`<div class="set">${inp('w', g.w, '重量', j)}<select data-i="${i}" data-j="${j}" data-k="unit" aria-label="單位">${Object.entries(UNITS).map(([k, t]) => h`<option value="${k}" ${k === (g.each ? 'e' : '') + g.u ? 'selected' : ''}>${t}</option>`)}</select>${inp('r', g.r, '次數', j)}<span class="mute">×</span>${inp('n', g.n, '組數', j)}<button class="x" data-act="del-set" data-i="${i}" data-j="${j}" aria-label="刪除這列">−</button></div>`)}</div>
    <button class="btn" data-act="add-set" data-i="${i}">換重量或次數</button>`}
    <input class="small" data-i="${i}" data-k="note" value="${e.note}" placeholder="備註（選填）" aria-label="備註"></section>`;
}
function viewEdit() {
  if (!draft) draft = newDraft();
  return h`<div class="edit stack"><div class="row end"><h1>${draft.isNew ? '記一筆' : '編輯訓練'}</h1>${draft.isNew ? h`<button class="btn plain" data-act="discard">清空</button>` : h`<span><button class="btn plain" data-act="discard">取消</button><button class="btn plain danger" data-act="del-workout">刪除</button></span>`}</div>
  <div class="row"><label class="grow"><span>日期</span><input type="date" data-k="date" value="${draft.date}"></label><label class="grow"><span>當天備註</span><input data-k="wnote" value="${draft.note}"></label></div>
  <div>${draft.exercises.map(exHtml)}</div>
  <form class="card" data-form="quick"><label><span>新增動作：只打名稱，或照你原本的寫法打整行</span><input name="q" list="names" placeholder="肩推 10 8*3" autocomplete="off" enterkeyhint="done"></label>
  <p class="row"><button class="btn">加入動作</button></p></form>
  <div class="bar"><button class="btn" id="rest" data-act="rest" type="button"></button><select data-k="rest" aria-label="休息秒數">${[60, 90, 120, 180].map((s) => h`<option value="${s}" ${s === restLen ? 'selected' : ''}>${s} 秒</option>`)}</select><button class="btn main grow" data-act="save">${draft.isNew ? '今天訓練完畢' : '儲存修改'}</button></div></div>`;
}
const toNum = (v) => { const s = String(v ?? '').normalize('NFKC').replace(',', '.').trim(); return s === '' ? null : /^\d+(\.\d+)?$/.test(s) ? +s : NaN; };
function saveWorkout() {
  if (!/^\d{4}-\d\d-\d\d$/.test(draft.date)) return toast('請填日期');
  const exercises = [];
  for (const e of draft.exercises) {
    const name = e.name.trim(), note = e.note?.trim();
    if (!name) return toast('有一個動作還沒填名稱');
    const o = { name, sets: [] };
    if (C.isCardio(name)) {
      for (const [k, l] of [['min', '分鐘'], ['incline', '坡度'], ['speed', '速度']]) {
        const v = toNum(e[k]);
        if (Number.isNaN(v) || (k === 'min' && !v)) return toast(`${name}：請填正確的${l}`);
        if (v) o[k] = v;
      }
    } else {
      for (const g of e.sets) {
        const w = toNum(g.w), r = toNum(g.r), n = toNum(g.n);
        if ([w, r, n].some(Number.isNaN)) return toast(`${name}：重量、次數、組數只能填數字`);
        if (w === null && r === null) continue;
        if (r !== null && !(Number.isInteger(r) && r > 0 && Number.isInteger(n) && n > 0)) return toast(`${name}：次數和組數要是大於 0 的整數`);
        const s = { w, u: g.u, r, n: r === null ? null : n };
        if (g.each) s.each = true;
        if (g.tag) s.tag = g.tag;
        o.sets.push(s);
      }
      if (!o.sets.length) return toast(`${name}：還沒填重量或次數`);
    }
    if (note) o.note = note;
    exercises.push(o);
  }
  if (!exercises.length) return toast('先加入至少一個動作');
  const w = { id: draft.id, date: draft.date, exercises };
  if (draft.note.trim()) w.note = draft.note.trim();
  const isNew = draft.isNew;
  change([stamp(w)]);
  draft = null; saveDraft(); filter = 'all';
  if (!isNew) { toast('已儲存'); location.hash = '#log'; return; }
  restEnd = 0; extra = '';
  copyPrompt(w.id, '已儲存，prompt 也複製好了');
  location.hash = '#done/' + encodeURIComponent(w.id);
}

// ---------- 訓練完畢：複製 prompt ----------
let extra = '';
async function copyPrompt(id, ok = '已複製，到 Claude 對話貼上') {
  const w = C.live(db).find((x) => x.id === id); if (!w) return;
  try { await navigator.clipboard.writeText(C.feedbackPrompt(C.live(db), w, extra, C.liveBody(db))); toast(ok); }
  catch { const t = $('#prompt'); if (t) { t.closest('details').open = true; t.focus(); t.select(); } toast('瀏覽器不允許自動複製，請按「複製 prompt」或手動全選複製'); }
}
function viewDone(id) {
  const all = C.live(db), w = all.find((x) => x.id === id);
  if (!w) return h`<div class="edit stack"><h1>找不到這次訓練</h1><a class="btn main" href="#log">回到紀錄</a></div>`;
  const prev = (n) => C.history(all.filter((x) => x.id !== w.id && x.date <= w.date), n);
  const rows = [...new Set(w.exercises.map((e) => e.name))].map((n) => {
    const now = C.history([w], n)[0], p = prev(n), last = p.at(-1);
    let t = '第一次記錄';
    if (last && now?.min) t = now.min === last.min ? '時間和上次一樣' : `比上次${now.min > last.min ? '多' : '少'} ${num(Math.abs(now.min - last.min))} 分鐘`;
    else if (last && now) {
      const d = now.top - last.top, r = (now.best.r || 0) - (last.best.r || 0);
      t = now.top > 0 && now.top > Math.max(...p.map((x) => x.top)) ? `新紀錄 ${num(now.top)} kg` : Math.abs(d) > 0.05 ? `比上次${d > 0 ? '重' : '輕'} ${num(Math.abs(d))} kg` :
        r ? `同重量${r > 0 ? '多' : '少'}做 ${Math.abs(r)} 下` : '最重組和上次一樣';
    }
    return h`<li><a href="${exLink(n)}">${n}</a><span>${t}</span></li>`;
  });
  return h`<div class="edit stack"><h1>${w.date === C.today() ? '今天' : md(w.date)}訓練完畢</h1>
  <section class="card day"><ul>${rows}</ul></section>
  <section class="card stack"><h2>請 Claude 給回饋</h2>
  <label><span>想補充的（選填，例如哪裡痠痛、目標）</span><input data-k="extra" value="${extra}" autocomplete="off"></label>
  <div class="row"><button class="btn main grow" data-act="copy-prompt" data-id="${w.id}">複製 prompt</button><a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">打開 Claude</a></div>
  <p class="mute small">內容包含這次訓練、每個動作最近 6 次的表現，和前 28 天練過什麼。複製後貼到任何 Claude 對話就行。</p>
  <details><summary>看完整 prompt</summary><textarea id="prompt" readonly aria-label="完整 prompt" rows="12">${C.feedbackPrompt(all, w, extra, C.liveBody(db))}</textarea></details></section>
  <a class="btn plain" href="#log">回到紀錄</a></div>`;
}

// 組間休息計時
let restLen = read(K.rest) || 90, restEnd = 0, audio;
function tickRest() {
  const b = $('#rest');
  const left = Math.ceil((restEnd - Date.now()) / 1000);
  if (restEnd && left <= 0 && !tickRest.rang) {
    tickRest.rang = true; navigator.vibrate?.([200, 100, 200]);
    try { const o = audio.createOscillator(); o.frequency.value = 880; o.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.35); } catch { /* 沒聲音也沒關係 */ }
  }
  if (!b) return;
  b.textContent = !restEnd ? '休息' : left > 0 ? `${Math.floor(left / 60)}:${C.pad(left % 60)}` : '下一組！';
  b.classList.toggle('on', !!restEnd && left > 0); b.classList.toggle('done', !!restEnd && left <= 0);
}
setInterval(tickRest, 250);

// ---------- 進步 ----------
let metric = 'top', renaming = false, points = [], zero = true;
function viewProgress(sel) {
  const ns = names();
  if (!ns.length) return h`<div class="edit stack"><h1>還沒有資料</h1><p>記下第一次訓練後，這裡會畫出每個動作的進步。</p><a class="btn main" href="#edit">記一筆</a></div>`;
  const name = ns.includes(sel) ? sel : ns[0];
  const all = C.live(db), hist = C.history(all, name);
  zero = true;
  const isMin = hist.some((x) => x.min), weighted = hist.some((x) => x.top > 0);
  const value = (x) => isMin ? x.min : !weighted ? x.best.r : metric === 'top' ? x.top : x.volume;
  const unit = isMin ? '分鐘' : weighted ? 'kg' : '下';
  points = hist.filter((x) => isMin || !weighted || x.top > 0).map((x) => ({ date: x.date, v: value(x), t: `${x.date.replaceAll('-', '/')}　${num(value(x))} ${unit}` }));
  const best = points.length ? Math.max(...points.map((p) => p.v)) : 0, lastP = points.at(-1);
  const cats = Object.keys(CAT).map((c) => [c, ns.filter((n) => C.category(n) === c)]).filter((x) => x[1].length);
  return h`<div class="stack"><h1>進步</h1>
  <div class="row"><label class="grow"><span>動作</span><select data-k="pick">${cats.map(([c, l]) => h`<optgroup label="${CAT[c]}">${l.map((n) => h`<option ${n === name ? 'selected' : ''}>${n}</option>`)}</optgroup>`)}</select></label></div>
  <section class="card"><div class="stats"><div><span class="mute small">最高</span><b>${num(best)} <small>${unit}</small></b></div><div><span class="mute small">最近一次</span><b>${lastP ? num(lastP.v) : '－'} <small>${unit}</small></b></div><div><span class="mute small">練過</span><b>${hist.length} <small>次</small></b></div></div>
  ${!isMin && weighted && h`<div class="seg gap" role="group" aria-label="圖表指標"><button data-act="metric" data-m="top" aria-pressed="${metric === 'top'}">最大重量</button><button data-act="metric" data-m="volume" aria-pressed="${metric === 'volume'}">總訓練量</button></div>`}
  <div class="chart" id="chart"></div>
  <p class="mute small">${isMin ? '每次的分鐘數' : !weighted ? '每次做最多下的一組' : metric === 'top' ? '每次用過的最大重量' : '重量 × 次數 × 組數的總和'}${!isMin && weighted ? '。磅數換算成公斤，「左右各」算兩邊合計' : ''}</p></section>
  <section class="card scroll"><table><thead><tr><th>日期</th><th>內容</th>${!isMin && weighted && h`<th class="n">總訓練量 kg</th>`}</tr></thead><tbody>${[...hist].reverse().map((x) => { const w = all.find((a) => a.id === x.id); return h`<tr><td>${x.date.replaceAll('-', '/')}</td><td>${w.exercises.filter((e) => e.name === name).map(perf)}</td>${!isMin && weighted && h`<td class="n">${num(x.volume)}</td>`}</tr>`; })}</tbody></table></section>
  ${renaming ? h`<form class="card stack" data-form="rename" data-name="${name}"><label><span>把「${name}」改成（填已有的名稱就會合併）</span><input name="to" list="names" value="${name}" autocomplete="off"></label><div class="row"><button class="btn main">套用到 ${hist.length} 次紀錄</button><button type="button" class="btn" data-act="rename-toggle">取消</button></div></form>` :
    h`<button class="btn plain" data-act="rename-toggle">這個動作改名或與其他動作合併</button>`}</div>`;
}
function drawChart() {
  const el = $('#chart'); if (!el) return;
  if (!points.length) { el.innerHTML = ''; return; }
  const W = Math.max(260, el.clientWidth), H = 240, L = 44, R = 16, T = 28, B = 28;
  const t = points.map((p) => +new Date(p.date + 'T00:00')), vs = points.map((p) => p.v);
  const max = Math.max(...vs), min = zero ? 0 : Math.min(...vs), raw = (max - min) / 4 || (zero ? 1 : max / 50 || 1), p10 = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p10).find((s) => s >= raw), base = zero ? 0 : Math.max(0, Math.floor(min / step + 1e-9) - (min === max)) * step, top = Math.max(base + step, Math.ceil(max / step - 1e-9) * step);
  const x = (i) => t[0] === t.at(-1) ? (L + W - R) / 2 : L + 8 + (t[i] - t[0]) / (t.at(-1) - t[0]) * (W - L - R - 8), y = (v) => H - B - (v - base) / (top - base) * (H - T - B);
  const ticks = []; for (let v = base; v <= top + 1e-9; v += step) ticks.push(v);
  const xt = points.length > 1 && t[0] !== t.at(-1) ? [0, points.length - 1] : [0];
  const lab = (i) => points[i].date.slice(2).replaceAll('-', '/');
  el.innerHTML = h`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="歷次表現折線圖，詳細數字見下方表格">
    ${ticks.map((v) => h`<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v.toLocaleString('en-US', { maximumFractionDigits: 3 })}</text>`)}
    ${xt.map((i, k) => h`<text x="${x(i)}" y="${H - 6}" text-anchor="${xt.length === 1 ? 'middle' : k ? 'end' : 'start'}">${lab(i)}</text>`)}
    <path class="ln" d="M${points.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('L')}"/>
    ${points.map((p, i) => h`<circle cx="${x(i)}" cy="${y(p.v)}" r="4.5"/>`)}<line class="cross" y1="${T}" y2="${H - B}" visibility="hidden"/></svg><div class="tip" hidden></div>`;
  const svg = $('svg', el), tip = $('.tip', el), cross = $('.cross', el);
  const move = (e) => {
    const px = (e.clientX - svg.getBoundingClientRect().left) * W / svg.clientWidth;
    let b = 0; points.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(b) - px)) b = i; });
    cross.setAttribute('x1', x(b)); cross.setAttribute('x2', x(b)); cross.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.textContent = points[b].t;
    tip.style.left = Math.min(Math.max(0, x(b) - tip.offsetWidth / 2), el.clientWidth - tip.offsetWidth) + 'px';
  };
  svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
}

// ---------- 身體 ----------
let bodyMetric = 'fat', bodyEdit = null;
const num2 = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const ymd = (d) => d.slice(2).replaceAll('-', '/');
const val = (v, u) => h`${num2(v)}${u && h` <small>${u}</small>`}`;
function viewBody() {
  const list = C.liveBody(db), cur = list.find((b) => b.id === bodyEdit);
  const has = C.BODY.filter(([k]) => list.some((b) => b[k] != null));
  if (!has.some(([k]) => k === bodyMetric)) bodyMetric = has[0]?.[0] || 'fat';
  const [, label, unit] = C.BODY.find(([k]) => k === bodyMetric);
  zero = false;
  points = list.filter((b) => b[bodyMetric] != null).reverse().map((b) => ({ date: b.date, v: b[bodyMetric], t: `${b.date.replaceAll('-', '/')}　${num2(b[bodyMetric])} ${unit}${b.device ? `　${b.device}` : ''}` }));
  const stat = ([k, l, u]) => {
    const b = list.find((x) => x[k] != null), p = C.prevScan(list, b, k), d = p && b[k] - p[k];
    return h`<div><span class="mute small">${l}</span><b>${val(b[k], u)}</b><span class="mute small">${p ? `${ymd(p.date)} 是 ${num2(p[k])}${Math.abs(d) < 0.005 ? '' : `（${d > 0 ? '+' : '−'}${num2(Math.abs(d))}）`}` : `${ymd(b.date)} 測量`}</span></div>`;
  };
  const last = list[0];
  return h`<div class="stack"><h1>身體</h1>
  ${list.length > 0 && h`<section class="card"><div class="stats">${has.filter(([k]) => C.BODY.findIndex((f) => f[0] === k) < 6).map(stat)}</div>
    <label class="gap"><span>圖表顯示</span><select data-k="body-metric">${has.map(([k, l]) => h`<option value="${k}" ${k === bodyMetric ? 'selected' : ''}>${l}</option>`)}</select></label>
    <div class="chart" id="chart"></div><p class="mute small">${label}${unit && `（${unit}）`}，縱軸不是從 0 開始${new Set(list.map((b) => b.device || '')).size > 1 && '。上方數字只和同機型的前一次比較；圖上有不同機型，高低差可能來自機器'}</p></section>
    <section class="card stack"><h2>請 Claude 看體脂變化</h2><p class="mute small">prompt 會帶上最近 6 次測量，和這段期間的訓練。</p><div class="row"><button class="btn main" data-act="copy-body">複製 prompt</button><a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">打開 Claude</a></div><textarea id="body-prompt" readonly hidden aria-label="完整 prompt"></textarea></section>`}
  <form class="card stack" data-form="body"><h2>${cur ? `修改 ${md(cur.date)} 的測量` : '新增一次測量'}</h2><p class="mute small">照測量表填，沒有的欄位留空。</p>
    <div class="fields"><label><span>日期</span><input type="date" name="date" value="${cur?.date || C.today()}"></label><label><span>機型</span><input name="device" list="devices" autocomplete="off" value="${(cur || last)?.device}"></label><label><span>性別、年齡、身高</span><input name="who" autocomplete="off" value="${(cur || last)?.who}"></label>${C.BODY.map(([k, l, u]) => h`<label><span>${l}${u && `（${u}）`}</span><input name="${k}" inputmode="decimal" autocomplete="off" value="${cur?.[k]}"></label>`)}<label><span>備註</span><input name="note" autocomplete="off" value="${cur?.note}"></label></div>
    <datalist id="devices">${[...new Set(list.map((b) => b.device).filter(Boolean))].map((x) => h`<option value="${x}">`)}</datalist>
    <div class="row"><button class="btn main">${cur ? '儲存修改' : '儲存測量'}</button>${cur && h`<button type="button" class="btn" data-act="body-cancel">取消</button><button type="button" class="btn plain danger" data-act="body-del" data-id="${cur.id}">刪除</button>`}</div></form>
  ${list.length > 0 && h`<section class="card scroll"><table><thead><tr><th>日期</th><th>機型</th>${has.map(([, l]) => h`<th class="n">${l}</th>`)}<th>備註</th><th></th></tr></thead><tbody>${list.map((b) => h`<tr><td>${b.date.replaceAll('-', '/')}</td><td>${b.device}</td>${has.map(([k]) => h`<td class="n">${b[k] == null ? '－' : num2(b[k])}</td>`)}<td>${b.note}</td><td><button class="btn plain" data-act="body-edit" data-id="${b.id}" aria-label="編輯 ${md(b.date)}">編輯</button></td></tr>`)}</tbody></table></section>`}</div>`;
}

// ---------- 設定 ----------
function viewSettings() {
  const n = C.live(db).length;
  return h`<div class="edit stack"><h1>設定</h1>
  <section class="card stack"><h2>跨裝置同步</h2>
  ${cfg ? h`<p>資料存在私人 repo <b>${cfg.repo}</b></p><p id="sync-detail" class="${status.bad ? 'bad' : 'mute'}">${status.t}</p>
    <div class="row"><button class="btn main" data-act="sync">立即同步</button><button class="btn" data-act="copy-code">複製設定碼</button><button class="btn plain danger" data-act="disconnect">中斷連接</button></div>
    <p class="mute small">到另一台裝置打開這個網站，在設定頁貼上設定碼就能連接。設定碼裡有你的 Token，等同密碼，只傳給自己。</p>` :
  h`<form class="stack" data-form="code"><label><span>其他裝置已經連接過？貼上設定碼</span><input name="code" type="password" autocomplete="off"></label><button class="btn">用設定碼連接</button></form>
    <form class="stack" data-form="connect"><h2>第一次設定</h2><ol><li><a href="https://github.com/new?name=workout-data&visibility=private" target="_blank" rel="noopener">建立私人 repo</a>，取名 workout-data，選 Private</li><li><a href="https://github.com/settings/personal-access-tokens/new?name=workout-log&contents=write" target="_blank" rel="noopener">建立 Token</a>：Repository access 選 Only select repositories 並勾 workout-data，Permissions 的 Contents 設 Read and write</li><li>把兩者填在下面</li></ol>
    <label><span>資料 repo（帳號/名稱）</span><input name="repo" placeholder="你的帳號/workout-data" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off"></label><label><span>Token</span><input name="token" type="password" placeholder="github_pat_…" autocomplete="off"></label><button class="btn main">連接</button></form>`}</section>
  <section class="card stack"><h2>匯入舊紀錄</h2><p class="mute small">選文字檔或 data.json 備份檔，也可以把檔案內容整份貼上。同一天的紀錄重複匯入不會變兩份。</p>
    <input type="file" accept=".txt,.json,text/plain,application/json" data-k="file" aria-label="選擇檔案"><form data-form="import" class="stack"><textarea name="t" aria-label="貼上文字紀錄" placeholder="12/16&#10;單邊臀推 25 10*3"></textarea><button class="btn">匯入貼上的內容</button></form><div id="import-result"></div></section>
  <section class="card stack"><h2>匯出備份</h2><p class="mute small">目前這台裝置有 ${n} 次訓練、${C.liveBody(db).length} 次體脂測量。文字檔只含訓練，完整備份兩者都有。</p><div class="row"><button class="btn" data-act="export-txt">匯出文字檔</button><button class="btn" data-act="export-json">匯出完整備份</button></div></section></div>`;
}
function importText(t) {
  let list, errors = [], body = [];
  if (/^\s*\{/.test(t)) {
    let d; try { d = JSON.parse(t); } catch { /* 下面處理 */ }
    if (!C.validDb(d)) return toast('這個備份檔讀不出來');
    list = d.workouts.filter((w) => !w.deleted);
    const old = new Map(db.body.map((b) => [b.id, b]));
    body = C.liveBody(d).filter((b) => !old.has(b.id) || old.get(b.id).deleted).map((b) => old.has(b.id) ? stamp(b) : b);
  } else ({ workouts: list, errors } = C.parseText(t));
  const have = new Map(db.workouts.map((w) => [w.id, w]));
  const add = list.filter((w) => w.exercises.length && (!have.has(w.id) || have.get(w.id).deleted));
  $('[data-form=import]')?.reset();
  if (add.length || body.length) change(add.map((w) => have.has(w.id) ? stamp(w) : w), body);
  const skip = list.filter((w) => w.exercises.length).length - add.length;
  toast(`匯入 ${add.length} 次訓練`);
  $('#import-result').innerHTML = h`<p><b>匯入了 ${add.length} 次訓練${body.length > 0 && `、${body.length} 次體脂測量`}。</b>${skip > 0 ? `${skip} 次已經有了，略過。` : ''} <a href="#log">看紀錄</a></p>${errors.length > 0 && h`<p class="bad">有 ${errors.length} 行看不懂，沒有匯入：</p><ul>${errors.slice(0, 50).map((e) => h`<li>第 ${e.line} 行：${e.text}</li>`)}</ul>`}`;
}
async function download(name, text, type) {
  // iPhone／iPad 直接下載會跳到整頁文字，改用分享選單存檔
  const file = new File([text], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
async function connect(repo, token) {
  repo = repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, ''); token = token.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[\w-]+$/.test(token)) return toast('請填「帳號/repo 名稱」和 Token');
  toast('連接中…');
  try { await checkRepo({ repo, token }); } catch (e) { return toast(e instanceof SyncError ? e.message : '連接失敗'); }
  cfg = { repo, token }; write(K.cfg, cfg); toast('已連接'); await sync(); if (route().page === 'settings') render();
}

// ---------- 事件 ----------
const actions = {
  new: () => begin(newDraft()),
  start: (d) => begin(newDraft(C.live(db).find((w) => workoutCat(w) === d.cat))),
  edit: (d) => { const w = C.live(db).find((x) => x.id === d.id); if (w) begin({ note: '', ...w, isNew: false }); },
  filter: (d) => { filter = d.cat; shown = 20; render(true); },
  more: () => { shown += 30; render(true); },
  'add-set': (d) => { const s = draft.exercises[d.i].sets; s.push(blankSet(s.at(-1))); saveDraft(); render(true); },
  'del-set': (d) => { draft.exercises[d.i].sets.splice(d.j, 1); saveDraft(); render(true); },
  'del-ex': (d) => { draft.exercises.splice(d.i, 1); saveDraft(); render(true); },
  up: (d) => { const l = draft.exercises, i = +d.i; [l[i - 1], l[i]] = [l[i], l[i - 1]]; saveDraft(); render(true); },
  discard: () => { if (draft.exercises.length && !confirm('放棄目前輸入的內容？')) return; const isNew = draft.isNew; draft = null; saveDraft(); isNew ? render() : (location.hash = '#log'); },
  'del-workout': () => { if (!confirm(`刪除 ${md(draft.date)} 的訓練？所有裝置都會一起刪除。`)) return; change([stamp({ id: draft.id, deleted: true })]); draft = null; saveDraft(); toast('已刪除'); location.hash = '#log'; },
  save: saveWorkout,
  'body-metric': (d) => { bodyMetric = d.v; const s = [...main.querySelectorAll('[data-form=body] input')].map((i) => i.value); render(true); main.querySelectorAll('[data-form=body] input').forEach((i, n) => { i.value = s[n]; }); },
  'body-edit': (d) => { bodyEdit = d.id; render(true); $('[data-form=body]').scrollIntoView({ block: 'center' }); },
  'body-cancel': () => { bodyEdit = null; render(true); },
  'body-del': (d) => { if (!confirm('刪除這次測量？所有裝置都會一起刪除。')) return; change([], [stamp({ id: d.id, deleted: true })]); bodyEdit = null; toast('已刪除'); render(true); },
  'copy-body': async () => {
    const t = C.bodyPrompt(C.live(db), C.liveBody(db));
    try { await navigator.clipboard.writeText(t); toast('已複製，到 Claude 對話貼上'); }
    catch { const a = $('#body-prompt'); a.hidden = false; a.value = t; a.select(); toast('瀏覽器不允許自動複製，請手動全選複製'); }
  },
  'copy-prompt': (d) => copyPrompt(d.id),
  rest: () => { audio ??= window.AudioContext && new AudioContext(); audio?.resume(); restEnd = restEnd > Date.now() ? 0 : Date.now() + restLen * 1000; tickRest.rang = false; tickRest(); },
  metric: (d) => { metric = d.m; render(true); },
  'rename-toggle': () => { renaming = !renaming; render(true); },
  sync: () => sync(),
  'copy-code': async () => { try { await navigator.clipboard.writeText(btoa(JSON.stringify(cfg))); toast('已複製設定碼'); } catch { toast('瀏覽器不允許複製，請在另一台手動填 repo 和 Token'); } },
  disconnect: () => { if (!confirm('中斷後這台裝置不再同步，已有的紀錄會留著。')) return; cfg = null; write(K.cfg, null); setStatus(''); render(); },
  'export-txt': () => download(`健身紀錄-${C.today()}.txt`, C.toText(C.live(db)), 'text/plain'),
  'export-json': () => download(`健身紀錄-${C.today()}.json`, JSON.stringify(db), 'application/json'),
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) actions[b.dataset.act](b.dataset); });
$('#status').addEventListener('click', () => { if (status.bad) location.hash = '#settings'; else sync(); });

main.addEventListener('input', (e) => {
  const { i, j, k } = e.target.dataset, v = e.target.value;
  if (k === 'extra') { const all = C.live(db); extra = v; $('#prompt').value = C.feedbackPrompt(all, all.find((x) => x.id === route().arg), extra, C.liveBody(db)); return; }
  if (!k || !draft || route().page !== 'edit' || k === 'rest') return;
  if (k === 'date') draft.date = v;
  else if (k === 'wnote') draft.note = v;
  else if (j !== undefined && j !== '') { const g = draft.exercises[i].sets[j]; if (k === 'unit') { g.each = v[0] === 'e' || undefined; g.u = v.slice(-2); } else g[k] = v; }
  else { draft.exercises[i][k] = v; if (k === 'name') $(`[data-last="${i}"]`).innerHTML = lastHtml(v.trim()); }
  saveDraft();
});
main.addEventListener('change', async (e) => {
  const { k, i } = e.target.dataset, v = e.target.value;
  if (k === 'pick') location.hash = exLink(v);
  else if (k === 'body-metric') actions['body-metric']({ v });
  else if (k === 'rest') { restLen = +v; write(K.rest, restLen); }
  else if (k === 'file' && e.target.files[0]) { importText(await e.target.files[0].text()); e.target.value = ''; }
  else if (k === 'name') { const ex = draft.exercises[i]; if (!C.isCardio(v) && !ex.sets.length) ex.sets.push(blankSet()); if (C.isCardio(v) !== !!e.target.closest('.ex').querySelector('.cardio')) render(true); }
});
main.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target, val = (n) => f.elements[n].value;
  const forms = {
    quick() {
      const q = val('q').trim(); if (!q) return;
      let ex = /\d/.test(q) ? C.parseLine(q) : null;
      if (!ex && /\d/.test(q)) return toast('看不懂這行，試試「肩推 10 8*3」');
      if (!ex) { const l = lastTime(q)?.e; ex = l ? structuredClone({ ...l, note: undefined }) : { name: q, sets: C.isCardio(q) ? [] : [blankSet()] }; }
      draft.exercises.push(ex); saveDraft(); render(true); $('[name=q]').focus();
    },
    rename() {
      const from = f.dataset.name, to = val('to').trim(); if (!to || to === from) return;
      const merging = names().includes(to);
      if (merging && !confirm(`「${from}」會併入「${to}」，之後無法自動拆開。確定嗎？`)) return;
      change(C.live(db).filter((w) => w.exercises.some((x) => x.name === from)).map((w) => stamp({ ...w, exercises: w.exercises.map((x) => x.name === from ? { ...x, name: to } : x) })));
      renaming = false; toast(merging ? '已合併' : '已改名'); location.hash = exLink(to);
    },
    body() {
      const o = { id: bodyEdit || C.uid(), date: val('date') };
      if (!/^\d{4}-\d\d-\d\d$/.test(o.date)) return toast('請填日期');
      for (const [k, l] of C.BODY) {
        const v = toNum(val(k)); if (v === null) continue;
        if (Number.isNaN(v) || (k === 'fat' && v >= 100)) return toast(`${l}請填正確的數字`);
        o[k] = v;
      }
      if (!C.BODY.some(([k]) => o[k] !== undefined)) return toast('至少填一個數值');
      for (const k of ['device', 'who', 'note']) if (val(k).trim()) o[k] = val(k).trim();
      change([], [stamp(o)]); bodyEdit = null; toast('已儲存'); render();
    },
    connect() { connect(val('repo'), val('token')); },
    code() { let c; try { c = JSON.parse(atob(val('code').trim())); } catch { /* 下面處理 */ } if (!c?.repo || !c?.token) return toast('設定碼不完整，請重新複製'); connect(String(c.repo), String(c.token)); },
    import() { if (val('t').trim()) importText(val('t')); },
  };
  forms[f.dataset.form]();
});

// ---------- 路由 ----------
function route() { const [page, ...r] = location.hash.slice(1).split('/'); let arg = ''; try { arg = decodeURIComponent(r.join('/')); } catch { /* 忽略壞網址 */ } return { page: ['log', 'edit', 'done', 'progress', 'body', 'settings'].includes(page) ? page : 'log', arg }; }
function render(keep) {
  const { page, arg } = route(), y = scrollY;
  document.body.classList.toggle('editing', page === 'edit');
  main.innerHTML = { log: viewLog, edit: viewEdit, done: () => viewDone(arg), progress: () => viewProgress(arg), body: viewBody, settings: viewSettings }[page]();
  document.querySelectorAll('#nav a').forEach((a) => a.hash === '#' + page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  drawChart(); tickRest(); scrollTo(0, keep === true ? y : 0);
}
addEventListener('hashchange', () => { renaming = false; bodyEdit = null; if (route().page !== 'done') extra = ''; render(); });
let rw = innerWidth; addEventListener('resize', () => { if (innerWidth !== rw) { rw = innerWidth; drawChart(); } });
addEventListener('storage', (e) => {
  if (e.key === K.db) { db = C.merge(stored(), C.emptyDb()); refreshNames(); if (canRefresh()) render(true); }
  if (e.key === K.cfg) { cfg = read(K.cfg); setStatus(''); }
});
addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { sync(); });
setInterval(() => { if (!document.hidden) sync(); }, 120000);

refreshNames(); render(); sync();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
