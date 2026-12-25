import * as store from './store.js';

const $ = id => document.getElementById(id);
const KINDS = ['早餐', '午餐', '晚餐', '點心', '飲料'];
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const niceDay = s => {
  const d = new Date(s + 'T00:00');
  const t = `${d.getMonth() + 1}月${d.getDate()}日（${'日一二三四五六'[d.getDay()]}）`;
  return (s === ymd(new Date()) ? '今天，' : s === daysAgo(1) ? '昨天，' : d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}年` : '') + t;
};
const byTime = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
let toastTimer;
function toast(msg) { $('toast').textContent = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3200); }

let records = [], profile = {};
let shown = 14;
async function reload() {
  const a = await store.all();
  profile = a.find(r => r.id === 'profile') ?? {};
  records = a.filter(r => !r.deleted && r.id !== 'profile').sort(byTime);
  render();
}
const meals = () => records.filter(r => r.type === 'meal');
const bodies = () => records.filter(r => r.type === 'body');

/* ---------- 分頁 ---------- */
let tab = 'log';
function go(t) {
  tab = t;
  document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + t; });
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (t === 'settings') fillProfile();
  render();
  scrollTo(0, 0);
}
document.querySelectorAll('nav button').forEach(b => { b.onclick = () => go(b.dataset.tab); });
function render() {
  renderDaily();
  const last = bodies().filter(r => r.device !== SCALE).at(-1);
  $('body-last').textContent = last ? `上次 ${niceDay(last.date)}：${bodyText(last)}` : '填體脂或體重其中一項就能儲存。';
  $('devices').replaceChildren(...[...new Set([SCALE, 'ACCUNIQ BC380', 'InBody270', ...bodies().map(r => r.device)])].filter(Boolean).map(d => el('option', { value: d })));
  if (tab === 'history') { renderCharts(); renderDays(); }
  if (tab === 'ai') renderAI();
  renderConn();
}

/* ---------- 照片 ---------- */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = el('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); // 重新編碼也會去掉照片裡的 GPS 資訊
    return await toJpeg(c);
  } finally { URL.revokeObjectURL(url); }
}
const toJpeg = c => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('照片轉檔失敗')), 'image/jpeg', 0.8));

const urls = new Map();
async function photoUrl(id) {
  if (!urls.has(id)) {
    const b = await store.photo(id);
    if (!b) return null;
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(b));
  }
  return urls.get(id);
}
function thumb(id) {
  const b = el('button', { type: 'button', className: 'thumb', ariaLabel: '放大照片' }, '載入中');
  photoUrl(id).then(u => {
    if (!u) { b.textContent = '尚未同步'; return; }
    b.replaceChildren(el('img', { src: u, alt: '飲食照片' }));
    b.onclick = () => { $('viewer-img').src = u; $('viewer').showModal(); };
  }).catch(() => { b.textContent = '無法載入'; });
  return b;
}
$('viewer-close').onclick = () => $('viewer').close();

/* ---------- 記錄飲食 ---------- */
KINDS.forEach(k => $('kinds').append(el('label', {}, el('input', { type: 'radio', name: 'kind', value: k }), k)));
let mealEdit = null, bodyEdit = null, shots = [];
const guessKind = () => { const h = new Date().getHours(); return h >= 5 && h < 11 ? '早餐' : h >= 11 && h < 14 ? '午餐' : h >= 17 && h < 21 ? '晚餐' : '點心'; };
const setKind = k => { $('kinds').querySelectorAll('input').forEach(i => { i.checked = i.value === k; }); };

function resetMeal(r = null) {
  const now = new Date();
  mealEdit = r;
  shots = [...(r?.photos ?? [])];
  setKind(r?.kind ?? guessKind());
  $('meal-text').value = r?.text ?? '';
  $('meal-date').value = r?.date ?? ymd(now);
  $('meal-time').value = r?.time ?? hm(now);
  $('meal-title').textContent = r ? '編輯這餐' : '這餐吃了什麼';
  $('meal-save').textContent = r ? '儲存修改' : '儲存這餐';
  $('meal-cancel').hidden = !r;
  renderShots();
}
function renderShots() {
  $('shots').replaceChildren(...shots.map(id => el('div', { className: 'shot' }, thumb(id),
    el('button', { type: 'button', className: 'rm', ariaLabel: '移除照片', onclick: () => {
      shots = shots.filter(x => x !== id);
      if (!mealEdit?.photos?.includes(id)) store.dropPhoto(id);
      renderShots();
    } }, '×'))));
}
let adding = Promise.resolve();
function addFiles(files) {
  return adding = adding.then(async () => {
    for (const f of files) {
      try { shots.push(await store.addPhoto(await shrink(f))); renderShots(); }
      catch { toast('這張圖片無法讀取，請改用 JPG 或 PNG'); }
    }
  });
}
for (const i of [$('cam'), $('file')]) i.onchange = () => { addFiles([...i.files]); i.value = ''; };
$('pick').onclick = () => $('file').click();
document.addEventListener('paste', e => {
  const f = [...(e.clipboardData?.files ?? [])].filter(x => x.type.startsWith('image/'));
  if (tab === 'log' && f.length) { e.preventDefault(); addFiles(f); }
});
$('meal').addEventListener('dragover', e => e.preventDefault());
$('meal').addEventListener('drop', e => {
  const f = [...e.dataTransfer.files].filter(x => x.type.startsWith('image/'));
  if (f.length) { e.preventDefault(); addFiles(f); }
});

// 手機平板用系統相機；電腦的瀏覽器不支援 capture，改用網路攝影機
let stream;
$('take').onclick = async () => {
  if (matchMedia('(pointer: coarse)').matches || !navigator.mediaDevices) return $('cam').click();
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, facingMode: 'environment' } }); }
  catch { return toast('無法使用相機，請確認瀏覽器權限，或改用「選擇圖片」'); }
  $('video').srcObject = stream;
  $('camera').showModal();
};
$('camera').onclose = () => { stream?.getTracks().forEach(t => t.stop()); $('video').srcObject = null; };
$('cam-close').onclick = () => $('camera').close();
$('shutter').onclick = async () => {
  const v = $('video');
  if (!v.videoWidth) return;
  const c = el('canvas', { width: v.videoWidth, height: v.videoHeight });
  c.getContext('2d').drawImage(v, 0, 0);
  $('camera').close();
  addFiles([await toJpeg(c)]);
};

$('meal').onsubmit = async e => {
  e.preventDefault();
  await adding; // 等照片處理完
  const text = $('meal-text').value.trim();
  if (!text && !shots.length) { $('meal-text').focus(); return toast('請輸入文字或加一張照片'); }
  await store.save({ id: mealEdit?.id ?? store.newId(), type: 'meal', kind: $('kinds').querySelector(':checked').value,
    text, photos: shots, date: $('meal-date').value, time: $('meal-time').value });
  const edited = mealEdit;
  resetMeal();
  await after(edited ? '已儲存修改' : '已儲存這餐', edited);
};
$('meal-cancel').onclick = () => { shots.filter(s => !mealEdit.photos.includes(s)).forEach(store.dropPhoto); resetMeal(); go('history'); };

async function after(msg, edited) { toast(msg); await reload(); if (edited) go('history'); queueSync(); }

/* ---------- 每日體重 ---------- */
const SCALE = '家用體重計';
const todayWeight = () => bodies().findLast(r => r.device === SCALE && r.date === ymd(new Date()));
function renderDaily() {
  const cur = todayWeight(), input = $('today-weight');
  const home = bodies().filter(r => r.device === SCALE && r.weight);
  if (document.activeElement !== input) input.value = cur?.weight ?? '';
  $('daily-save').textContent = cur ? '更新' : '儲存';
  const prev = home.filter(r => r.date < ymd(new Date())).at(-1);
  const week = home.filter(r => r.date >= daysAgo(6)), d = cur && prev ? +(cur.weight - prev.weight).toFixed(2) : null;
  $('daily-info').textContent = [
    d !== null ? `比${prev.date === daysAgo(1) ? "昨天" : niceDay(prev.date)}${d > 0 ? '多 ' + d + ' kg' : d < 0 ? '少 ' + -d + ' kg' : '沒有變化'}` : prev && `上次 ${niceDay(prev.date)}：${prev.weight} kg`,
    week.length > 1 && `近 7 天平均 ${(week.reduce((s, r) => s + r.weight, 0) / week.length).toFixed(1)} kg`,
  ].filter(Boolean).join('，') || '建議每天固定時間量，例如起床上完廁所後。';
}
$('daily').onsubmit = async e => {
  e.preventDefault();
  const old = todayWeight(), now = new Date();
  $('today-weight').blur();
  await store.save({ ...old, id: old?.id ?? store.newId(), type: 'body', weight: +$('today-weight').value, device: SCALE, date: ymd(now), time: hm(now) });
  await after(old ? '已更新今日體重' : '已儲存今日體重');
};

/* ---------- 體脂量測 ---------- */
const NUMS = ['fat', 'weight', 'smm', 'visceral', 'bmr', 'waist'];
function resetBody(r = null) {
  const now = new Date();
  bodyEdit = r;
  NUMS.forEach(k => { $(k).value = r?.[k] ?? ''; });
  $('device').value = r?.device ?? '';
  $('body-date').value = r?.date ?? ymd(now);
  $('body-time').value = r?.time ?? hm(now);
  $('body-title').textContent = r ? '編輯量測' : '體脂量測';
  $('body-cancel').hidden = !r;
}
const bodyText = r => [r.fat && `體脂 ${r.fat}%`, r.weight && `體重 ${r.weight} kg`, r.smm && `骨骼肌 ${r.smm} kg`, r.visceral && `內臟脂肪級別 ${r.visceral}`,
  r.bmr && `基礎代謝 ${r.bmr} kcal`, r.waist && `腰圍 ${r.waist} cm`, r.device && `機型 ${r.device}`].filter(Boolean).join('，');
$('body').onsubmit = async e => {
  e.preventDefault();
  const v = Object.fromEntries(NUMS.filter(k => $(k).value).map(k => [k, +$(k).value]));
  if (!Object.keys(v).length) { $('fat').focus(); return toast('請至少填一項數值'); }
  await store.save({ id: bodyEdit?.id ?? store.newId(), type: 'body', ...v, device: $('device').value.trim(), date: $('body-date').value, time: $('body-time').value });
  const edited = bodyEdit;
  resetBody();
  await after(edited ? '已儲存修改' : '已儲存量測', edited);
};
$('body-cancel').onclick = () => { resetBody(); go('history'); };

/* ---------- 歷程 ---------- */
function renderDays() {
  const groups = new Map();
  for (const r of records.toReversed()) groups.has(r.date) ? groups.get(r.date).push(r) : groups.set(r.date, [r]);
  const days = [...groups].slice(0, shown);
  $('more').hidden = groups.size <= shown;
  $('days').replaceChildren(...(days.length ? days.map(([d, rs]) => el('article', { className: 'day' }, el('h3', {}, niceDay(d)), ...rs.reverse().map(item)))
    : [el('p', { className: 'empty' }, '還沒有紀錄。到「記錄」寫下第一餐吧。')]));
}
function item(r) {
  const body = el('div', {}, el('strong', {}, r.type === 'meal' ? r.kind : '量測'),
    el('div', { className: 'what' }, r.type === 'meal' ? r.text : bodyText(r)));
  if (r.photos?.length) body.append(el('div', { className: 'shots' }, ...r.photos.map(thumb)));
  body.append(el('div', { className: 'acts' },
    el('button', { type: 'button', className: 'link', onclick: () => { r.type === 'meal' ? resetMeal(r) : resetBody(r); go('log'); if (r.type === 'body') $('body').scrollIntoView(); } }, '編輯'),
    el('button', { type: 'button', className: 'link danger', onclick: async () => {
      if (!confirm('要刪除這筆紀錄嗎？所有裝置都會一起刪除。')) return;
      if (mealEdit?.id === r.id) resetMeal();
      if (bodyEdit?.id === r.id) resetBody();
      await store.remove(r); await after('已刪除');
    } }, '刪除')));
  return el('div', { className: 'item' }, el('time', {}, r.time), body);
}
$('more').onclick = () => { shown += 30; renderDays(); };
$('chart-range').onchange = renderCharts;

const svg = (t, a = {}, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', t); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
function renderCharts() {
  const n = +$('chart-range').value, from = n ? daysAgo(n - 1) : '';
  const cards = [['fat', '體脂率', '%'], ['weight', '體重', 'kg'], ['smm', '骨骼肌重', 'kg']].map(([key, name, unit]) => {
    const pts = bodies().filter(r => r[key] && r.date >= from).map(r => ({ t: new Date(`${r.date}T${r.time}`).getTime(), v: r[key], r }));
    const card = el('div', { className: 'chart' }, el('h3', {}, name));
    if (!pts.length) { card.append(el('p', { className: 'hint' }, '這段期間沒有量測。')); return [card]; }
    const last = pts.at(-1), diff = last.v - pts[0].v;
    card.append(el('div', { className: 'now' }, `${last.v} ${unit} `, el('small', {}, pts.length > 1 ? `期間 ${diff > 0 ? '+' : diff < 0 ? '−' : ''}${Math.abs(diff).toFixed(1)}` : '再量一次就會出現趨勢線')));
    const devs = new Set(pts.map(p => p.r.device).filter(Boolean));
    if (devs.size > 1) card.append(el('p', { className: 'hint' }, '包含不同機型，數值不宜直接相比。'));
    return [card, pts, unit, name];
  });
  $('charts').replaceChildren(...cards.map(c => c[0]));
  cards.forEach(([card, pts, unit, name]) => { if (pts?.length > 1) draw(card, pts, unit, name); });
}
function draw(card, pts, unit, name) {
  const W = card.clientWidth - 32, H = 170, L = 38, R = 10, T = 12, B = 24;
  const vs = pts.map(p => p.v), lo0 = Math.min(...vs), hi0 = Math.max(...vs);
  const step = [0.5, 1, 2, 5, 10, 20, 50].find(s => (hi0 - lo0) / s <= 3) ?? 100;
  let lo = Math.floor(lo0 / step) * step, hi = Math.ceil(hi0 / step) * step;
  if (lo === hi) { lo -= step; hi += step; }
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const x = t => L + (t1 === t0 ? .5 : (t - t0) / (t1 - t0)) * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${name}趨勢，從 ${vs[0]} 到 ${vs.at(-1)} ${unit}` });
  for (let v = lo; v <= hi + 1e-9; v += step) s.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }), svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, +v.toFixed(1)));
  const md = d => d.slice(5).split('-').map(Number).join('/');
  s.append(svg('text', { x: L, y: H - 5 }, md(pts[0].r.date)));
  if (pts.at(-1).r.date !== pts[0].r.date) s.append(svg('text', { x: W - R, y: H - 5, 'text-anchor': 'end' }, md(pts.at(-1).r.date)));
  s.append(svg('path', { class: 'series', d: 'M' + pts.map(p => `${x(p.t)} ${y(p.v)}`).join('L') }));
  if (pts.length <= 40) pts.forEach(p => s.append(svg('circle', { class: 'pt', cx: x(p.t), cy: y(p.v), r: 4 })));
  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
  const dot = svg('circle', { class: 'dot', r: 5 });
  const put = p => { dot.setAttribute('cx', x(p.t)); dot.setAttribute('cy', y(p.v)); cross.setAttribute('x1', x(p.t)); cross.setAttribute('x2', x(p.t)); };
  put(pts.at(-1));
  s.append(cross, dot);
  const tip = el('div', { className: 'tip', hidden: true });
  card.append(s, tip);
  s.onpointermove = s.onpointerdown = e => {
    const px = (e.clientX - s.getBoundingClientRect().left) * W / s.clientWidth;
    const p = pts.reduce((a, b) => Math.abs(x(b.t) - px) < Math.abs(x(a.t) - px) ? b : a);
    put(p); cross.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.textContent = `${md(p.r.date)} ${p.r.time}　${p.v} ${unit}${p.r.device ? '，' + p.r.device : ''}`;
    tip.style.top = s.getBoundingClientRect().top - card.getBoundingClientRect().top - 24 + 'px';
    tip.style.left = Math.max(4, Math.min(card.clientWidth - tip.offsetWidth - 4, 16 + x(p.t) - tip.offsetWidth / 2)) + 'px';
  };
  s.onpointerleave = () => { put(pts.at(-1)); cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
}
let rw = innerWidth;
addEventListener('resize', () => { if (innerWidth !== rw) { rw = innerWidth; if (tab === 'history') renderCharts(); } });

/* ---------- AI Prompt ---------- */
function scope() {
  const from = daysAgo(+$('ai-range').value - 1), to = ymd(new Date());
  const ms = meals().filter(r => r.date >= from && r.date <= to);
  let n = 0;
  const numbered = ms.map(r => ({ r, nums: (r.photos ?? []).map(id => ({ id, n: ++n })) }));
  return { from, to, numbered, photos: numbered.flatMap(m => m.nums.map(p => ({ ...p, r: m.r }))) };
}
function buildPrompt() {
  const { from, to, numbered, photos } = scope();
  const p = profile, age = p.birth && new Date().getFullYear() - p.birth;
  const who = [p.sex && `生理性別：${p.sex}`, age && `年齡：約 ${age} 歲`, p.height && `身高：${p.height} cm`, p.activity && `活動量：${p.activity}`,
    p.goal && `目標：${p.goal}`, p.targetFat && `目標體脂率：${p.targetFat}%`, p.limits && `過敏、疾病、用藥或飲食限制：${p.limits}`].filter(Boolean);
  // 體脂量測間隔長：除了範圍內的，至少帶入最近 6 次供 AI 判斷趨勢
  const past = bodies().filter(r => r.date <= to);
  const recent = past.filter(r => r.fat).slice(-6); // 只算有體脂的，避免被每日體重擠掉
  const bs = past.filter(r => r.date >= from || recent.includes(r));
  const days = new Map();
  numbered.forEach(m => days.set(m.r.date, [...(days.get(m.r.date) ?? []), m]));
  const food = [...days].map(([d, ms]) => `### ${d}\n` + ms.map(({ r, nums }) =>
    `- ${r.time} ${r.kind}：${(r.text || '（沒有文字，請看照片）').replace(/\n+/g, '；')}${nums.length ? `［${nums.map(x => `照片${x.n}`).join('、')}］` : ''}`).join('\n')).join('\n\n');
  const ask = $('ai-ask').value.trim();
  return `你是一位務實的營養師，熟悉台灣常見飲食。請根據以下紀錄，用繁體中文給我飲食回饋。

## 我的資料
${who.length ? who.map(x => '- ' + x).join('\n') : '（未填寫）'}

## 體重體脂紀錄（由舊到新）
${bs.length ? bs.map(r => `- ${r.date} ${r.time}：${bodyText(r)}`).join('\n') : '（沒有量測）'}

## 飲食紀錄（${from} 至 ${to}）
${food || '（這段期間沒有紀錄）'}
${photos.length ? `\n照片共 ${photos.length} 張，編號對應上面的［照片N］。如果你沒有收到照片，請先告訴我，不要猜測內容。\n` : ''}
## 請幫我分析
1. 整體評價：先用兩三句話說重點。
2. 每日估算：以表格列出熱量與蛋白質、脂肪、碳水的大約範圍，並註明不確定的地方。
3. 做得好的地方，以及最值得改善的三件事，請引用實際紀錄說明。
4. 對照體重與體脂趨勢，說明飲食可能的影響。請優先比較同一機型的數值，不同機型的差異不要當成身體變化；也要留意量測時間離現在多久。每日體重會受水分影響，請看多日平均，不要解讀單日起伏。體脂計誤差大，資料不足時請直說，不要過度解讀。
5. 接下來一週的具體做法：三個容易執行的調整，並舉外食或超商也做得到的例子。
6. 如果缺少關鍵資訊，最後列出最多三個要我補充的問題。
${ask ? `\n## 我特別想問\n${ask}\n` : ''}
沒有紀錄的餐次不代表沒吃，請不要直接當成零熱量。若有需要就醫或諮詢專業的狀況，請提醒我。`;
}
function renderAI() {
  $('prompt').value = buildPrompt();
  const { photos } = scope(), box = $('ai-photos');
  box.replaceChildren();
  if (!photos.length) return;
  const b = el('button', { type: 'button' }, `取得照片總覽圖（${photos.length} 張）`);
  const out = el('div', { className: 'stack' });
  b.onclick = async () => {
    b.disabled = true; b.textContent = '正在整理照片…';
    try {
      const files = await sheets(photos);
      out.replaceChildren(el('p', { className: 'hint' }, `已整理成 ${files.length} 張圖，每格都有編號。`));
      if (navigator.canShare?.({ files })) out.append(el('button', { type: 'button', className: 'primary', onclick: () => navigator.share({ files }).catch(() => {}) }, '分享或儲存圖片'));
      files.forEach(f => out.append(el('a', { href: URL.createObjectURL(f), download: f.name }, `下載 ${f.name}`)));
    } catch (e) { toast(e.message || '照片整理失敗'); }
    b.disabled = false; b.textContent = '重新整理照片';
  };
  box.append(el('p', { className: 'hint' }, '這段期間有照片。複製 Prompt 只會帶文字，請把照片總覽圖一起傳給 AI。'), b, out);
}
// 每 9 張拼成一張有編號的圖，AI 對話只要附一次
async function sheets(photos) {
  const files = [], S = 640, H = 44;
  for (let i = 0; i < photos.length; i += 9) {
    const part = photos.slice(i, i + 9), cols = Math.min(part.length, part.length <= 4 ? 2 : 3), rows = Math.ceil(part.length / cols);
    const c = el('canvas', { width: cols * S, height: rows * (S + H) }), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    for (const [j, p] of part.entries()) {
      const x = j % cols * S, y = Math.floor(j / cols) * (S + H);
      g.fillStyle = '#111'; g.font = 'bold 26px sans-serif';
      g.fillText(`照片${p.n}　${p.r.date.slice(5)} ${p.r.time} ${p.r.kind}`, x + 12, y + 32);
      const u = await photoUrl(p.id).catch(() => null);
      if (!u) { g.fillText('照片無法載入', x + 12, y + 90); continue; }
      const img = new Image(); img.src = u; await img.decode();
      const k = Math.min((S - 8) / img.naturalWidth, (S - 8) / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
      g.drawImage(img, x + (S - w) / 2, y + H + (S - h) / 2, w, h);
    }
    files.push(new File([await toJpeg(c)], `飲食照片-${files.length + 1}.jpg`, { type: 'image/jpeg' }));
  }
  return files;
}
$('ai-range').onchange = renderAI;
$('ai-ask').oninput = () => { $('prompt').value = buildPrompt(); };
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); return true; } catch { return false; }
}
$('copy').onclick = async () => {
  if (await copy($('prompt').value, '已複製，貼到 ChatGPT、Claude 或 Gemini 即可')) return;
  $('prompt').focus(); $('prompt').select(); toast('瀏覽器擋下複製，內容已選取，請手動複製');
};

/* ---------- 設定與同步 ---------- */
function fillProfile() { for (const f of $('profile').elements) if (f.name) f.value = profile[f.name] ?? ''; }
$('profile').onsubmit = async e => {
  e.preventDefault();
  const v = Object.fromEntries([...new FormData(e.target)].filter(([, x]) => x.trim()).map(([k, x]) => [k, x.trim()]));
  await store.save({ id: 'profile', type: 'profile', ...v });
  await after('已儲存個人資料');
};

$('import').onclick = () => $('import-file').click();
$('import-file').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let n = 0;
  try {
    const have = new Set((await store.all()).map(r => r.id)); // 已有的不覆蓋，重複匯入也安全
    for (const r of JSON.parse(await f.text())) {
      if (!store.validId(r.id) || have.has(r.id)) continue;
      if (r.type === 'body' && /^\d{4}-\d\d-\d\d$/.test(r.date) && /^\d\d:\d\d$/.test(r.time)) {
        const v = Object.fromEntries(NUMS.filter(k => +r[k] > 0).map(k => [k, +r[k]]));
        await store.save({ id: r.id, type: 'body', ...v, device: String(r.device ?? ''), date: r.date, time: r.time }); n++;
      } else if (r.id === 'profile') {
        await store.save({ id: 'profile', type: 'profile', sex: String(r.sex ?? ''), birth: String(r.birth ?? ''), height: String(r.height ?? '') });
      }
    }
  } catch { return toast('檔案格式不正確，無法匯入'); }
  await after(n ? `已匯入 ${n} 筆量測` : '沒有新的量測可匯入');
  fillProfile();
};

let status = '';
function setStatus(s, bad) { status = s; $('sync').textContent = s; $('sync').classList.toggle('err', !!bad); }
function renderConn() {
  const c = store.conn();
  $('connect').hidden = !!c; $('connected').hidden = !c;
  if (c) $('conn-info').textContent = `已連線到 ${c.owner}/${c.repo}。${syncErr ? '同步失敗：' + syncErr : ''}`;
  else setStatus('尚未同步');
}
let timer, running = false, again = false, syncErr = '';
function queueSync() { clearTimeout(timer); timer = setTimeout(syncNow, 1200); }
async function syncNow() {
  if (!store.conn()) return renderConn();
  if (running) { again = true; return; }
  running = true; setStatus('同步中…');
  try {
    const changed = await store.sync();
    syncErr = '';
    if (changed) await reload();
    setStatus(await store.pending() ? '等待同步' : '已同步');
  } catch (e) {
    syncErr = e.message || '未知錯誤';
    setStatus(e.offline ? '離線，待同步' : '同步失敗', !e.offline);
  }
  running = false;
  renderConn();
  if (again) { again = false; queueSync(); }
}
$('sync').onclick = async () => {
  if (!store.conn()) return go('settings');
  await syncNow();
  toast(syncErr || status);
};
$('connect').onsubmit = async e => {
  e.preventDefault();
  const b = e.submitter ?? e.target.querySelector('.primary');
  b.disabled = true;
  try {
    await store.connect($('token').value, $('repo').value);
    $('token').value = '';
    await syncNow(); await reload(); fillProfile();
    toast(syncErr || '連線成功，資料已同步');
  } catch (err) { toast(err.message); }
  b.disabled = false;
};
$('copy-code').onclick = async () => { if (!await copy(store.code(), '已複製連線碼')) toast('瀏覽器擋下複製，請在另一台直接貼 token'); };
$('disconnect').onclick = () => { if (confirm('要中斷連線嗎？紀錄會留在這台裝置，但不再同步。')) { store.disconnect(); syncErr = ''; renderConn(); } };
$('wipe').onclick = async () => {
  const unsynced = !store.conn() || await store.pending();
  if (!confirm(unsynced ? '這台裝置有尚未同步的資料，清除後無法復原。確定要清除嗎？' : '要清除這台裝置上的資料嗎？GitHub 上的紀錄不受影響。')) return;
  await store.wipe(); location.reload();
};
addEventListener('online', syncNow);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  syncNow();
  // 隔一段時間再打開時，空白表單的日期時間要更新
  if (!mealEdit && !shots.length && !$('meal-text').value) resetMeal();
  if (!bodyEdit && NUMS.every(k => !$(k).value)) resetBody();
  render();
});
setInterval(() => { if (!document.hidden) syncNow(); }, 60000);

try {
  await store.open();
  resetMeal(); resetBody(); go('log');
  await reload();
  syncNow();
} catch (e) { toast('無法開啟本機資料庫，請關閉無痕模式再試'); console.error(e); }
navigator.serviceWorker?.register('sw.js').catch(() => {});
