'use strict';

const STORAGE_KEY = 'inspection-manager-v1';
const UNITS = { day: '日', week: '週間', month: 'か月', year: '年' };
const RESULTS = { ok: '良好', ng: '不良', na: '対象外' };
const STATUSES = { late: '期限超過', soon: 'まもなく', ok: '予定どおり' };

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

/* ---------- 日付（"YYYY-MM-DD" の文字列で扱う） ---------- */

const pad = (n, len = 2) => String(n).padStart(len, '0');
const formatUTC = (d) => `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && !Number.isNaN(Date.parse(s)) && formatUTC(new Date(s)) === s;
const showDate = (s) => s.replaceAll('-', '/');

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
}

function addInterval(date, every, unit) {
  const d = new Date(date);
  if (unit === 'day' || unit === 'week') {
    d.setUTCDate(d.getUTCDate() + every * (unit === 'week' ? 7 : 1));
  } else {
    // 1/31 の1か月後は 2/28（29）のように月末へ丸める
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + every * (unit === 'year' ? 12 : 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return formatUTC(d);
}

/* ---------- 保存 ---------- */

// 保存データや復元ファイルを検証する。形式が違えば例外を投げる。
function parseData(text) {
  const data = JSON.parse(text);
  const str = (v) => (typeof v === 'string' ? v : '');
  const need = (ok) => { if (!ok) throw new Error('データの形式が正しくありません'); };
  need(data && Array.isArray(data.items) && Array.isArray(data.records));
  const items = data.items.map((i) => {
    need(i && str(i.id) && str(i.name) && isDate(i.due) && Object.hasOwn(UNITS, i.unit)
      && Number.isInteger(i.every) && i.every >= 1 && i.every <= 999
      && Number.isInteger(i.notice) && i.notice >= 0 && Array.isArray(i.checklist));
    return {
      id: i.id, name: i.name, location: str(i.location), category: str(i.category),
      assignee: str(i.assignee), every: i.every, unit: i.unit, due: i.due, notice: i.notice,
      checklist: i.checklist.map(str).filter(Boolean),
    };
  });
  const records = data.records.map((r) => {
    need(r && str(r.id) && str(r.itemId) && str(r.itemName) && isDate(r.date) && Array.isArray(r.results));
    return {
      id: r.id, itemId: r.itemId, itemName: r.itemName, date: r.date, inspector: str(r.inspector),
      note: str(r.note), resolvedOn: isDate(r.resolvedOn) ? r.resolvedOn : '',
      results: r.results.map((c) => {
        need(c && str(c.label) && Object.hasOwn(RESULTS, c.result));
        return { label: c.label, result: c.result };
      }),
    };
  });
  need(new Set(items.map((i) => i.id)).size === items.length);
  need(new Set(records.map((r) => r.id)).size === records.length);
  return { items, records };
}

let db = { items: [], records: [] };

function load() {
  let text = null;
  try {
    text = localStorage.getItem(STORAGE_KEY);
    db = text ? parseData(text) : { items: [], records: [] };
  } catch {
    // 読めないデータは上書きで失わないよう別名で残す
    try { if (text) localStorage.setItem(`${STORAGE_KEY}-broken`, text); } catch { /* 保存不可 */ }
    toast('保存データを読み込めませんでした。バックアップがあれば復元してください。');
  }
}

// 変更後のデータを保存できたときだけ画面に反映する
function commit(next, message) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    alert('ブラウザに保存できませんでした。空き容量やプライベートモードの設定を確認してください。');
    return false;
  }
  db = next;
  render();
  if (message) toast(message);
  return true;
}

/* ---------- 表示 ---------- */

const ui = { view: 'items', status: '', editing: null, recording: null, dueTouched: false };

function statusOf(item) {
  const left = daysBetween(today(), item.due);
  if (left < 0) return 'late';
  return left <= item.notice ? 'soon' : 'ok';
}

function dueText(item) {
  const left = daysBetween(today(), item.due);
  if (left < 0) return `${-left}日超過`;
  return left === 0 ? '今日が期限' : `あと${left}日`;
}

const hasNg = (r) => r.results.some((c) => c.result === 'ng');
const needsAction = (r) => hasNg(r) && !r.resolvedOn;
const lastRecordDate = (itemId) => db.records
  .filter((r) => r.itemId === itemId)
  .reduce((max, r) => (r.date > max ? r.date : max), '');

function setOptions(select, options) {
  const current = select.value;
  select.innerHTML = options.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
  select.value = options.some(([v]) => v === current) ? current : '';
}

function render() {
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.view === ui.view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  $('items-view').hidden = ui.view !== 'items';
  $('records-view').hidden = ui.view !== 'records';
  renderItems();
  renderRecords();
}

function renderItems() {
  const count = { late: 0, soon: 0, ok: 0 };
  for (const i of db.items) count[statusOf(i)]++;
  const tile = (key, label, n, action = 'status') => `<button type="button" class="${n ? key : ''}" data-action="${action}" data-status="${key}"
    ${action === 'status' ? `aria-pressed="${ui.status === key}"` : ''}><span>${label}</span><strong>${n}</strong></button>`;
  $('summary').innerHTML = tile('late', '期限超過', count.late) + tile('soon', 'まもなく', count.soon)
    + tile('ok', '予定どおり', count.ok)
    + tile('late', '不良・要対応', db.records.filter(needsAction).length, 'open-records');

  const categories = [...new Set(db.items.map((i) => i.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
  setOptions($('category'), [['', 'すべての分類'], ...categories.map((c) => [c, c])]);
  $('categories').innerHTML = categories.map((c) => `<option value="${esc(c)}">`).join('');

  if (!db.items.length) {
    $('items').innerHTML = `<div class="empty"><h2>点検対象を登録しましょう</h2>
      <p>設備や備品の名称と点検周期を登録すると、期限の近い順に並びます。</p>
      <button type="button" class="primary" data-action="add">点検対象を追加</button>
      <button type="button" data-action="sample">サンプルで試す</button></div>`;
    return;
  }
  const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const list = db.items.filter((i) => {
    const text = [i.name, i.location, i.category, i.assignee].join('\n').toLowerCase();
    return (!ui.status || statusOf(i) === ui.status)
      && (!$('category').value || i.category === $('category').value)
      && words.every((w) => text.includes(w));
  }).sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name, 'ja'));

  $('items').innerHTML = list.length ? `<ul class="rows">${list.map((i) => {
    const [y, m, d] = i.due.split('-').map(Number);
    const last = lastRecordDate(i.id);
    const meta = [i.location, i.category, i.assignee && `担当 ${i.assignee}`, `${i.every}${UNITS[i.unit]}ごと`,
      last ? `前回 ${showDate(last)}` : '点検記録なし'].filter(Boolean);
    return `<li class="item ${statusOf(i)}">
      <div class="tag"><small>${y}年</small><b>${m}/${d}</b></div>
      <div class="info"><b>${esc(i.name)}</b><span class="state">${dueText(i)}</span>
        <div class="meta">${meta.map(esc).join('・')}</div></div>
      <div class="row-actions" data-id="${esc(i.id)}">
        <button type="button" class="primary" data-action="record" aria-label="${esc(i.name)}を点検する">点検する</button>
        <button type="button" data-action="history" aria-label="${esc(i.name)}の履歴">履歴</button>
        <button type="button" data-action="edit" aria-label="${esc(i.name)}を編集">編集</button>
      </div></li>`;
  }).join('')}</ul>` : `<div class="empty"><h2>条件に合う点検対象がありません</h2><p>検索や絞り込みの条件を変えてください。</p>
      <button type="button" data-action="clear">条件を解除</button></div>`;
}

const sortedRecords = () => db.records
  .map((r, n) => [r, n])
  .sort(([a, x], [b, y]) => b.date.localeCompare(a.date) || y - x)
  .map(([r]) => r);

function renderRecords() {
  const names = new Map(db.records.map((r) => [r.itemId, r.itemName]));
  for (const i of db.items) names.set(i.id, i.name);
  setOptions($('record-item'), [['', 'すべての点検対象'], ...names]);

  const opened = new Set([...document.querySelectorAll('.record[open]')].map((e) => e.dataset.id));
  const list = sortedRecords().filter((r) => (!$('record-item').value || r.itemId === $('record-item').value)
    && (!$('open-only').checked || needsAction(r)));
  $('records').innerHTML = list.length ? `<ul class="rows">${list.map((r) => `<li>
    <details class="record" data-id="${esc(r.id)}" ${opened.has(r.id) ? 'open' : ''}>
      <summary><time datetime="${r.date}">${showDate(r.date)}</time><b>${esc(r.itemName)}</b>
        ${needsAction(r) ? '<span class="badge ng">不良・要対応</span>'
          : hasNg(r) ? '<span class="badge done">不良・対応済み</span>' : '<span class="badge good">異常なし</span>'}</summary>
      <div class="body">
        <div class="meta">点検者 ${esc(r.inspector)}${r.resolvedOn ? `・${showDate(r.resolvedOn)} 対応済み` : ''}</div>
        <ul>${r.results.map((c) => `<li><span>${esc(c.label)}</span><span class="${c.result}-text">${RESULTS[c.result]}</span></li>`).join('')}</ul>
        ${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}
        <div class="actions" data-id="${esc(r.id)}">
          <button type="button" class="danger" data-action="delete-record">記録を削除</button>
          ${hasNg(r) ? `<button type="button" data-action="resolve">${r.resolvedOn ? '要対応に戻す' : '対応済みにする'}</button>` : ''}
        </div>
      </div>
    </details></li>`).join('')}</ul>`
    : `<div class="empty"><h2>点検記録がありません</h2><p>「点検予定」の「点検する」から記録すると、ここに表示されます。</p></div>`;
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
}

/* ---------- 点検対象の登録・編集 ---------- */

function openItem(item) {
  ui.editing = item ? item.id : null;
  const f = $('item-form').elements;
  const v = item || { name: '', location: '', category: '', assignee: '', every: 1, unit: 'month', due: today(), notice: 7, checklist: [] };
  for (const key of ['name', 'location', 'category', 'assignee', 'every', 'unit', 'due', 'notice']) f[key].value = v[key];
  f.checklist.value = v.checklist.join('\n');
  $('item-title').textContent = item ? '点検対象を編集' : '点検対象を追加';
  $('delete-item').hidden = !item;
  $('item-dialog').showModal();
}

$('item-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const item = {
    id: ui.editing || newId(),
    name: f.name.value.trim(), location: f.location.value.trim(),
    category: f.category.value.trim(), assignee: f.assignee.value.trim(),
    every: Number(f.every.value), unit: f.unit.value, due: f.due.value, notice: Number(f.notice.value),
    checklist: f.checklist.value.split('\n').map((s) => s.trim()).filter(Boolean),
  };
  const exists = db.items.some((i) => i.id === item.id);
  const items = exists ? db.items.map((i) => (i.id === item.id ? item : i)) : [...db.items, item];
  if (commit({ ...db, items }, '保存しました')) $('item-dialog').close();
});

/* ---------- 点検の記録 ---------- */

function openRecord(item) {
  ui.recording = item.id;
  ui.dueTouched = false;
  const form = $('record-form');
  form.reset();
  const f = form.elements;
  $('record-title').textContent = `${item.name} の点検`;
  f.date.max = today();
  f.date.value = today();
  f.inspector.value = item.assignee;
  const labels = item.checklist.length ? item.checklist : ['総合判定'];
  $('checks').innerHTML = labels.map((label, n) => `<fieldset class="check-row" data-label="${esc(label)}"><legend>${esc(label)}</legend>
    <div class="choices">${Object.entries(RESULTS).map(([v, t]) => `<label><input type="radio" name="check-${n}" value="${v}" required><span>${t}</span></label>`).join('')}</div></fieldset>`).join('');
  suggestDue();
  $('record-dialog').showModal();
}

function suggestDue() {
  const item = db.items.find((i) => i.id === ui.recording);
  const f = $('record-form').elements;
  if (!item || !f.date.value || ui.dueTouched) return;
  // 過去分をあとから入力した場合は、現在の予定を巻き戻さない
  const isPast = f.date.value < lastRecordDate(item.id);
  f.due.value = isPast ? item.due : addInterval(f.date.value, item.every, item.unit);
  $('due-hint').textContent = isPast
    ? 'より新しい点検記録があるため、現在の予定日のままにしています。変更もできます。'
    : `点検日から${item.every}${UNITS[item.unit]}後です。変更もできます。`;
}
$('record-form').elements.date.addEventListener('input', suggestDue);
$('record-form').elements.due.addEventListener('input', () => { ui.dueTouched = true; });

$('record-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const item = db.items.find((i) => i.id === ui.recording);
  if (!item) {
    alert('この点検対象は別の画面で削除されました。');
    $('record-dialog').close();
    return;
  }
  const f = e.target.elements;
  const record = {
    id: newId(), itemId: item.id, itemName: item.name, date: f.date.value,
    inspector: f.inspector.value.trim(), note: f.note.value.trim(), resolvedOn: '',
    results: [...document.querySelectorAll('.check-row')].map((row) => ({
      label: row.dataset.label, result: row.querySelector('input:checked').value,
    })),
  };
  const items = db.items.map((i) => (i.id === item.id ? { ...i, due: f.due.value } : i));
  if (commit({ items, records: [...db.records, record] }, `記録しました。次回は${showDate(f.due.value)}です`)) $('record-dialog').close();
});

/* ---------- 書き出し・復元 ---------- */

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function toCsv() {
  const cell = (v) => {
    // Excelで数式として実行されるのを防ぐ
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${s.replaceAll('"', '""')}"`;
  };
  const rows = [['点検日', '点検対象', '点検者', 'チェック項目', '結果', '所見', '対応完了日']];
  for (const r of sortedRecords()) {
    for (const c of r.results) rows.push([r.date, r.itemName, r.inspector, c.label, RESULTS[c.result], r.note, r.resolvedOn]);
  }
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

$('restore-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let next;
  try {
    next = parseData(await file.text());
  } catch {
    alert('このファイルは復元できません。「バックアップを保存」で作成したファイルを選んでください。');
    return;
  }
  if (confirm(`点検対象${next.items.length}件、記録${next.records.length}件を復元します。現在のデータはすべて置き換わります。`)) commit(next, '復元しました');
});

function sampleData() {
  const t = today();
  const after = (n) => addInterval(t, n, 'day');
  const make = (name, location, category, assignee, every, unit, due, checklist) =>
    ({ id: newId(), name, location, category, assignee, every, unit, due: after(due), notice: 7, checklist });
  const items = [
    make('消火器', '1階 廊下', '消防設備', '佐藤', 6, 'month', -3, ['外観に傷や腐食がない', '圧力計が緑の範囲にある', '安全栓が付いている']),
    make('エアコンフィルター', '2階 事務室', '空調設備', '鈴木', 1, 'month', 4, ['フィルターに詰まりがない', '異音・異臭がない']),
    make('社用車', '駐車場', '車両', '田中', 1, 'week', 6, ['タイヤの空気圧と溝', 'ライトの点灯', 'エンジンオイルの量']),
    make('非常用発電機', '屋上', '電気設備', '佐藤', 1, 'year', 120, ['始動できる', '燃料が足りている', '油漏れがない']),
  ];
  const car = items[2];
  const records = [{
    id: newId(), itemId: car.id, itemName: car.name, date: after(-1), inspector: '田中', resolvedOn: '',
    note: '右前輪の溝が浅い。交換を手配する。',
    results: car.checklist.map((label, n) => ({ label, result: n ? 'ok' : 'ng' })),
  }];
  return { items, records };
}

/* ---------- 操作 ---------- */

const actions = {
  view(b) { ui.view = b.dataset.view; render(); },
  status(b) { ui.status = ui.status === b.dataset.status ? '' : b.dataset.status; render(); },
  'open-records'() { ui.view = 'records'; $('record-item').value = ''; $('open-only').checked = true; render(); },
  clear() { ui.status = ''; $('search').value = ''; $('category').value = ''; render(); },
  add() { openItem(null); },
  sample() { commit(sampleData(), 'サンプルを追加しました'); },
  edit(b, id) { openItem(db.items.find((i) => i.id === id)); },
  record(b, id) { openRecord(db.items.find((i) => i.id === id)); },
  history(b, id) { ui.view = 'records'; $('open-only').checked = false; $('record-item').value = ''; render(); $('record-item').value = id; renderRecords(); },
  close(b) { b.closest('dialog').close(); },
  'all-ok'() { for (const r of document.querySelectorAll('#checks input[value=ok]')) r.checked = true; },
  'delete-item'() {
    if (!confirm('この点検対象を削除しますか？ 過去の点検記録は履歴に残ります。')) return;
    if (commit({ ...db, items: db.items.filter((i) => i.id !== ui.editing) }, '削除しました')) $('item-dialog').close();
  },
  'delete-record'(b, id) {
    if (!confirm('この点検記録を削除しますか？ 次回点検日は変わりません。')) return;
    commit({ ...db, records: db.records.filter((r) => r.id !== id) }, '削除しました');
  },
  resolve(b, id) {
    const records = db.records.map((r) => (r.id === id ? { ...r, resolvedOn: r.resolvedOn ? '' : today() } : r));
    commit({ ...db, records }, '更新しました');
  },
  csv() {
    if (db.records.length) download(`点検履歴_${today()}.csv`, toCsv(), 'text/csv');
    else toast('保存できる点検記録がありません');
  },
  backup() { download(`点検管理バックアップ_${today()}.json`, JSON.stringify(db, null, 2), 'application/json'); },
  restore() { $('restore-file').click(); },
};

document.addEventListener('click', (e) => {
  const menu = document.querySelector('.menu');
  const b = e.target.closest('[data-action]');
  if (!menu.contains(e.target) || b) menu.open = false;
  if (b) actions[b.dataset.action](b, b.closest('[data-id]')?.dataset.id);
});
$('search').addEventListener('input', renderItems);
$('category').addEventListener('change', renderItems);
$('record-item').addEventListener('change', renderRecords);
$('open-only').addEventListener('change', renderRecords);

// 別タブでの変更と、日付が変わった場合の期限表示を反映する
window.addEventListener('storage', (e) => { if (e.key === STORAGE_KEY || e.key === null) { load(); render(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

load();
render();
