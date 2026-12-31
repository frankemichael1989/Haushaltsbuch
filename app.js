'use strict';
/* Finanzen – private Finanzverwaltung (PWA, Sync über Google Drive)
 * Alle Daten liegen lokal im Browser und werden als eine JSON-Datei in Google Drive abgeglichen. */

// ───────────────────────── Hilfsfunktionen ─────────────────────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const now = () => Date.now();
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtDate = iso => iso ? iso.split('-').reverse().join('.') : '';
const daysBetween = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 86400000);
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const money = c => EUR.format(c / 100);
const shortMoney = c => { const v = c / 100; return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace('.', ',') + 'k' : String(Math.round(v)); };
function parseAmount(str) {
  let s = String(str).replace(/[€\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 1.234 sind eintausendzweihundertvierunddreißig
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
const download = (name, text, type) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4200);
}

// ───────────────────────── Daten ─────────────────────────
const LS = { data: 'fin.data.v1', cid: 'fin.clientId', fileId: 'fin.fileId', theme: 'fin.theme', connected: 'fin.connected', dirty: 'fin.dirty', lastSync: 'fin.lastSync', look: 'fin.look', bgimg: 'fin.bgimg' };
const COLLS = ['categories', 'accounts', 'tags', 'transactions', 'recurring', 'carry', 'goals', 'deposits', 'prefs', 'receipts'];
const FILE_NAME = 'Finanzen-Daten.json';
const FOLDER_NAME = 'Haushaltsbuch';

const DEF_EXP = [
  ['wohnen', 'Wohnen & Nebenkosten', '#007AFF', ['Miete', 'Nebenkosten', 'Strom', 'Internet']],
  ['lebensmittel', 'Lebensmittel', '#30B455', ['Supermarkt', 'Bäcker']],
  ['restaurant', 'Essen außer Haus', '#FF9500', []],
  ['mobilitaet', 'Auto & Mobilität', '#5AC8FA', ['Tanken', 'ÖPNV', 'Wartung']],
  ['freizeit', 'Freizeit', '#AF52DE', ['Hobby', 'Urlaub', 'Kultur']],
  ['versicherung', 'Versicherungen', '#5856D6', []],
  ['gesundheit', 'Gesundheit', '#FF3B30', ['Arzt', 'Apotheke']],
  ['kleidung', 'Kleidung', '#FF6482', []],
  ['abos', 'Abos', '#8E8E93', []],
  ['sonstiges', 'Sonstiges', '#A2845E', []]
];
const DEF_INC = [
  ['gehalt', 'Gehalt', '#30B455', []],
  ['nebenjob', 'Nebenjob', '#00C7BE', []],
  ['erstattung', 'Rückerstattungen', '#5AC8FA', []],
  ['geschenk', 'Geschenke', '#FF6482', []],
  ['sonst-ein', 'Sonstiges', '#8E8E93', []]
];
const SWATCHES = ['#007AFF', '#30B455', '#FF9500', '#FF3B30', '#AF52DE', '#5856D6', '#5AC8FA', '#FF6482', '#00C7BE', '#A2845E', '#8E8E93', '#FFCC00'];
// Unveränderte Standardkategorien (updatedAt 1) bekommen automatisch die neuen Farben.
function recolorDefaults(d) {
  const map = {};
  [...DEF_EXP, ...DEF_INC].forEach(([id, , color, subs]) => { map['c-' + id] = color; subs.forEach((_, i) => { map[`s-${id}-${i}`] = color; }); });
  for (const c of d.categories || []) if ((c.updatedAt || 0) <= 1 && map[c.id]) c.color = map[c.id];
}
// Feste IDs und updatedAt=1, damit Standarddaten auf mehreren Geräten beim Abgleich nicht doppelt entstehen.
function seed() {
  const categories = [];
  const add = (list, type) => list.forEach(([id, name, color, subs]) => {
    categories.push({ id: 'c-' + id, name, type, color, budget: 0, parentId: null, updatedAt: 1 });
    subs.forEach((s, i) => categories.push({ id: `s-${id}-${i}`, name: s, type, color, budget: 0, parentId: 'c-' + id, updatedAt: 1 }));
  });
  add(DEF_EXP, 'expense'); add(DEF_INC, 'income');
  return {
    categories,
    accounts: [['bar', 'Bar'], ['ec', 'EC-Karte'], ['kredit', 'Kreditkarte'], ['ueb', 'Überweisung/Lastschrift']].map(([id, name]) => ({ id: 'a-' + id, name, updatedAt: 1 })),
    tags: [], transactions: [], recurring: [], carry: [], goals: [], deposits: [], prefs: [], receipts: []
  };
}
let db = loadLocal();
let rev = 0;
function loadLocal() {
  try {
    const d = JSON.parse(localStorage.getItem(LS.data));
    if (d) { for (const c of COLLS) d[c] = d[c] || []; recolorDefaults(d); return d; }
  } catch (e) { /* ignorieren */ }
  return seed();
}
function saveLocal() { localStorage.setItem(LS.data, JSON.stringify(db)); }
function touch() { rev++; localStorage.setItem(LS.dirty, '1'); saveLocal(); setStatus(); syncSoon(); }
function upsert(coll, obj) {
  obj.updatedAt = Math.max(now(), 2);
  const i = db[coll].findIndex(x => x.id === obj.id);
  if (i >= 0) db[coll][i] = obj; else db[coll].push(obj);
  touch();
}
function remove(coll, id) {
  const o = db[coll].find(x => x.id === id);
  if (o) { o.deleted = true; o.updatedAt = Math.max(now(), 2); touch(); }
}
const act = c => db[c].filter(x => !x.deleted);
const byId = (c, id) => db[c].find(x => x.id === id);
const cat = id => byId('categories', id);
const topCats = type => act('categories').filter(c => !c.parentId && c.type === type);
const subCats = pid => act('categories').filter(c => c.parentId === pid);
const catName = id => { const c = cat(id); return c ? c.name + (c.deleted ? ' (gelöscht)' : '') : 'Ohne Kategorie'; };
const catColor = id => cat(id)?.color || '#94a3b8';

function mergeDb(a, b) {
  const out = {}; let localChanged = false, remoteChanged = false;
  for (const c of COLLS) {
    const m = new Map((a[c] || []).map(x => [x.id, x]));
    const bm = new Map((b[c] || []).map(x => [x.id, x]));
    for (const [id, x] of bm) {
      const l = m.get(id);
      if (!l) { m.set(id, x); localChanged = true; }
      else if ((x.updatedAt || 0) > (l.updatedAt || 0)) { m.set(id, x); localChanged = true; }
      else if ((x.updatedAt || 0) < (l.updatedAt || 0)) remoteChanged = true;
    }
    for (const id of m.keys()) if (!bm.has(id)) remoteChanged = true;
    out[c] = [...m.values()];
  }
  return { db: out, localChanged, remoteChanged };
}

// ───────────────────────── Zustand der Oberfläche ─────────────────────────
let view = 'overview';
const nowD = new Date();
const P = { mode: 'month', y: nowD.getFullYear(), m: nowD.getMonth(), from: ymd(new Date(nowD.getFullYear(), nowD.getMonth(), 1)), to: today(), bars: 'days' };
const expanded = new Set();
let barSel = -1;
const F = { q: '', type: '', cat: '', acc: '', from: '', to: '', limit: 100 };

function range() {
  if (P.mode === 'month') return { from: ymd(new Date(P.y, P.m, 1)), to: ymd(new Date(P.y, P.m + 1, 0)) };
  if (P.mode === '3m') return { from: ymd(new Date(P.y, P.m - 2, 1)), to: ymd(new Date(P.y, P.m + 1, 0)) };
  if (P.mode === 'year') return { from: `${P.y}-01-01`, to: `${P.y}-12-31` };
  return { from: P.from <= P.to ? P.from : P.to, to: P.from <= P.to ? P.to : P.from };
}
function periodLabel() {
  if (P.mode === 'month') return new Date(P.y, P.m, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  if (P.mode === '3m') { const a = new Date(P.y, P.m - 2, 1), b = new Date(P.y, P.m, 1); return `${MONTHS[a.getMonth()]} – ${MONTHS[b.getMonth()]} ${b.getFullYear()}`; }
  return String(P.y);
}
const txIn = (from, to) => act('transactions').filter(t => t.date >= from && t.date <= to);
const topOf = t => { const c = cat(t.categoryId); return c ? (c.parentId || c.id) : null; };
const sum = (list, type) => list.filter(t => t.type === type).reduce((s, t) => s + t.amount, 0);

// ───────────────────────── Dialoge ─────────────────────────
const dlg = $('#dlg'), dlg2 = $('#dlg2');
function askText(title, value = '') {
  return new Promise(res => {
    dlg2.innerHTML = `<form><h2>${esc(title)}</h2><label><input name="v" value="${esc(value)}" autocomplete="off"></label>
      <div class="actions"><button type="button" class="btn" data-x>Abbrechen</button><button class="btn primary">OK</button></div></form>`;
    let result = null;
    dlg2.onclose = () => res(result);
    $('[data-x]', dlg2).onclick = () => dlg2.close();
    $('form', dlg2).onsubmit = e => { e.preventDefault(); result = e.target.v.value.trim() || null; dlg2.close(); };
    dlg2.showModal(); $('input', dlg2).select();
  });
}
function confirmDlg(msg, okLabel = 'Löschen') {
  return new Promise(res => {
    dlg2.innerHTML = `<form><h2>Bitte bestätigen</h2><p>${esc(msg)}</p>
      <div class="actions"><button type="button" class="btn" data-x>Abbrechen</button><button class="btn danger">${esc(okLabel)}</button></div></form>`;
    let ok = false;
    dlg2.onclose = () => res(ok);
    $('[data-x]', dlg2).onclick = () => dlg2.close();
    $('form', dlg2).onsubmit = e => { e.preventDefault(); ok = true; dlg2.close(); };
    dlg2.showModal();
  });
}

// ───────────────────────── Hilfen: Budgets, Konten, Sparziele ─────────────────────────
const mKey = (y, m) => { const d = new Date(y, m, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const mRange = (y, m) => ({ from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) });
const mName = (y, m) => new Date(y, m, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
const mLong = (y, m) => new Date(y, m, 1).toLocaleDateString('de-DE', { month: 'long' });
// Farbstufen der Budgets: bis 75 % grün, bis 90 % gelb, bis 100 % rot, darüber violett
const statusOf = pct => pct > 1 ? 'v' : pct > 0.9 ? 'r' : pct > 0.75 ? 'y' : 'g';
const STATUS_TXT = { g: 'im grünen Bereich', y: 'wird knapp', r: 'fast aufgebraucht', v: 'überschritten' };
const carryIn = (catId, key) => act('carry').filter(c => c.categoryId === catId && c.month === key).reduce((s, c) => s + c.amount, 0);
function budgetRows(y, m) {
  const { from, to } = mRange(y, m), key = mKey(y, m), spent = new Map();
  for (const t of txIn(from, to)) if (t.type === 'expense') { const k = topOf(t); if (k) spent.set(k, (spent.get(k) || 0) + t.amount); }
  return topCats('expense').map(c => {
    const carry = carryIn(c.id, key), base = c.budget || 0, total = base + carry, s = spent.get(c.id) || 0, pct = total > 0 ? s / total : 0;
    return { c, base, carry, total, spent: s, pct, rest: total - s, st: statusOf(pct) };
  }).filter(r => r.total > 0);
}
function accBalance(id) {
  let b = byId('accounts', id)?.opening || 0;
  for (const t of act('transactions')) {
    if (t.type === 'income' && t.accountId === id) b += t.amount;
    else if (t.type === 'expense' && t.accountId === id) b -= t.amount;
    else if (t.type === 'transfer') { if (t.accountId === id) b -= t.amount; if (t.toAccountId === id) b += t.amount; }
  }
  for (const d of act('deposits')) if (d.accountId === id) b -= d.amount;
  return b;
}
const goalDeposits = g => act('deposits').filter(d => d.goalId === g.id).sort((a, b) => a.date.localeCompare(b.date));
const goalSaved = g => (g.start || 0) + goalDeposits(g).reduce((s, d) => s + d.amount, 0);
function goalStatus(g) {
  const saved = goalSaved(g);
  if (saved >= g.target) return { t: 'Erreicht', c: 'g' };
  if (!g.date) return { t: 'Ohne Termin', c: 'n' };
  if (today() > g.date) return { t: 'Termin überschritten', c: 'r' };
  const total = Math.max(1, daysBetween(g.startDate || today(), g.date));
  const el = Math.min(total, Math.max(0, daysBetween(g.startDate || today(), today())));
  const planned = (g.start || 0) + (g.target - (g.start || 0)) * el / total;
  if (saved >= planned) return { t: 'Im Plan', c: 'g' };
  return saved >= planned * 0.85 ? { t: 'Knapp dahinter', c: 'y' } : { t: 'Hinter dem Plan', c: 'r' };
}

// ───────────────────────── Buchung / Vorlage bearbeiten ─────────────────────────
const INTERVALS = { weekly: 'Wöchentlich', biweekly: 'Vierzehntägig', monthly: 'Monatlich', quarterly: 'Vierteljährlich', semiannual: 'Halbjährlich', yearly: 'Jährlich' };
const fmtAmt = c => (c / 100).toFixed(2).replace('.', ',');

// Merkt sich, welche Kategorie zu welcher Notiz gehörte (neueste Buchung gewinnt).
function noteIndex() {
  const m = new Map();
  for (const t of act('transactions')) {
    if (!t.note || t.type === 'transfer') continue;
    const k = t.note.trim().toLowerCase(), cur = m.get(k);
    if (!cur || t.date > cur.date || (t.date === cur.date && (t.updatedAt || 0) > (cur.updatedAt || 0))) m.set(k, t);
  }
  return m;
}

function openEntry(kind, item) {
  const isRec = kind === 'rec';
  const e = item ? { ...item } : { type: 'expense', amount: 0, date: today(), categoryId: '', subId: '', accountId: '', toAccountId: '', tags: [], note: '', interval: 'monthly', paused: false };
  if (isRec) e.date = e.nextDue || e.date || today();
  let type = e.type;
  const sel = new Set(e.tags || []);
  const idx = item ? null : noteIndex();
  let touched = !!item;
  const notes = idx ? [...idx.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300).map(t => t.note) : [];
  const title = isRec ? (item ? 'Vorlage bearbeiten' : 'Neue wiederkehrende Buchung') : (item ? 'Buchung bearbeiten' : 'Neue Buchung');
  dlg.innerHTML = `<form id="ef" autocomplete="off">
    <h2>${title}</h2>
    ${!item && !isRec ? '<button type="button" class="btn scan" id="escan" style="margin-top:10px">📷 Beleg fotografieren</button>' : ''}
    ${item?.receiptId && byId('receipts', item.receiptId) && !byId('receipts', item.receiptId).deleted ? '<button type="button" class="btn sm" id="eview" style="margin-top:6px">Beleg ansehen</button>' : ''}
    <div class="seg exp-inc" style="margin-top:8px"><button type="button" data-t="expense">Ausgabe</button><button type="button" data-t="income">Einnahme</button>${isRec ? '' : '<button type="button" data-t="transfer">Umbuchung</button>'}</div>
    <label>Betrag (€)<input name="amount" inputmode="decimal" placeholder="0,00" value="${e.amount ? fmtAmt(e.amount) : ''}"></label>
    <label>${isRec ? 'Nächste Fälligkeit' : 'Datum'}<input type="date" name="date" value="${esc(e.date)}"></label>
    ${isRec ? `<label>Wiederholung<select name="interval">${Object.entries(INTERVALS).map(([k, v]) => `<option value="${k}" ${e.interval === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}
    <label>Notiz<input name="note" list="notelist" value="${esc(e.note)}" placeholder="z. B. Wocheneinkauf"></label>
    <datalist id="notelist">${notes.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
    <div class="hint" id="sugg"></div>
    <div id="ieblock"><label>Kategorie<select name="cat"></select></label>
    <label>Unterkategorie<select name="sub"></select></label></div>
    <label id="acclabel">Konto / Zahlungsart<select name="acc"></select></label>
    <div id="toblock"><label>Auf Konto<select name="toacc"></select></label></div>
    <div id="tagblock"><label>Tags</label><div class="chips" id="tagchips"></div>
    <div class="subedit"><input name="newtag" placeholder="Neuer Tag …"><button type="button" class="btn sm" id="addtag">Hinzufügen</button></div></div>
    ${isRec ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="paused" ${e.paused ? 'checked' : ''}> Pausiert (nicht mehr fällig melden)</label>` : ''}
    <div class="err" id="eerr"></div>
    <div class="actions">${item ? '<button type="button" class="btn danger left" id="edel">Löschen</button>' : ''}
      <button type="button" class="btn" id="ecancel">Abbrechen</button><button class="btn primary">Speichern</button></div>
  </form>`;
  const f = $('#ef', dlg);
  const accOpts = sel0 => '<option value="">– kein Konto –</option>' + act('accounts').map(a => `<option value="${a.id}" ${a.id === sel0 ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const fillAcc = () => { f.acc.innerHTML = accOpts(e.accountId); f.toacc.innerHTML = accOpts(e.toAccountId); };
  const fillCats = () => {
    const opts = topCats(type === 'income' ? 'income' : 'expense');
    f.cat.innerHTML = '<option value="">– wählen –</option>' + opts.map(c => `<option value="${c.id}" ${c.id === e.categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    fillSubs();
  };
  const fillSubs = () => {
    const subs = f.cat.value ? subCats(f.cat.value) : [];
    f.sub.innerHTML = '<option value="">– keine –</option>' + subs.map(c => `<option value="${c.id}" ${c.id === e.subId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    f.sub.disabled = !subs.length;
  };
  const fillTags = () => {
    $('#tagchips', dlg).innerHTML = act('tags').map(t => `<button type="button" class="tagchip ${sel.has(t.id) ? 'on' : ''}" data-id="${t.id}">#${esc(t.name)}</button>`).join('') || '<span class="muted small">Noch keine Tags.</span>';
  };
  const applyType = () => {
    $$('.seg button', dlg).forEach(b => b.classList.toggle('on', b.dataset.t === type));
    const tr = type === 'transfer';
    $('#ieblock', dlg).hidden = tr; $('#tagblock', dlg).hidden = tr; $('#toblock', dlg).hidden = !tr;
    $('#acclabel', dlg).firstChild.textContent = tr ? 'Von Konto' : 'Konto / Zahlungsart';
  };
  const setType = t => { type = t; e.categoryId = ''; e.subId = ''; fillCats(); applyType(); };
  $$('.seg button', dlg).forEach(b => b.onclick = () => { touched = true; $('#sugg', dlg).textContent = ''; setType(b.dataset.t); });
  fillAcc(); fillCats(); fillTags(); applyType();
  f.cat.onchange = () => { touched = true; e.categoryId = f.cat.value; e.subId = ''; fillSubs(); };
  f.acc.onchange = () => { touched = true; };
  // Vorschlag: bekannte Notiz → Kategorie, Konto, Tags und Betrag der letzten gleichen Buchung
  f.note.oninput = () => {
    if (item || touched) return;
    const hit = idx.get(f.note.value.trim().toLowerCase());
    if (!hit) { $('#sugg', dlg).textContent = ''; return; }
    type = hit.type; e.categoryId = hit.categoryId; e.subId = hit.subId || ''; e.accountId = hit.accountId || '';
    sel.clear(); (hit.tags || []).forEach(x => sel.add(x));
    if (!f.amount.value.trim()) f.amount.value = fmtAmt(hit.amount);
    fillAcc(); fillCats(); fillTags(); applyType();
    $('#sugg', dlg).textContent = `Vorschlag übernommen: ${catName(hit.categoryId)}${hit.subId ? ' › ' + catName(hit.subId) : ''}`;
  };
  $('#tagchips', dlg).onclick = ev => { const b = ev.target.closest('[data-id]'); if (!b) return; sel.has(b.dataset.id) ? sel.delete(b.dataset.id) : sel.add(b.dataset.id); fillTags(); };
  $('#addtag', dlg).onclick = () => {
    const name = f.newtag.value.trim().replace(/^#/, ''); if (!name) return;
    let t = act('tags').find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!t) { t = { id: uid(), name }; upsert('tags', t); }
    sel.add(t.id); f.newtag.value = ''; fillTags();
  };
  f.newtag.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('#addtag', dlg).click(); } };
  $('#ecancel', dlg).onclick = () => dlg.close();
  const es = $('#escan', dlg); if (es) es.onclick = () => { dlg.close(); openReceipt(); };
  const ev2 = $('#eview', dlg); if (ev2) ev2.onclick = () => openReceiptView(item.receiptId);
  if (item) $('#edel', dlg).onclick = async () => {
    if (await confirmDlg(isRec ? 'Diese Vorlage löschen?' : 'Diese Buchung löschen?')) { remove(isRec ? 'recurring' : 'transactions', item.id); dlg.close(); render(); }
  };
  f.onsubmit = ev => {
    ev.preventDefault();
    const err = m => { $('#eerr', dlg).textContent = m; };
    const amount = parseAmount(f.amount.value);
    if (!(amount > 0)) return err('Bitte einen Betrag größer 0 eingeben, z. B. 12,50.');
    if (!f.date.value) return err('Bitte ein Datum wählen.');
    const tr = type === 'transfer';
    if (tr) {
      if (!f.acc.value || !f.toacc.value) return err('Bitte beide Konten wählen.');
      if (f.acc.value === f.toacc.value) return err('Die beiden Konten müssen verschieden sein.');
    } else if (!f.cat.value) return err('Bitte eine Kategorie wählen.');
    const o = { ...(item || {}), id: item?.id || uid(), deleted: false, type, amount, categoryId: tr ? '' : f.cat.value, subId: tr ? '' : (f.sub.value || ''),
      accountId: f.acc.value || '', toAccountId: tr ? f.toacc.value : '', tags: tr ? [] : [...sel], note: f.note.value.trim() };
    if (isRec) {
      o.interval = f.interval.value; o.nextDue = f.date.value; o.day = parseIso(f.date.value).getDate(); o.paused = f.paused.checked; delete o.date;
    } else o.date = f.date.value;
    upsert(isRec ? 'recurring' : 'transactions', o);
    dlg.close(); render();
    if (!isRec) budgetHint(o);
  };
  dlg.showModal();
  if (!item) f.amount.focus();
}

function budgetHint(t) {
  if (t.type !== 'expense') return;
  const top = topOf(t); if (!top) return;
  const [y, m] = t.date.split('-').map(Number);
  const r = budgetRows(y, m - 1).find(x => x.c.id === top); if (!r) return;
  if (r.pct > 1) toast(`Budget „${r.c.name}" überschritten: ${money(r.spent)} von ${money(r.total)}`);
  else if (r.pct > 0.75) toast(`Budget „${r.c.name}": ${Math.round(r.pct * 100)} % verbraucht (${money(r.spent)} von ${money(r.total)})`);
}

// ───────────────────────── Diagramme ─────────────────────────
function arcPath(cx, cy, r, r0, a0, a1) {
  const p = (rad, a) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = p(r, a0), [x1, y1] = p(r, a1), [x2, y2] = p(r0, a1), [x3, y3] = p(r0, a0);
  return `M${x0} ${y0}A${r} ${r} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${r0} ${r0} 0 ${large} 0 ${x3} ${y3}Z`;
}
function pieSvg(slices, total) {
  const cx = 110, cy = 110, r = 100, r0 = 62;
  let a = -Math.PI / 2, paths = '';
  if (slices.length === 1) {
    paths = `<circle cx="${cx}" cy="${cy}" r="${(r + r0) / 2}" fill="none" stroke="${slices[0].color}" stroke-width="${r - r0}"/>`;
  } else {
    for (const s of slices) {
      const a1 = a + (s.value / total) * Math.PI * 2;
      paths += `<path d="${arcPath(cx, cy, r, r0, a, a1)}" fill="${s.color}"><title>${esc(s.name)}: ${money(s.value)}</title></path>`;
      a = a1;
    }
  }
  return `<svg viewBox="0 0 220 220" role="img" aria-label="Ausgaben nach Kategorie">${paths}
    <text x="110" y="104" text-anchor="middle" style="fill:var(--muted);font-size:11px">Ausgaben</text>
    <text x="110" y="124" text-anchor="middle" style="fill:var(--text);font-size:16px;font-weight:700">${esc(money(total))}</text></svg>`;
}
function niceMax(v) {
  if (v <= 0) return 100;
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  for (const k of [1, 2, 4, 8, 10]) if (k * e >= v) return k * e;
  return 10 * e;
}
function barBuckets() {
  const { from, to } = range();
  let unit, start, end, title;
  if (P.mode === '3m') {
    unit = 'month'; start = from; end = to; title = periodLabel();
  } else if (P.mode === 'free') {
    unit = daysBetween(from, to) + 1 <= 62 ? 'day' : 'month'; start = from; end = to;
    title = `${fmtDate(from)} – ${fmtDate(to)}`;
  } else if (P.bars === 'days') {
    unit = 'day'; start = ymd(new Date(P.y, P.m, 1)); end = ymd(new Date(P.y, P.m + 1, 0));
    title = new Date(P.y, P.m, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  } else { unit = 'month'; start = `${P.y}-01-01`; end = `${P.y}-12-31`; title = String(P.y); }
  const items = [];
  if (unit === 'day') {
    for (let d = parseIso(start), e = parseIso(end); d <= e; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      const k = ymd(d); items.push({ key: k, label: String(d.getDate()), full: d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' }), inc: 0, exp: 0 });
    }
  } else {
    let y = +start.slice(0, 4), m = +start.slice(5, 7) - 1; const ey = +end.slice(0, 4), em = +end.slice(5, 7) - 1;
    const multi = y !== ey;
    while (y < ey || (y === ey && m <= em)) {
      items.push({ key: `${y}-${pad(m + 1)}`, label: MONTHS[m] + (multi ? ` ${String(y).slice(2)}` : ''), full: new Date(y, m, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }), inc: 0, exp: 0 });
      if (++m > 11) { m = 0; y++; }
    }
  }
  const map = new Map(items.map(i => [i.key, i]));
  for (const t of act('transactions')) {
    const b = map.get(unit === 'day' ? t.date : t.date.slice(0, 7));
    if (b) { if (t.type === 'income') b.inc += t.amount; else if (t.type === 'expense') b.exp += t.amount; }
  }
  return { unit, items, title };
}
function barSvg(items) {
  const W = 640, H = 250, L = 44, R = 6, T = 10, B = 26;
  const maxC = Math.max(...items.flatMap(i => [i.inc, i.exp]), 0);
  const top = niceMax(maxC / 100) * 100;
  const iw = W - L - R, ih = H - T - B, sw = iw / items.length, bw = Math.max(2, Math.min(18, sw * 0.38));
  const y = v => T + ih - (v / top) * ih;
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = (top / 4) * i;
    g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 5}" y="${y(v) + 4}" text-anchor="end">${shortMoney(v)}</text>`;
  }
  const step = Math.ceil(items.length / 12);
  items.forEach((it, i) => {
    const cx = L + sw * i + sw / 2;
    if (it.inc > 0) g += `<rect class="bi" x="${cx - bw - 0.5}" y="${y(it.inc)}" width="${bw}" height="${ih + T - y(it.inc)}" rx="2"/>`;
    if (it.exp > 0) g += `<rect class="be" x="${cx + 0.5}" y="${y(it.exp)}" width="${bw}" height="${ih + T - y(it.exp)}" rx="2"/>`;
    if (i % step === 0) g += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`;
    g += `<rect class="hit ${i === barSel ? 'sel' : ''}" data-i="${i}" x="${L + sw * i}" y="${T}" width="${sw}" height="${ih}"><title>${esc(it.full)}: Einnahmen ${money(it.inc)}, Ausgaben ${money(it.exp)}</title></rect>`;
  });
  return `<svg class="bar-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Einnahmen und Ausgaben">${g}</svg>`;
}

// ───────────────────────── Ansicht: Übersicht ─────────────────────────
function titleBar(t, right = '') { return `<div class="navtitle"><h2>${esc(t)}</h2><div class="row">${right}</div></div>`; }
function periodBar() {
  const seg = `<div class="seg" id="pmode">${[['month', 'Monat'], ['3m', '3 Monate'], ['year', 'Jahr'], ['free', 'Zeitraum']].map(([k, v]) => `<button data-k="${k}" class="${P.mode === k ? 'on' : ''}">${v}</button>`).join('')}</div>`;
  let nav;
  if (P.mode === 'free') nav = `<div class="free"><input type="date" id="pfrom" value="${P.from}"><span>–</span><input type="date" id="pto" value="${P.to}"></div>`;
  else nav = `<div class="nav"><button class="icon-btn" data-d="-1" aria-label="Zurück">‹</button><b>${periodLabel()}</b><button class="icon-btn" data-d="1" aria-label="Weiter">›</button></div>`;
  return `<div class="period">${seg}${nav}</div>`;
}
function statsOf(from, to) {
  const list = txIn(from, to), inc = sum(list, 'income'), exp = sum(list, 'expense');
  return { list, inc, exp, bal: inc - exp, rate: inc > 0 ? (inc - exp) / inc : null };
}
// Vergleichszeiträume: Monat → Vormonat und Vorjahresmonat, sonst der unmittelbar vorherige Zeitraum
function compareRanges() {
  const r = range();
  if (P.mode === 'month') return [{ label: mName(P.y, P.m - 1), ...mRange(P.y, P.m - 1) }, { label: mName(P.y - 1, P.m), ...mRange(P.y - 1, P.m) }];
  if (P.mode === '3m') return [{ label: 'Vorherige 3 Monate', from: ymd(new Date(P.y, P.m - 5, 1)), to: ymd(new Date(P.y, P.m - 2, 0)) }];
  if (P.mode === 'year') return [{ label: String(P.y - 1), from: `${P.y - 1}-01-01`, to: `${P.y - 1}-12-31` }];
  const n = daysBetween(r.from, r.to) + 1, a = parseIso(r.from);
  const to = new Date(a.getFullYear(), a.getMonth(), a.getDate() - 1), from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - n + 1);
  return [{ label: 'Vorheriger Zeitraum', from: ymd(from), to: ymd(to) }];
}
function deltaAmt(cur, prev, goodUp) {
  const d = cur - prev;
  if (!d) return '<span class="flat">–</span>';
  return `<span class="${(d > 0) === goodUp ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${money(Math.abs(d))}</span>`;
}
function compareHtml(cur, comps) {
  let h = '';
  for (const c of comps) {
    const p = statsOf(c.from, c.to);
    const rate = v => v === null ? '–' : Math.round(v * 100) + ' %';
    let rd = '<span class="flat">–</span>';
    if (cur.rate !== null && p.rate !== null) { const d = Math.round((cur.rate - p.rate) * 100); rd = d ? `<span class="${d > 0 ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)} Pkt.</span>` : rd; }
    h += `<table class="cmp" style="margin-bottom:14px"><tr><th></th><th>Jetzt</th><th>${esc(c.label)}</th><th>Änderung</th></tr>
      <tr><td>Einnahmen</td><td>${money(cur.inc)}</td><td>${money(p.inc)}</td><td>${deltaAmt(cur.inc, p.inc, true)}</td></tr>
      <tr><td>Ausgaben</td><td>${money(cur.exp)}</td><td>${money(p.exp)}</td><td>${deltaAmt(cur.exp, p.exp, false)}</td></tr>
      <tr><td>Saldo</td><td>${money(cur.bal)}</td><td>${money(p.bal)}</td><td>${deltaAmt(cur.bal, p.bal, true)}</td></tr>
      <tr><td>Sparquote</td><td>${rate(cur.rate)}</td><td>${rate(p.rate)}</td><td>${rd}</td></tr></table>`;
  }
  // größte Veränderungen pro Kategorie gegenüber dem ersten Vergleichszeitraum
  const p0 = statsOf(comps[0].from, comps[0].to);
  const byCat = l => { const m = new Map(); for (const t of l) if (t.type === 'expense') { const k = topOf(t); if (k) m.set(k, (m.get(k) || 0) + t.amount); } return m; };
  const a = byCat(cur.list), b = byCat(p0.list), ids = new Set([...a.keys(), ...b.keys()]);
  const ch = [...ids].map(id => ({ id, d: (a.get(id) || 0) - (b.get(id) || 0) })).filter(x => x.d).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 3);
  if (ch.length) h += `<div class="small muted" style="margin-bottom:4px">Größte Veränderungen gegenüber „${esc(comps[0].label)}"</div>` +
    ch.map(x => `<div class="row spread small" style="padding:3px 0"><span><span class="dot" style="background:${catColor(x.id)};display:inline-block;margin-right:6px;width:9px;height:9px"></span>${esc(catName(x.id))}</span><b class="${x.d > 0 ? 'bad' : 'good'}">${x.d > 0 ? '+' : '−'}${money(Math.abs(x.d))}</b></div>`).join('');
  return h;
}
let trendCat = '';
function trendData() {
  const r = range(), end = parseIso(r.to), ey = end.getFullYear(), em = end.getMonth();
  const items = []; for (let i = 11; i >= 0; i--) { const d = new Date(ey, em - i, 1); items.push({ key: mKey(d.getFullYear(), d.getMonth()), label: MONTHS[d.getMonth()], v: 0 }); }
  const map = new Map(items.map(i => [i.key, i]));
  for (const t of act('transactions')) {
    if (t.type !== 'expense') continue;
    if (trendCat && topOf(t) !== trendCat) continue;
    const b = map.get(t.date.slice(0, 7)); if (b) b.v += t.amount;
  }
  return items;
}
function trendSvg(items, color) {
  const W = 320, H = 130, T = 14, B = 20, bw = W / items.length;
  const max = Math.max(...items.map(i => i.v), 1), top = niceMax(max / 100) * 100;
  const avg = items.reduce((s, i) => s + i.v, 0) / items.length;
  let g = '';
  items.forEach((it, i) => {
    const h = (it.v / top) * (H - T - B), x = i * bw + bw * 0.18, w = bw * 0.64, last = i === items.length - 1;
    g += `<rect x="${x}" y="${H - B - h}" width="${w}" height="${Math.max(h, it.v ? 2 : 0)}" rx="3" fill="${color}" opacity="${last ? 1 : 0.45}"><title>${esc(it.label)}: ${money(it.v)}</title></rect>`;
    g += `<text x="${i * bw + bw / 2}" y="${H - 5}" text-anchor="middle">${it.label}</text>`;
  });
  const ay = H - B - (avg / top) * (H - T - B);
  g += `<line x1="0" x2="${W}" y1="${ay}" y2="${ay}" stroke="var(--muted)" stroke-dasharray="3 4" opacity=".6"/><text x="${W}" y="${ay - 3}" text-anchor="end">Ø ${money(Math.round(avg))}</text>`;
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf der letzten 12 Monate">${g}</svg>`;
}
function accountsCard() {
  const accs = act('accounts');
  if (!accs.length || !(accs.some(a => a.opening) || act('transactions').some(t => t.accountId))) return '';
  const total = accs.reduce((s, a) => s + accBalance(a.id), 0);
  return `<div class="card"><div class="row spread"><h2 style="margin:0">Konten</h2><button class="link" data-go="cats">Anfangsbestände</button></div>
    <div class="bignum" style="margin:8px 0 4px">${money(total)} <small>Gesamt</small></div>
    <ul class="list">${accs.map(a => { const b = accBalance(a.id); return `<li class="item" style="cursor:default"><div class="grow t">${esc(a.name)}</div><span class="a ${b < 0 ? 'exp' : ''}">${money(b)}</span></li>`; }).join('')}</ul></div>`;
}
function goalsMiniCard() {
  const gs = act('goals'); if (!gs.length) return '';
  return `<div class="card"><div class="row spread"><h2 style="margin:0">Sparziele</h2><button class="link" data-go="goals">Alle ansehen</button></div>` +
    gs.slice(0, 3).map(g => { const s = goalSaved(g), pct = Math.min(1, s / g.target); return `<div class="minigoal"><div class="row spread small" style="margin-bottom:5px"><b>${esc(g.name)}</b><span>${money(s)} von ${money(g.target)}</span></div><div class="bar"><i class="b" style="width:${pct * 100}%;background:${g.color || 'var(--primary)'}"></i></div></div>`; }).join('') + `</div>`;
}
function renderOverview(el) {
  const { from, to } = range();
  const cur = statsOf(from, to), list = cur.list, inc = cur.inc, exp = cur.exp;
  const due = dueList();
  const slicesMap = new Map();
  for (const t of list) if (t.type === 'expense') { const k = topOf(t) || 'none'; slicesMap.set(k, (slicesMap.get(k) || 0) + t.amount); }
  const slices = [...slicesMap].map(([k, v]) => ({ id: k, name: k === 'none' ? 'Ohne Kategorie' : catName(k), color: k === 'none' ? '#94a3b8' : catColor(k), value: v })).sort((a, b) => b.value - a.value);
  const bb = barBuckets();
  const hasAny = act('transactions').length > 0;
  let h = titleBar('Übersicht', '<button class="btn sm" id="repbtn">Bericht (PDF)</button>');
  if (!localStorage.getItem(LS.cid)) h += `<div class="banner"><span>Deine Daten liegen bisher nur auf diesem Gerät. Verbinde Google Drive, damit PC und Handy zusammenpassen.</span><button class="btn sm" id="setupbtn">Einrichten</button></div>`;
  if (due.length) h += `<div class="banner"><span>${due.length === 1 ? 'Eine wiederkehrende Buchung ist' : due.length + ' wiederkehrende Buchungen sind'} fällig.</span><button class="btn sm" data-go="rec">Ansehen</button></div>`;
  h += periodBar();
  h += `<div class="card hero"><small>Übrig in diesem Zeitraum</small><span class="big ${inc - exp >= 0 ? '' : 'exp'}">${money(inc - exp)}</span>
    <div class="tiles"><div class="tile"><span>Einnahmen</span><b class="inc">${money(inc)}</b></div><div class="tile"><span>Ausgaben</span><b>${money(exp)}</b></div><div class="tile"><span>Sparquote</span><b>${cur.rate === null ? '–' : Math.round(cur.rate * 100) + ' %'}</b></div></div></div>`;
  if (!hasAny) h += `<div class="card"><div class="empty">Noch nichts gebucht. Mit dem Plus-Knopf trägst du die erste Einnahme oder Ausgabe ein.</div></div>`;
  // Budgets (nur Monatsansicht)
  if (P.mode === 'month') {
    const rows = budgetRows(P.y, P.m).sort((a, b) => b.pct - a.pct).slice(0, 5);
    if (rows.length) {
      h += `<div class="card"><div class="row spread" style="margin-bottom:10px"><h2 style="margin:0">Budgets</h2><button class="link" data-go="budgets">Alle ansehen</button></div>`;
      for (const r of rows) h += `<div class="brow"><div class="head"><span>${esc(r.c.name)}</span><span class="am txt-${r.st}">${money(r.spent)} / ${money(r.total)}</span></div><div class="bar"><i class="${r.st}" style="width:${Math.min(100, r.pct * 100)}%"></i></div></div>`;
      h += `</div>`;
    }
  }
  // Torte
  h += `<div class="card"><h2>Ausgaben nach Kategorie</h2>`;
  if (!slices.length) h += `<div class="empty">Keine Ausgaben in diesem Zeitraum.</div>`;
  else {
    h += `<div class="pie-wrap">${pieSvg(slices, exp)}<ul class="list legend">`;
    for (const s of slices) {
      const open = expanded.has(s.id);
      h += `<li><div class="item" data-exp="${s.id}"><span class="dot" style="background:${s.color}"></span><div class="grow"><div class="t">${esc(s.name)}</div></div><span class="muted small">${(s.value / exp * 100).toFixed(1).replace('.', ',')} %</span><span class="a">${money(s.value)}</span></div>`;
      if (open) {
        const subs = new Map();
        for (const t of list) if (t.type === 'expense' && (topOf(t) || 'none') === s.id) subs.set(t.subId || '', (subs.get(t.subId || '') || 0) + t.amount);
        h += [...subs].sort((a, b) => b[1] - a[1]).map(([sid, v]) => `<div class="subrow"><span>${sid ? esc(catName(sid)) : 'ohne Unterkategorie'}</span><span>${money(v)}</span></div>`).join('');
      }
      h += `</li>`;
    }
    h += `</ul></div><div class="muted small" style="margin-top:6px">Auf eine Kategorie tippen zeigt die Unterkategorien.</div>`;
  }
  h += `</div>`;
  // Säulen
  h += `<div class="card"><div class="row spread wrap"><h2 style="margin:0">Einnahmen vs. Ausgaben · ${esc(bb.title)}</h2>${P.mode === 'free' || P.mode === '3m' ? '' : `<div class="seg" id="bmode"><button data-b="days" class="${P.bars === 'days' ? 'on' : ''}">Tage</button><button data-b="months" class="${P.bars === 'months' ? 'on' : ''}">Monate</button></div>`}</div>
    <div style="margin-top:10px" id="barbox">${barSvg(bb.items)}</div><div class="bar-detail muted" id="bardetail">Tippe auf eine Säule für Details.</div>
    <div class="keys"><span><i style="background:var(--green)"></i>Einnahmen</span><span><i style="background:var(--primary)"></i>Ausgaben</span></div></div>`;
  // Vergleich
  if (hasAny) h += `<div class="card"><h2>Vergleich</h2>${compareHtml(cur, compareRanges())}</div>`;
  // Verlauf pro Kategorie
  if (hasAny) {
    const opts = topCats('expense').map(c => `<option value="${c.id}" ${trendCat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    h += `<div class="card"><div class="row spread wrap" style="margin-bottom:8px"><h2 style="margin:0">Verlauf, 12 Monate</h2><select id="trendsel" style="width:auto;max-width:60%"><option value="">Alle Ausgaben</option>${opts}</select></div>${trendSvg(trendData(), trendCat ? catColor(trendCat) : 'var(--primary)')}</div>`;
  }
  h += accountsCard() + goalsMiniCard();
  el.innerHTML = h;
  // Ereignisse
  $$('#pmode button', el).forEach(b => b.onclick = () => {
    P.mode = b.dataset.k; barSel = -1;
    if (P.mode === 'month') P.bars = 'days'; else if (P.mode === 'year') P.bars = 'months';
    render();
  });
  $$('.nav [data-d]', el).forEach(b => b.onclick = () => {
    const d = +b.dataset.d; barSel = -1;
    if (P.mode === 'month' || P.mode === '3m') { const n = new Date(P.y, P.m + d * (P.mode === '3m' ? 3 : 1), 1); P.y = n.getFullYear(); P.m = n.getMonth(); } else P.y += d;
    render();
  });
  const pf = $('#pfrom', el), pt = $('#pto', el);
  if (pf) { pf.onchange = () => { if (pf.value) { P.from = pf.value; render(); } }; pt.onchange = () => { if (pt.value) { P.to = pt.value; render(); } }; }
  $$('#bmode button', el).forEach(b => b.onclick = () => { P.bars = b.dataset.b; barSel = -1; render(); });
  $$('[data-exp]', el).forEach(b => b.onclick = () => { const k = b.dataset.exp; expanded.has(k) ? expanded.delete(k) : expanded.add(k); render(); });
  $$('[data-go]', el).forEach(b => b.onclick = () => go(b.dataset.go));
  const ts = $('#trendsel', el); if (ts) ts.onchange = () => { trendCat = ts.value; render(); };
  $('#repbtn', el).onclick = printReport;
  const sb = $('#setupbtn', el); if (sb) sb.onclick = openSetup;
  const box = $('#barbox', el);
  box.onclick = ev => {
    const r = ev.target.closest('.hit'); if (!r) return;
    barSel = +r.dataset.i; const it = bb.items[barSel];
    box.innerHTML = barSvg(bb.items);
    $('#bardetail', el).innerHTML = `<b>${esc(it.full)}</b>: <span class="inc">Einnahmen ${money(it.inc)}</span> · Ausgaben ${money(it.exp)} · Saldo ${money(it.inc - it.exp)}`;
  };
}

// ───────────────────────── Ansicht: Buchungen ─────────────────────────
function txRow(t) {
  if (t.type === 'transfer') {
    const from = byId('accounts', t.accountId)?.name || '?', to = byId('accounts', t.toAccountId)?.name || '?';
    return `<li class="item" data-id="${t.id}"><span class="dot" style="background:var(--muted)"></span><div class="grow"><div class="t">${esc(t.note || 'Umbuchung')}</div><div class="s">Umbuchung · ${esc(from)} → ${esc(to)}</div></div><span class="a tr">${money(t.amount)}</span></li>`;
  }
  const c = cat(t.categoryId), s = t.subId ? cat(t.subId) : null, a = t.accountId ? byId('accounts', t.accountId) : null;
  const tags = (t.tags || []).map(id => byId('tags', id)).filter(Boolean).map(x => '#' + x.name);
  const title = t.note || (s ? s.name : catName(t.categoryId));
  const sub = [c ? c.name + (s ? ' › ' + s.name : '') : 'Ohne Kategorie', a?.name, t.receiptId ? 'Beleg' : '', ...tags].filter(Boolean).join(' · ');
  return `<li class="item" data-id="${t.id}"><span class="dot" style="background:${catColor(t.categoryId)}"></span><div class="grow"><div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div></div><span class="a ${t.type === 'income' ? 'inc' : 'exp'}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</span></li>`;
}
function filteredTx() {
  const q = F.q.toLowerCase();
  return act('transactions').filter(t => {
    if (F.type && t.type !== F.type) return false;
    if (F.cat && t.categoryId !== F.cat) return false;
    if (F.acc && t.accountId !== F.acc) return false;
    if (F.from && t.date < F.from) return false;
    if (F.to && t.date > F.to) return false;
    if (q) {
      const hay = [t.note, catName(t.categoryId), t.subId ? catName(t.subId) : '', byId('accounts', t.accountId)?.name, ...(t.tags || []).map(id => byId('tags', id)?.name), (t.amount / 100).toFixed(2).replace('.', ',')].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || 0) - (a.updatedAt || 0));
}
function updateTxList() {
  const box = $('#txlist'); if (!box) return;
  const all = filteredTx(), shown = all.slice(0, F.limit);
  const inc = sum(all, 'income'), exp = sum(all, 'expense');
  $('#txsum').innerHTML = `${all.length} Buchung${all.length === 1 ? '' : 'en'} · <span class="inc">+${money(inc)}</span> · <span class="exp">−${money(exp)}</span> · Saldo <b>${money(inc - exp)}</b>`;
  if (!all.length) { box.innerHTML = '<div class="empty">Keine Buchungen gefunden.</div>'; return; }
  let h = '', last = '';
  for (const t of shown) {
    if (t.date !== last) {
      last = t.date;
      const dayTotal = all.filter(x => x.date === t.date).reduce((s, x) => s + (x.type === 'income' ? x.amount : -x.amount), 0);
      h += `${h ? '</ul>' : ''}<div class="dayhead"><span>${parseIso(t.date).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><span>${dayTotal >= 0 ? '+' : '−'}${money(Math.abs(dayTotal))}</span></div><ul class="list">`;
    }
    h += txRow(t);
  }
  h += '</ul>';
  if (all.length > shown.length) h += `<div style="text-align:center;margin-top:10px"><button class="btn" id="more">Mehr anzeigen (${all.length - shown.length})</button></div>`;
  box.innerHTML = h;
  $$('[data-id]', box).forEach(li => li.onclick = () => openEntry('tx', byId('transactions', li.dataset.id)));
  const more = $('#more', box); if (more) more.onclick = () => { F.limit += 200; updateTxList(); };
}
function renderTx(el) {
  const catOpts = ['expense', 'income'].map(tp => `<optgroup label="${tp === 'expense' ? 'Ausgaben' : 'Einnahmen'}">${topCats(tp).map(c => `<option value="${c.id}" ${F.cat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  el.innerHTML = `<div class="card"><div class="filters">
    <input class="full" id="fq" type="search" placeholder="Suchen: Notiz, Kategorie, Tag, Betrag …" value="${esc(F.q)}">
    <select id="ft"><option value="">Alle Arten</option><option value="expense" ${F.type === 'expense' ? 'selected' : ''}>Ausgaben</option><option value="income" ${F.type === 'income' ? 'selected' : ''}>Einnahmen</option><option value="transfer" ${F.type === 'transfer' ? 'selected' : ''}>Umbuchungen</option></select>
    <select id="fc"><option value="">Alle Kategorien</option>${catOpts}</select>
    <select id="fa"><option value="">Alle Konten</option>${act('accounts').map(a => `<option value="${a.id}" ${F.acc === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
    <input id="ff" type="date" value="${F.from}" title="Von"><input id="fto" type="date" value="${F.to}" title="Bis">
  </div><div class="small muted" id="txsum" style="margin-top:10px"></div></div><div class="card" id="txlist"></div>`;
  const bind = (id, key, ev = 'onchange') => { $(id, el)[ev] = e => { F[key] = e.target.value; F.limit = 100; updateTxList(); }; };
  bind('#fq', 'q', 'oninput'); bind('#ft', 'type'); bind('#fc', 'cat'); bind('#fa', 'acc'); bind('#ff', 'from'); bind('#fto', 'to');
  updateTxList();
}

// ───────────────────────── Ansicht: Wiederkehrend ─────────────────────────
const STEP = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12 };
function nextDate(iso, interval, day) {
  const d = parseIso(iso);
  if (interval === 'weekly') return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7));
  if (interval === 'biweekly') return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 14));
  const m0 = d.getMonth() + STEP[interval];
  const last = new Date(d.getFullYear(), m0 + 1, 0).getDate();
  return ymd(new Date(d.getFullYear(), m0, Math.min(day || d.getDate(), last)));
}
function dueList() { return act('recurring').filter(r => !r.paused && r.nextDue <= today()).sort((a, b) => a.nextDue.localeCompare(b.nextDue)); }
function recOverdueCount(r) { let n = 0, d = r.nextDue; while (d <= today() && n < 200) { n++; d = nextDate(d, r.interval, r.day); } return n; }
function bookRec(r, book, ov = {}) {
  if (book) {
    const id = `rec-${r.id}-${r.nextDue}`; // feste ID: verhindert Doppelbuchung bei zwei Geräten
    const tx = { id, deleted: false, type: r.type, amount: ov.amount || r.amount, date: ov.date || r.nextDue, categoryId: r.categoryId, subId: r.subId, accountId: r.accountId, tags: r.tags || [], note: ov.note ?? r.note, recId: r.id };
    upsert('transactions', tx);
  }
  upsert('recurring', { ...r, nextDue: nextDate(r.nextDue, r.interval, r.day) });
  render();
}
function renderRec(el) {
  const due = dueList(), all = act('recurring').sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  let h = `<div class="row" style="justify-content:flex-end;margin-bottom:12px"><button class="btn primary" id="newrec">+ Vorlage</button></div>`;
  h += `<div class="card"><h2>Fällig</h2>`;
  if (!due.length) h += `<div class="empty">Im Moment ist nichts fällig.</div>`;
  for (const r of due) {
    const n = recOverdueCount(r);
    h += `<div class="due" data-due="${r.id}"><div class="row"><span class="dot" style="background:${catColor(r.categoryId)}"></span><div class="grow"><div class="t">${esc(catName(r.categoryId))} · ${r.type === 'income' ? 'Einnahme' : 'Ausgabe'}</div><div class="s">${esc(INTERVALS[r.interval])}${n > 1 ? ` · +${n - 1} weitere fällig` : ''}</div></div></div>
      <div class="due-grid"><label>Betrag (€)<input class="da" inputmode="decimal" value="${(r.amount / 100).toFixed(2).replace('.', ',')}"></label><label>Datum<input class="dd" type="date" value="${r.nextDue}"></label><label class="wide">Notiz<input class="dn" value="${esc(r.note)}"></label></div>
      <div class="due-actions"><button class="btn sm" data-skip="${r.id}">Überspringen</button><button class="btn sm primary" data-book="${r.id}">Freigeben und verbuchen</button></div></div>`;
  }
  h += `</div><div class="card"><h2>Alle Vorlagen</h2>`;
  if (!all.length) h += `<div class="empty">Noch keine Vorlagen. Lege z. B. Miete, Gehalt oder Abos an.</div>`;
  else h += `<ul class="list">${all.map(r => `<li class="item" data-edit="${r.id}"><span class="dot" style="background:${catColor(r.categoryId)}"></span><div class="grow"><div class="t">${esc(r.note || catName(r.categoryId))}${r.paused ? ' (pausiert)' : ''}</div><div class="s">${esc(INTERVALS[r.interval])} · nächste: ${fmtDate(r.nextDue)}</div></div><span class="a ${r.type === 'income' ? 'inc' : 'exp'}">${money(r.amount)}</span></li>`).join('')}</ul>`;
  h += `</div>`;
  el.innerHTML = h;
  $('#newrec', el).onclick = () => openEntry('rec');
  $$('[data-book]', el).forEach(b => b.onclick = () => {
    const box = b.closest('.due'), amount = parseAmount($('.da', box).value);
    if (!(amount > 0)) return toast('Bitte einen gültigen Betrag eingeben.');
    bookRec(byId('recurring', b.dataset.book), true, { amount, date: $('.dd', box).value || undefined, note: $('.dn', box).value.trim() });
  });
  $$('[data-skip]', el).forEach(b => b.onclick = () => bookRec(byId('recurring', b.dataset.skip), false));
  $$('[data-edit]', el).forEach(b => b.onclick = () => openEntry('rec', byId('recurring', b.dataset.edit)));
}

// ───────────────────────── Ansicht: Einstellungen ─────────────────────────
function openCategory(c, type) {
  const isNew = !c;
  const cur = c ? { ...c } : { id: uid(), name: '', type, color: type === 'income' ? '#2E6F5E' : '#B85443', budget: 0, parentId: null };
  const subs = isNew ? [] : subCats(c.id).map(s => ({ ...s }));
  dlg.innerHTML = `<form id="cf" autocomplete="off"><h2>${isNew ? 'Neue ' + (type === 'expense' ? 'Ausgaben' : 'Einnahmen') + '-Kategorie' : 'Kategorie bearbeiten'}</h2>
    <label>Name<input name="name" value="${esc(cur.name)}"></label>
    <label>Farbe</label><div class="chips swatches">${SWATCHES.map(c => `<button type="button" class="sw" data-c="${c}" style="background:${c}" aria-label="Farbe ${c}"></button>`).join('')}<input type="color" name="color" value="${cur.color}" title="Eigene Farbe"></div>
    <div class="row">
    ${cur.type === 'expense' ? `<label class="grow">Monatsbudget (€, leer = keins)<input name="budget" inputmode="decimal" value="${cur.budget ? (cur.budget / 100).toFixed(2).replace('.', ',') : ''}"></label>` : ''}</div>
    <label>Unterkategorien</label><div id="subs"></div>
    <div class="subedit"><input name="newsub" placeholder="Neue Unterkategorie …"><button type="button" class="btn sm" id="addsub">Hinzufügen</button></div>
    <div class="err" id="cerr"></div>
    <div class="actions">${isNew ? '' : '<button type="button" class="btn danger left" id="cdel">Löschen</button>'}<button type="button" class="btn" id="ccancel">Abbrechen</button><button class="btn primary">Speichern</button></div></form>`;
  const f = $('#cf', dlg);
  const drawSubs = () => {
    $('#subs', dlg).innerHTML = subs.filter(s => !s._del).map(s => `<div class="subedit"><input data-sid="${s.id}" value="${esc(s.name)}"><button type="button" class="icon-btn" data-rm="${s.id}" aria-label="Entfernen">✕</button></div>`).join('') || '<span class="muted small">Keine.</span>';
    $$('[data-sid]', dlg).forEach(i => i.oninput = () => { subs.find(s => s.id === i.dataset.sid).name = i.value; });
    $$('[data-rm]', dlg).forEach(b => b.onclick = () => { const s = subs.find(x => x.id === b.dataset.rm); if (s.isNew) subs.splice(subs.indexOf(s), 1); else s._del = true; drawSubs(); });
  };
  const addSub = () => { const n = f.newsub.value.trim(); if (!n) return; subs.push({ id: uid(), name: n, type: cur.type, color: cur.color, budget: 0, parentId: cur.id, isNew: true }); f.newsub.value = ''; drawSubs(); };
  drawSubs();
  $$('.sw', dlg).forEach(b => b.onclick = () => { f.color.value = b.dataset.c; });
  $('#addsub', dlg).onclick = addSub;
  f.newsub.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } };
  $('#ccancel', dlg).onclick = () => dlg.close();
  if (!isNew) $('#cdel', dlg).onclick = async () => {
    if (await confirmDlg(`Kategorie „${c.name}" samt Unterkategorien löschen? Bestehende Buchungen bleiben erhalten.`)) { subCats(c.id).forEach(s => remove('categories', s.id)); remove('categories', c.id); dlg.close(); render(); }
  };
  f.onsubmit = e => {
    e.preventDefault();
    const name = f.name.value.trim(); if (!name) { $('#cerr', dlg).textContent = 'Bitte einen Namen eingeben.'; return; }
    let budget = 0;
    if (f.budget && f.budget.value.trim()) { budget = parseAmount(f.budget.value); if (!(budget >= 0)) { $('#cerr', dlg).textContent = 'Budget ungültig.'; return; } }
    upsert('categories', { ...cur, name, color: f.color.value, budget, deleted: false });
    for (const s of subs) {
      const nm = s.name.trim();
      if (s._del) remove('categories', s.id);
      else if (nm) { const { isNew: _n, _del, ...rest } = s; upsert('categories', { ...rest, name: nm, color: f.color.value, deleted: false }); }
    }
    dlg.close(); render();
  };
  dlg.showModal(); if (isNew) f.name.focus();
}
function listEditor(coll, label, singular) {
  const items = act(coll).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return `<div class="card"><div class="row spread"><h2 style="margin:0">${label}</h2><button class="btn sm" data-add="${coll}">+ ${singular}</button></div>
    <ul class="list" style="margin-top:8px">${items.map(x => `<li class="item" style="cursor:default"><div class="grow t">${coll === 'tags' ? '#' : ''}${esc(x.name)}</div><button class="btn sm" data-ren="${coll}:${x.id}">Umbenennen</button><button class="btn sm danger" data-del="${coll}:${x.id}">Löschen</button></li>`).join('') || '<li class="muted small">Leer.</li>'}</ul></div>`;
}

// ── Tab „Kategorien“: Kategorien, Konten, Tags ──
function renderCats(el) {
  let h = '';
  for (const [tp, label] of [['expense', 'Ausgaben-Kategorien'], ['income', 'Einnahmen-Kategorien']]) {
    h += `<div class="card"><div class="row spread"><h2 style="margin:0">${label}</h2><button class="btn sm" data-newcat="${tp}">+ Kategorie</button></div><ul class="list" style="margin-top:8px">`;
    h += topCats(tp).map(c => { const n = subCats(c.id).length; return `<li class="item" data-cat="${c.id}"><span class="dot" style="background:${c.color}"></span><div class="grow"><div class="t">${esc(c.name)}</div><div class="s">${n} Unterkategorie${n === 1 ? '' : 'n'}${c.budget > 0 ? ' · Budget ' + money(c.budget) : ''}</div></div><span class="muted">›</span></li>`; }).join('') || '<li class="muted small">Keine Kategorien.</li>';
    h += `</ul></div>`;
  }
  h += accountsEditor() + listEditor('tags', 'Tags', 'Tag');
  el.innerHTML = h;
  $$('[data-acc]', el).forEach(li => li.onclick = () => openAccount(byId('accounts', li.dataset.acc)));
  $('#newacc', el).onclick = () => openAccount(null);
  $$('[data-cat]', el).forEach(li => li.onclick = () => openCategory(cat(li.dataset.cat)));
  $$('[data-newcat]', el).forEach(b => b.onclick = () => openCategory(null, b.dataset.newcat));
  $$('[data-add]', el).forEach(b => b.onclick = async () => { const n = await askText('Name'); if (n) { upsert(b.dataset.add, { id: uid(), name: n }); render(); } });
  $$('[data-ren]', el).forEach(b => b.onclick = async () => { const [c, id] = b.dataset.ren.split(':'); const o = byId(c, id); const n = await askText('Neuer Name', o.name); if (n) { upsert(c, { ...o, name: n }); render(); } });
  $$('[data-del]', el).forEach(b => b.onclick = async () => { const [c, id] = b.dataset.del.split(':'); if (await confirmDlg(`„${byId(c, id).name}" löschen? Bestehende Buchungen bleiben erhalten.`)) { remove(c, id); render(); } });
}

// ── Tab „Einstellungen“: Sync, Design, Daten ──
function renderSettings(el) {
  const cid = localStorage.getItem(LS.cid) || '';
  const connected = localStorage.getItem(LS.connected) === '1';
  const theme = getLook().theme;
  const last = localStorage.getItem(LS.lastSync);
  let h = `<div class="card"><h2>Abgleich mit Google Drive</h2>
    <div class="small muted">Die Datei „${FILE_NAME}" liegt im Drive-Ordner „${FOLDER_NAME}". Die App sieht nur diese eigenen Dateien.</div>
    <label>OAuth-Client-ID<input id="cid" placeholder="123456-abc.apps.googleusercontent.com" value="${esc(cid)}"></label>
    <div class="actions" style="justify-content:flex-start"><button class="btn primary" id="wizard">Einrichtungsassistent</button><button class="btn" id="savecid">Client-ID speichern</button>
      <button class="btn primary" id="connect" ${cid ? '' : 'disabled'}>${connected ? 'Jetzt abgleichen' : 'Mit Google verbinden'}</button>
      ${connected ? '<button class="btn danger" id="disconnect">Trennen</button>' : ''}</div>
    <div class="small muted" style="margin-top:8px">${last ? 'Letzter Abgleich: ' + new Date(+last).toLocaleString('de-DE') : 'Noch nicht abgeglichen.'}</div>
    <div class="small err" id="syncmsg">${esc(lastError)}</div></div>`;
  h += lookCardHtml(theme);
  h += `<div class="card"><h2>Export, Sicherung und Import</h2>
    <div class="small muted">CSV öffnest du in Excel. Die JSON-Sicherung enthält alles. Beim Laden werden die Daten mit den vorhandenen zusammengeführt, nichts wird überschrieben. Auch Dateien aus der früheren Haushaltsbuch-Version (Gemini) lassen sich laden.</div>
    <div class="actions" style="justify-content:flex-start"><button class="btn" id="csv">CSV exportieren</button><button class="btn" id="jsonout">JSON sichern</button>
      <label class="btn" style="margin:0;color:var(--text);font-size:1rem">JSON laden<input type="file" id="jsonin" accept=".json,application/json" hidden></label></div></div>`;
  h += `<div class="card"><h2>Testdaten und Aufräumen</h2>
    <div class="actions" style="justify-content:flex-start"><button class="btn" id="sample">Beispielbuchungen hinzufügen</button><button class="btn danger" id="wipe">Alle Buchungen löschen</button></div></div>`;
  el.innerHTML = h;
  $('#wizard', el).onclick = openSetup;
  $('#savecid', el).onclick = () => {
    const v = $('#cid', el).value.trim();
    if (v && !/\.apps\.googleusercontent\.com$/.test(v)) { toast('Die Client-ID sollte auf .apps.googleusercontent.com enden.'); return; }
    if (v) localStorage.setItem(LS.cid, v); else { localStorage.removeItem(LS.cid); localStorage.removeItem(LS.connected); }
    token = null; toast('Gespeichert.'); setStatus(); render();
  };
  $('#connect', el).onclick = () => { const v = $('#cid', el).value.trim(); if (v !== cid) $('#savecid', el).click(); sync(true); };
  const dc = $('#disconnect', el);
  if (dc) dc.onclick = () => { localStorage.removeItem(LS.connected); token = null; setStatus(); render(); toast('Getrennt. Lokale Daten bleiben erhalten.'); };
  $('#theme', el).onchange = e => { saveLook({ theme: e.target.value }); applyTheme(); };
  bindLook(el);
  $('#csv', el).onclick = exportCsv;
  $('#jsonout', el).onclick = () => { download(`Finanzen-Sicherung-${today()}.json`, payload(), 'application/json'); toast('Sicherung gespeichert.'); };
  $('#jsonin', el).onchange = e => { const f = e.target.files[0]; if (f) importJson(f); e.target.value = ''; };
  $('#sample', el).onclick = () => { addSampleData(); toast('Beispielbuchungen hinzugefügt.'); render(); };
  $('#wipe', el).onclick = async () => {
    if (await confirmDlg('Wirklich ALLE Buchungen und Vorlagen löschen? Das gilt nach dem Abgleich auch für deine anderen Geräte und die Drive-Datei.', 'Alles löschen')) {
      for (const c of ['transactions', 'recurring']) act(c).forEach(x => { x.deleted = true; x.updatedAt = now(); });
      touch(); render(); toast('Alle Buchungen gelöscht.');
    }
  };
}

function addSampleData() {
  const d = new Date();
  const mk = (mo, day, type, amt, c, s, note, acc) => ({ id: uid(), type, amount: Math.round(amt * 100), date: ymd(new Date(d.getFullYear(), d.getMonth() - mo, day)), categoryId: c, subId: s || '', accountId: acc || '', tags: [], note, deleted: false, updatedAt: now() });
  [
    mk(0, 1, 'income', 2850, 'c-gehalt', '', 'Monatsgehalt', 'a-ueb'), mk(0, 2, 'expense', 820, 'c-wohnen', 's-wohnen-0', 'Miete', 'a-ueb'),
    mk(0, 4, 'expense', 112.45, 'c-lebensmittel', 's-lebensmittel-0', 'Wocheneinkauf', 'a-ec'), mk(0, 6, 'expense', 68.5, 'c-mobilitaet', 's-mobilitaet-0', 'Tanken', 'a-kredit'),
    mk(0, 8, 'expense', 42, 'c-restaurant', '', 'Abendessen Italiener', 'a-bar'), mk(0, 10, 'expense', 89.9, 'c-versicherung', '', 'Kfz und Haftpflicht', 'a-ueb'),
    mk(0, 12, 'expense', 35, 'c-freizeit', 's-freizeit-2', 'Kino', 'a-ec'),
    mk(1, 1, 'income', 2850, 'c-gehalt', '', 'Monatsgehalt', 'a-ueb'), mk(1, 2, 'expense', 820, 'c-wohnen', 's-wohnen-0', 'Miete', 'a-ueb'),
    mk(1, 10, 'expense', 340.2, 'c-lebensmittel', '', 'Einkäufe', 'a-ec'), mk(1, 15, 'expense', 120, 'c-freizeit', '', 'Konzertkarten', 'a-kredit')
  ].forEach(t => db.transactions.push(t));
  touch();
}

// ── Import: eigenes Format und das alte Gemini-Format (Kategorien nach Name) ──
function convertLegacy(p) {
  const out = { categories: [], accounts: [], tags: [], transactions: [], recurring: [] };
  const lookup = (coll, pred) => db[coll].concat(out[coll]).find(x => !x.deleted && pred(x));
  const catId = (type, name) => {
    let c = lookup('categories', x => !x.parentId && x.type === type && x.name.toLowerCase() === name.toLowerCase());
    if (!c) {
      const col = (p.categories?.[type] || []).find(x => x && x.name === name)?.color || '#8C8168';
      c = { id: uid(), name, type, color: col, budget: 0, parentId: null, updatedAt: now() }; out.categories.push(c);
    }
    return c.id;
  };
  const named = (coll, name) => {
    let x = lookup(coll, y => y.name.toLowerCase() === name.toLowerCase());
    if (!x) { x = { id: uid(), name, updatedAt: now() }; out[coll].push(x); }
    return x.id;
  };
  const conv = (t, rec) => {
    const type = t.type === 'income' ? 'income' : 'expense';
    const cats = Array.isArray(t.categories) && t.categories.length ? t.categories : [t.category || 'Sonstiges'];
    const amount = Math.round(Number(t.amount) * 100);
    if (!(amount > 0)) return null;
    const o = { id: String(t.id || uid()), deleted: false, type, amount, categoryId: catId(type, String(cats[0])), subId: '', accountId: t.payment ? named('accounts', String(t.payment)) : '',
      tags: cats.slice(1).map(c => named('tags', String(c))), note: t.note || '', updatedAt: now() };
    if (rec) {
      const due = t.nextDate || today(); o.nextDue = due; o.day = parseIso(due).getDate(); o.interval = INTERVALS[t.interval] ? t.interval : 'monthly'; o.paused = false;
    } else { if (!t.date) return null; o.date = t.date; }
    return o;
  };
  for (const t of p.transactions || []) { const o = conv(t, false); if (o) out.transactions.push(o); }
  for (const t of p.recurring || []) { const o = conv(t, true); if (o) out.recurring.push(o); }
  return out;
}
async function importJson(file) {
  let p;
  try { p = JSON.parse(await file.text()); } catch { return toast('Das ist keine gültige JSON-Datei.'); }
  let incoming, legacy = false;
  if (Array.isArray(p.categories) && Array.isArray(p.transactions)) { incoming = p; for (const c of COLLS) incoming[c] = Array.isArray(incoming[c]) ? incoming[c] : []; }
  else if (Array.isArray(p.transactions)) { incoming = convertLegacy(p); legacy = true; }
  else return toast('Unbekanntes Dateiformat.');
  const before = act('transactions').length;
  db = mergeDb(db, incoming).db; touch(); render();
  toast(`${legacy ? 'Altes Format erkannt. ' : ''}${act('transactions').length - before} neue Buchungen übernommen.`);
}
function exportCsv() {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Datum', 'Art', 'Betrag', 'Kategorie', 'Unterkategorie', 'Konto', 'Tags', 'Notiz'].map(q).join(';')];
  for (const t of act('transactions').sort((a, b) => a.date.localeCompare(b.date))) {
    const tr = t.type === 'transfer';
    rows.push([fmtDate(t.date), tr ? 'Umbuchung' : t.type === 'income' ? 'Einnahme' : 'Ausgabe', ((t.type === 'income' ? 1 : tr ? 0 : -1) * t.amount / 100).toFixed(2).replace('.', ','), tr ? '' : catName(t.categoryId), t.subId ? catName(t.subId) : '', tr ? `${byId('accounts', t.accountId)?.name || ''} → ${byId('accounts', t.toAccountId)?.name || ''}` : byId('accounts', t.accountId)?.name || '', (t.tags || []).map(id => byId('tags', id)?.name).filter(Boolean).join(', '), t.note].map(q).join(';'));
  }
  download(`finanzen-${today()}.csv`, '\ufeff' + rows.join('\r\n'), 'text/csv;charset=utf-8');
}

// ───────────────────────── Ansicht: Budgets ─────────────────────────
const B = { y: nowD.getFullYear(), m: nowD.getMonth(), edit: false };
function saveBudgetEdits(el) {
  let n = 0;
  for (const inp of $$('[data-bcat]', el)) {
    const c = cat(inp.dataset.bcat), v = inp.value.trim();
    const amt = v ? parseAmount(v) : 0;
    if (!(amt >= 0)) { toast(`„${c.name}": Betrag ungültig.`); return false; }
    if (amt !== (c.budget || 0)) { upsert('categories', { ...c, budget: amt }); n++; }
  }
  if (n) toast(n === 1 ? 'Ein Budget gespeichert.' : `${n} Budgets gespeichert.`);
  return true;
}
function renderBudgets(el) {
  const n = new Date(), curKey = mKey(n.getFullYear(), n.getMonth()), key = mKey(B.y, B.m);
  const isCur = key === curKey, canCarry = key <= curKey;
  const nextKey = mKey(B.y, B.m + 1), nextLong = mLong(B.y, B.m + 1);
  let h = titleBar('Budgets', `<button class="link" id="bedit">${B.edit ? 'Fertig' : 'Bearbeiten'}</button>`);
  h += `<div class="period"><div class="nav"><button class="icon-btn" data-d="-1" aria-label="Zurück">‹</button><b>${esc(mName(B.y, B.m))}</b><button class="icon-btn" data-d="1" aria-label="Weiter">›</button></div></div>`;
  if (B.edit) {
    h += `<div class="card"><div class="small muted" style="margin-bottom:6px">Monatsbudget je Ausgaben-Kategorie in Euro. Leer lassen heißt: kein Budget. Die Limits gelten für jeden Monat.</div>` +
      topCats('expense').map(c => `<div class="bedit"><span><span class="dot" style="background:${c.color};display:inline-block;margin-right:8px"></span>${esc(c.name)}</span><input data-bcat="${c.id}" inputmode="decimal" placeholder="kein Budget" value="${c.budget ? fmtAmt(c.budget) : ''}"></div>`).join('') +
      `<div class="actions"><button class="btn primary" id="bsave">Speichern</button></div></div>`;
    el.innerHTML = h;
    bindBudgetNav(el);
    const done = () => { if (saveBudgetEdits(el)) { B.edit = false; render(); } };
    $('#bedit', el).onclick = done; $('#bsave', el).onclick = done;
    return;
  }
  const rows = budgetRows(B.y, B.m);
  if (!rows.length) {
    h += `<div class="card"><div class="empty">Für diesen Monat gibt es noch keine Budgets. Lege für deine Ausgaben-Kategorien ein Monatslimit fest, dann siehst du hier, wie viel davon schon verbraucht ist.</div><div class="actions" style="justify-content:flex-start"><button class="btn primary" id="bstart">Budgets festlegen</button></div></div>`;
    el.innerHTML = h; bindBudgetNav(el);
    $('#bedit', el).onclick = $('#bstart', el).onclick = () => { B.edit = true; render(); };
    return;
  }
  const tot = rows.reduce((s, r) => s + r.total, 0), spent = rows.reduce((s, r) => s + r.spent, 0), pct = tot ? spent / tot : 0, st = statusOf(pct);
  let fc = '';
  if (isCur) {
    const dim = new Date(B.y, B.m + 1, 0).getDate(), proj = spent / Math.max(1, n.getDate()) * dim;
    fc = ` · Prognose Monatsende: <b style="color:var(--text)">${money(Math.round(proj))}</b>`;
  }
  h += `<div class="card"><div class="cap small muted">Gesamt in ${esc(mName(B.y, B.m))}</div>
    <div class="bignum" style="margin:4px 0 10px">${money(spent)} <small>von ${money(tot)}</small></div>
    <div class="bar" style="height:11px"><i class="${st}" style="width:${Math.min(100, pct * 100)}%"></i></div>
    <div class="small muted" style="margin-top:8px">${pct > 1 ? `<b class="txt-v">${money(spent - tot)} über dem Gesamtbudget</b>` : `Noch ${money(tot - spent)} übrig`}${fc}</div></div>`;
  h += `<div class="card">`;
  let carryable = 0;
  for (const r of rows) {
    const done = act('carry').find(c => c.id === `carry-${r.c.id}-${nextKey}`);
    let act1 = '';
    if (done) act1 = `<span class="txt-g">✓ ${money(done.amount)} nach ${esc(nextLong)} übertragen</span> <button class="link" data-undo="${done.id}">Rückgängig</button>`;
    else if (canCarry && r.rest > 0) { carryable++; act1 = `<button class="link" data-carry="${r.c.id}">Rest in den ${esc(nextLong)} übertragen</button>`; }
    h += `<div class="brow"><div class="head"><span><span class="dot" style="background:${r.c.color};display:inline-block;margin-right:8px"></span>${esc(r.c.name)}</span><span class="am txt-${r.st}">${money(r.spent)} / ${money(r.total)}</span></div>
      <div class="bar"><i class="${r.st}" style="width:${Math.min(100, r.pct * 100)}%"></i></div>
      <div class="foot"><span class="txt-${r.st}"><b>${Math.round(r.pct * 100)} %</b></span><span>·</span><span>${r.rest >= 0 ? 'Rest ' + money(r.rest) : money(-r.rest) + ' über Budget'}</span>${r.carry ? `<span>·</span><span>inkl. ${money(r.carry)} Übertrag</span>` : ''}</div>
      ${act1 ? `<div class="foot">${act1}</div>` : ''}</div>`;
  }
  h += `<div class="legend-dots"><span style="--c:var(--green)">bis 75 %</span><span style="--c:var(--yellow)">bis 90 %</span><span style="--c:var(--red)">bis 100 %</span><span style="--c:var(--violet)">über 100 %</span></div></div>`;
  if (carryable) h += `<div class="card" style="text-align:center"><button class="btn primary" id="carryall">Alle Reste in den ${esc(nextLong)} übertragen (${carryable})</button><div class="small muted" style="margin-top:8px">Der übertragene Betrag erhöht das Budget des Folgemonats. Du kannst jede Übernahme wieder rückgängig machen.</div></div>`;
  el.innerHTML = h;
  bindBudgetNav(el);
  $('#bedit', el).onclick = () => { B.edit = true; render(); };
  const doCarry = r => upsert('carry', { id: `carry-${r.c.id}-${nextKey}`, categoryId: r.c.id, month: nextKey, from: key, amount: r.rest, deleted: false });
  $$('[data-carry]', el).forEach(b => b.onclick = () => { doCarry(rows.find(r => r.c.id === b.dataset.carry)); toast(`Rest in den ${nextLong} übertragen.`); render(); });
  $$('[data-undo]', el).forEach(b => b.onclick = () => { remove('carry', b.dataset.undo); toast('Übernahme rückgängig gemacht.'); render(); });
  const ca = $('#carryall', el);
  if (ca) ca.onclick = () => {
    let k = 0;
    for (const r of rows) if (r.rest > 0 && !act('carry').some(c => c.id === `carry-${r.c.id}-${nextKey}`)) { doCarry(r); k++; }
    toast(`${k} Rest${k === 1 ? '' : 'e'} in den ${nextLong} übertragen.`); render();
  };
}
function bindBudgetNav(el) {
  $$('.nav [data-d]', el).forEach(b => b.onclick = () => {
    if (B.edit && !saveBudgetEdits(el)) return;
    const d = new Date(B.y, B.m + (+b.dataset.d), 1); B.y = d.getFullYear(); B.m = d.getMonth(); render();
  });
}

// ───────────────────────── Ansicht: Sparziele ─────────────────────────
function goalChart(g) {
  const W = 320, H = 124, L = 4, R = 6, T = 14, Bt = 20;
  const t0 = g.startDate || today(), dep = goalDeposits(g);
  const lastD = dep.length ? dep[dep.length - 1].date : t0;
  const tEnd = [g.date || '', today(), lastD, t0].reduce((a, b) => a > b ? a : b);
  const span = Math.max(1, daysBetween(t0, tEnd));
  const x = d => L + (W - L - R) * Math.max(0, Math.min(span, daysBetween(t0, d))) / span;
  const ymax = Math.max(g.target, goalSaved(g), 1) * 1.08;
  const y = v => T + (H - T - Bt) * (1 - Math.max(0, v) / ymax);
  const col = g.color || '#007AFF';
  const pts = [[t0, g.start || 0]]; let run = g.start || 0;
  for (const d of dep) { run += d.amount; pts.push([d.date, run]); }
  if (today() > pts[pts.length - 1][0]) pts.push([today(), run]);
  const line = pts.map(([d, v], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts[pts.length - 1][0]).toFixed(1)} ${y(0)} L${x(t0)} ${y(0)}Z`;
  let s = `<line x1="${L}" x2="${W - R}" y1="${y(g.target)}" y2="${y(g.target)}" stroke="var(--muted)" stroke-dasharray="2 4" opacity=".6"/><text x="${L}" y="${y(g.target) - 4}">Ziel ${money(g.target)}</text>`;
  s += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)"/>`;
  if (g.date) s += `<path d="M${x(t0)} ${y(g.start || 0)} L${x(g.date)} ${y(g.target)}" stroke="var(--muted)" stroke-width="1.6" stroke-dasharray="5 4" fill="none" opacity=".8"/>`;
  s += `<path d="${area}" fill="${col}" opacity=".12"/><path d="${line}" stroke="${col}" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  const [ld, lv] = pts[pts.length - 1];
  s += `<circle cx="${x(ld)}" cy="${y(lv)}" r="4.5" fill="${col}" stroke="var(--card)" stroke-width="2"/>`;
  s += `<text x="${L}" y="${H - 5}">${esc(fmtDate(t0).slice(0, 6))}</text><text x="${W - R}" y="${H - 5}" text-anchor="end">${esc(fmtDate(g.date || tEnd).slice(0, 6))}${(g.date || tEnd).slice(0, 4).slice(2)}</text>`;
  return `<svg class="goal-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf ${esc(g.name)}">${s}</svg>
    <div class="legend-dots" style="margin-top:2px"><span style="--c:${col}">Ist</span>${g.date ? '<span style="--c:var(--muted)">Soll</span>' : ''}</div>`;
}
function goalCard(g) {
  const saved = goalSaved(g), pct = Math.max(0, Math.min(1, saved / g.target)), st = goalStatus(g), col = g.color || '#007AFF';
  let need = '';
  if (saved >= g.target) need = 'Ziel erreicht. Glückwunsch!';
  else if (g.date && today() <= g.date) { const months = Math.max(1, Math.ceil(daysBetween(today(), g.date) / 30.44)); need = `Monatlich nötig: <b>${money(Math.ceil((g.target - saved) / months))}</b>`; }
  const deps = goalDeposits(g).slice(-4).reverse();
  return `<div class="card"><div class="goal">
    <svg class="ring" viewBox="0 0 42 42"><circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--fill)" stroke-width="4.5"/>
      <circle cx="21" cy="21" r="15.9155" fill="none" stroke="${col}" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${(pct * 100).toFixed(2)} ${(100 - pct * 100).toFixed(2)}" transform="rotate(-90 21 21)"/>
      <text x="21" y="23.6" text-anchor="middle" font-size="7.4">${Math.round(pct * 100)} %</text></svg>
    <div><h2 style="margin:0">${esc(g.name)}</h2><div class="small muted" style="margin:2px 0 6px">${money(saved)} von ${money(g.target)}${g.date ? ' · bis ' + fmtDate(g.date) : ''}</div>
      <span class="pill ${st.c}">${st.t}</span><div class="small muted" style="margin-top:6px">${need}</div></div></div>
    ${goalChart(g)}
    <div class="goal-actions"><button class="btn sm primary" data-dep="${g.id}:1">Einzahlen</button><button class="btn sm" data-dep="${g.id}:-1">Entnehmen</button><button class="btn sm" data-gedit="${g.id}">Bearbeiten</button></div>
    ${deps.length ? `<ul class="list" style="margin-top:10px">${deps.map(d => `<li class="item" data-editdep="${d.id}"><div class="grow"><div class="t">${d.amount >= 0 ? 'Einzahlung' : 'Entnahme'}${d.note ? ' · ' + esc(d.note) : ''}</div><div class="s">${fmtDate(d.date)}</div></div><span class="a ${d.amount >= 0 ? 'inc' : ''}">${d.amount >= 0 ? '+' : '−'}${money(Math.abs(d.amount))}</span></li>`).join('')}</ul>` : ''}</div>`;
}
function renderGoals(el) {
  const gs = act('goals');
  let h = titleBar('Sparziele', '<button class="link" id="gnew">+ Neu</button>');
  if (!gs.length) h += `<div class="card"><div class="empty">Noch kein Sparziel. Lege zum Beispiel „Urlaub" oder „Notgroschen" an, setze einen Betrag und optional einen Termin. Die App zeigt dir den Fortschritt und ob du im Plan liegst.</div><div class="actions" style="justify-content:flex-start"><button class="btn primary" id="gnew2">Erstes Sparziel anlegen</button></div></div>`;
  h += gs.map(goalCard).join('');
  el.innerHTML = h;
  $('#gnew', el).onclick = () => openGoal(null);
  const g2 = $('#gnew2', el); if (g2) g2.onclick = () => openGoal(null);
  $$('[data-gedit]', el).forEach(b => b.onclick = () => openGoal(byId('goals', b.dataset.gedit)));
  $$('[data-dep]', el).forEach(b => b.onclick = () => { const [id, s] = b.dataset.dep.split(':'); openDeposit(byId('goals', id), +s, null); });
  $$('[data-editdep]', el).forEach(b => b.onclick = () => { const d = byId('deposits', b.dataset.editdep); openDeposit(byId('goals', d.goalId), d.amount >= 0 ? 1 : -1, d); });
}
function openGoal(g) {
  const isNew = !g;
  const cur = g ? { ...g } : { id: uid(), name: '', target: 0, date: '', start: 0, startDate: today(), color: '#007AFF' };
  dlg.innerHTML = `<form id="gf" autocomplete="off"><h2>${isNew ? 'Neues Sparziel' : 'Sparziel bearbeiten'}</h2>
    <label>Name<input name="name" value="${esc(cur.name)}" placeholder="z. B. Urlaub Portugal"></label>
    <label>Zielbetrag (€)<input name="target" inputmode="decimal" value="${cur.target ? fmtAmt(cur.target) : ''}" placeholder="3000,00"></label>
    <label>Zieldatum (optional)<input type="date" name="date" value="${esc(cur.date || '')}"></label>
    <label>Bereits gespart (€)<input name="start" inputmode="decimal" value="${cur.start ? fmtAmt(cur.start) : ''}" placeholder="0,00"></label>
    <label>Startdatum<input type="date" name="startDate" value="${esc(cur.startDate || today())}"></label>
    <label>Farbe</label><div class="chips swatches">${SWATCHES.map(c => `<button type="button" class="sw" data-c="${c}" style="background:${c}" aria-label="Farbe ${c}"></button>`).join('')}<input type="color" name="color" value="${cur.color}"></div>
    <div class="err" id="gerr"></div>
    <div class="actions">${isNew ? '' : '<button type="button" class="btn danger left" id="gdel">Löschen</button>'}<button type="button" class="btn" id="gcancel">Abbrechen</button><button class="btn primary">Speichern</button></div></form>`;
  const f = $('#gf', dlg);
  $$('.sw', dlg).forEach(b => b.onclick = () => { f.color.value = b.dataset.c; });
  $('#gcancel', dlg).onclick = () => dlg.close();
  if (!isNew) $('#gdel', dlg).onclick = async () => {
    if (await confirmDlg(`Sparziel „${g.name}" mit allen Einzahlungen löschen?`)) { goalDeposits(g).forEach(d => remove('deposits', d.id)); remove('goals', g.id); dlg.close(); render(); }
  };
  f.onsubmit = e => {
    e.preventDefault();
    const err = m => { $('#gerr', dlg).textContent = m; };
    const name = f.name.value.trim(), target = parseAmount(f.target.value), start = f.start.value.trim() ? parseAmount(f.start.value) : 0;
    if (!name) return err('Bitte einen Namen eingeben.');
    if (!(target > 0)) return err('Bitte einen Zielbetrag größer 0 eingeben.');
    if (!(start >= 0)) return err('„Bereits gespart" ist ungültig.');
    if (f.date.value && f.date.value <= f.startDate.value) return err('Das Zieldatum muss nach dem Startdatum liegen.');
    upsert('goals', { ...cur, name, target, start, date: f.date.value || '', startDate: f.startDate.value || today(), color: f.color.value, deleted: false });
    dlg.close(); render();
  };
  dlg.showModal(); if (isNew) f.name.focus();
}
function openDeposit(g, sign0, dep) {
  let sign = sign0;
  dlg.innerHTML = `<form id="df" autocomplete="off"><h2>${esc(g.name)}</h2>
    <div class="seg exp-inc" style="margin-top:8px"><button type="button" data-s="1">Einzahlen</button><button type="button" data-s="-1">Entnehmen</button></div>
    <label>Betrag (€)<input name="amount" inputmode="decimal" placeholder="0,00" value="${dep ? fmtAmt(Math.abs(dep.amount)) : ''}"></label>
    <label>Datum<input type="date" name="date" value="${esc(dep?.date || today())}"></label>
    <label>Notiz<input name="note" value="${esc(dep?.note || '')}" placeholder="optional"></label>
    <label id="dacc">Konto (optional)<select name="acc"><option value="">– keins –</option>${act('accounts').map(a => `<option value="${a.id}" ${dep?.accountId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
    <div class="small muted" style="margin-top:6px">Mit Konto wird der Betrag vom Kontostand abgezogen bzw. zurückgebucht. Auf Einnahmen und Ausgaben hat das keinen Einfluss.</div>
    <div class="err" id="derr"></div>
    <div class="actions">${dep ? '<button type="button" class="btn danger left" id="ddel">Löschen</button>' : ''}<button type="button" class="btn" id="dcancel">Abbrechen</button><button class="btn primary">Speichern</button></div></form>`;
  const f = $('#df', dlg);
  const paint = () => $$('.seg button', dlg).forEach(b => b.classList.toggle('on', +b.dataset.s === sign));
  $$('.seg button', dlg).forEach(b => b.onclick = () => { sign = +b.dataset.s; paint(); }); paint();
  $('#dcancel', dlg).onclick = () => dlg.close();
  if (dep) $('#ddel', dlg).onclick = async () => { if (await confirmDlg('Diesen Eintrag löschen?')) { remove('deposits', dep.id); dlg.close(); render(); } };
  f.onsubmit = e => {
    e.preventDefault();
    const err = m => { $('#derr', dlg).textContent = m; };
    const amount = parseAmount(f.amount.value);
    if (!(amount > 0)) return err('Bitte einen Betrag größer 0 eingeben.');
    if (!f.date.value) return err('Bitte ein Datum wählen.');
    const others = goalSaved(g) - (dep ? dep.amount : 0);
    if (sign < 0 && amount > others) return err(`So viel ist nicht gespart (aktuell ${money(Math.max(0, others))}).`);
    upsert('deposits', { ...(dep || {}), id: dep?.id || uid(), goalId: g.id, amount: sign * amount, date: f.date.value, note: f.note.value.trim(), accountId: f.acc.value || '', deleted: false });
    dlg.close(); render();
    if (sign > 0 && goalSaved(g) >= g.target && others < g.target) toast(`Ziel „${g.name}" erreicht!`);
  };
  dlg.showModal(); f.amount.focus();
}

// ───────────────────────── Ansicht: Mehr (Handy) ─────────────────────────
function renderMore(el) {
  const n = dueList().length;
  const item = (v, label, sub, svg, extra = '') => `<li class="item" data-go="${v}"><span class="mi"><svg class="ic" viewBox="0 0 24 24">${svg}</svg></span><div class="grow"><div class="t">${label}</div><div class="s">${sub}</div></div>${extra}<span class="muted">›</span></li>`;
  el.innerHTML = titleBar('Mehr') + `<div class="card menu"><ul class="list">
    ${item('rec', 'Regelmäßig', 'Wiederkehrende Buchungen prüfen und verbuchen', '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>', n ? `<span class="pill v" style="background:var(--red)">${n}</span>` : '')}
    ${item('cats', 'Kategorien und Konten', 'Kategorien, Konten mit Anfangsbestand, Tags', '<path d="M3 12V4h8l10 10-8 8zM7.5 8.5h.01"/>')}
    ${item('settings', 'Einstellungen', 'Google Drive, Darstellung, Export, Sicherung', '<path d="M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6"/>')}
    <li class="item" id="mrep"><span class="mi" style="background:var(--green)"><svg class="ic" viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/></svg></span><div class="grow"><div class="t">Bericht (PDF)</div><div class="s">Monats- oder Jahresbericht zum Speichern und Drucken</div></div><span class="muted">›</span></li>
  </ul></div>`;
  $$('[data-go]', el).forEach(b => b.onclick = () => go(b.dataset.go));
  $('#mrep', el).onclick = printReport;
}

// ───────────────────────── Konten bearbeiten ─────────────────────────
function accountsEditor() {
  const items = act('accounts').sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return `<div class="card"><div class="row spread"><h2 style="margin:0">Konten und Zahlungsarten</h2><button class="btn sm" id="newacc">+ Konto</button></div>
    <div class="small muted" style="margin:6px 0 2px">Mit einem Anfangsbestand zeigt die App den aktuellen Kontostand. Umbuchungen zwischen Konten legst du beim Buchen an.</div>
    <ul class="list" style="margin-top:6px">${items.map(a => `<li class="item" data-acc="${a.id}"><div class="grow"><div class="t">${esc(a.name)}</div><div class="s">Anfangsbestand ${money(a.opening || 0)}</div></div><span class="a">${money(accBalance(a.id))}</span></li>`).join('') || '<li class="muted small">Keine Konten.</li>'}</ul></div>`;
}
function openAccount(a) {
  const isNew = !a, cur = a ? { ...a } : { id: uid(), name: '', opening: 0 };
  dlg2.innerHTML = `<form id="af" autocomplete="off"><h2>${isNew ? 'Neues Konto' : 'Konto bearbeiten'}</h2>
    <label>Name<input name="name" value="${esc(cur.name)}" placeholder="z. B. Girokonto"></label>
    <label>Anfangsbestand (€)<input name="opening" inputmode="decimal" value="${cur.opening ? fmtAmt(cur.opening) : ''}" placeholder="0,00"></label>
    <div class="small muted" style="margin-top:6px">Der Kontostand zu dem Zeitpunkt, ab dem du buchst. Alle Buchungen werden darauf gerechnet.</div>
    <div class="err" id="aerr"></div>
    <div class="actions">${isNew ? '' : '<button type="button" class="btn danger left" id="adel">Löschen</button>'}<button type="button" class="btn" id="acancel">Abbrechen</button><button class="btn primary">Speichern</button></div></form>`;
  const f = $('#af', dlg2);
  $('#acancel', dlg2).onclick = () => dlg2.close();
  if (!isNew) $('#adel', dlg2).onclick = () => { dlg2.close(); setTimeout(() => confirmDlg(`„${a.name}" löschen? Bestehende Buchungen bleiben erhalten.`).then(ok => { if (ok) { remove('accounts', a.id); render(); } }), 60); };
  f.onsubmit = e => {
    e.preventDefault();
    const name = f.name.value.trim(), opening = f.opening.value.trim() ? parseAmount(f.opening.value) : 0;
    if (!name) return void ($('#aerr', dlg2).textContent = 'Bitte einen Namen eingeben.');
    if (!Number.isFinite(opening)) return void ($('#aerr', dlg2).textContent = 'Anfangsbestand ungültig.');
    upsert('accounts', { ...cur, name, opening, deleted: false });
    dlg2.close(); render();
  };
  dlg2.onclose = null; dlg2.showModal(); f.name.focus();
}

// ───────────────────────── Einrichtungsassistent (Google Drive) ─────────────────────────
function openSetup() {
  const origin = location.origin.startsWith('http') ? location.origin : 'https://DEINNAME.github.io';
  const a = (u, t) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`;
  const copy = t => `<div class="copybox"><span class="grow">${esc(t)}</span><button type="button" class="btn sm" data-copy="${esc(t)}">Kopieren</button></div>`;
  const steps = [
    { t: 'Google-Projekt anlegen', h: `<p>Du richtest einmalig einen kostenlosen Zugang bei Google ein. Danach darf nur deine App auf ihren eigenen Ordner in deinem Drive zugreifen.</p>
      <ol><li>Öffne ${a('https://console.cloud.google.com/projectcreate', 'console.cloud.google.com')} und melde dich mit deinem Google-Konto an.</li><li>Name: <b>Haushaltsbuch</b>, dann auf <b>Erstellen</b> klicken.</li></ol>` },
    { t: 'Drive-Schnittstelle aktivieren', h: `<ol><li>Öffne ${a('https://console.cloud.google.com/apis/library/drive.googleapis.com', 'Google Drive API')}.</li><li>Stelle oben sicher, dass dein Projekt „Haushaltsbuch" gewählt ist.</li><li>Klicke auf <b>Aktivieren</b>.</li></ol>` },
    { t: 'Zustimmungsbildschirm', h: `<ol><li>Öffne ${a('https://console.cloud.google.com/auth/overview', 'Google Auth Platform')} und klicke auf <b>Los geht's</b>.</li><li>App-Name <b>Haushaltsbuch</b>, als Support-E-Mail deine Adresse.</li><li>Zielgruppe: <b>Extern</b>.</li><li>Unter <b>Zielgruppe → Testnutzer</b> trägst du deine eigene Google-Adresse ein.</li></ol>
      <p class="small muted">Die App bleibt im Testmodus. Das ist für dich allein völlig in Ordnung. Google fragt dort etwa alle 7 Tage nach der Anmeldung.</p>` },
    { t: 'Client-ID erstellen', h: `<ol><li>Öffne ${a('https://console.cloud.google.com/auth/clients/create', 'Clients erstellen')}.</li><li>Anwendungstyp: <b>Webanwendung</b>.</li><li>Bei <b>Autorisierte JavaScript-Quellen</b> trägst du genau diese Adresse ein (ohne Pfad und ohne Schrägstrich am Ende):</li></ol>${copy(origin)}
      ${location.origin.startsWith('http') ? '' : '<p class="err">Du hast die App gerade als Datei geöffnet. Die richtige Adresse siehst du erst, wenn sie auf GitHub Pages läuft.</p>'}
      <ol start="4"><li>Auf <b>Erstellen</b> klicken und die <b>Client-ID</b> kopieren. Sie endet auf <i>.apps.googleusercontent.com</i>.</li></ol>` },
    { t: 'Verbinden', h: `<label>Client-ID einfügen<input id="wcid" value="${esc(localStorage.getItem(LS.cid) || '')}" placeholder="123456-abc.apps.googleusercontent.com"></label>
      <div class="err" id="werr"></div><div class="small muted" style="margin-top:8px">Beim Verbinden öffnet sich ein Google-Fenster. Wähle dein Konto und erlaube den Zugriff auf Dateien, die diese App erstellt. Eventuell erscheint der Hinweis „Google hat diese App nicht überprüft". Das ist bei eigenen Test-Apps normal: Erweitert → Weiter.</div>` }
  ];
  let i = 0;
  const draw = () => {
    const s = steps[i], last = i === steps.length - 1;
    dlg.innerHTML = `<div><h2>Schritt ${i + 1} von ${steps.length}: ${s.t}</h2><div class="steps">${steps.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div><div id="wbody" class="small">${s.h}</div>
      <div class="actions"><button type="button" class="btn" id="wclose">Schließen</button>${i ? '<button type="button" class="btn" id="wback">Zurück</button>' : ''}<button type="button" class="btn primary" id="wnext">${last ? 'Speichern und verbinden' : 'Weiter'}</button></div></div>`;
    $('#wclose', dlg).onclick = () => dlg.close();
    const back = $('#wback', dlg); if (back) back.onclick = () => { i--; draw(); };
    $$('[data-copy]', dlg).forEach(b => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy).then(() => { b.textContent = 'Kopiert'; }, () => { toast('Bitte von Hand kopieren.'); }); });
    $('#wnext', dlg).onclick = () => {
      if (!last) { i++; return draw(); }
      const v = $('#wcid', dlg).value.trim();
      if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(v)) { $('#werr', dlg).textContent = 'Das sieht nicht nach einer Client-ID aus. Sie endet auf .apps.googleusercontent.com.'; return; }
      localStorage.setItem(LS.cid, v); token = null; dlg.close(); setStatus(); render(); sync(true);
    };
  };
  draw(); dlg.showModal();
}

// ───────────────────────── Bericht (Drucken / Als PDF speichern) ─────────────────────────
function printReport() {
  const { from, to } = range(), cur = statsOf(from, to), label = P.mode === 'free' ? `${fmtDate(from)} – ${fmtDate(to)}` : periodLabel();
  const group = type => { const m = new Map(); for (const t of cur.list) if (t.type === type) { const k = topOf(t) || 'none'; m.set(k, (m.get(k) || 0) + t.amount); } return [...m].map(([id, v]) => ({ id, name: id === 'none' ? 'Ohne Kategorie' : catName(id), color: id === 'none' ? '#94a3b8' : catColor(id), value: v })).sort((a, b) => b.value - a.value); };
  const ex = group('expense'), inn = group('income');
  const brow = P.mode === 'month' ? new Map(budgetRows(P.y, P.m).map(r => [r.c.id, r])) : null;
  const pctTxt = (v, t) => t ? (v / t * 100).toFixed(1).replace('.', ',') + ' %' : '–';
  const comps = compareRanges(), pr = statsOf(comps[0].from, comps[0].to);
  const big = cur.list.filter(t => t.type === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 10);
  const gs = act('goals'), accs = act('accounts').filter(a => a.opening || act('transactions').some(t => t.accountId === a.id));
  let h = `<h1>Haushaltsbuch · ${esc(label)}</h1><div class="sub">Erstellt am ${fmtDate(today())}</div>
    <div class="kpis"><div><b>${money(cur.inc)}</b><span>Einnahmen</span></div><div><b>${money(cur.exp)}</b><span>Ausgaben</span></div><div><b>${money(cur.bal)}</b><span>Saldo</span></div><div><b>${cur.rate === null ? '–' : Math.round(cur.rate * 100) + ' %'}</b><span>Sparquote</span></div></div>
    <h2>Ausgaben nach Kategorie</h2>
    <div class="two pb"><div style="max-width:210px">${ex.length ? pieSvg(ex, cur.exp) : ''}</div><div></div></div>
    <table><tr><th>Kategorie</th><th class="r">Betrag</th><th class="r">Anteil</th>${brow ? '<th class="r">Budget</th><th class="r">Verbraucht</th>' : ''}</tr>
    ${ex.map(s => { const r = brow?.get(s.id); return `<tr><td><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${s.color};margin-right:6px"></span>${esc(s.name)}</td><td class="r">${money(s.value)}</td><td class="r">${pctTxt(s.value, cur.exp)}</td>${brow ? `<td class="r">${r ? money(r.total) : '–'}</td><td class="r">${r ? Math.round(r.pct * 100) + ' %' : '–'}</td>` : ''}</tr>`; }).join('') || '<tr><td colspan="5">Keine Ausgaben.</td></tr>'}</table>
    <h2>Einnahmen nach Kategorie</h2><table><tr><th>Kategorie</th><th class="r">Betrag</th><th class="r">Anteil</th></tr>
    ${inn.map(s => `<tr><td>${esc(s.name)}</td><td class="r">${money(s.value)}</td><td class="r">${pctTxt(s.value, cur.inc)}</td></tr>`).join('') || '<tr><td colspan="3">Keine Einnahmen.</td></tr>'}</table>
    <h2>Vergleich mit ${esc(comps[0].label)}</h2><table class="pb"><tr><th></th><th class="r">Jetzt</th><th class="r">Vergleich</th><th class="r">Differenz</th></tr>
    ${[['Einnahmen', cur.inc, pr.inc], ['Ausgaben', cur.exp, pr.exp], ['Saldo', cur.bal, pr.bal]].map(([n, a, b]) => `<tr><td>${n}</td><td class="r">${money(a)}</td><td class="r">${money(b)}</td><td class="r">${a - b >= 0 ? '+' : '−'}${money(Math.abs(a - b))}</td></tr>`).join('')}</table>
    <h2>Größte Ausgaben</h2><table class="pb"><tr><th>Datum</th><th>Beschreibung</th><th>Kategorie</th><th class="r">Betrag</th></tr>
    ${big.map(t => `<tr><td>${fmtDate(t.date)}</td><td>${esc(t.note || '–')}</td><td>${esc(catName(t.categoryId))}</td><td class="r">${money(t.amount)}</td></tr>`).join('') || '<tr><td colspan="4">Keine Ausgaben.</td></tr>'}</table>`;
  if (gs.length) h += `<h2>Sparziele</h2><table class="pb"><tr><th>Ziel</th><th class="r">Gespart</th><th class="r">Ziel</th><th class="r">Fortschritt</th><th>Stand</th></tr>${gs.map(g => `<tr><td>${esc(g.name)}</td><td class="r">${money(goalSaved(g))}</td><td class="r">${money(g.target)}</td><td class="r">${Math.round(goalSaved(g) / g.target * 100)} %</td><td>${goalStatus(g).t}</td></tr>`).join('')}</table>`;
  if (accs.length) h += `<h2>Kontostände (heute)</h2><table class="pb"><tr><th>Konto</th><th class="r">Stand</th></tr>${accs.map(a => `<tr><td>${esc(a.name)}</td><td class="r">${money(accBalance(a.id))}</td></tr>`).join('')}</table>`;
  $('#printArea').innerHTML = h;
  toast('Im Druckfenster „Als PDF speichern" wählen.');
  setTimeout(() => window.print(), 250);
}

// ───────────────────────── Rendern & Navigation ─────────────────────────
const VIEWS = { overview: renderOverview, tx: renderTx, budgets: renderBudgets, goals: renderGoals, rec: renderRec, cats: renderCats, settings: renderSettings, more: renderMore };
const TITLES = { tx: 'Buchungen', rec: 'Regelmäßig', cats: 'Kategorien und Konten', settings: 'Einstellungen' };
function render() {
  const el = $('#main');
  VIEWS[view](el);
  if (TITLES[view]) el.insertAdjacentHTML('afterbegin', titleBar(TITLES[view]));
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === view || (b.dataset.view === 'more' && ['rec', 'cats', 'settings'].includes(view))));
  const n = dueList().length;
  for (const id of ['recBadge', 'moreBadge']) { const badge = $('#' + id); badge.hidden = !n; badge.textContent = n; }
}
function go(v) { view = v; render(); window.scrollTo(0, 0); }
$$('#nav button').forEach(b => b.onclick = () => go(b.dataset.view));
$('#fab').onclick = () => openEntry('tx');
function applyTheme() {
  const t = getLook().theme;
  if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  applyLook();
}
$('#themeBtn').onclick = () => {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark' || (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
  saveLook({ theme: dark ? 'light' : 'dark' }); applyTheme(); if (view === 'settings') render();
};

// ───────────────────────── Google Drive Sync ─────────────────────────
let token = null, tokenExp = 0, tokenClient = null, syncing = false, pendingSync = false, syncTimer = null, status = 'off', lastError = '';
const gisReady = () => !!(window.google && google.accounts && google.accounts.oauth2);

function getToken(interactive) {
  return new Promise((resolve, reject) => {
    if (token && Date.now() < tokenExp - 60000) return resolve(token);
    if (!gisReady()) return reject(Object.assign(new Error('Google-Anmeldung nicht erreichbar (offline?).'), { soft: true }));
    const cid = localStorage.getItem(LS.cid);
    if (!cid) return reject(new Error('Keine Client-ID hinterlegt.'));
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: cid, scope: 'https://www.googleapis.com/auth/drive.file',
      callback: r => {
        if (r.error) return reject(Object.assign(new Error(r.error_description || r.error), { needLogin: true }));
        token = r.access_token; tokenExp = Date.now() + (r.expires_in || 3600) * 1000;
        localStorage.setItem(LS.connected, '1'); resolve(token);
      },
      error_callback: er => reject(Object.assign(new Error(er.type === 'popup_closed' ? 'Anmeldung abgebrochen.' : 'Anmeldefenster konnte nicht geöffnet werden.'), { needLogin: true }))
    });
    tokenClient.requestAccessToken({ prompt: '' });
  });
}
async function gfetch(url, opts = {}) {
  const t = await getToken(false);
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + t } });
  if (r.status === 401) { token = null; }
  if (!r.ok) { const txt = await r.text().catch(() => ''); throw Object.assign(new Error(`Drive-Fehler ${r.status}: ${txt.slice(0, 160)}`), { status: r.status }); }
  return r;
}
async function findFile() {
  const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
  const r = await gfetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive`);
  return (await r.json()).files?.[0]?.id || null;
}
const payload = () => JSON.stringify({ app: 'finanzen', version: 1, savedAt: new Date().toISOString(), ...db });
async function getFolder() {
  const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = (await (await gfetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`)).json()).files?.[0];
  if (found) return found.id;
  const r = await gfetch('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }) });
  return (await r.json()).id;
}
async function createFile() {
  const b = 'fin' + uid();
  let parents; try { parents = [await getFolder()]; } catch (e) { parents = undefined; } // Ordner ist nur Ordnung, kein Muss
  const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: FILE_NAME, mimeType: 'application/json', parents })}\r\n--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${payload()}\r\n--${b}--`;
  const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
  return (await r.json()).id;
}
async function uploadFile(id) {
  await gfetch(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: payload() });
}
async function downloadFile(id) {
  const r = await gfetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`);
  const d = await r.json(); for (const c of COLLS) d[c] = Array.isArray(d[c]) ? d[c] : []; return d;
}

async function sync(interactive = false) {
  if (!localStorage.getItem(LS.cid)) { if (interactive) toast('Bitte zuerst die Client-ID eintragen.'); return setStatus(); }
  if (!interactive && localStorage.getItem(LS.connected) !== '1') return setStatus();
  if (!navigator.onLine) return setStatus('offline');
  if (syncing) { pendingSync = true; return; }
  syncing = true; lastError = ''; setStatus('syncing');
  try {
    await getToken(interactive);
    let fid = localStorage.getItem(LS.fileId) || await findFile();
    let remote = null;
    if (fid) {
      try { remote = await downloadFile(fid); }
      catch (e) { if (e.status === 404) { localStorage.removeItem(LS.fileId); fid = await findFile(); remote = fid ? await downloadFile(fid) : null; } else throw e; }
    }
    const myRev = rev;
    if (remote) {
      const m = mergeDb(db, remote);
      db = m.db; saveLocal();
      if (m.localChanged) { applyTheme(); render(); }
      if (m.remoteChanged || !localStorage.getItem(LS.lastSync)) await uploadFile(fid);
    } else {
      fid = await createFile();
    }
    localStorage.setItem(LS.fileId, fid);
    if (rev === myRev) localStorage.removeItem(LS.dirty);
    localStorage.setItem(LS.lastSync, String(now()));
    lastBeat = now();
    syncing = false; setStatus('ok');
    uploadPendingPhotos();
  } catch (e) {
    syncing = false;
    if (e.needLogin) setStatus('need', e.message);
    else if (e.soft) setStatus('offline', e.message);
    else if (!navigator.onLine || e instanceof TypeError) setStatus('offline');
    else setStatus('err', e.message);
  }
  if (view === 'settings') render();
  if (pendingSync) { pendingSync = false; syncSoon(); }
}
let lastBeat = 0;
function syncSoon(ms = 1500) { clearTimeout(syncTimer); syncTimer = setTimeout(() => sync(false), ms); }
function setStatus(s, msg) {
  if (s) status = s;
  if (msg !== undefined) lastError = msg;
  const connected = localStorage.getItem(LS.connected) === '1', hasCid = !!localStorage.getItem(LS.cid), dirty = !!localStorage.getItem(LS.dirty);
  let txt, cls = '';
  if (!hasCid) { txt = 'Nur auf diesem Gerät'; }
  else if (!connected && status !== 'syncing') { txt = 'Nicht verbunden'; cls = 'warn'; }
  else if (status === 'syncing') txt = 'Gleiche ab …';
  else if (status === 'idle') { txt = dirty ? 'Änderungen warten' : 'Mit Drive verbunden'; if (dirty) cls = 'warn'; }
  else if (status === 'need') { txt = 'Bitte anmelden'; cls = 'warn'; }
  else if (status === 'err') { txt = 'Abgleich fehlgeschlagen'; cls = 'err'; }
  else if (status === 'offline') { txt = dirty ? 'Offline, Änderungen warten' : 'Offline'; cls = 'warn'; }
  else if (dirty) { txt = 'Wird gesendet …'; cls = 'warn'; }
  else { txt = 'Alles abgeglichen'; cls = 'ok'; }
  const chip = $('#syncChip'); chip.innerHTML = `<span class="sd"></span>${esc(txt)}`; chip.className = 'chip ' + cls; chip.title = lastError || '';
}
$('#syncChip').onclick = () => {
  if (!localStorage.getItem(LS.cid)) return go('settings');
  if (status === 'err' && lastError) toast(lastError);
  sync(true);
};
window.gisLoaded = () => sync(false);
window.addEventListener('online', () => sync(false));
window.addEventListener('offline', () => setStatus('offline'));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (now() - lastBeat > 30000) sync(false); render(); } });

// ───────────────────────── Glaseffekt und Hintergrund (nur auf diesem Gerät gespeichert) ─────────────────────────
const BG_PRESETS = {
  plain: ['Einfarbig', null, null],
  neutral: ['Neutral',
    'radial-gradient(800px 520px at 85% -5%, rgba(255,255,255,.95), transparent 65%), radial-gradient(700px 500px at 0% 70%, rgba(255,255,255,.55), transparent 70%), linear-gradient(160deg,#eceef3,#dce0e8)',
    'radial-gradient(800px 520px at 85% -5%, rgba(140,150,170,.26), transparent 65%), radial-gradient(700px 500px at 0% 70%, rgba(110,120,140,.16), transparent 70%), linear-gradient(160deg,#0c0d10,#181a1f)'],
  nebel: ['Nebel', 'linear-gradient(160deg,#e3ecf7,#c9d8ec 55%,#dbe2ee)', 'linear-gradient(160deg,#0b1424,#16263d 55%,#0f1a2c)'],
  salbei: ['Salbei', 'linear-gradient(160deg,#e4ede6,#cbdccf 55%,#e0e8de)', 'linear-gradient(160deg,#0b1812,#17291f 55%,#0e1b14)'],
  sand: ['Sand', 'linear-gradient(160deg,#f1e9de,#e3d7c7 55%,#eee5d8)', 'linear-gradient(160deg,#1a1511,#2a221b 55%,#1c1712)'],
  graphit: ['Graphit', 'linear-gradient(160deg,#dcdee3,#c4c7ce 55%,#d6d8dd)', 'linear-gradient(160deg,#040405,#17181b 55%,#0a0a0c)'],
  aurora: ['Aurora', 'radial-gradient(500px 420px at 85% 8%, rgba(90,200,250,.55), transparent 70%), radial-gradient(520px 460px at 5% 60%, rgba(255,149,0,.3), transparent 70%), linear-gradient(155deg,#cfe0ff,#e3d6ff 55%,#ffd8e6)',
    'radial-gradient(500px 420px at 85% 8%, rgba(60,140,230,.5), transparent 70%), radial-gradient(520px 460px at 5% 60%, rgba(190,90,60,.3), transparent 70%), linear-gradient(155deg,#0b2a66,#3d1f80 55%,#7a2459)']
};
// Leitfarbe je Hintergrund (hell, dunkel) für den Beleg-Knopf
const BG_TONES = { neutral: ['#aab3c6', '#4b5568'], nebel: ['#9bbbe0', '#2f4f7a'], salbei: ['#9fc2a9', '#2f5a42'], sand: ['#d2bc9c', '#6a5740'], graphit: ['#9a9fab', '#4a4e57'], aurora: ['#a495e6', '#5a3a9a'] };
const LOOK_DEFAULT ={ glass: true, a: 40, blur: 24, bg: 'neutral', color: '#7f9cc7' };
function getLook() {
  let legacy = {}; try { legacy = JSON.parse(localStorage.getItem(LS.look) || '{}'); } catch { /* ignorieren */ }
  const { id, updatedAt, deleted, ...rest } = act('prefs').find(x => x.id === 'look') || {};
  return { ...LOOK_DEFAULT, theme: localStorage.getItem(LS.theme) || 'system', image: localStorage.getItem(LS.bgimg) || '', ...legacy, ...rest };
}
// Das Aussehen liegt als Eintrag "prefs/look" in den Daten und wird deshalb mit Google Drive auf alle Geräte abgeglichen.
function saveLook(patch) { upsert('prefs', { ...getLook(), ...patch, id: 'look', deleted: false }); }
const isDark = () => { const t = getLook().theme; return t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches); };
function bgFill(L, dark) {
  if (L.bg === 'color') return dark
    ? `linear-gradient(160deg, color-mix(in srgb, ${L.color} 30%, #000), color-mix(in srgb, ${L.color} 14%, #000))`
    : `linear-gradient(160deg, color-mix(in srgb, ${L.color} 28%, #fff), color-mix(in srgb, ${L.color} 52%, #fff))`;
  if (L.bg === 'image') {
    const img = L.image;
    if (img) return `linear-gradient(${dark ? 'rgba(0,0,0,.4),rgba(0,0,0,.4)' : 'rgba(255,255,255,.2),rgba(255,255,255,.2)'}), url("${img}")`;
    return null;
  }
  const p = BG_PRESETS[L.bg]; return p ? (dark ? p[2] : p[1]) : null;
}
function applyLook(preview) {
  const L = preview || getLook(), r = document.documentElement, fill = bgFill(L, isDark());
  r.dataset.glass = L.glass ? 'on' : 'off';
  r.style.setProperty('--ga', (0.95 - L.a * 0.0065).toFixed(3));
  r.style.setProperty('--blur', L.blur + 'px');
  const dk = isDark(), tone = L.bg === 'color' ? L.color : (BG_TONES[L.bg] || [])[dk ? 1 : 0];
  if (tone) r.style.setProperty('--bgtone', tone); else r.style.removeProperty('--bgtone');
  if (fill) { r.style.setProperty('--bgfill', fill); r.dataset.bg = 'on'; } else { r.style.removeProperty('--bgfill'); r.dataset.bg = 'off'; }
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyLook);
function lookCardHtml(theme) {
  const L = getLook(), dark = isDark();
  const opts = Object.entries(BG_PRESETS).map(([k, p]) => {
    const st = p[1] ? `background:${dark ? p[2] : p[1]}` : 'background:var(--bg)';
    return `<button type="button" class="bgopt ${L.bg === k ? 'on' : ''}" data-bg="${k}"><i style="${st}"></i>${p[0]}</button>`;
  }).join('');
  const hasImg = !!L.image;
  return `<div class="card"><h2>Darstellung</h2>
    <label>Design<select id="theme">${[['system', 'Wie Gerät'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([k, v]) => `<option value="${k}" ${theme === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label>Glaseffekt</label>
    <div class="seg" id="glassseg"><button type="button" data-g="1" class="${L.glass ? 'on' : ''}">An</button><button type="button" data-g="0" class="${L.glass ? '' : 'on'}">Aus</button></div>
    <div id="glassopts" ${L.glass ? '' : 'hidden'}>
      <label>Durchsichtigkeit<div class="rng"><input type="range" id="lk-a" min="0" max="80" value="${L.a}"><output id="lk-ao">${L.a} %</output></div></label>
      <label>Unschärfe<div class="rng"><input type="range" id="lk-b" min="0" max="40" value="${L.blur}"><output id="lk-bo">${L.blur} px</output></div></label>
    </div>
    <label>Hintergrund</label>
    <div class="bgopts">${opts}
      <button type="button" class="bgopt ${L.bg === 'color' ? 'on' : ''}" data-bg="color"><i style="background:linear-gradient(160deg,${esc(L.color)},color-mix(in srgb, ${esc(L.color)} 40%, ${dark ? '#000' : '#fff'}))"></i>Eigene Farbe</button>
      <button type="button" class="bgopt ${L.bg === 'image' ? 'on' : ''}" data-bg="image"><i style="${hasImg ? `background-image:url('${L.image}')` : 'background:var(--soft)'}"></i>Eigenes Bild</button>
    </div>
    <div id="bgextra" style="margin-top:10px">
      ${L.bg === 'color' ? `<label style="margin:0">Farbe wählen<input type="color" id="lk-c" value="${esc(L.color)}"></label>` : ''}
      ${L.bg === 'image' ? `<div class="actions" style="justify-content:flex-start;margin-top:0"><label class="btn" style="margin:0;font-size:1rem">Bild auswählen<input type="file" id="lk-img" accept="image/*" hidden></label>${hasImg ? '<button type="button" class="btn danger" id="lk-imgdel">Bild entfernen</button>' : ''}</div>` : ''}
    </div>
    <div class="small muted" style="margin-top:10px">Diese Einstellungen gelten nur für dieses Gerät. Bei „Aus" sind alle Flächen undurchsichtig. Dein Bild wird verkleinert und bleibt auf dem Gerät.</div></div>`;
}
function bindLook(el) {
  const upd = patch => { saveLook(patch); applyLook(); };
  $$('#glassseg button', el).forEach(b => b.onclick = () => { upd({ glass: b.dataset.g === '1' }); render(); });
  // Beim Ziehen nur die Vorschau ändern, gespeichert (und abgeglichen) wird erst beim Loslassen.
  const a = $('#lk-a', el); if (a) { a.oninput = () => { $('#lk-ao', el).textContent = a.value + ' %'; applyLook({ ...getLook(), a: +a.value }); }; a.onchange = () => upd({ a: +a.value }); }
  const bl = $('#lk-b', el); if (bl) { bl.oninput = () => { $('#lk-bo', el).textContent = bl.value + ' px'; applyLook({ ...getLook(), blur: +bl.value }); }; bl.onchange = () => upd({ blur: +bl.value }); }
  $$('.bgopt', el).forEach(b => b.onclick = () => {
    upd({ bg: b.dataset.bg });
    if (b.dataset.bg === 'image' && !getLook().image) toast('Wähle unten ein Bild aus.');
    render();
  });
  const c = $('#lk-c', el); if (c) { c.oninput = () => applyLook({ ...getLook(), color: c.value }); c.onchange = () => upd({ color: c.value }); }
  const fi = $('#lk-img', el);
  if (fi) fi.onchange = () => {
    const file = fi.files[0]; if (!file) return;
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, 1200 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
      try { upd({ bg: 'image', image: cv.toDataURL('image/jpeg', 0.72) }); render(); }
      catch { toast('Das Bild ist zu groß für den Gerätespeicher. Nimm ein kleineres.'); }
    };
    img.onerror = () => toast('Das Bild konnte nicht gelesen werden.');
    img.src = url;
  };
  const fd = $('#lk-imgdel', el); if (fd) fd.onclick = () => { localStorage.removeItem(LS.bgimg); upd({ bg: 'neutral', image: '' }); render(); };
}

// ───────────────────────── Belege: Foto, Texterkennung, Aufteilung ─────────────────────────
// Das Foto bleibt im Gerätespeicher (IndexedDB) und wird, wenn Google Drive verbunden ist, zusätzlich in den Drive-Ordner gelegt.
const photoDB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('hb-photos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('p');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const run = async (mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => { const t = d.transaction('p', mode), rq = fn(t.objectStore('p')); t.oncomplete = () => res(rq && rq.result); t.onerror = t.onabort = () => rej(t.error); });
  };
  return { get: id => run('readonly', s => s.get(id)), put: (id, b) => run('readwrite', s => s.put(b, id)), del: id => run('readwrite', s => s.delete(id)) };
})();

// ── Texterkennung (Tesseract läuft komplett im Browser, die Dateien liegen im Ordner vendor/tesseract) ──
let ocrWorker = null, ocrProgress = null;
const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Datei fehlt: ' + src)); document.head.appendChild(s); });
async function getOcr() {
  if (ocrWorker) return ocrWorker;
  if (!window.Tesseract) await loadScript('vendor/tesseract/tesseract.min.js');
  const dir = new URL('vendor/tesseract/', location.href).href;
  const w = await Tesseract.createWorker('deu', 1, {
    workerPath: dir + 'worker.min.js', corePath: dir, langPath: dir, gzip: false, workerBlobURL: false,
    logger: m => ocrProgress && ocrProgress(m)
  });
  await w.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '4' });
  return (ocrWorker = w);
}

// Foto drehen, zuschneiden, verkleinern; optional Schwarz-Weiß nach lokalem Schwellwert (hilft bei Thermopapier und Schatten).
function buildCanvas(img, rot, crop, enhance, maxSide) {
  const sw = rot % 180 ? img.naturalHeight : img.naturalWidth, sh = rot % 180 ? img.naturalWidth : img.naturalHeight;
  const sc = Math.min(1, maxSide / Math.max(sw, sh));
  const full = document.createElement('canvas'); full.width = Math.round(sw * sc); full.height = Math.round(sh * sc);
  const x = full.getContext('2d'); x.translate(full.width / 2, full.height / 2); x.rotate(rot * Math.PI / 180);
  const dw = (rot % 180 ? full.height : full.width), dh = (rot % 180 ? full.width : full.height);
  x.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  const cx = Math.round(full.width * crop.l), cy = Math.round(full.height * crop.t);
  const cw = Math.max(20, Math.round(full.width * (1 - crop.l - crop.r))), ch = Math.max(20, Math.round(full.height * (1 - crop.t - crop.b)));
  const out = document.createElement('canvas'); out.width = cw; out.height = ch;
  out.getContext('2d').drawImage(full, cx, cy, cw, ch, 0, 0, cw, ch);
  if (enhance) enhanceCanvas(out);
  return out;
}
function enhanceCanvas(cv) {
  const w = cv.width, h = cv.height, ctx = cv.getContext('2d'), im = ctx.getImageData(0, 0, w, h), d = im.data;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  const W = w + 1, I = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row; } }
  const r = Math.max(10, Math.round(Math.min(w, h) / 20));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const mean = (I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
      const v = g[y * w + x] < mean * 0.9 ? 0 : 255, k = (y * w + x) * 4;
      d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
}
const canvasBlob = (cv, q = 0.8) => new Promise(res => cv.toBlob(res, 'image/jpeg', q));

// ── Auswertung des erkannten Textes ──
// [Suchmuster, Anzeigename, Art, nur im Kopf des Bons suchen (mehrdeutige Namen)]
const BRANDS = [
  [/\brewe\b/i, 'REWE', 'food'], [/edeka/i, 'Edeka', 'food'], [/\baldi\b/i, 'Aldi', 'food'], [/\blidl\b/i, 'Lidl', 'food'], [/kaufland/i, 'Kaufland', 'food'],
  [/\bpenny\b/i, 'Penny', 'food'], [/\bnetto\b/i, 'Netto', 'food', 1], [/\bnorma\b/i, 'Norma', 'food', 1], [/tegut/i, 'tegut', 'food'], [/marktkauf/i, 'Marktkauf', 'food'],
  [/\breal\b/i, 'real', 'food', 1], [/famila/i, 'Famila', 'food'], [/alnatura/i, 'Alnatura', 'food'], [/denn.?s\s*bio/i, "Denn's Biomarkt", 'food'],
  [/b[aä]cker|backhaus|backshop|b[aä]ckerei/i, 'Bäckerei', 'bakery', 1],
  [/\bdm\b|dm-drogerie/i, 'dm', 'drug', 1], [/rossmann/i, 'Rossmann', 'drug'], [/m[uü]ller\b/i, 'Müller', 'drug', 1],
  [/\bshell\b/i, 'Shell', 'fuel', 1], [/\baral\b/i, 'Aral', 'fuel', 1], [/\besso\b/i, 'Esso', 'fuel', 1], [/\bjet\b/i, 'JET', 'fuel', 1], [/\bhem\b/i, 'HEM', 'fuel', 1],
  [/\bagip\b|\bomv\b/i, 'Tankstelle', 'fuel', 1], [/tankstelle/i, 'Tankstelle', 'fuel'],
  [/mc\s?donald/i, "McDonald's", 'eat'], [/burger\s?king/i, 'Burger King', 'eat'], [/starbucks/i, 'Starbucks', 'eat'], [/subway/i, 'Subway', 'eat'], [/\bkfc\b/i, 'KFC', 'eat'],
  [/restaurant|pizzeria|gastst[aä]tte|imbiss|d[oö]ner|bistro|caf[eé]\b/i, 'Restaurant', 'eat', 1],
  [/apotheke/i, 'Apotheke', 'health'],
  [/\bobi\b/i, 'OBI', 'hardware', 1], [/hornbach/i, 'Hornbach', 'hardware'], [/bauhaus/i, 'Bauhaus', 'hardware'], [/toom\b/i, 'toom', 'hardware', 1], [/hagebau/i, 'hagebau', 'hardware'], [/\bikea\b/i, 'IKEA', 'hardware'],
  [/h\s?&\s?m\b|\bc\s?&\s?a\b/i, 'Kleidung', 'clothes', 1], [/primark|takko|\bkik\b|deichmann|zalando/i, 'Kleidung', 'clothes', 1],
  [/decathlon|kino|cinemaxx|cinestar/i, 'Freizeit', 'leisure', 1], [/media\s?markt|saturn|amazon|tedi|action\b|woolworth/i, 'Einkauf', 'shop', 1]
];
const KIND_CATS = { // Art → mögliche Kategorienamen (der Reihe nach) und Unterkategorie
  food: [[/lebensmittel/i], /supermarkt/i], bakery: [[/lebensmittel/i], /b[aä]cker/i], drug: [[/drogerie|k[oö]rperpflege/i, /haushalt/i, /sonstiges/i]],
  fuel: [[/auto|mobil/i], /tanken/i], eat: [[/essen au[sß]er haus|restaurant|gastro/i]], health: [[/gesundheit/i], /apotheke/i],
  hardware: [[/haus|garten|bau/i, /wohnen/i, /sonstiges/i]], clothes: [[/kleidung/i]], leisure: [[/freizeit/i]], shop: [[/sonstiges/i]]
};
function catForKind(kind) {
  const spec = KIND_CATS[kind]; if (!spec) return null;
  const tops = topCats('expense');
  for (const re of spec[0]) { const c = tops.find(t => re.test(t.name)); if (c) return { cat: c.id, sub: spec[1] ? (subCats(c.id).find(s => spec[1].test(s.name))?.id || '') : '' }; }
  return null;
}
const AMT = /(\d{1,3}(?:\.\d{3})+|\d+)[,.]\s?(\d{2})(?![\d]|[.,]\d|\s?%)/g;
function amountsIn(line) {
  const s = line.replace(/(\d)[Oo]/g, (m, a) => a + '0').replace(/[Oo](\d)/g, (m, a) => '0' + a).replace(/(\d)[Il|]/g, (m, a) => a + '1').replace(/[Il|](\d)/g, (m, a) => '1' + a);
  const out = []; let m; AMT.lastIndex = 0;
  while ((m = AMT.exec(s))) {
    const prev = m.index > 0 ? s[m.index - 1] : ' ';
    if (/[\d.,]/.test(prev)) continue;
    const c = Math.round(Number(m[1].replace(/\./g, '') + '.' + m[2]) * 100);
    if (c > 0 && c < 10000000) out.push(c);
  }
  return out;
}
function parseReceiptDate(text) {
  const re = /(?:^|[^\d])(\d{1,2})\s?[.\-/]\s?(\d{1,2})\s?[.\-/]\s?(20\d{2}|\d{2})(?!\d)/g, iso = /(20\d{2})-(\d{2})-(\d{2})/;
  const ok = (y, mo, d) => { const dt = new Date(y, mo - 1, d); return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d && y >= 2000 && ymd(dt) <= ymd(new Date(Date.now() + 86400000)); };
  let m; const t = text;
  const mi = iso.exec(t); if (mi && ok(+mi[1], +mi[2], +mi[3])) return `${mi[1]}-${mi[2]}-${mi[3]}`;
  while ((m = re.exec(t))) {
    let y = +m[3]; if (y < 100) y += 2000;
    if (ok(y, +m[2], +m[1])) return `${y}-${pad(+m[2])}-${pad(+m[1])}`;
  }
  return '';
}
function parseReceipt(text) {
  const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const res = { date: parseReceiptDate(text), total: 0, shop: '', kind: '', payment: '', lines };
  // Summe: Zeilen mit Schlüsselwort, nach Zuverlässigkeit geordnet
  const skip = /zwischen|netto|mwst|ust\b|steuer|r[uü]ck(geld)?|gegeben|wechsel|pfand|rabatt|ersparnis|punkte|bonus/i;
  const tiers = [/zu\s*zahlen|zahlbetrag|endbetrag|endsumme|gesamtbetrag|gesamtsumme|summe\s*eur|total\s*eur|betrag\s*eur/i, /\b(summe|gesamt|total|betrag|brutto)\b/i,
    /girocard|ec[- ]?karte|ec[- ]?cash|kartenzahlung|maestro|visa|mastercard|debit|kreditkarte|kontaktlos/i];
  for (const re of tiers) {
    const c = lines.filter(l => re.test(l) && !skip.test(l)).flatMap(amountsIn);
    if (c.length) { res.total = Math.max(...c); break; }
  }
  if (!res.total) { const c = lines.filter(l => !skip.test(l)).flatMap(amountsIn); if (c.length) res.total = Math.max(...c); }
  // Shop: bekannte Namen im Kopf, sonst eindeutige Namen im ganzen Text, sonst erste sinnvolle Zeile
  const head = lines.slice(0, 8).join('\n');
  let br = BRANDS.find(b => b[0].test(head)) || BRANDS.find(b => !b[3] && b[0].test(text));
  const guess = () => {
    const good = lines.slice(0, 6).find(l => /[A-Za-zÄÖÜäöüß]{3,}/.test(l) && !/\d{4,}|tel|fax|www|@|kassenbon|bon\b|rechnung|datum|\bstr\b|stra(ß|ss)e/i.test(l) && (l.match(/[A-Za-zÄÖÜäöüß]/g) || []).length >= l.replace(/\s/g, '').length * 0.6);
    let s = good ? good.replace(/[^A-Za-zÄÖÜäöüß0-9&'.\- ]/g, '').trim().slice(0, 40).replace(/^[\W_]+|[\W_]+$/g, '') : '';
    if (s && s === s.toUpperCase() && s.length > 3) s = s.toLowerCase().replace(/(^|[\s\-])(\S)/g, (m, a, b) => a + b.toUpperCase());
    return s;
  };
  if (br) { res.kind = br[2]; res.shop = ['Bäckerei', 'Restaurant', 'Tankstelle', 'Kleidung', 'Freizeit', 'Einkauf'].includes(br[1]) ? (guess() || br[1]) : br[1]; }
  else res.shop = guess();
  // Bezahlart
  const low = text.toLowerCase();
  if (/paypal/.test(low)) res.payment = 'paypal';
  else if (/visa|mastercard|master card|kreditkarte|amex|american express/.test(low)) res.payment = 'credit';
  else if (/girocard|ec[- ]?karte|ec[- ]?cash|maestro|debit|kartenzahlung|kontaktlos|contactless|\bkarte\b|\bec\b/.test(low)) res.payment = 'card';
  else if (/\bbar\b|bargeld|r[uü]ckgeld|gegeben|wechselgeld/.test(low)) res.payment = 'cash';
  return res;
}
// Zwei Durchgänge (Foto unverändert und Schwarz-Weiß) vergleichen: Was beide lesen, gilt; bei Streit zählt der Betrag, der im Text öfter vorkommt.
function mergeParsed(ps) {
  const res = { ...ps[0], conflicts: [] };
  if (ps.length < 2) return res;
  const [p0, p1] = ps;
  if (p0.total && p1.total && p0.total !== p1.total) {
    const cnt = v => ps.reduce((n, p) => n + p.lines.flatMap(amountsIn).filter(x => x === v).length, 0);
    res.total = cnt(p1.total) > cnt(p0.total) ? p1.total : p0.total; res.conflicts.push('Summe');
  } else res.total = p0.total || p1.total;
  if (p0.date && p1.date && p0.date !== p1.date) res.conflicts.push('Datum');
  res.date = p0.date || p1.date;
  const withKind = ps.find(p => p.kind); if (withKind) { res.shop = withKind.shop; res.kind = withKind.kind; } else res.shop = p0.shop || p1.shop;
  res.payment = p0.payment || p1.payment;
  return res;
}
function accountForPayment(p) {
  const rx = { cash: /\bbar|bargeld|kasse|geldbeutel/i, card: /\bec\b|giro|debit|karte|konto/i, credit: /kredit|visa|master/i, paypal: /paypal/i }[p];
  return rx ? (act('accounts').find(a => rx.test(a.name))?.id || '') : '';
}
// Bekannte Shops aus früheren Buchungen: gleiche Kategorie wie beim letzten Einkauf dort.
function historyFor(shop) {
  const s = (shop || '').trim().toLowerCase(); if (s.length < 3) return null;
  let best = null;
  for (const [k, t] of noteIndex()) if (t.type === 'expense' && topCats('expense').some(c => c.id === t.categoryId) && (k === s || (k.length >= 3 && (k.includes(s) || s.includes(k))))) { if (!best || t.date > best.date) best = t; }
  return best;
}

// ── Dialog: Beleg erfassen ──
function openReceipt() {
  let img = null, rot = 0, enhance = true, scanned = false, saving = false;
  const crop = { t: 0, b: 0, l: 0, r: 0 };
  const R = { parts: [{ cat: '', sub: '', amt: 0 }] };
  const notes = [...noteIndex().values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300).map(t => t.note);
  dlg.innerHTML = `<form id="rf" autocomplete="off"><h2>Beleg erfassen</h2>
    <div id="rpick"><p class="muted small" style="margin:6px 0 12px">Fotografiere den Kassenbon. Datum, Summe, Shop, Zahlart und Kategorie werden gelesen, du kannst alles ändern. Das Foto bleibt auf deinem Gerät und in deinem Google Drive.</p>
      <div class="actions" style="justify-content:flex-start;gap:8px;flex-wrap:wrap"><label class="btn primary" style="margin:0">Foto aufnehmen<input type="file" accept="image/*" capture="environment" id="rcam" hidden></label>
      <label class="btn" style="margin:0">Aus Galerie wählen<input type="file" accept="image/*" id="rgal" hidden></label></div></div>
    <details id="rdet" hidden open><summary>Foto anpassen und lesen</summary>
      <canvas id="rcv" class="rcanvas"></canvas>
      <div class="rtools"><button type="button" class="btn sm" data-rot="-90">↺ Links drehen</button><button type="button" class="btn sm" data-rot="90">↻ Rechts drehen</button>
        <label class="rchk"><input type="checkbox" id="renh" checked> Zweiter Durchgang mit Schwarz-Weiß (genauer, dauert länger)</label></div>
      <div class="rcrop"><label>Oben<input type="range" min="0" max="40" value="0" data-c="t"></label><label>Unten<input type="range" min="0" max="40" value="0" data-c="b"></label>
        <label>Links<input type="range" min="0" max="40" value="0" data-c="l"></label><label>Rechts<input type="range" min="0" max="40" value="0" data-c="r"></label></div>
      <div class="actions" style="justify-content:flex-start;gap:8px;flex-wrap:wrap"><button type="button" class="btn primary" id="rscan">Beleg lesen</button><button type="button" class="btn" id="rskip">Ohne Erkennung ausfüllen</button></div>
      <div class="rprog" id="rprog" hidden><div><i id="rbar"></i></div><span id="rmsg"></span></div></details>
    <div id="rform" hidden>
      <div class="hint" id="rhint"></div>
      <label data-f="date">Datum<input type="date" name="date"></label>
      <label data-f="shop">Shop / Notiz<input name="shop" list="rnotes" placeholder="z. B. REWE"></label><datalist id="rnotes">${notes.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      <label data-f="total">Gesamtsumme (€)<input name="total" inputmode="decimal" placeholder="0,00"></label>
      <label data-f="acc">Konto / Zahlungsart<select name="acc"></select></label>
      <label style="margin-bottom:0">Aufteilung auf Kategorien</label>
      <div id="rparts"></div><button type="button" class="btn sm" id="radd" style="margin-top:6px">+ Weitere Kategorie</button>
      <details style="margin-top:12px" id="rraw"><summary class="muted small">Erkannter Text anzeigen</summary><pre class="rraw" id="rrawtxt"></pre></details></div>
    <div class="err" id="rerr"></div>
    <div class="actions"><button type="button" class="btn" id="rcancel">Abbrechen</button><button class="btn primary" id="rsave" hidden>Speichern</button></div></form>`;
  const f = $('#rf', dlg), cv = $('#rcv', dlg);
  f.acc.innerHTML = '<option value="">– kein Konto –</option>' + act('accounts').map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
  const err = m => { $('#rerr', dlg).textContent = m || ''; };
  const catOpts = sel => '<option value="">– Kategorie wählen –</option>' + topCats('expense').map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const subOpts = (cat, sel) => { const s = cat ? subCats(cat) : []; return '<option value="">– keine Unterkategorie –</option>' + s.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join(''); };
  const totalC = () => { const v = parseAmount(f.total.value); return Number.isFinite(v) ? v : 0; };
  const updateRest = () => {
    const rest = totalC() - R.parts.slice(1).reduce((s, p) => s + (p.amt || 0), 0); R.parts[0].amt = rest;
    const o = $('.prest', dlg); if (o) { o.textContent = R.parts.length > 1 ? `Rest: ${money(rest)}` : money(rest); o.classList.toggle('bad', R.parts.length > 1 && rest <= 0); }
  };
  const renderParts = () => {
    $('#rparts', dlg).innerHTML = R.parts.map((p, i) => `<div class="part" data-i="${i}"><div class="pc"><select class="pcat">${catOpts(p.cat)}</select><select class="psub">${subOpts(p.cat, p.sub)}</select></div>
      <div class="pa">${i === 0 ? '<output class="prest"></output>' : `<input class="pamt" inputmode="decimal" placeholder="0,00" value="${p.amt ? fmtAmt(p.amt) : ''}"><button type="button" class="btn sm pdel" aria-label="Zeile entfernen">✕</button>`}</div></div>`).join('');
    updateRest();
  };
  $('#rparts', dlg).onchange = e => {
    const row = e.target.closest('.part'); if (!row) return; const p = R.parts[+row.dataset.i];
    if (e.target.classList.contains('pcat')) { p.cat = e.target.value; p.sub = ''; $('.psub', row).innerHTML = subOpts(p.cat, ''); } else if (e.target.classList.contains('psub')) p.sub = e.target.value;
  };
  $('#rparts', dlg).oninput = e => { if (!e.target.classList.contains('pamt')) return; const v = parseAmount(e.target.value); R.parts[+e.target.closest('.part').dataset.i].amt = Number.isFinite(v) ? v : 0; updateRest(); };
  $('#rparts', dlg).onclick = e => { const b = e.target.closest('.pdel'); if (!b) return; R.parts.splice(+b.closest('.part').dataset.i, 1); renderParts(); };
  $('#radd', dlg).onclick = () => { R.parts.push({ cat: '', sub: '', amt: 0 }); renderParts(); $$('.pamt', dlg).pop()?.focus(); };
  f.total.oninput = updateRest;
  const showForm = () => { $('#rform', dlg).hidden = false; $('#rsave', dlg).hidden = false; if (!$('#rparts', dlg).children.length) renderParts(); };
  const mark = (name, ok) => { $(`[data-f="${name}"]`, dlg).classList.toggle('warnfield', !ok); };
  const draw = () => {
    if (!img) return;
    const full = buildCanvas(img, rot, { t: 0, b: 0, l: 0, r: 0 }, false, 700); cv.width = full.width; cv.height = full.height;
    const x = cv.getContext('2d'); x.drawImage(full, 0, 0);
    x.fillStyle = 'rgba(0,0,0,.55)'; const L = cv.width * crop.l, T = cv.height * crop.t, Rr = cv.width * (1 - crop.r), B = cv.height * (1 - crop.b);
    x.fillRect(0, 0, cv.width, T); x.fillRect(0, B, cv.width, cv.height - B); x.fillRect(0, T, L, B - T); x.fillRect(Rr, T, cv.width - Rr, B - T);
    x.strokeStyle = '#fff'; x.lineWidth = 2; x.strokeRect(L, T, Rr - L, B - T);
  };
  const loadPhoto = file => {
    if (!file) return; err('');
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => { img = im; rot = 0; Object.assign(crop, { t: 0, b: 0, l: 0, r: 0 }); $$('[data-c]', dlg).forEach(s => s.value = 0); $('#rpick', dlg).hidden = true; $('#rdet', dlg).hidden = false; $('#rdet', dlg).open = true; scanned = false; draw(); };
    im.onerror = () => err('Das Bild konnte nicht gelesen werden.');
    im.src = url;
  };
  $('#rcam', dlg).onchange = e => loadPhoto(e.target.files[0]); $('#rgal', dlg).onchange = e => loadPhoto(e.target.files[0]);
  $$('[data-rot]', dlg).forEach(b => b.onclick = () => { rot = (rot + +b.dataset.rot + 360) % 360; draw(); });
  $$('[data-c]', dlg).forEach(s => s.oninput = () => {
    crop[s.dataset.c] = +s.value / 100;
    if (crop.t + crop.b > .8) crop[s.dataset.c] = Math.max(0, .8 - (s.dataset.c === 't' ? crop.b : crop.t)); if (crop.l + crop.r > .8) crop[s.dataset.c] = Math.max(0, .8 - (s.dataset.c === 'l' ? crop.r : crop.l));
    draw();
  });
  $('#renh', dlg).onchange = e => { enhance = e.target.checked; };
  $('#rcancel', dlg).onclick = () => dlg.close();
  $('#rskip', dlg).onclick = () => { f.date.value = f.date.value || today(); showForm(); $('#rhint', dlg).textContent = 'Bitte die Felder selbst ausfüllen.'; $('#rdet', dlg).open = false; };
  const fill = (res, text) => {
    f.date.value = res.date || today(); f.shop.value = res.shop; f.total.value = res.total ? fmtAmt(res.total) : '';
    const hist = historyFor(res.shop), kindCat = hist ? null : catForKind(res.kind);
    const pick = hist ? { cat: hist.categoryId && cat(hist.categoryId)?.parentId ? cat(hist.categoryId).parentId : hist.categoryId, sub: hist.subId || '' } : kindCat;
    if (hist && cat(hist.categoryId)?.parentId) pick.sub = hist.categoryId;
    R.parts = [{ cat: pick?.cat || '', sub: pick?.sub || '', amt: 0 }];
    f.acc.value = accountForPayment(res.payment) || (hist?.accountId && byId('accounts', hist.accountId) ? hist.accountId : '');
    $('#rrawtxt', dlg).textContent = text.trim() || '(nichts erkannt)';
    renderParts(); showForm();
    const conf = res.conflicts || [];
    mark('date', !!res.date && !conf.includes('Datum')); mark('shop', !!res.shop); mark('total', !!res.total && !conf.includes('Summe')); mark('acc', !!f.acc.value);
    const miss = [(!res.date || conf.includes('Datum')) && 'Datum', !res.shop && 'Shop', (!res.total || conf.includes('Summe')) && 'Summe', !pick && 'Kategorie', !f.acc.value && 'Zahlart'].filter(Boolean);
    $('#rhint', dlg).textContent = text.trim().length < 25 ? 'Es wurde kaum Text erkannt. Dreh das Foto, schneide den Bon zu oder probiere den zweiten Durchgang an/aus.'
      : miss.length ? `Nicht sicher erkannt (gelb markiert): ${miss.join(', ')}. Bitte prüfen.` : `Erkannt${hist ? ' (Kategorie aus deinem letzten Einkauf dort)' : ''}. Bitte kurz prüfen, bevor du speicherst.`;
    if (!pick) mark('acc', !!f.acc.value);
  };
  $('#rscan', dlg).onclick = async () => {
    if (!img) return; err(''); const btn = $('#rscan', dlg); btn.disabled = true; $('#rskip', dlg).disabled = true;
    const prog = $('#rprog', dlg), bar = $('#rbar', dlg), msg = $('#rmsg', dlg); prog.hidden = false; bar.style.width = '4%'; msg.textContent = 'Texterkennung wird geladen (beim ersten Mal ca. 5 MB) …';
    let pass = 0, passes = 1;
    ocrProgress = m => {
      if (m.status === 'recognizing text') { bar.style.width = (10 + ((pass + m.progress) / passes) * 90) + '%'; msg.textContent = passes > 1 ? `Beleg wird gelesen (Durchgang ${pass + 1} von ${passes}) …` : 'Beleg wird gelesen …'; }
      else if (/loading|initializ/.test(m.status || '')) { bar.style.width = Math.max(parseFloat(bar.style.width) || 0, 5 + (m.progress || 0) * 5) + '%'; msg.textContent = 'Texterkennung wird vorbereitet …'; }
    };
    try {
      const w = await getOcr();
      const canvases = [buildCanvas(img, rot, crop, false, 2200)]; if (enhance) canvases.push(buildCanvas(img, rot, crop, true, 2200));
      passes = canvases.length; const texts = [];
      for (pass = 0; pass < passes; pass++) texts.push((await w.recognize(canvases[pass])).data.text || '');
      fill(mergeParsed(texts.map(parseReceipt)), texts.length > 1 ? `${texts[0]}\n\n— zweiter Durchgang (Schwarz-Weiß) —\n\n${texts[1]}` : texts[0]);
      scanned = true; $('#rdet', dlg).open = false;
    } catch (ex) { err('Die Erkennung ist fehlgeschlagen: ' + (ex.message || ex) + ' Du kannst die Felder auch von Hand ausfüllen.'); }
    ocrProgress = null; prog.hidden = true; btn.disabled = false; $('#rskip', dlg).disabled = false;
  };
  f.onsubmit = async ev => {
    ev.preventDefault(); if (saving) return; err('');
    const total = parseAmount(f.total.value);
    if (!f.date.value) return err('Bitte ein Datum wählen.');
    if (!(total > 0)) return err('Bitte eine Gesamtsumme größer 0 eingeben, z. B. 23,45.');
    updateRest();
    if (R.parts.some(p => !p.cat)) return err('Bitte für jede Zeile der Aufteilung eine Kategorie wählen.');
    if (R.parts.slice(1).some(p => !(p.amt > 0))) return err('Bitte bei jeder weiteren Kategorie einen Betrag eingeben.');
    if (!(R.parts[0].amt > 0)) return err(R.parts.length > 1 ? 'Die weiteren Beträge sind zusammen so groß wie die Summe oder größer. Für die erste Kategorie bleibt nichts übrig.' : 'Bitte die Summe prüfen.');
    saving = true; $('#rsave', dlg).disabled = true;
    const rid = uid(), shop = f.shop.value.trim();
    let hasPhoto = false;
    if (img) { try { await photoDB.put(rid, await canvasBlob(buildCanvas(img, rot, crop, false, 1600))); hasPhoto = true; } catch { toast('Das Foto konnte nicht gespeichert werden, die Buchung schon.'); } }
    upsert('receipts', { id: rid, date: f.date.value, shop, total, accountId: f.acc.value || '', hasPhoto, driveId: '', deleted: false });
    let last = null;
    for (const p of R.parts) {
      last = { id: uid(), deleted: false, type: 'expense', amount: p.amt, date: f.date.value, categoryId: p.cat, subId: p.sub || '', accountId: f.acc.value || '', toAccountId: '', tags: [], note: shop, receiptId: rid };
      upsert('transactions', last);
    }
    dlg.close(); render(); toast(R.parts.length > 1 ? `Beleg gespeichert, ${R.parts.length} Buchungen angelegt.` : 'Beleg gespeichert.');
    if (hasPhoto) uploadPendingPhotos();
  };
  dlg.showModal();
}

// ── Fotos in Google Drive ──
let uploadingPhotos = false;
async function driveUploadPhoto(blob, name) {
  let parents; try { parents = [await getFolder()]; } catch { parents = undefined; }
  const b = 'bel' + uid();
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: 'image/jpeg', parents })}\r\n--${b}\r\nContent-Type: image/jpeg\r\n\r\n`, blob, `\r\n--${b}--`]);
  const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
  return (await r.json()).id;
}
async function uploadPendingPhotos() {
  if (uploadingPhotos || localStorage.getItem(LS.connected) !== '1' || !navigator.onLine) return;
  uploadingPhotos = true;
  try {
    for (const r0 of act('receipts').filter(r => r.hasPhoto && !r.driveId)) {
      const blob = await photoDB.get(r0.id).catch(() => null); if (!blob) continue;
      const id = await driveUploadPhoto(blob, `Beleg ${r0.date} ${(r0.shop || 'ohne Shop').replace(/[\\/:*?"<>|]/g, '')} ${r0.id.slice(0, 6)}.jpg`);
      const r = byId('receipts', r0.id); if (r && !r.deleted) upsert('receipts', { ...r, driveId: id });
    }
  } catch { /* beim nächsten Abgleich erneut */ }
  uploadingPhotos = false;
}
async function receiptPhoto(r) {
  let b = await photoDB.get(r.id).catch(() => null); if (b) return b;
  if (!r.driveId) return null;
  const res = await gfetch(`https://www.googleapis.com/drive/v3/files/${r.driveId}?alt=media`);
  b = await res.blob(); photoDB.put(r.id, b).catch(() => { }); return b;
}
async function openReceiptView(id) {
  const r = byId('receipts', id); if (!r || r.deleted) return;
  const parts = act('transactions').filter(t => t.receiptId === id);
  dlg2.innerHTML = `<form><h2>Beleg</h2><div class="small muted" style="margin:4px 0 8px">${esc(r.shop || 'Ohne Shop')} · ${parseIso(r.date).toLocaleDateString('de-DE')} · ${money(r.total)}</div>
    <div id="rview" class="rview"><span class="muted small">Foto wird geladen …</span></div>
    <ul class="list" style="margin-top:10px">${parts.map(t => `<li class="item"><span class="dot" style="background:${catColor(t.categoryId)}"></span><div class="grow"><div class="t">${esc(catName(t.categoryId))}${t.subId ? ' › ' + esc(catName(t.subId)) : ''}</div></div><span class="a exp">−${money(t.amount)}</span></li>`).join('')}</ul>
    <div class="actions"><button type="button" class="btn danger left" id="rvdel">Beleg löschen</button><button type="button" class="btn primary" data-x>Schließen</button></div></form>`;
  $('[data-x]', dlg2).onclick = () => dlg2.close();
  let url = '';
  dlg2.onclose = () => { if (url) URL.revokeObjectURL(url); };
  $('#rvdel', dlg2).onclick = async () => {
    dlg2.close(); await new Promise(r2 => setTimeout(r2, 60));
    if (!await confirmDlg('Foto und Belegeintrag löschen? Das Foto wird auch aus Google Drive entfernt. Die Buchungen bleiben bestehen.')) return;
    photoDB.del(id).catch(() => { });
    if (r.driveId) gfetch(`https://www.googleapis.com/drive/v3/files/${r.driveId}`, { method: 'DELETE' }).catch(() => { });
    for (const t of parts) upsert('transactions', { ...t, receiptId: '' });
    remove('receipts', id); render(); toast('Beleg gelöscht.');
  };
  dlg2.showModal();
  try {
    const b = await receiptPhoto(r), box = $('#rview', dlg2); if (!box) return;
    if (!b) box.innerHTML = '<span class="muted small">Das Foto ist hier noch nicht verfügbar. Es liegt auf dem Gerät, auf dem du es aufgenommen hast, und wird mit Google Drive übertragen.</span>';
    else { url = URL.createObjectURL(b); box.innerHTML = `<img src="${url}" alt="Beleg">`; }
  } catch { const box = $('#rview', dlg2); if (box) box.innerHTML = '<span class="muted small">Das Foto konnte nicht geladen werden (offline oder nicht angemeldet).</span>'; }
}

// ───────────────────────── Start ─────────────────────────
applyTheme();
render();
setStatus(navigator.onLine ? 'idle' : 'offline');
if (gisReady()) sync(false); else if (!navigator.onLine) setStatus('offline');
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // Kommt eine neue App-Version, einmal automatisch neu laden, damit alte Geräte sofort aufholen.
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').catch(() => { });
}
