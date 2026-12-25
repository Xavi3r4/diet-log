// 本機資料（IndexedDB）＋ GitHub 私人儲存庫同步。
// 遠端：data/<YYYYMM|profile>.json（紀錄）、photos/<id>.jpg（照片）
const API = 'https://api.github.com';
let db;

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = t => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error); });

export async function open() {
  const r = indexedDB.open('diet-log', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('records', { keyPath: 'id' });
    r.result.createObjectStore('photos', { keyPath: 'id' });
    r.result.createObjectStore('meta');
  };
  db = await req(r);
  navigator.storage?.persist?.().catch(() => {});
}

const tx = (...s) => db.transaction(s, 'readwrite');
const getMeta = async (k, d) => (await req(db.transaction('meta').objectStore('meta').get(k))) ?? d;
async function editMeta(k, d, fn) {
  const t = tx('meta'), s = t.objectStore('meta'), v = (await req(s.get(k))) ?? d;
  s.put(fn(v) ?? v, k);
  await done(t);
}

const rand = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
export const newId = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}-${rand()}`; };
const bucketOf = id => id.split('-')[0];
export const validId = id => typeof id === 'string' && /^(profile|\d{6}-[0-9a-f]{16})$/.test(id);

export const all = () => req(db.transaction('records').objectStore('records').getAll());

export async function save(rec) {
  const t = tx('records', 'meta'), s = t.objectStore('records'), m = t.objectStore('meta');
  const old = await req(s.get(rec.id));
  // 裝置時鐘不準時，仍確保新的修改蓋過舊的
  rec.updatedAt = Math.max(Date.now(), (old?.updatedAt ?? 0) + 1);
  s.put(rec);
  const dirty = (await req(m.get('dirty'))) ?? {}, b = bucketOf(rec.id);
  dirty[b] = (dirty[b] ?? 0) + 1;
  m.put(dirty, 'dirty');
  await done(t);
  const gone = (old?.photos ?? []).filter(p => rec.deleted || !(rec.photos ?? []).includes(p));
  if (gone.length) {
    await editMeta('del', [], v => [...v, ...gone]);
    const p = tx('photos');
    gone.forEach(id => p.objectStore('photos').delete(id));
    await done(p);
  }
}
export const remove = rec => save({ id: rec.id, type: rec.type, deleted: true });

export async function addPhoto(blob) {
  const id = newId(), t = tx('photos');
  t.objectStore('photos').put({ id, blob, up: false });
  await done(t);
  return id;
}
export async function dropPhoto(id) { const t = tx('photos'); t.objectStore('photos').delete(id); await done(t); }

export async function photo(id) {
  if (!validId(id)) return null;
  const p = await req(db.transaction('photos').objectStore('photos').get(id));
  if (p) return p.blob;
  if (!conn()) return null;
  const r = await gh(`/contents/photos/${id}.jpg`, { raw: true });
  const blob = new Blob([await r.arrayBuffer()], { type: 'image/jpeg' });
  const t = tx('photos');
  t.objectStore('photos').put({ id, blob, up: true });
  await done(t);
  return blob;
}

/* ---------- GitHub ---------- */
export const conn = () => JSON.parse(localStorage.getItem('conn') || 'null');

async function call(path, token, { method = 'GET', body, raw } = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      method, cache: 'no-store', body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, Accept: `application/vnd.github${raw ? '.raw' : ''}+json`, 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch { throw Object.assign(new Error('目前離線，連上網路後會自動同步'), { offline: true }); }
  if (r.ok) return r;
  const msg = r.status === 401 ? 'token 無效或已過期，請到設定重新連線'
    : r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0' ? 'GitHub 使用次數達上限，稍後會再試'
    : r.status === 403 ? 'token 權限不足，Contents 需設為 Read and write'
    : r.status === 404 ? '找不到儲存庫，請確認名稱與 token 可存取的範圍'
    : `GitHub 回應錯誤（${r.status}）`;
  throw Object.assign(new Error(msg), { status: r.status });
}
const gh = (path, o) => { const c = conn(); return call(`/repos/${c.owner}/${c.repo}${path}`, c.token, o); };

export async function connect(input, repo) {
  let token = input.trim(), owner;
  if (token.startsWith('diet:')) {
    try { ({ token, owner, repo } = JSON.parse(atob(token.slice(5)))); } catch { throw new Error('連線碼不完整，請重新複製'); }
  }
  repo = (repo || '').trim();
  if (repo.includes('/')) [owner, repo] = repo.split('/');
  owner ||= (await (await call('/user', token)).json()).login;
  if (!/^[\w.-]+$/.test(repo) || !/^[\w-]+$/.test(owner)) throw new Error('儲存庫名稱格式不正確');
  const info = await (await call(`/repos/${owner}/${repo}`, token)).json();
  if (!info.private) throw new Error('這個儲存庫是公開的，任何人都看得到你的紀錄。請改用 Private 儲存庫');
  const target = `${owner}/${repo}`;
  if (await getMeta('target') !== target) {
    // 換了儲存庫：本機全部資料視為尚未上傳
    const recs = await all(), t = tx('meta', 'photos'), m = t.objectStore('meta');
    m.put(target, 'target'); m.put({}, 'shas'); m.put([], 'del');
    m.put(Object.fromEntries(recs.map(r => [bucketOf(r.id), 1])), 'dirty');
    const ps = t.objectStore('photos');
    (await req(ps.getAll())).forEach(p => ps.put({ ...p, up: false }));
    await done(t);
  }
  localStorage.setItem('conn', JSON.stringify({ token, owner, repo }));
}
export const code = () => 'diet:' + btoa(JSON.stringify(conn()));
export const disconnect = () => localStorage.removeItem('conn');
export async function wipe() {
  const t = tx('records', 'photos', 'meta');
  ['records', 'photos', 'meta'].forEach(s => t.objectStore(s).clear());
  await done(t);
  localStorage.clear();
}

const b64 = blob => new Promise((ok, no) => {
  const f = new FileReader();
  f.onload = () => ok(f.result.slice(f.result.indexOf(',') + 1));
  f.onerror = () => no(f.error);
  f.readAsDataURL(blob);
});

export async function pending() {
  const dirty = Object.keys(await getMeta('dirty', {})).length;
  return dirty > 0 || (await getMeta('del', [])).length > 0;
}

export const sync = () => navigator.locks.request('diet-sync', async () => {
  for (let i = 0; ; i++) {
    try { return await once(); } catch (e) {
      // 另一台裝置剛好同時寫入：重新拉取、合併、再寫
      if (![409, 422].includes(e.status) || i >= 4) throw e;
      await new Promise(r => setTimeout(r, 600 * (i + 1)));
    }
  }
});

async function once() {
  // 1. 拉取有變動的檔案
  let list = [];
  try { list = await (await gh('/contents/data')).json(); } catch (e) {
    if (e.status !== 404) throw e;
    await gh(''); // 分辨「還沒有資料」和「儲存庫不存在」
  }
  const remote = Object.fromEntries(list.filter(f => /^(\d{6}|profile)\.json$/.test(f.name)).map(f => [f.name.slice(0, -5), f.sha]));
  const shas = await getMeta('shas', {});
  let changed = false;
  for (const [b, sha] of Object.entries(remote)) {
    if (shas[b] === sha) continue;
    let recs;
    try { recs = JSON.parse(await (await gh(`/git/blobs/${sha}`, { raw: true })).text()); } catch (e) {
      if (e instanceof SyntaxError) throw new Error(`雲端檔案 data/${b}.json 內容損毀，已停止同步以免覆蓋`);
      throw e;
    }
    const t = tx('records', 'meta'), s = t.objectStore('records'), m = t.objectStore('meta');
    for (const r of recs) {
      if (!validId(r.id) || bucketOf(r.id) !== b) continue;
      const mine = await req(s.get(r.id));
      if (!mine || r.updatedAt > mine.updatedAt) { s.put(r); changed = true; }
    }
    const cur = (await req(m.get('shas'))) ?? {};
    cur[b] = sha; m.put(cur, 'shas');
    await done(t);
  }
  const lost = Object.keys(shas).filter(b => !remote[b]);
  if (lost.length) {
    await editMeta('shas', {}, v => { lost.forEach(b => delete v[b]); });
    await editMeta('dirty', {}, v => { lost.forEach(b => { v[b] = (v[b] ?? 0) + 1; }); });
  }

  // 2. 先傳照片，再傳引用它的紀錄
  const used = new Set((await all()).flatMap(r => r.photos ?? []));
  const photos = (await req(db.transaction('photos').objectStore('photos').getAll())).filter(p => !p.up && used.has(p.id));
  for (const p of photos) {
    try {
      await gh(`/contents/photos/${p.id}.jpg`, { method: 'PUT', body: { message: 'photo', content: await b64(p.blob) } });
    } catch (e) { if (e.status !== 422) throw e; } // 422：同名檔已存在，內容不會變
    const t = tx('photos'), s = t.objectStore('photos');
    if (await req(s.get(p.id))) s.put({ ...p, up: true });
    await done(t);
  }

  // 3. 上傳有修改的紀錄
  for (const b of Object.keys(await getMeta('dirty', {}))) {
    const t = db.transaction(['records', 'meta']);
    const [recs, dirty] = await Promise.all([req(t.objectStore('records').getAll()), req(t.objectStore('meta').get('dirty'))]);
    const text = JSON.stringify(recs.filter(r => bucketOf(r.id) === b), null, 1);
    const res = await (await gh(`/contents/data/${b}.json`, {
      method: 'PUT', body: { message: `sync ${b}`, content: await b64(new Blob([text])), ...(remote[b] && { sha: remote[b] }) },
    })).json();
    await editMeta('shas', {}, v => { v[b] = res.content.sha; });
    // 上傳期間若又有新修改，保留 dirty 等下一輪
    await editMeta('dirty', {}, v => { if (v[b] === dirty[b]) delete v[b]; });
  }

  // 4. 刪掉不再使用的照片
  for (const id of await getMeta('del', [])) {
    try {
      const f = await (await gh(`/contents/photos/${id}.jpg`)).json();
      await gh(`/contents/photos/${id}.jpg`, { method: 'DELETE', body: { message: 'remove photo', sha: f.sha } });
    } catch (e) { if (e.status !== 404) throw e; }
    await editMeta('del', [], v => v.filter(x => x !== id));
  }
  return changed;
}
