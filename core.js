// 純邏輯：解析文字、輸出文字、合併、統計。不碰 DOM，可直接用 node 測試。
export const LB = 0.45359237;
export const MAX_REPS = 200;

const ALIASES = {
  外展: '髖外展', 下拉: '滑輪下拉', 合腿機: '合腿', 腿推機: '腿推',
  窄距: '窄距滑輪下拉', 啞鈴二頭彎舉: '啞鈴彎舉',
};
const CARDIO = /飛輪|爬坡|橢圓機|跑步|坡度/;

export const pad = (n) => String(n).padStart(2, '0');
export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const isCardio = (name) => CARDIO.test(name);

export function category(name) {
  if (isCardio(name)) return 'cardio';
  if (/臀|腿|髖|保加利亞|羅馬尼亞|深蹲|硬舉/.test(name)) return 'legs';
  if (/三頭|胸|肩推/.test(name)) return 'push';
  if (/划船|下拉|反飛鳥|引體|彎舉/.test(name)) return 'pull';
  if (/飛鳥/.test(name)) return 'push';
  return 'other';
}

/** 一行動作 → 物件；看不懂就回傳 null。組別 {w:重量|null,u:單位,r:次數,n:組數,each?,tag?} */
export function parseLine(line) {
  let s = line.normalize('NFKC').replace(/^\s*\*\s+/, '').replace(/×/g, '*').trim();
  if (!s) return null;

  if (isCardio(s)) {
    const min = s.match(/(\d+(?:\.\d+)?)\s*分鐘?/);
    if (min) {
      const inc = s.match(/坡度\s*(\d+(?:\.\d+)?)/);
      const spd = s.match(/速度\s*(\d+(?:\.\d+)?)/) || (inc && s.match(/坡度\s*[\d.]+\s+(\d+(?:\.\d+)?)(?=\s)/));
      const ex = { name: inc ? '爬坡' : s.match(CARDIO)[0], min: +min[1], sets: [] };
      if (inc) ex.incline = +inc[1];
      if (spd) ex.speed = +spd[1];
      return ex;
    }
  }

  // 結尾的（備註）；中文括號緊貼動作名、後面還有數字的，屬於動作名稱，例如「三頭下壓（右） 30」
  let note = '';
  const tail = s.match(/^(.*[\d)].*?|\S+.*\d)\s*\(([^()]+)\)$/);
  if (tail) { s = tail[1].trim(); note = tail[2]; }

  const m = s.match(/^([^\d]*?(?:\([^)]*\))?)\s*(左右各?(?=\d))?(\d.*)?$/);
  if (!m || !m[1].trim()) return null;
  let name = m[1].trim();
  let each = !!m[2];
  let rest = (m[3] || '').replace(/公斤/g, 'kg').replace(/次/g, '');
  const side = name.match(/^(.*\S)\s+(左右單側|左右)$/);
  if (side) name = side[1] === '反飛鳥' ? '左右反飛鳥' : side[1];
  name = ALIASES[name] || name;
  name = name.replace(/\(/g, '（').replace(/\)/g, '）');

  // 「2012*3」少打空格 → 20 12*3
  rest = rest.replace(/(^|\s)(\d{2})(\d{2})\*(\d+)/, '$1$2 $3*$4');
  // 「4*1+5 4*1」遞減組：後面換成 5
  rest = rest.replace(/(\*\d+)\+(\d)/g, '$1 $2');
  rest = rest.replace(/\+\s*一塊|加一塊/g, '+1').replace(/\(fail\)/gi, '!');

  const sets = [];
  let w = null, u = 'kg', tag = '', open = false;
  const push = (r, n, t) => {
    const g = { w, u, r, n };
    if (each) g.each = true;
    if (t) g.tag = t;
    sets.push(g);
  };
  for (let tok of rest.split(/\s+/).filter(Boolean)) {
    let t;
    if ((t = tok.match(/^(左右各|合計)(?=\d)/))) { each = t[1] === '左右各'; tok = tok.slice(t[1].length); }
    if ((t = tok.match(/^(\d+)\*(\d+)(!)?$/))) {
      if (+t[1] > MAX_REPS) return null;
      push(+t[1], +t[2], [tag, t[3] ? '力竭' : ''].filter(Boolean).join('・'));
      open = false;
    } else if ((t = tok.match(/^(\d+(?:\.\d+)?)(kg|lbs?)?(\+1)?$/i))) {
      if (open) { push(+t[1], 1, tag); open = false; continue; } // 「25 10」＝25 做 10 下 1 組
      w = +t[1];
      if (t[2]) u = /kg/i.test(t[2]) ? 'kg' : 'lb';
      tag = t[3] ? '加一塊' : '';
      open = true;
    } else return null;
  }
  if (open) push(null, null, tag); // 只寫了重量
  if (!sets.length) return null;
  const ex = { name, sets };
  if (note) ex.note = note;
  return ex;
}

/** 整份文字 → 訓練。沒寫年份時：第一筆取「不在未來」的最近一年，再依新舊順序跨年。 */
export function parseText(text, now = new Date()) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const re = /^\s*(?:(\d{4})[/-])?(\d{1,2})[/-](\d{1,2})(?=\s|$|[(（])\s*(.*)$/;
  const heads = lines.map((l) => l.match(re));
  const md = heads.filter(Boolean).map((h) => +h[2] * 100 + +h[3]);
  // 往前或往後走，哪個方向總天數短就是哪個排序（跨年也成立）
  const day = (x) => Math.floor(x / 100) * 31 + x % 100;
  let fwd = 0, back = 0;
  for (let i = 1; i < md.length; i++) {
    const d = day(md[i]) - day(md[i - 1]);
    fwd += (d + 372) % 372; back += (372 - d) % 372;
  }
  const asc = fwd < back;
  const nowMd = (now.getMonth() + 1) * 100 + now.getDate();

  const workouts = [], errors = [];
  let cur = null;
  lines.forEach((line, i) => {
    const h = heads[i];
    if (h) {
      const dt = new Date(2024, +h[2] - 1, +h[3]);
      if (dt.getMonth() !== +h[2] - 1 || !+h[3]) { errors.push({ line: i + 1, text: line }); cur = null; return; }
      cur = { y: h[1] ? +h[1] : null, md: +h[2] * 100 + +h[3], exercises: [], note: h[4].trim().replace(/^[（(](.*)[)）]$/, '$1') };
      workouts.push(cur);
    } else if (line.trim()) {
      const ex = cur && parseLine(line);
      if (ex) cur.exercises.push(ex); else errors.push({ line: i + 1, text: line });
    }
  });
  // 由新到舊推年份
  const order = asc ? [...workouts].reverse() : workouts;
  let y = null, prev = null;
  for (const w of order) {
    if (w.y) y = w.y;
    else if (y === null) y = w.md > nowMd ? now.getFullYear() - 1 : now.getFullYear();
    else if (w.md > prev) y--;
    w.y = y; prev = w.md;
  }
  const count = {};
  return {
    errors,
    workouts: workouts.map((w) => {
      const date = `${w.y}-${pad(Math.floor(w.md / 100))}-${pad(w.md % 100)}`;
      count[date] = (count[date] || 0) + 1;
      const o = { id: `imp-${date}-${count[date]}`, date, updatedAt: 1, exercises: w.exercises };
      if (w.note) o.note = w.note;
      return o;
    }),
  };
}

export const loadLabel = (g) => g.w === null || g.w === undefined ? '自重' :
  `${g.each ? '左右各' : ''}${g.w}${g.u === 'lb' ? 'lbs' : ''}`;

export function exerciseText(ex) {
  if (ex.min) return [ex.name, ex.incline && `坡度${ex.incline}`, ex.speed && `速度${ex.speed}`, `${ex.min}分鐘`].filter(Boolean).join(' ');
  let last = null, each = false;
  const parts = [];
  for (const g of ex.sets) {
    const extra = g.tag?.includes('加一塊') ? '+一塊' : '';
    const l = (g.w == null ? '' : loadLabel(g) + (g.u === 'kg' && ex.sets.some((x) => x.u === 'lb') ? 'kg' : '')) + extra;
    // 解析時「左右各」會沿用到後面的重量，換回一般重量要標「合計」
    if (l && l !== last) parts.push(each && !g.each ? '合計' + l : l);
    if (l) { last = l; each = !!g.each; }
    if (g.r) parts.push(`${g.r}*${g.n}${g.tag?.includes('力竭') ? '(fail)' : ''}`);
  }
  return `${ex.name} ${parts.join(' ')}${ex.note ? `（${ex.note}）` : ''}`;
}

export const toText = (workouts) => workouts.map((w) =>
  [`${w.date}${w.note ? ` （${w.note}）` : ''}`, ...w.exercises.map(exerciseText)].join('\n')).join('\n\n') + '\n';

/** 換算成總公斤：磅→公斤、左右各→兩倍 */
export const kg = (g) => (g.w || 0) * (g.u === 'lb' ? LB : 1) * (g.each ? 2 : 1);
export const volume = (ex) => ex.sets.reduce((s, g) => s + kg(g) * (g.r || 0) * (g.n || 0), 0);

/** 某動作的歷次表現（舊→新） */
export function history(workouts, name) {
  const out = [];
  for (const w of workouts) {
    const sets = w.exercises.filter((e) => e.name === name).flatMap((e) => e.sets);
    const mins = w.exercises.filter((e) => e.name === name && e.min).reduce((s, e) => s + e.min, 0);
    if (!sets.length && !mins) continue;
    const best = sets.reduce((a, g) => !a || kg(g) > kg(a) || (kg(g) === kg(a) && (g.r || 0) > (a.r || 0)) ? g : a, null);
    out.push({ id: w.id, date: w.date, best, top: best ? kg(best) : 0, volume: volume({ sets }), min: mins });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** 給 Claude 的訓練回饋 prompt */
export function feedbackPrompt(workouts, w, extra = '', body = []) {
  const scans = bodyLines(body, w.date);
  const past = workouts.filter((x) => x.id !== w.id && x.date <= w.date).sort((a, b) => b.date.localeCompare(a.date));
  const names = [...new Set(w.exercises.map((e) => e.name))];
  const hist = names.map((n) => {
    const rows = past.filter((x) => x.exercises.some((e) => e.name === n)).slice(0, 6)
      .map((x) => `- ${x.date}：${x.exercises.filter((e) => e.name === n).map((e) => exerciseText(e).slice(n.length).trim()).join('；')}`);
    return `【${n}】\n${rows.join('\n') || '- 第一次做'}`;
  });
  const recent = past.filter((x) => (new Date(w.date) - new Date(x.date)) / 864e5 <= 28)
    .map((x) => `- ${x.date}：${x.exercises.map((e) => e.name).join('、')}`);
  return `你是我的健身教練。我剛完成今天的訓練，請根據我的過往紀錄給我回饋。

請告訴我：
1. 今天和過去相比，哪些動作進步、持平或退步（請引用實際數字）
2. 整體訓練量、動作安排和各部位的訓練頻率有沒有要調整的地方
3. 下次練同樣內容時，每個動作建議的重量、次數和組數
${scans ? '4. 對照體脂測量的變化，目前的訓練方向適不適合，要怎麼調整\n' : ''}
紀錄格式：「25 10*3」是 25 公斤、每組 10 下、做 3 組；同一行換數字代表換重量。lbs 是磅，「左右各」是單邊重量，(fail) 是做到力竭。機器重量是機器上的標示。紀錄看不出來的事（例如動作姿勢、休息時間）請直接問我，不要猜。

## 今天的訓練
${toText([w]).trim()}
${extra.trim() ? `\n## 我想補充的\n${extra.trim()}\n` : ''}
## 今天這些動作的過往紀錄（新到舊，每個動作最多 6 次）
${hist.join('\n\n')}

## 前 28 天的其他訓練
${recent.join('\n') || '- 沒有紀錄'}
${scans ? `\n## 體脂測量（新到舊，最多 6 次）\n${scans}\n\n${BODY_NOTE}\n` : ''}`;
}

/** 體脂測量表的欄位：[欄位, 名稱, 單位]，全部選填 */
export const BODY = [
  ['weight', '體重', 'kg'], ['fat', '體脂率', '%'], ['muscle', '骨骼肌重', 'kg'], ['fatMass', '體脂肪重', 'kg'],
  ['visceral', '內臟脂肪等級', ''], ['bmr', '基礎代謝', 'kcal'], ['waist', '腹圍', 'cm'],
  ['whr', '腰臀比', ''], ['water', '身體水份', 'L'], ['score', '評分', '分'],
  ['armR', '右臂肌肉', 'kg'], ['armL', '左臂肌肉', 'kg'], ['trunk', '軀幹肌肉', 'kg'], ['legR', '右腿肌肉', 'kg'], ['legL', '左腿肌肉', 'kg'],
];
/** 不同機型算法不同，只拿同機型的前一次來比 */
export const prevScan = (list, b, k) => list.filter((x) => x.id !== b.id && x.date <= b.date && x[k] != null && (x.device || '') === (b.device || ''))
  .sort((x, y) => y.date.localeCompare(x.date))[0];
const BODY_NOTE = '體脂機的數值會受水分、進食和量測時間影響，請看趨勢，不要只用一次的小幅變化下結論。不同機型的數值不能直接比較，請優先比較同機型的測量。需要目標或其他資料才能判斷時，請先問我。';
const bodyLines = (body, until = '9999') => body.filter((b) => b.date <= until).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6)
  .map((b) => `- ${b.date}${[b.device, b.who].filter(Boolean).length ? `［${[b.device, b.who].filter(Boolean).join('；')}］` : ''}：${BODY.filter(([k]) => b[k] != null).map(([k, l, u]) => `${l} ${b[k]}${u && ' ' + u}`).join('、')}${b.note ? `（${b.note}）` : ''}`).join('\n');

/** 以體脂測量為主的回饋 prompt，附上兩次測量之間（至少 28 天）的訓練 */
export function bodyPrompt(workouts, body) {
  const [last, prev] = [...body].sort((a, b) => b.date.localeCompare(a.date));
  const month = new Date(+new Date(last.date) - 28 * 864e5).toISOString().slice(0, 10);
  const from = prev && prev.date < month ? prev.date : month;
  const ws = workouts.filter((w) => w.date >= from && w.date <= last.date).sort((a, b) => b.date.localeCompare(a.date));
  return `你是我的健身教練。請根據我的體脂測量和這段期間的訓練給我回饋。

請告訴我：
1. 體重、體脂和肌肉的變化趨勢代表什麼（請引用實際數字）
2. 這段期間的訓練和這些變化有什麼關係，哪些只是推測請說明
3. 接下來到下次測量前，訓練和飲食可以怎麼調整

${BODY_NOTE}
訓練紀錄格式：「25 10*3」是 25 公斤、每組 10 下、做 3 組；lbs 是磅，「左右各」是單邊重量。

## 體脂測量（新到舊，最多 6 次）
${bodyLines(body)}

## ${from} 到 ${last.date} 的訓練（共 ${ws.length} 次）
${ws.length ? toText(ws).trim() : '沒有紀錄'}
`;
}

// ---- 同步資料 ----
export const emptyDb = () => ({ version: 1, workouts: [], body: [] });
export function validDb(d) {
  return !!d && d.version === 1 && Array.isArray(d.workouts) && d.workouts.every((w) =>
    w && typeof w.id === 'string' && Number.isFinite(w.updatedAt) &&
    (w.deleted || (/^\d{4}-\d\d-\d\d$/.test(w.date) && Array.isArray(w.exercises) &&
      w.exercises.every((e) => e && typeof e.name === 'string' && Array.isArray(e.sets) && e.sets.every((g) => g && typeof g === 'object'))))) &&
    (d.body === undefined || (Array.isArray(d.body) && d.body.every((b) => b && typeof b.id === 'string' && Number.isFinite(b.updatedAt) && (b.deleted || /^\d{4}-\d\d-\d\d$/.test(b.date)))));
}
/** 逐筆合併，較新的 updatedAt 勝出；時間相同時結果與先後順序無關 */
export const merge = (a, b) => ({ version: 1, workouts: mergeList(a.workouts, b.workouts), body: mergeList(a.body, b.body) });
function mergeList(a = [], b = []) {
  const map = new Map();
  for (const w of [...a, ...b]) {
    const o = map.get(w.id);
    if (!o || w.updatedAt > o.updatedAt || (w.updatedAt === o.updatedAt && JSON.stringify(w) > JSON.stringify(o))) map.set(w.id, w);
  }
  return [...map.values()].sort((x, y) => x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
}
export const liveBody = (db) => (db.body || []).filter((b) => !b.deleted)
  .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);
export const live = (db) => db.workouts.filter((w) => !w.deleted)
  .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);
