// 以 GitHub 私人 repo 的 data.json 當資料庫。
import { merge, validDb, emptyDb } from './core.js';

const API = 'https://api.github.com';
const FILE = 'data.json';

export class SyncError extends Error {}

const enc = (s) => {
  const b = new TextEncoder().encode(s);
  let o = '';
  for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(o);
};
const dec = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

async function call(cfg, path, opt = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      ...opt, cache: 'no-store',
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch { throw new SyncError('目前離線，資料先存在這台裝置，連上網路後會自動同步'); }
  if (r.status === 401) throw new SyncError('Token 無效或已過期，請到設定重新填一組');
  if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) throw new SyncError('GitHub 暫時限制連線次數，請稍後再試');
  if (r.status >= 500) throw new SyncError('GitHub 暫時沒有回應，稍後會再試');
  return r;
}

const repoPath = (cfg) => '/repos/' + cfg.repo.split('/').map(encodeURIComponent).join('/');

export async function checkRepo(cfg) {
  const r = await call(cfg, repoPath(cfg));
  if (!r.ok) throw new SyncError('找不到這個 repo，或 Token 沒有勾選它');
  const j = await r.json();
  if (!j.private) throw new SyncError('這個 repo 是公開的，任何人都看得到你的紀錄。請改用私人（Private）repo');
}

async function pull(cfg) {
  const r = await call(cfg, `${repoPath(cfg)}/contents/${FILE}`);
  if (r.status === 404) { await checkRepo(cfg); return { db: emptyDb(), sha: undefined, text: '' }; }
  if (!r.ok) throw new SyncError(`讀取失敗（${r.status}），請確認 Token 的 Contents 權限`);
  let j = await r.json();
  const sha = j.sha;
  if (j.encoding !== 'base64') { // 超過 1MB 時內容要另外拿
    const b = await call(cfg, `${repoPath(cfg)}/git/blobs/${sha}`);
    if (!b.ok) throw new SyncError(`讀取失敗（${b.status}）`);
    j = await b.json();
  }
  const text = dec(j.content);
  let db;
  try { db = JSON.parse(text); } catch { /* 下面統一處理 */ }
  if (!validDb(db)) throw new SyncError('雲端的 data.json 格式損壞，已停止同步以免蓋掉它。可從該 repo 的 commit 紀錄還原');
  return { db, sha, text };
}

/** getDb/setDb 每次都拿最新的本機資料，所以同步途中的修改不會遺失 */
export async function syncOnce(cfg, getDb, setDb) {
  for (let i = 0; i < 5; i++) {
    const remote = await pull(cfg);
    const merged = merge(getDb(), remote.db);
    setDb(merged);
    const text = JSON.stringify(merged);
    if (text === remote.text || (!remote.sha && !merged.workouts.length && !merged.body.length)) return;
    const r = await call(cfg, `${repoPath(cfg)}/contents/${FILE}`, {
      method: 'PUT', body: JSON.stringify({ message: 'Update workouts', content: enc(text), sha: remote.sha }),
    });
    if (r.ok) {
      if (JSON.stringify(getDb()) === text) return;
      continue;
    }
    if (r.status === 409 || r.status === 422) { // 另一台裝置剛好先寫入：重讀、合併、再試
      await new Promise((ok) => setTimeout(ok, 300 * (i + 1)));
      continue;
    }
    throw new SyncError('無法寫入，Token 的 Contents 權限要設成 Read and write');
  }
  throw new SyncError('同時有其他裝置在寫入，稍後會再試');
}
