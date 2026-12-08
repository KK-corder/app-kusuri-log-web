const STORE_KEY = 'kusuri-log-web-v1';
const emptyStore = () => ({version:4, medications:[], doseLogs:[], appointments:[], journal:[], stockAdjustments:[], settings:{showNotificationDetails:false}});
let store = loadStore(), tab = 'today', editing = null;
let selectedDay = dayKey(new Date()), followToday = true, chartDays = 30;
let journalView = 'calendar', doseMedication = '', doseHistoryDays = 14, calMonth = '';
const $ = s => document.querySelector(s), app = $('#app'), dialog = $('#editor'), form = $('#editor-form');
const uuid = () => crypto.randomUUID();
const esc = v => String(v ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;'}[c]));
const dateText = v => new Intl.DateTimeFormat('ja-JP', {dateStyle:'medium', timeStyle:'short'}).format(new Date(v));
const timeText = v => new Intl.DateTimeFormat('ja-JP', {hour:'2-digit', minute:'2-digit', hour12:false}).format(new Date(v));

function dayKey(value) {
  const d = new Date(value);
  return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`;
}
function dayDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m-1, d);
}
function shiftedDay(key, days) {
  const d = dayDate(key);
  d.setDate(d.getDate()+days);
  return dayKey(d);
}
function localDateTime(value) {
  if (!value) return '';
  const d = new Date(value), pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function normalizeStore(value) {
  const now = new Date().toISOString();
  value = {...emptyStore(), ...value, version:4, settings:{...emptyStore().settings, ...value.settings}};
  value.doseLogs = (value.doseLogs || []).map(log => {
    // Legacy scheduled IDs end in a local date/time; medication UUIDs also contain hyphens.
    const match = !log.asNeeded && String(log.id).match(/-(\d{4})-(\d{1,2})-(\d{1,2})-(\d{2}:\d{2})$/);
    return {...log,
      scheduledDay:log.scheduledDay || (match ? `${+match[1]}-${+match[2]}-${+match[3]}` : dayKey(log.completedAt)),
      scheduledTime:log.scheduledTime ?? (match ? match[4] : '')
    };
  });
  value.medications = (value.medications || []).map(m => {
    const oldest = value.doseLogs.filter(l => l.medicationID === m.id && l.completedAt)
      .sort((a, b) => new Date(a.completedAt)-new Date(b.completedAt))[0];
    return {...m, kind:m.kind || 'scheduled', times:Array.isArray(m.times) ? m.times : [],
      createdAt:m.createdAt || oldest?.completedAt || now, archived:m.archived ?? false};
  });
  // 12/8: 「数えて直す」の記録（前の形にはないので空で補う）
  value.stockAdjustments = Array.isArray(value.stockAdjustments) ? value.stockAdjustments : [];
  value.appointments = (value.appointments || []).map(a => ({...a, visitCost:Number(a.visitCost)||0,
    prescriptionCost:Number(a.prescriptionCost)||0, medicationIDs:Array.isArray(a.medicationIDs) ? a.medicationIDs : []}));
  return value;
}
function loadStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    const normalized = normalizeStore(saved || emptyStore());
    if (saved) localStorage.setItem(STORE_KEY, JSON.stringify(normalized));
    return normalized;
  } catch { return emptyStore(); }
}
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(store)); }
function empty(title, text = '') { return `<div class="empty"><b>${esc(title)}</b>${esc(text)}</div>`; }
function section(title, html) {
  return html ? `<section class="section"><h2>${esc(title)}</h2><div class="group">${html}</div></section>` : '';
}
function button(label, action, id = '', style = 'secondary', extra = '') {
  return `<button type="button" class="${style}" data-action="${action}" data-id="${esc(id)}" ${extra}>${esc(label)}</button>`;
}
function editable(type, id) {
  return `data-action="edit-${type}" data-id="${esc(id)}" tabindex="0" role="button"`;
}
function render() {
  if (followToday) selectedDay = dayKey(new Date());
  const navTab = ['medications', 'appointments', 'settings'].includes(tab) ? 'manage' : tab;
  document.querySelectorAll('nav button').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === navTab);
    if (b.dataset.tab === navTab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  // 12/8 からタブは 3 つ（今日・カレンダー・薬と通院）。前のタブの名前は「薬と通院」へまとめる
  const titles = {today:'今日', journal:'カレンダー', manage:'薬と通院', medications:'薬と通院', appointments:'薬と通院', settings:'薬と通院'};
  $('#page-title').textContent = titles[tab];
  $('#add-button').hidden = tab !== 'journal' || journalView !== 'condition';
  $('#today-label').textContent = new Intl.DateTimeFormat('ja-JP', {month:'long', day:'numeric', weekday:'short'}).format(new Date());
  ({today:renderToday, journal:renderJournal, manage:renderManage, medications:renderManage, appointments:renderManage, settings:renderManage})[tab]();
}
function isScheduled(m, day) {
  return m.kind === 'scheduled' && m.active !== false && !m.archived && dayDate(day) >= dayDate(dayKey(m.createdAt));
}
function schedules(day) {
  const logs = store.doseLogs.filter(l => !l.asNeeded && l.scheduledDay === day);
  const rows = logs.map(log => ({log, time:log.scheduledTime, m:store.medications.find(m => m.id === log.medicationID)}));
  store.medications.filter(m => isScheduled(m, day)).forEach(m => {
    [...new Set(m.times)].forEach(time => {
      if (!logs.some(l => l.medicationID === m.id && l.scheduledTime === time)) rows.push({m, time});
    });
  });
  return rows.sort((a, b) => a.time.localeCompare(b.time));
}
function doseDescription(value) {
  return value.dose != null && value.unit != null ? `1回 ${esc(value.dose)}${esc(value.unit)}` : '';
}
function takenText(log) {
  if (log.status === 'skipped') return '見送り';
  const date = new Date(log.completedAt);
  return log.scheduledDay === dayKey(date) ? `服用済み ${timeText(date)}` : `服用済み（${date.getMonth()+1}/${date.getDate()} ${timeText(date)} に記録）`;
}
function asNeededRows(isToday) {
  const logs = store.doseLogs.filter(l => l.asNeeded && l.scheduledDay === selectedDay);
  const meds = isToday ? store.medications.filter(m => m.kind === 'asNeeded' && !m.archived) : [];
  const ids = [...new Set([...meds.map(m => m.id), ...logs.map(l => l.medicationID)])];
  return ids.map(id => {
    const m = meds.find(m => m.id === id), records = logs.filter(l => l.medicationID === id)
      .sort((a, b) => new Date(b.completedAt)-new Date(a.completedAt));
    return `<article class="list-row">${m ? `<div class="row"><div class="grow"><h3>${esc(m.name)}</h3><div class="meta">${doseDescription(m)}・残り ${esc(m.stock)}${esc(m.unit)}</div></div>${button('服用した', 'as-needed', id, 'primary')}</div>` : ''}${records.map(l => `<div class="record-row"><div class="grow"><h3>${esc(l.name)}</h3><div class="meta">${doseDescription(l)}</div><span>${timeText(l.completedAt)}${l.status === 'skipped' ? ' 見送り' : ''}</span></div>${button('取り消す', 'undo-dose', l.id)}</div>`).join('')}</article>`;
  }).join('');
}
// 時間帯: 朝（〜10:59）・昼（11:00〜15:59）・夜（16:00〜）。体調は朝と夜に 1 回ずつ（本人 12/8）
const SLOTS = [['morning', '朝'], ['noon', '昼'], ['night', '夜']];
function slotOf(time) { const h = Number(String(time).split(':')[0]); return h < 11 ? 'morning' : h < 16 ? 'noon' : 'night'; }
function conditionSlot(j) { return new Date(j.date).getHours() < 15 ? 'morning' : 'night'; }
const CONDITION_LABELS = ['とても悪い', '悪い', 'ふつう', '良い', 'とても良い'];
function conditionRow(slot, entries, isToday) {
  const j = entries.find(x => conditionSlot(x) === slot);
  if (j) return `<article class="list-row check-row"><div class="grow"><h3>体調 ${esc(j.condition)}<span class="meta"> ${esc(CONDITION_LABELS[j.condition-1] ?? '')}・${timeText(j.date)}</span></h3>${j.note ? `<p>${esc(j.note)}</p>` : ''}<div class="mini-actions">${button('メモ', 'edit-journal', j.id, 'link')}${isToday ? button('取り消す', 'undo-condition', j.id, 'link') : ''}</div></div><span class="check on" aria-hidden="true">✓</span></article>`;
  if (!isToday) return '';
  return `<article class="list-row check-row"><div class="grow"><h3>体調</h3><div class="meta">押すだけで記録</div></div><div class="mood">${CONDITION_LABELS.map((label, i) => `<button type="button" data-action="condition" data-id="${i+1}" aria-label="体調 ${i+1} ${label}">${i+1}</button>`).join('')}</div></article>`;
}
function checkRow({m, time, log}, now) {
  const recorded = log && log.status !== 'pending';
  const planned = dayDate(selectedDay);
  const [hour, minute] = time.split(':').map(Number);
  planned.setHours(hour, minute, 0, 0);
  const overdue = !recorded && planned < now;
  const snapshot = log || m;
  const state = recorded ? esc(takenText(log)) : overdue ? '<span class="warning">まだ</span>' : 'まだ';
  const right = recorded
    ? `<button type="button" class="check ${log.status === 'taken' ? 'on' : 'skipped'}" data-action="undo-dose" data-id="${esc(log.id)}" aria-label="${esc(snapshot.name)} の記録を取り消す">${log.status === 'taken' ? '✓' : '–'}</button>`
    : `<button type="button" class="check" data-action="take" data-id="${esc(m?.id)}" data-time="${esc(time)}" aria-label="${esc(snapshot.name)} を服用した"></button>`;
  return `<article class="list-row check-row"><div class="time">${esc(time)}</div><div class="grow"><h3>${esc(snapshot.name)} <span class="dose">${doseDescription(snapshot)}</span></h3><div class="meta">${state}${recorded ? '' : ` ${button('見送る', 'skip', m?.id, 'link', `data-time="${esc(time)}"`)}`}</div></div>${right}</article>`;
}
// その日の予定（定時薬）と体調（朝・夜）が全部記録されたか。カレンダーと連続日数に使う
function dayProgress(day) {
  const rows = schedules(day), entries = store.journal.filter(j => dayKey(j.date) === day);
  const filled = new Set(entries.map(conditionSlot));
  const taken = rows.filter(r => r.log?.status === 'taken').length;
  const recorded = rows.filter(r => r.log && r.log.status !== 'pending').length;
  const scores = entries.map(j => Number(j.condition)).filter(v => v >= 1 && v <= 5);
  return {total:rows.length, taken, recorded, conditionCount:filled.size,
    condition:scores.length ? scores.reduce((a, b) => a+b, 0)/scores.length : null};
}
// 今日から（今日がまだなら昨日から）さかのぼって、予定の薬を全部記録した日が何日続いているか
function streakDays() {
  let day = dayKey(new Date()), n = 0;
  const today = dayProgress(day);
  if (!(today.total && today.recorded === today.total)) day = shiftedDay(day, -1);
  for (let i = 0; i < 400; i++) {
    const p = dayProgress(day);
    if (!p.total) { day = shiftedDay(day, -1); if (store.medications.every(m => dayDate(day) < dayDate(dayKey(m.createdAt)))) break; continue; }
    if (p.recorded !== p.total) break;
    n += 1; day = shiftedDay(day, -1);
  }
  return n;
}
// 今日の上のカード: やることの数・連続日数・この 7 日
function summaryCard(done, total, isToday) {
  if (!total) return '';
  const all = done === total;
  const week = isToday ? Array.from({length:7}, (_, i) => {
    const day = shiftedDay(dayKey(new Date()), i-6), p = dayProgress(day), d = dayDate(day);
    const cls = !p.total ? 'none' : p.recorded === p.total ? 'ok' : p.recorded ? 'part' : i === 6 ? 'none' : 'miss';
    return `<span class="wk ${cls}"><i>${'日月火水木金土'[d.getDay()]}</i></span>`;
  }).join('') : '';
  const streak = isToday ? streakDays() : 0;
  return `<section class="todo-count summary ${all ? 'all' : ''}"><div class="sum-top"><b>${done} / ${total}</b><span>${isToday ? (all ? '今日は全部できました' : '今日やること') : 'この日の記録'}</span>${streak ? `<em class="streak">${streak} 日つづけて記録</em>` : ''}</div><div class="bar"><i style="width:${Math.round(done/total*100)}%"></i></div>${week ? `<div class="week" aria-label="この 7 日">${week}</div>` : ''}</section>`;
}
// 頓服薬とお知らせ（残量・次の通院）は、ある時だけ小さく
function notesCard(now) {
  const items = [];
  store.medications.filter(m => !m.archived).forEach(m => {
    const scheduled = m.kind === 'scheduled';
    if (scheduled && !isScheduled(m, selectedDay)) return;
    const amount = Number(m.dose) * (scheduled ? new Set(m.times).size : 1);
    if (!(amount > 0)) return;
    const remaining = Math.floor(Number(m.stock)/amount);
    if (remaining <= (scheduled ? 7 : 5)) items.push(`<div class="note-line"><span>${esc(m.name)}</span><span class="warning">あと ${remaining}${scheduled ? '日分' : '回分'}</span></div>`);
  });
  const upcoming = store.appointments.flatMap(a => [a.date, a.nextDate].filter(d => d && new Date(d) > now).map(date => ({...a, date})))
    .sort((a, b) => new Date(a.date)-new Date(b.date))[0];
  if (upcoming) items.push(`<div class="note-line"><span>次の通院 ${esc(upcoming.hospital)}</span><span>${dateText(upcoming.date)}</span></div>`);
  const latest = store.appointments.filter(a => new Date(a.date) <= now).sort((a, b) => new Date(b.date)-new Date(a.date))[0];
  if (latest?.actions?.trim()) items.push(`<div class="note-line col"><span>次回までにやること</span><span class="meta">${esc(latest.actions)}</span></div>`);
  return items.length ? section('お知らせ', `<div class="list-row notes">${items.join('')}</div>`) : '';
}
// 1 日分のカード（今日のタブと、カレンダーで選んだ日の両方で使う）
function dayCards(now, isToday) {
  const rows = schedules(selectedDay);
  const conditions = store.journal.filter(j => dayKey(j.date) === selectedDay).sort((a, b) => new Date(a.date)-new Date(b.date));
  const groups = SLOTS.map(([slot, label]) => {
    const meds = rows.filter(r => slotOf(r.time) === slot).map(r => checkRow(r, now)).join('');
    const mood = slot === 'noon' ? '' : conditionRow(slot, conditions, isToday);
    return section(label, (slot === 'night' ? meds + mood : mood + meds));
  }).join('');
  return groups + section('頓服薬', asNeededRows(isToday));
}
function renderToday() {
  const now = new Date(), isToday = selectedDay === dayKey(now), rows = schedules(selectedDay);
  const dateLabel = new Intl.DateTimeFormat('ja-JP', {year:'numeric', month:'long', day:'numeric', weekday:'short'}).format(dayDate(selectedDay));
  const conditions = store.journal.filter(j => dayKey(j.date) === selectedDay);
  const filled = new Set(conditions.map(conditionSlot));
  const total = rows.length + (isToday ? 2 : 0);
  const done = rows.filter(r => r.log && r.log.status !== 'pending').length + (isToday ? ['morning', 'night'].filter(x => filled.has(x)).length : 0);
  // 前の日はカレンダーから開く。今日以外を見ているときだけ、日付と「今日へ」を出す
  const head = isToday ? '' : `<section class="day-bar" aria-label="表示する日付"><strong>${esc(dateLabel)}</strong>${button('今日へ ›', 'return-today', '', 'link')}</section>`;
  app.innerHTML = head + summaryCard(done, total, isToday) + dayCards(now, isToday) + (isToday ? notesCard(now) : '');
}
function recordDose(m, status, time = '', asNeeded = false) {
  if (!m || m.archived) return;
  if (asNeeded ? selectedDay !== dayKey(new Date()) : !isScheduled(m, selectedDay)) return;
  if (!asNeeded && store.doseLogs.some(l => !l.asNeeded && l.medicationID === m.id && l.scheduledDay === selectedDay && l.scheduledTime === time && l.status !== 'pending')) return;
  const before = Number(m.stock), after = status === 'taken' ? Math.max(0, Number((before-Number(m.dose)).toFixed(10))) : before;
  const log = {id:uuid(), medicationID:m.id, name:m.name, dose:m.dose, unit:m.unit, status,
    completedAt:new Date().toISOString(), scheduledDay:selectedDay, scheduledTime:time, asNeeded, stockReduction:before-after};
  if (!asNeeded) store.doseLogs = store.doseLogs.filter(l => !(l.medicationID === m.id && l.scheduledDay === selectedDay && l.scheduledTime === time && l.status === 'pending'));
  store.doseLogs.push(log);
  m.stock = after;
  save(); render();
}
function undoDose(id) {
  const log = store.doseLogs.find(l => l.id === id);
  if (!log) return;
  const m = store.medications.find(m => m.id === log.medicationID);
  if (m && log.status === 'taken') m.stock = Number((Number(m.stock)+Number(log.stockReduction ?? m.dose)).toFixed(10));
  store.doseLogs = store.doseLogs.filter(l => l.id !== id);
  save(); render();
}
function updateDose(id, completedAt, status) {
  const log = store.doseLogs.find(l => l.id === id);
  if (!log || !['taken', 'skipped'].includes(status)) return;
  if (log.status !== status) {
    const m = store.medications.find(m => m.id === log.medicationID);
    if (m && log.status === 'taken') m.stock = Number((Number(m.stock)+Number(log.stockReduction ?? m.dose)).toFixed(10));
    const before = Number(m?.stock || 0);
    const after = m && status === 'taken' ? Math.max(0, Number((before-Number(m.dose)).toFixed(10))) : before;
    if (m) m.stock = after;
    log.stockReduction = before-after;
  }
  log.completedAt = completedAt;
  log.status = status;
}
function prescriptionHistory(medicationID) {
  return store.appointments.filter(a => a.medicationIDs.includes(medicationID)).sort((a, b) => new Date(b.date)-new Date(a.date));
}
function medicationCards(values) {
  return values.map(m => {
    const history = prescriptionHistory(m.id);
    return `<article class="list-row editable" ${editable('medication', m.id)}><div class="row"><div class="grow"><h3>${esc(m.name)}</h3><div class="meta">${doseDescription(m)}　残り ${esc(m.stock)}${esc(m.unit)}<br>${m.kind === 'asNeeded' ? '頓服薬' : m.times.map(esc).join('、')}${history.length ? `<br>処方記録：${history.slice(0,3).map(a => `${new Date(a.date).toLocaleDateString('ja-JP')} ${esc(a.hospital)}`).join('<br>')}` : ''}</div></div><span class="edit-label">編集</span></div>${m.archived ? '' : `<div class="recount">${daysLeftText(m)}${button('数えて直す', 'recount', m.id, 'secondary')}</div>${lastRecountText(m)}`}</article>`;
  }).join('');
}
// 残り何日分（定時薬）・何回分（頓服薬）。記録と表示だけで、判断はしない
function daysLeftText(m) {
  const scheduled = m.kind === 'scheduled', amount = Number(m.dose) * (scheduled ? new Set(m.times).size : 1);
  if (!(amount > 0)) return '<span></span>';
  return `<span class="meta">あと ${Math.floor(Number(m.stock)/amount)}${scheduled ? '日分' : '回分'}</span>`;
}
function lastRecountText(m) {
  const last = store.stockAdjustments.filter(x => x.medicationID === m.id).sort((a, b) => new Date(b.date)-new Date(a.date))[0];
  if (!last) return '';
  const diff = Number((last.after-last.before).toFixed(10));
  return `<div class="meta recount-last">${new Date(last.date).toLocaleDateString('ja-JP')} に数えて直した：アプリ ${esc(last.before)} → 実際 ${esc(last.after)}（${diff > 0 ? '+' : ''}${esc(diff)}）</div>`;
}
// 実際に数えた数に合わせ、差を記録に残す（どこでずれるかを後で見られるように）
function recount(id) {
  const m = store.medications.find(x => x.id === id);
  if (!m) return;
  const value = prompt(`${m.name} の今の数を入れてください（${m.unit || ''}）`, String(m.stock));
  if (value === null) return;
  const n = Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0) { alert('0 以上の数字で入れてください'); return; }
  store.stockAdjustments.push({id:uuid(), medicationID:id, date:new Date().toISOString(), before:Number(m.stock), after:n});
  m.stock = n;
  save(); render();
}
function renderMedications() { renderManage(); }
function medicationsHtml() {
  return store.medications.length ? section('定時薬', medicationCards(store.medications.filter(m => m.kind === 'scheduled' && !m.archived))) +
    section('頓服薬', medicationCards(store.medications.filter(m => m.kind === 'asNeeded' && !m.archived))) +
    section('服用をやめた薬', medicationCards(store.medications.filter(m => m.archived))) : empty('薬が未登録です', '下の「薬を登録」から登録してください');
}
// 薬と通院: 薬の一覧・通院の記録・設定を 1 つのページに（12/8）
function renderManage() {
  const add = `<div class="actions manage-add">${button('＋ 薬を登録', 'add-medication', '', 'secondary')}${button('＋ 通院を記録', 'add-appointment', '', 'secondary')}</div>`;
  app.innerHTML = add + medicationsHtml() + `<section class="section"><h2>通院</h2>${appointmentsHtml()}</section>` + settingsHtml();
}
function yen(value) { return new Intl.NumberFormat('ja-JP', {style:'currency', currency:'JPY', maximumFractionDigits:0}).format(Number(value)||0); }
function medicationNames(ids = []) { return ids.map(id => store.medications.find(m => m.id === id)?.name).filter(Boolean); }
function renderAppointments() { renderManage(); }
function appointmentsHtml() {
  const values = [...store.appointments].sort((a, b) => new Date(b.date)-new Date(a.date));
  return values.length ? `<div class="group">${values.map(x => {
    const prescribed = medicationNames(x.medicationIDs);
    return `<article class="list-row"><div class="editable" ${editable('appointment', x.id)}><h3>${esc(x.hospital)}</h3><div class="meta">${dateText(x.date)}<br>診察 ${yen(x.visitCost)}・処方薬 ${yen(x.prescriptionCost)}・合計 ${yen(x.visitCost+x.prescriptionCost)}${prescribed.length ? `<br>処方された薬：${prescribed.map(esc).join('、')}` : ''}</div>${x.notes ? `<p>${esc(x.notes)}</p>` : ''}</div><div class="actions">${button('Googleカレンダー', 'calendar', x.id)}</div></article>`;
  }).join('')}</div>` : empty('通院記録はありません', '上の「通院を記録」から記録してください');
}
function addCalendar(id) {
  const x = store.appointments.find(v => v.id === id), start = new Date(x.date), end = new Date(start.getTime()+3600000);
  const fmt = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const q = new URLSearchParams({action:'TEMPLATE', text:`通院：${x.hospital}`, dates:`${fmt(start)}/${fmt(end)}`, details:'くすりログから追加'});
  location.href = `https://calendar.google.com/calendar/render?${q}`;
}
function conditionChart() {
  const today = dayKey(new Date()), points = [], averages = new Map();
  store.journal.forEach(j => {
    const key = dayKey(j.date), score = Number(j.condition);
    if (score >= 1 && score <= 5) {
      const values = averages.get(key) || [];
      values.push(score); averages.set(key, values);
    }
  });
  for (let i = 0; i < chartDays; i++) {
    const key = shiftedDay(today, i-chartDays+1), values = averages.get(key);
    if (values) points.push({i, key, value:values.reduce((a, b) => a+b, 0)/values.length});
  }
  if (!points.length) return '<p class="empty chart-empty">この期間の記録はありません</p>';
  const x = i => 30+i/(chartDays-1)*290, y = v => 164-(v-1)*34;
  const ticks = [1,2,3,4,5].map(v => `<line class="grid-line" x1="30" y1="${y(v)}" x2="320" y2="${y(v)}"/><text x="16" y="${y(v)+4}">${v}</text>`).join('');
  const lines = points.map((p, i) => i && points[i-1].i === p.i-1 ? `<line class="chart-line" x1="${x(points[i-1].i)}" y1="${y(points[i-1].value)}" x2="${x(p.i)}" y2="${y(p.value)}"/>` : '').join('');
  const dots = points.map(p => `<circle class="chart-point" cx="${x(p.i)}" cy="${y(p.value)}" r="4"><title>${esc(p.key)} 体調 ${p.value}</title></circle>`).join('');
  const label = key => { const d = dayDate(key); return `${d.getMonth()+1}/${d.getDate()}`; };
  return `<svg class="condition-chart" viewBox="0 0 344 200" role="img" aria-label="直近${chartDays}日間の体調。記録のある${points.length}日の日別平均"><title>体調の日別平均（1〜5）</title>${ticks}${lines}${dots}<text x="30" y="190" text-anchor="start">${label(shiftedDay(today, 1-chartDays))}</text><text x="320" y="190" text-anchor="end">${label(today)}</text></svg>`;
}
// カレンダー: 日ごとのマスに 服用（全部・一部・なし）・体調・通院の日。押すとその日の記録が下に出る
function monthKey(d) { return `${d.getFullYear()}-${d.getMonth()+1}`; }
function calendarHtml() {
  const now = new Date(), today = dayKey(now);
  if (!calMonth) calMonth = monthKey(now);
  const [y, m] = calMonth.split('-').map(Number);
  const first = new Date(y, m-1, 1), days = new Date(y, m, 0).getDate();
  const visits = new Set(store.appointments.flatMap(a => [a.date, a.nextDate]).filter(Boolean).map(d => dayKey(d)));
  const cells = [];
  for (let i = 0; i < first.getDay(); i++) cells.push('<span class="cal-cell blank"></span>');
  for (let d = 1; d <= days; d++) {
    const key = `${y}-${m}-${d}`, future = dayDate(key) > dayDate(today), p = future ? null : dayProgress(key);
    const dose = !p || !p.total ? '' : p.taken === p.total ? 'ok' : p.recorded ? 'part' : key === today ? '' : 'miss';
    const cond = p && p.condition != null ? `<i class="cond c${Math.round(p.condition)}">${Math.round(p.condition)}</i>` : '<i class="cond"></i>';
    const label = `${m}月${d}日${dose === 'ok' ? ' 全部服用' : dose === 'part' ? ' 一部' : dose === 'miss' ? ' 記録なし' : ''}${p && p.condition != null ? ` 体調 ${p.condition.toFixed(1)}` : ''}${visits.has(key) ? ' 通院' : ''}`;
    cells.push(`<button type="button" class="cal-cell ${dose} ${key === today ? 'today' : ''} ${key === selectedDay ? 'sel' : ''} ${visits.has(key) ? 'visit' : ''}" data-action="cal-day" data-id="${key}" ${future ? 'disabled' : ''} aria-label="${esc(label)}"><b>${d}</b>${cond}</button>`);
  }
  const nextDisabled = monthKey(now) === calMonth ? 'disabled' : '';
  return `<section class="cal"><div class="cal-head">${button('‹', 'cal-prev', '', 'link', 'aria-label="前の月"')}<strong>${y}年${m}月</strong>${button('›', 'cal-next', '', 'link', `aria-label="次の月" ${nextDisabled}`)}</div><div class="cal-week">${[...'日月火水木金土'].map(w => `<span>${w}</span>`).join('')}</div><div class="cal-grid">${cells.join('')}</div><div class="cal-legend"><span><i class="lg ok"></i>全部飲んだ</span><span><i class="lg part"></i>一部</span><span><i class="lg miss"></i>記録なし</span><span><i class="lg visit"></i>通院</span><span>数字は体調</span></div></section>`;
}
function renderJournal() {
  const switcher = `<div class="segmented" aria-label="表示">${[['calendar','カレンダー'],['condition','体調'],['dose','服用']].map(([view, label]) => button(label, 'journal-view', view, journalView === view ? 'selected' : '', `aria-pressed="${journalView === view}"`)).join('')}</div>`;
  if (journalView === 'dose') { app.innerHTML = switcher + doseHistory(); return; }
  if (journalView === 'calendar') {
    const now = new Date(), isToday = selectedDay === dayKey(now);
    const dateLabel = new Intl.DateTimeFormat('ja-JP', {month:'long', day:'numeric', weekday:'short'}).format(dayDate(selectedDay));
    app.innerHTML = switcher + calendarHtml() + `<h2 class="day-title">${esc(dateLabel)}${isToday ? '（今日）' : ''}</h2>` + dayCards(now, isToday);
    return;
  }
  const values = [...store.journal].sort((a, b) => new Date(b.date)-new Date(a.date));
  app.innerHTML = switcher + section('体調の推移', `<div class="segmented" aria-label="表示期間">${[[14,'2週間'],[30,'1か月'],[90,'3か月']].map(([days, label]) => button(label, 'chart-days', days, chartDays === days ? 'selected' : '', `aria-pressed="${chartDays === days}"`)).join('')}</div>${conditionChart()}`) +
    (values.length ? section('記録', values.map(x => `<article class="list-row editable" ${editable('journal', x.id)}><div class="row"><div class="grow"><h3>${dateText(x.date)}</h3><div class="condition">体調 ${esc(x.condition)}/5</div></div><span class="edit-label">編集</span></div>${x.symptoms ? `<p>${esc(x.symptoms)}</p>` : ''}<div class="meta">${esc(x.note)}</div></article>`).join('')) : empty('経過記録はありません', '右上の＋から記録してください'));
}
function doseHistoryRow(log) {
  const date = new Date(log.completedAt);
  const recordedDay = log.scheduledDay === dayKey(date) ? '' : `<div class="meta">${date.getMonth()+1}/${date.getDate()} に記録</div>`;
  const kind = log.asNeeded ? '頓服' : `予定 ${log.scheduledTime.replace(/^0/, '')}`;
  return `<article class="list-row editable" ${editable('dose', log.id)}><div class="row"><div class="time">${timeText(date)}</div><div class="grow"><h3>${esc(log.name)}</h3><div class="meta">${doseDescription(log)}・${esc(kind)}</div>${recordedDay}<div class="status">${log.status === 'taken' ? '服用' : '見送り'}</div></div><span class="edit-label">編集</span></div></article>`;
}
function doseHistory() {
  const logs = store.doseLogs.filter(l => l.status === 'taken' || l.status === 'skipped')
    .sort((a, b) => dayDate(b.scheduledDay)-dayDate(a.scheduledDay) || new Date(b.completedAt)-new Date(a.completedAt));
  const medications = new Map();
  logs.forEach(l => { if (!medications.has(l.medicationID)) medications.set(l.medicationID, l.name); });
  if (!medications.has(doseMedication)) doseMedication = '';
  const picker = section('服用の記録', `<label class="field">薬で絞り込む<select id="dose-medication"><option value="">すべて</option>${[...medications].map(([id, name]) => `<option value="${esc(id)}" ${doseMedication === id ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>`);
  const filtered = logs.filter(l => !doseMedication || l.medicationID === doseMedication);
  const from = dayDate(shiftedDay(dayKey(new Date()), 1-doseHistoryDays)), groups = new Map();
  filtered.filter(l => dayDate(l.scheduledDay) >= from).forEach(l => {
    if (!groups.has(l.scheduledDay)) groups.set(l.scheduledDay, []);
    groups.get(l.scheduledDay).push(l);
  });
  const daySchedules = day => schedules(day).filter(r => !doseMedication || (r.log?.medicationID ?? r.m?.id) === doseMedication);
  for (let i = 0; i < doseHistoryDays; i++) {
    const day = shiftedDay(dayKey(new Date()), -i);
    if (!groups.has(day) && daySchedules(day).length) groups.set(day, []);
  }
  const days = [...groups].sort(([a], [b]) => dayDate(b)-dayDate(a)).map(([day, records]) => {
    const date = dayDate(day), rows = daySchedules(day);
    const label = `${date.getMonth()+1}月${date.getDate()}日（${'日月火水木金土'[date.getDay()]}）`;
    const count = doseMedication && !rows.length ? `${records.filter(l => l.status === 'taken').length} 回` :
      `${rows.filter(r => r.log?.status === 'taken').length} / ${rows.length} 回`;
    return section(`${label}　${count}`, records.length ? records.map(doseHistoryRow).join('') : '<div class="list-row">記録なし</div>');
  }).join('');
  return (logs.length ? picker : empty('服用の記録はまだありません')) + (days || (logs.length ? empty('この期間の服用の記録はありません') : '')) +
    (filtered.some(l => dayDate(l.scheduledDay) < from) ? button('もっと見る', 'more-doses') : '');
}
function renderSettings() { renderManage(); }
function settingsHtml() {
  return section('通知', `<label class="list-row setting"><div><h3>通知に薬名を表示</h3><div class="meta">Web版の通知は補助機能です</div></div><input id="notification-details" type="checkbox" ${store.settings.showNotificationDetails ? 'checked' : ''}></label>`) +
    section('バックアップ', `<div class="list-row"><p class="notice">データはこのブラウザの端末内に保存されています。アプリのデータ消去や端末故障に備え、定期的にファイルを書き出してください。JSONには入力内容がそのまま含まれます。</p><div class="actions">${button('書き出す', 'export', '', 'primary')}${button('復元する', 'import')}</div></div>`) +
    section('このアプリについて', '<div class="list-row"><p class="notice">入力された内容の記録と表示だけを行います。薬・症状・通院内容について判断や助言は行いません。Googleカレンダーはボタンを押したときだけ開きます。</p></div>');
}
function field(label, name, value = '', type = 'text', extra = '') {
  return `<label class="field">${label}${type === 'textarea' ? `<textarea name="${name}" ${extra}>${esc(value)}</textarea>` : `<input name="${name}" type="${type}" value="${esc(value)}" ${extra}>`}</label>`;
}
function hospitalField(value = '') {
  const hospitals = [...new Set(store.appointments.map(a => a.hospital).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
  return field('病院・クリニック名', 'hospital', value, 'text', 'list="hospital-templates" autocomplete="off" required') + `<datalist id="hospital-templates">${hospitals.map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>`;
}
function medicationPicker(selected = []) {
  if (!store.medications.length) return '<p class="notice">先に「薬」タブで薬を登録すると、ここで処方薬を選択できます。</p>';
  return `<div class="field">この日に処方された薬<div class="choice-list">${store.medications.map(m => `<label><input type="checkbox" name="medicationIDs" value="${esc(m.id)}" ${selected.includes(m.id) ? 'checked' : ''}><span>${esc(m.name)}</span></label>`).join('')}</div></div>`;
}
function openEditor(type, value = null) {
  editing = {type, id:value?.id, original:value};
  const titles = {medication:value ? '薬を編集' : '薬を追加', appointment:value ? '通院記録を編集' : '通院を追加', journal:value ? '経過を編集' : '経過を記録', dose:'服用の記録を編集'};
  $('#editor-title').textContent = titles[type];
  let html = '';
  if (type === 'medication') {
    const v = value || {name:'', stock:0, dose:1, unit:'錠', kind:'scheduled', times:['09:00'], active:true, archived:false};
    html = `<label class="field">薬の種類<select name="kind"><option value="scheduled" ${v.kind === 'scheduled' ? 'selected' : ''}>定時薬（時間を指定）</option><option value="asNeeded" ${v.kind === 'asNeeded' ? 'selected' : ''}>頓服薬（必要なとき）</option></select></label>` +
      field('薬の名前', 'name', v.name, 'text', 'required') + `<div class="inline">${field('現在の残量', 'stock', v.stock, 'number', 'step="0.1" min="0" required')}${field('1回量', 'dose', v.dose, 'number', 'step="0.1" min="0.1" required')}</div>` +
      `<label class="field">単位<select name="unit">${['錠','包','カプセル','mL'].map(x => `<option ${x === v.unit ? 'selected' : ''}>${x}</option>`).join('')}</select></label>` +
      field('服用時刻（定時薬のみ・カンマ区切り）', 'times', v.times.join(', '), 'text', 'placeholder="09:00, 21:00"') +
      `<label class="field check-field"><input name="active" type="checkbox" ${v.active !== false ? 'checked' : ''}>定時薬の予定に表示する</label><label class="field check-field"><input name="archived" type="checkbox" ${v.archived ? 'checked' : ''}>服用をやめた薬にする</label>`;
  } else if (type === 'appointment') {
    const v = value || {hospital:'', date:new Date().toISOString(), notes:'', actions:'', nextDate:'', visitCost:0, prescriptionCost:0, medicationIDs:[]};
    html = hospitalField(v.hospital) + field('通院日時', 'date', localDateTime(v.date), 'datetime-local', 'required') +
      `<div class="inline">${field('診察・通院料金（円）', 'visitCost', v.visitCost, 'number', 'min="0" step="1"')}${field('処方薬料金（円）', 'prescriptionCost', v.prescriptionCost, 'number', 'min="0" step="1"')}</div>` +
      medicationPicker(v.medicationIDs) + field('診察で話したこと', 'notes', v.notes, 'textarea') + field('次回までにやること', 'actions', v.actions, 'textarea') +
      field('次回の通院日時（任意）', 'nextDate', localDateTime(v.nextDate), 'datetime-local');
  } else if (type === 'dose') {
    html = `<div class="list-row"><h3>${esc(value.name)}</h3><div class="meta">${doseDescription(value)}</div></div>` +
      field('飲んだ日時', 'completedAt', localDateTime(value.completedAt), 'datetime-local', 'required') +
      `<label class="field">状態<select name="status">${[['taken','服用'],['skipped','見送り']].map(([status, label]) => `<option value="${status}" ${value.status === status ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
  } else {
    const v = value || {date:new Date().toISOString(), condition:3, symptoms:'', note:''};
    html = field('日時', 'date', localDateTime(v.date), 'datetime-local', 'required') + field('体調（1〜5）', 'condition', v.condition, 'number', 'min="1" max="5" required') +
      field('症状', 'symptoms', v.symptoms, 'textarea') + field('メモ', 'note', v.note, 'textarea');
  }
  $('#editor-fields').innerHTML = `<div class="form-group">${html}</div>${value ? `<button type="button" id="delete-record" class="danger delete-button">${type === 'dose' ? 'この記録を消す' : '削除'}</button>` : ''}`;
  if (value) $('#delete-record').onclick = deleteEditing;
  dialog.showModal();
}
function savedDate(name, input) {
  const original = editing.original?.[name];
  // Keep seconds, milliseconds and the original offset when the minute input is untouched.
  return original && input === localDateTime(original) ? original : input ? new Date(input).toISOString() : '';
}
function deleteEditing() {
  const {type, id} = editing;
  const message = type === 'medication' ? 'この薬を削除しますか？過去の服用記録は薬名つきで残ります。通院記録の「処方された薬」からは、この薬が消えます。' : 'この記録を削除しますか？この操作は取り消せません。';
  if (!confirm(message)) return;
  if (type === 'dose') { undoDose(id); dialog.close(); return; }
  const key = {medication:'medications', appointment:'appointments', journal:'journal'}[type];
  store[key] = store[key].filter(x => x.id !== id);
  if (type === 'medication') store.appointments.forEach(a => { a.medicationIDs = a.medicationIDs.filter(m => m !== id); });
  save(); dialog.close(); render();
}
function upsert(list, value) {
  const i = list.findIndex(x => x.id === value.id);
  if (i < 0) list.push(value); else list.splice(i, 1, value);
}
form.onsubmit = e => {
  e.preventDefault();
  const formData = new FormData(form), data = Object.fromEntries(formData);
  const base = {...editing.original, id:editing.id || uuid()};
  if (editing.type === 'medication') {
    if (!data.name.trim()) return;
    const times = data.times.split(',').map(x => x.trim()).filter(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x));
    const kind = data.kind || 'scheduled';
    upsert(store.medications, {...base, name:data.name.trim(), stock:Number(data.stock), dose:Number(data.dose), unit:data.unit, kind,
      times:kind === 'scheduled' ? [...new Set(times.length ? times : ['09:00'])].sort() : [],
      active:kind === 'scheduled' && form.elements.active.checked, archived:form.elements.archived.checked, createdAt:base.createdAt || new Date().toISOString()});
  } else if (editing.type === 'appointment') {
    if (!data.hospital.trim()) return;
    upsert(store.appointments, {...base, hospital:data.hospital.trim(), date:savedDate('date', data.date), visitCost:Math.max(0, Number(data.visitCost)||0),
      prescriptionCost:Math.max(0, Number(data.prescriptionCost)||0), medicationIDs:formData.getAll('medicationIDs'), notes:data.notes, actions:data.actions, nextDate:savedDate('nextDate', data.nextDate)});
  } else if (editing.type === 'dose') {
    if (!data.completedAt || !Number.isFinite(new Date(data.completedAt).getTime())) return;
    updateDose(editing.id, savedDate('completedAt', data.completedAt), data.status);
  } else {
    upsert(store.journal, {...base, date:savedDate('date', data.date), condition:Math.min(5, Math.max(1, Number(data.condition))), symptoms:data.symptoms, note:data.note});
  }
  save(); dialog.close(); render();
};
$('#add-button').onclick = () => openEditor(tab === 'medications' ? 'medication' : tab === 'appointments' ? 'appointment' : 'journal');
$('#cancel-editor').onclick = () => dialog.close();
dialog.addEventListener('close', refreshToday);
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  tab = b.dataset.tab;
  if (tab === 'today' || tab === 'journal') { followToday = true; selectedDay = dayKey(new Date()); calMonth = ''; }
  render();
});
app.addEventListener('click', e => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const {action, id, time} = target.dataset;
  if (action.startsWith('edit-')) {
    const type = action.slice(5), key = {medication:'medications', appointment:'appointments', journal:'journal', dose:'doseLogs'}[type];
    openEditor(type, store[key].find(x => x.id === id));
  } else if (action === 'take' || action === 'skip' || action === 'as-needed') {
    recordDose(store.medications.find(m => m.id === id), action === 'skip' ? 'skipped' : 'taken', time, action === 'as-needed');
  } else if (action === 'undo-dose') undoDose(id);
  else if (action === 'condition') {
    store.journal.push({id:uuid(), date:new Date().toISOString(), condition:Number(id), symptoms:'', note:''}); save(); render();
  } else if (action === 'undo-condition') {
    store.journal = store.journal.filter(j => j.id !== id); save(); render();
  } else if (['previous-day', 'next-day', 'return-today'].includes(action)) {
    const today = dayKey(new Date());
    const next = action === 'return-today' ? today : shiftedDay(selectedDay, action === 'previous-day' ? -1 : 1);
    if (dayDate(next) <= dayDate(today)) { selectedDay = next; followToday = selectedDay === today; render(); }
  } else if (action === 'chart-days') { chartDays = Number(id); render(); }
  else if (action === 'journal-view') { journalView = id; if (id === 'calendar') { followToday = true; calMonth = ''; } render(); }
  else if (action === 'cal-day') { selectedDay = id; followToday = id === dayKey(new Date()); render(); }
  else if (action === 'cal-prev' || action === 'cal-next') {
    const [y, m] = (calMonth || monthKey(new Date())).split('-').map(Number);
    const next = new Date(y, m-1+(action === 'cal-prev' ? -1 : 1), 1);
    if (next <= new Date()) { calMonth = monthKey(next); render(); }
  }
  else if (action === 'more-doses') { doseHistoryDays += 14; render(); }
  else if (action === 'calendar') addCalendar(id);
  else if (action === 'add-medication') openEditor('medication');
  else if (action === 'add-appointment') openEditor('appointment');
  else if (action === 'recount') recount(id);
  else if (action === 'export') exportBackup();
  else if (action === 'import') $('#backup-input').click();
});
app.addEventListener('keydown', e => {
  if (e.target.matches('[role="button"]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.target.click(); }
});
app.addEventListener('change', e => {
  if (e.target.id === 'dose-medication') { doseMedication = e.target.value; doseHistoryDays = 14; render(); }
  if (e.target.id === 'notification-details') { store.settings.showNotificationDetails = e.target.checked; save(); }
});
function exportBackup() {
  const blob = new Blob([JSON.stringify({...store, exportedAt:new Date().toISOString()}, null, 2)], {type:'application/json'}), a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `くすりログ-${new Date().toISOString().slice(0,10)}.json`;
  a.click(); URL.revokeObjectURL(a.href);
}
$('#backup-input').onchange = async e => {
  try {
    if (!e.target.files.length) return;
    const incoming = JSON.parse(await e.target.files[0].text());
    if (!Array.isArray(incoming.medications) || !Array.isArray(incoming.appointments) || !Array.isArray(incoming.journal)) throw Error();
    if (confirm('現在の記録をバックアップの内容で置き換えますか？')) {
      store = normalizeStore(incoming); save(); render(); alert('復元しました');
    }
  } catch { alert('このファイルは復元できませんでした'); }
  e.target.value = '';
};
function refreshToday() {
  if ((tab === 'today' || (tab === 'journal' && journalView === 'calendar')) && !dialog.open && !document.hidden) render();
}
document.addEventListener('visibilitychange', refreshToday);
window.addEventListener('pageshow', refreshToday);
setInterval(refreshToday, 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
render();
