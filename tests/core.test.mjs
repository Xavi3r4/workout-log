import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';
import { syncOnce, SyncError } from '../sync.js';

const g = (l) => C.parseLine(l).sets.map((s) => [s.w, s.u, s.r, s.n]);
test('一般組別與換重量', () => {
  assert.deepEqual(g('滑輪下拉 20 12*1 25 6*2'), [[20, 'kg', 12, 1], [25, 'kg', 6, 2]]);
  assert.deepEqual(g('反握滑輪下拉20 10*2'), [[20, 'kg', 10, 2]]);
  assert.deepEqual(g('腿推 30 12*2 25 10'), [[30, 'kg', 12, 2], [25, 'kg', 10, 1]]);
});
test('特殊寫法', () => {
  assert.deepEqual(g('腿後側彎曲 2012*3'), [[20, 'kg', 12, 3]]);
  assert.deepEqual(g('肩推 10 8*2 4*1+5 4*1').at(-1), [5, 'kg', 4, 1]);
  assert.deepEqual(g('髖外展 45lbs 15*1 60lbs 10*3')[1], [60, 'lb', 10, 3]);
  assert.equal(C.parseLine('臀推 左右各15 10*3').sets[0].each, true);
  assert.equal(C.parseLine('啞鈴彎舉 7.5 6*2(fail) 3 15*2').sets[0].tag, '力竭');
  assert.equal(C.parseLine('三頭下壓 5+一塊 10*3').sets[0].tag, '加一塊');
  assert.equal(C.parseLine('三頭下壓（右） 35 8*3').name, '三頭下壓（右）');
  const n = C.parseLine('啞鈴飛鳥 2.5 10*3（下次先飛）');
  assert.deepEqual([n.name, n.note], ['啞鈴飛鳥', '下次先飛']);
  assert.equal(C.parseLine('隨便亂打 abc 3x'), null);
});
test('有氧', () => {
  assert.deepEqual(C.parseLine('坡度10 4.5 45分鐘'), { name: '爬坡', min: 45, incline: 10, speed: 4.5, sets: [] });
  assert.equal(C.parseLine('飛輪 15分鐘').min, 15);
});
test('推算年份：跨年、未來日期、舊到新', () => {
  const d = (t, now) => C.parseText(t, now).workouts.map((w) => w.date);
  assert.deepEqual(d('1/2\n12/30\n12/1', new Date(2027, 0, 5)), ['2027-01-02', '2026-12-30', '2026-12-01']);
  assert.deepEqual(d('12/16', new Date(2027, 0, 5)), ['2026-12-16']);
  assert.deepEqual(d('12/1\n12/30\n1/2', new Date(2027, 0, 5)), ['2026-12-01', '2026-12-30', '2027-01-02']);
});
test('文字匯出再匯入內容不變', () => {
  const t = '2026-12-01 （累）\n腿推 左右各45lbs 10*1 35 10*3\n划船 20 12*1 20加一塊 10*3\n爬坡 坡度9 速度4 30分鐘\n肩推 10 6*2(fail)（痛）';
  const a = C.parseText(t); assert.deepEqual(a.errors, []);
  assert.deepEqual(C.parseText(C.toText(a.workouts)), a);
});
test('合併：新的勝出、刪除會傳播、順序無關', () => {
  const w = (id, updatedAt, x = {}) => ({ id, date: '2026-01-01', updatedAt, exercises: [], ...x });
  const a = { version: 1, workouts: [w('a', 2, { note: 'new' }), w('b', 1)] };
  const b = { version: 1, workouts: [w('a', 1), { id: 'b', updatedAt: 5, deleted: true }, w('c', 1)] };
  assert.deepEqual(C.merge(a, b), C.merge(b, a));
  assert.deepEqual(C.live(C.merge(a, b)).map((x) => x.id).sort(), ['a', 'c']);
});

test('回饋 prompt：含今天、同動作歷史，不含未來紀錄', () => {
  const ws = C.parseText('2026-12-20\n胸推 30 8*3\n2026-12-10\n胸推 25 8*3\n2026-12-01\n胸推 20 10*3\n划船 20 10*3').workouts;
  const p = C.feedbackPrompt(ws, ws[1], '肩膀痠');
  for (const s of ['胸推 25 8*3', '- 2026-12-01：20 10*3', '肩膀痠', '胸推、划船']) assert.ok(p.includes(s), s);
  assert.ok(!p.includes('2026-12-20'));
});

test('體脂：合併保留兩邊、舊資料沒有 body 也能讀、prompt 帶入', () => {
  const b = (id, date, fat) => ({ id, date, fat, updatedAt: 1 });
  const m = C.merge({ version: 1, workouts: [], body: [b('1', '2026-11-01', 28)] }, { version: 1, workouts: [], body: [b('2', '2026-12-01', 26.5)] });
  assert.ok(C.validDb(m)); assert.deepEqual(C.liveBody(m).map((x) => x.fat), [26.5, 28]);
  assert.ok(C.validDb({ version: 1, workouts: [] })); assert.deepEqual(C.merge({ workouts: [] }, m), m);
  const ws = C.parseText('2026-11-15\n胸推 25 8*3').workouts;
  assert.ok(C.feedbackPrompt(ws, ws[0], '', C.liveBody(m)).includes('體脂率 28 %'));
  assert.ok(!C.feedbackPrompt(ws, ws[0], '', C.liveBody(m)).includes('26.5'));
  assert.ok(!C.feedbackPrompt(ws, ws[0]).includes('體脂'));
  const p = C.bodyPrompt(ws, C.liveBody(m)); assert.ok(p.includes('26.5') && p.includes('胸推 25 8*3'));
});

test('體脂只和同機型的前一次比較', () => {
  const l = [{ id: 'a', date: '2026-01-01', device: 'A', fat: 28 }, { id: 'b', date: '2026-06-01', device: 'B', fat: 29 }, { id: 'c', date: '2026-11-01', device: 'A', fat: 27 }];
  assert.equal(C.prevScan(l, l[2], 'fat').id, 'a'); assert.equal(C.prevScan(l, l[1], 'fat'), undefined);
});

// 模擬 GitHub contents API
function fakeGitHub(t, { content = null, isPrivate = true, beforePut } = {}) {
  const s = { content, sha: content ? 1 : 0, puts: 0 };
  const res = (status, j) => new Response(JSON.stringify(j), { status });
  t.mock.method(globalThis, 'fetch', async (url, o) => {
    if (!url.includes('/contents/')) return res(200, { private: isPrivate });
    if (o.method === 'PUT') {
      s.puts++; beforePut?.(s);
      const b = JSON.parse(o.body);
      if ((b.sha || 0) !== s.sha) return res(409, {});
      s.content = Buffer.from(b.content, 'base64').toString(); s.sha++;
      return res(200, {});
    }
    return s.content === null ? res(404, {}) : res(200, { sha: s.sha, encoding: 'base64', content: Buffer.from(s.content).toString('base64') });
  });
  return s;
}
const one = (id, note = '中文') => ({ version: 1, workouts: [{ id, date: '2026-01-01', updatedAt: 1, exercises: [], note }] });
const cfg = { repo: 'a/b', token: 't' };
test('同步：首次上傳，第二次不重複寫入', async (t) => {
  const s = fakeGitHub(t); let db = one('x');
  await syncOnce(cfg, () => db, (d) => { db = d; }); await syncOnce(cfg, () => db, (d) => { db = d; });
  assert.equal(s.puts, 1); assert.equal(JSON.parse(s.content).workouts[0].note, '中文');
});
test('同步：兩台同時寫入，兩邊都保留', async (t) => {
  let raced = false; let db = one('mine');
  const s = fakeGitHub(t, { beforePut(s) { if (!raced) { raced = true; s.content = JSON.stringify(one('other')); s.sha = 9; } } });
  await syncOnce(cfg, () => db, (d) => { db = d; });
  assert.deepEqual(JSON.parse(s.content).workouts.map((w) => w.id), ['mine', 'other']); assert.equal(db.workouts.length, 2);
});
test('同步：雲端檔案損壞時不覆蓋；公開 repo 拒絕', async (t) => {
  const s = fakeGitHub(t, { content: '{壞掉' });
  await assert.rejects(syncOnce(cfg, () => one('x'), () => {}), SyncError); assert.equal(s.puts, 0);
  t.mock.restoreAll(); const p = fakeGitHub(t, { isPrivate: false });
  await assert.rejects(syncOnce(cfg, () => one('x'), () => {}), /公開/); assert.equal(p.puts, 0);
});
