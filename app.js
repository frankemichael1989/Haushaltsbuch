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
const LS = { data: 'fin.data.v1', cid: 'fin.clientId', fileId: 'fin.fileId', theme: 'fin.theme', connected: 'fin.connected', dirty: 'fin.dirty', lastSync: 'fin.lastSync' };
const COLLS = ['categories', 'accounts', 'tags', 'transactions', 'recurring'];
const FILE_NAME = 'Finanzen-Daten.json';
const FOLDER_NAME = 'Haushaltsbuch';

const DEF_EXP = [
  ['wohnen', 'Wohnen & Nebenkosten', '#4F6D7A', ['Miete', 'Nebenkosten', 'Strom', 'Internet']],
  ['lebensmittel', 'Lebensmittel', '#2E6F5E', ['Supermarkt', 'Bäcker']],
  ['restaurant', 'Essen außer Haus', '#B85443', []],
  ['mobilitaet', 'Auto & Mobilität', '#9E8B70', ['Tanken', 'ÖPNV', 'Wartung']],
  ['freizeit', 'Freizeit', '#C48F3A', ['Hobby', 'Urlaub', 'Kultur']],
  ['versicherung', 'Versicherungen', '#5B6C7D', []],
  ['gesundheit', 'Gesundheit', '#6B8E78', ['Arzt', 'Apotheke']],
  ['kleidung', 'Kleidung', '#C97B63', []],
  ['abos', 'Abos', '#7A5C58', []],
  ['sonstiges', 'Sonstiges', '#8C8168', []]
];
const DEF_INC = [
  ['gehalt', 'Gehalt', '#2E6F5E', []],
  ['nebenjob', 'Nebenjob', '#6B8E78', []],
  ['erstattung', 'Rückerstattungen', '#4F6D7A', []],
  ['geschenk', 'Geschenke', '#C97B63', []],
  ['sonst-ein', 'Sonstiges', '#8C8168', []]
];
const SWATCHES = ['#B85443', '#C48F3A', '#2E6F5E', '#4F6D7A', '#9E8B70', '#7A5C58', '#6B8E78', '#C97B63', '#5B6C7D', '#8C8168'];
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
    tags: [], transactions: [], recurring: []
  };
}
let db = loadLocal();
let rev = 0;
function loadLocal() {
  try {
    const d = JSON.parse(localStorage.getItem(LS.data));
    if (d) { for (const c of COLLS) d[c] = d[c] || []; return d; }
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

// ───────────────────────── Buchung / Vorlage bearbeiten ─────────────────────────
const INTERVALS = { weekly: 'Wöchentlich', biweekly: 'Vierzehntägig', monthly: 'Monatlich', quarterly: 'Vierteljährlich', semiannual: 'Halbjährlich', yearly: 'Jährlich' };

function openEntry(kind, item) {
  const isRec = kind === 'rec';
  const e = item ? { ...item } : { type: 'expense', amount: 0, date: today(), categoryId: '', subId: '', accountId: '', tags: [], note: '', interval: 'monthly', paused: false };
  if (isRec) e.date = e.nextDue || e.date || today();
  let type = e.type;
  const sel = new Set(e.tags || []);
  const title = isRec ? (item ? 'Vorlage bearbeiten' : 'Neue wiederkehrende Buchung') : (item ? 'Buchung bearbeiten' : 'Neue Buchung');
  dlg.innerHTML = `<form id="ef" autocomplete="off">
    <h2>${title}</h2>
    <div class="seg exp-inc" style="margin-top:8px"><button type="button" data-t="expense">Ausgabe</button><button type="button" data-t="income">Einnahme</button></div>
    <label>Betrag (€)<input name="amount" inputmode="decimal" placeholder="0,00" value="${e.amount ? (e.amount / 100).toFixed(2).replace('.', ',') : ''}"></label>
    <label>${isRec ? 'Nächste Fälligkeit' : 'Datum'}<input type="date" name="date" value="${esc(e.date)}"></label>
    ${isRec ? `<label>Wiederholung<select name="interval">${Object.entries(INTERVALS).map(([k, v]) => `<option value="${k}" ${e.interval === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}
    <label>Kategorie<select name="cat"></select></label>
    <label>Unterkategorie<select name="sub"></select></label>
    <label>Konto / Zahlungsart<select name="acc"></select></label>
    <label>Tags</label><div class="chips" id="tagchips"></div>
    <div class="subedit"><input name="newtag" placeholder="Neuer Tag …"><button type="button" class="btn sm" id="addtag">Hinzufügen</button></div>
    <label>Notiz<input name="note" value="${esc(e.note)}" placeholder="z. B. Wocheneinkauf"></label>
    ${isRec ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="paused" ${e.paused ? 'checked' : ''}> Pausiert (nicht mehr fällig melden)</label>` : ''}
    <div class="err" id="eerr"></div>
    <div class="actions">${item ? '<button type="button" class="btn danger left" id="edel">Löschen</button>' : ''}
      <button type="button" class="btn" id="ecancel">Abbrechen</button><button class="btn primary">Speichern</button></div>
  </form>`;
  const f = $('#ef', dlg);
  const fillAcc = () => {
    f.acc.innerHTML = '<option value="">– kein Konto –</option>' + act('accounts').map(a => `<option value="${a.id}" ${a.id === e.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  };
  const fillCats = () => {
    const opts = topCats(type);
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
  const setType = t => { type = t; $$('.seg button', dlg).forEach(b => b.classList.toggle('on', b.dataset.t === t)); e.categoryId = ''; e.subId = ''; fillCats(); };
  $$('.seg button', dlg).forEach(b => b.onclick = () => setType(b.dataset.t));
  $$('.seg button', dlg).forEach(b => b.classList.toggle('on', b.dataset.t === type));
  fillAcc(); fillCats(); fillTags();
  f.cat.onchange = () => { e.categoryId = f.cat.value; e.subId = ''; fillSubs(); };
  $('#tagchips', dlg).onclick = ev => { const b = ev.target.closest('[data-id]'); if (!b) return; sel.has(b.dataset.id) ? sel.delete(b.dataset.id) : sel.add(b.dataset.id); fillTags(); };
  $('#addtag', dlg).onclick = () => {
    const name = f.newtag.value.trim().replace(/^#/, ''); if (!name) return;
    let t = act('tags').find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!t) { t = { id: uid(), name }; upsert('tags', t); }
    sel.add(t.id); f.newtag.value = ''; fillTags();
  };
  f.newtag.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('#addtag', dlg).click(); } };
  $('#ecancel', dlg).onclick = () => dlg.close();
  if (item) $('#edel', dlg).onclick = async () => {
    if (await confirmDlg(isRec ? 'Diese Vorlage löschen?' : 'Diese Buchung löschen?')) { remove(isRec ? 'recurring' : 'transactions', item.id); dlg.close(); render(); }
  };
  f.onsubmit = ev => {
    ev.preventDefault();
    const err = m => { $('#eerr', dlg).textContent = m; };
    const amount = parseAmount(f.amount.value);
    if (!(amount > 0)) return err('Bitte einen Betrag größer 0 eingeben, z. B. 12,50.');
    if (!f.date.value) return err('Bitte ein Datum wählen.');
    if (!f.cat.value) return err('Bitte eine Kategorie wählen.');
    const o = { ...(item || {}), id: item?.id || uid(), deleted: false, type, amount, categoryId: f.cat.value, subId: f.sub.value || '', accountId: f.acc.value || '', tags: [...sel], note: f.note.value.trim() };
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
  const top = cat(topOf(t)); if (!top || !(top.budget > 0)) return;
  const [y, m] = t.date.split('-').map(Number);
  const from = ymd(new Date(y, m - 1, 1)), to = ymd(new Date(y, m, 0));
  const spent = txIn(from, to).filter(x => x.type === 'expense' && topOf(x) === top.id).reduce((s, x) => s + x.amount, 0);
  if (spent > top.budget) toast(`Budget „${top.name}" überschritten: ${money(spent)} von ${money(top.budget)}`);
  else if (spent >= top.budget * 0.8) toast(`Budget „${top.name}": ${money(spent)} von ${money(top.budget)} verbraucht`);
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
    if (b) { if (t.type === 'income') b.inc += t.amount; else b.exp += t.amount; }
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
function periodBar() {
  const seg = `<div class="seg" id="pmode">${[['month', 'Monat'], ['3m', '3 Monate'], ['year', 'Jahr'], ['free', 'Zeitraum']].map(([k, v]) => `<button data-k="${k}" class="${P.mode === k ? 'on' : ''}">${v}</button>`).join('')}</div>`;
  let nav;
  if (P.mode === 'free') nav = `<div class="free"><input type="date" id="pfrom" value="${P.from}"><span>–</span><input type="date" id="pto" value="${P.to}"></div>`;
  else nav = `<div class="nav"><button class="icon-btn" data-d="-1" aria-label="Zurück">‹</button><b>${periodLabel()}</b><button class="icon-btn" data-d="1" aria-label="Weiter">›</button></div>`;
  return `<div class="period">${seg}${nav}</div>`;
}
function renderOverview(el) {
  const { from, to } = range();
  const list = txIn(from, to);
  const inc = sum(list, 'income'), exp = sum(list, 'expense');
  const due = dueList();
  const slicesMap = new Map();
  for (const t of list) if (t.type === 'expense') { const k = topOf(t) || 'none'; slicesMap.set(k, (slicesMap.get(k) || 0) + t.amount); }
  const slices = [...slicesMap].map(([k, v]) => ({ id: k, name: k === 'none' ? 'Ohne Kategorie' : catName(k), color: k === 'none' ? '#94a3b8' : catColor(k), value: v })).sort((a, b) => b.value - a.value);
  const bb = barBuckets();
  const hasAny = act('transactions').length > 0;
  let h = '';
  if (!localStorage.getItem(LS.cid)) h += `<div class="banner"><span>Deine Daten liegen bisher nur auf diesem Gerät. Verbinde Google Drive, damit PC und Handy zusammenpassen.</span><button class="btn sm" data-go="settings">Einrichten</button></div>`;
  if (due.length) h += `<div class="banner"><span>${due.length === 1 ? 'Eine wiederkehrende Buchung ist' : due.length + ' wiederkehrende Buchungen sind'} fällig.</span><button class="btn sm" data-go="rec">Ansehen</button></div>`;
  h += periodBar();
  h += `<div class="hero"><div><small>Übrig in diesem Zeitraum</small><span class="big ${inc - exp >= 0 ? '' : 'exp'}">${money(inc - exp)}</span></div>
    <div class="hl"><span>Einnahmen<b class="inc">${money(inc)}</b></span><span>Ausgaben<b class="exp">${money(exp)}</b></span></div></div>`;
  if (!hasAny) h += `<div class="card"><div class="empty">Noch nichts gebucht. Mit dem Plus-Knopf unten rechts trägst du die erste Einnahme oder Ausgabe ein.</div></div>`;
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
    <div class="keys"><span><i style="background:var(--inc)"></i>Einnahmen</span><span><i style="background:var(--exp)"></i>Ausgaben</span></div></div>`;
  // Budgets
  if (P.mode === 'month') {
    const budgeted = topCats('expense').filter(c => c.budget > 0);
    if (budgeted.length) {
      h += `<div class="card"><h2>Budgets</h2>`;
      for (const c of budgeted) {
        const spent = list.filter(t => t.type === 'expense' && topOf(t) === c.id).reduce((s, t) => s + t.amount, 0);
        const pct = spent / c.budget;
        h += `<div style="margin-bottom:12px"><div class="row spread"><span><span class="dot" style="background:${c.color};display:inline-block"></span> ${esc(c.name)}</span><span class="${pct > 1 ? 'exp' : ''}">${money(spent)} von ${money(c.budget)}${pct > 1 ? ' · drüber' : ''}</span></div>
          <div class="progress ${pct > 1 ? 'over' : pct >= 0.8 ? 'warn' : ''}"><div style="width:${Math.min(100, pct * 100)}%"></div></div></div>`;
      }
      h += `</div>`;
    }
  }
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
  const box = $('#barbox', el);
  box.onclick = ev => {
    const r = ev.target.closest('.hit'); if (!r) return;
    barSel = +r.dataset.i; const it = bb.items[barSel];
    box.innerHTML = barSvg(bb.items);
    $('#bardetail', el).innerHTML = `<b>${esc(it.full)}</b>: <span class="inc">Einnahmen ${money(it.inc)}</span> · <span class="exp">Ausgaben ${money(it.exp)}</span> · Saldo ${money(it.inc - it.exp)}`;
  };
}

// ───────────────────────── Ansicht: Buchungen ─────────────────────────
function txRow(t) {
  const c = cat(t.categoryId), s = t.subId ? cat(t.subId) : null, a = t.accountId ? byId('accounts', t.accountId) : null;
  const tags = (t.tags || []).map(id => byId('tags', id)).filter(Boolean).map(x => '#' + x.name);
  const title = t.note || (s ? s.name : catName(t.categoryId));
  const sub = [c ? c.name + (s ? ' › ' + s.name : '') : 'Ohne Kategorie', a?.name, ...tags].filter(Boolean).join(' · ');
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
    <select id="ft"><option value="">Alle Arten</option><option value="expense" ${F.type === 'expense' ? 'selected' : ''}>Ausgaben</option><option value="income" ${F.type === 'income' ? 'selected' : ''}>Einnahmen</option></select>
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
  let h = `<div class="row spread" style="margin-bottom:12px"><h2>Wiederkehrende Buchungen</h2><button class="btn primary" id="newrec">+ Vorlage</button></div>`;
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
  h += listEditor('accounts', 'Konten und Zahlungsarten', 'Konto') + listEditor('tags', 'Tags', 'Tag');
  el.innerHTML = h;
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
  const theme = localStorage.getItem(LS.theme) || 'system';
  const last = localStorage.getItem(LS.lastSync);
  let h = `<div class="card"><h2>Abgleich mit Google Drive</h2>
    <div class="small muted">Die Datei „${FILE_NAME}" liegt im Drive-Ordner „${FOLDER_NAME}". Die App sieht nur diese eigenen Dateien.</div>
    <label>OAuth-Client-ID<input id="cid" placeholder="123456-abc.apps.googleusercontent.com" value="${esc(cid)}"></label>
    <div class="actions" style="justify-content:flex-start"><button class="btn" id="savecid">Client-ID speichern</button>
      <button class="btn primary" id="connect" ${cid ? '' : 'disabled'}>${connected ? 'Jetzt abgleichen' : 'Mit Google verbinden'}</button>
      ${connected ? '<button class="btn danger" id="disconnect">Trennen</button>' : ''}</div>
    <div class="small muted" style="margin-top:8px">${last ? 'Letzter Abgleich: ' + new Date(+last).toLocaleString('de-DE') : 'Noch nicht abgeglichen.'}</div>
    <div class="small err" id="syncmsg">${esc(lastError)}</div></div>`;
  h += `<div class="card"><h2>Darstellung</h2><label>Design<select id="theme">${[['system', 'Wie Gerät'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([k, v]) => `<option value="${k}" ${theme === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>`;
  h += `<div class="card"><h2>Export, Sicherung und Import</h2>
    <div class="small muted">CSV öffnest du in Excel. Die JSON-Sicherung enthält alles. Beim Laden werden die Daten mit den vorhandenen zusammengeführt, nichts wird überschrieben. Auch Dateien aus der früheren Haushaltsbuch-Version (Gemini) lassen sich laden.</div>
    <div class="actions" style="justify-content:flex-start"><button class="btn" id="csv">CSV exportieren</button><button class="btn" id="jsonout">JSON sichern</button>
      <label class="btn" style="margin:0;color:var(--text);font-size:1rem">JSON laden<input type="file" id="jsonin" accept=".json,application/json" hidden></label></div></div>`;
  h += `<div class="card"><h2>Testdaten und Aufräumen</h2>
    <div class="actions" style="justify-content:flex-start"><button class="btn" id="sample">Beispielbuchungen hinzufügen</button><button class="btn danger" id="wipe">Alle Buchungen löschen</button></div></div>`;
  el.innerHTML = h;
  $('#savecid', el).onclick = () => {
    const v = $('#cid', el).value.trim();
    if (v && !/\.apps\.googleusercontent\.com$/.test(v)) { toast('Die Client-ID sollte auf .apps.googleusercontent.com enden.'); return; }
    if (v) localStorage.setItem(LS.cid, v); else { localStorage.removeItem(LS.cid); localStorage.removeItem(LS.connected); }
    token = null; toast('Gespeichert.'); setStatus(); render();
  };
  $('#connect', el).onclick = () => { const v = $('#cid', el).value.trim(); if (v !== cid) $('#savecid', el).click(); sync(true); };
  const dc = $('#disconnect', el);
  if (dc) dc.onclick = () => { localStorage.removeItem(LS.connected); token = null; setStatus(); render(); toast('Getrennt. Lokale Daten bleiben erhalten.'); };
  $('#theme', el).onchange = e => { localStorage.setItem(LS.theme, e.target.value); applyTheme(); };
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
    rows.push([fmtDate(t.date), t.type === 'income' ? 'Einnahme' : 'Ausgabe', ((t.type === 'income' ? 1 : -1) * t.amount / 100).toFixed(2).replace('.', ','), catName(t.categoryId), t.subId ? catName(t.subId) : '', byId('accounts', t.accountId)?.name || '', (t.tags || []).map(id => byId('tags', id)?.name).filter(Boolean).join(', '), t.note].map(q).join(';'));
  }
  download(`finanzen-${today()}.csv`, '\ufeff' + rows.join('\r\n'), 'text/csv;charset=utf-8');
}

// ───────────────────────── Rendern & Navigation ─────────────────────────
function render() {
  const el = $('#main');
  ({ overview: renderOverview, tx: renderTx, rec: renderRec, cats: renderCats, settings: renderSettings })[view](el);
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  const n = dueList().length, badge = $('#recBadge');
  badge.hidden = !n; badge.textContent = n;
}
function go(v) { view = v; render(); window.scrollTo(0, 0); }
$$('#nav button').forEach(b => b.onclick = () => go(b.dataset.view));
$('#fab').onclick = () => openEntry('tx');
function applyTheme() {
  const t = localStorage.getItem(LS.theme) || 'system';
  if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
}
$('#themeBtn').onclick = () => {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark' || (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
  localStorage.setItem(LS.theme, dark ? 'light' : 'dark'); applyTheme(); if (view === 'settings') render();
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
      if (m.localChanged) render();
      if (m.remoteChanged || !localStorage.getItem(LS.lastSync)) await uploadFile(fid);
    } else {
      fid = await createFile();
    }
    localStorage.setItem(LS.fileId, fid);
    if (rev === myRev) localStorage.removeItem(LS.dirty);
    localStorage.setItem(LS.lastSync, String(now()));
    lastBeat = now();
    syncing = false; setStatus('ok');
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

// ───────────────────────── Start ─────────────────────────
applyTheme();
render();
setStatus(navigator.onLine ? 'idle' : 'offline');
if (gisReady()) sync(false); else if (!navigator.onLine) setStatus('offline');
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => { });
