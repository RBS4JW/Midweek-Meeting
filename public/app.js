/* =========================================================================
   Eskedyul sa Midweek nga Tigom — Sta. Fe Congregation
   Vanilla JS SPA. Talks to the isolated `midweek` schema in Supabase.
   ========================================================================= */
'use strict';

const POOLS = [
  { key: 'elder',         label: 'Elders' },
  { key: 'ms',            label: 'Ministerial Servants' },
  { key: 'bible_reading', label: 'Bible Reading' },
  { key: 'female',        label: 'Publishers (Magmaepektibo)' },
];
const POOL_LABEL = Object.fromEntries(POOLS.map(p => [p.key, p.label]));

const SECTION_ORDER = ['INTRO', 'BAHANDI', 'MAGMAEPEKTIBO', 'KRISTOHANONG PAGKINABUHI', 'KONKLUSYON'];
const SECTION_TITLE = {
  INTRO: '', BAHANDI: 'BAHANDI GIKAN SA PULONG SA DIYOS',
  MAGMAEPEKTIBO: 'MAGMAEPEKTIBO SA MINISTERYO',
  'KRISTOHANONG PAGKINABUHI': 'KRISTOHANONG PAGKINABUHI', KONKLUSYON: '',
};

let sb = null;                                   // supabase client (schema: midweek)
const state = { members: [], pools: [], codes: [], assigns: [], meetings: [], parts: [], appset: {} };
let currentCong = null, currentUser = null;
const ALL_VIEWS = [
  { key: 'eskedyul', label: 'Eskedyul' }, { key: 'assign', label: 'Assign Bahin' },
  { key: 'members', label: 'Members' }, { key: 'legend', label: 'Legend' }, { key: 'settings', label: 'Settings' },
];
const allowedViews = () => currentUser?.role === 'admin' ? ALL_VIEWS.map(v => v.key) : (Array.isArray(currentUser?.perms) ? currentUser.perms : []);
function applyNav() { const a = new Set(allowedViews()); $$('.tab[data-view]').forEach(t => t.classList.toggle('hidden', !a.has(t.dataset.view))); }
const congName = () => currentCong?.name || 'PROPER STA. FE';
const congAddress = () => currentCong?.address || '';
const congForPrint = () => { const n = congName(); return /congregation/i.test(n) ? n : n + ' CONGREGATION'; };
function applyCongTitle() { const t = $('#cong-title'); if (t) t.textContent = congName(); }
// the standard part-code catalog, used to seed a newly-registered congregation
const DEFAULT_CODES = [
  ['elder', 'CH', 'Chairman (Tsirman)'], ['elder', 'COP', 'Bahandi — Pakigpulong (10 min.)'],
  ['elder', 'KP1', 'Kristohanong Pagkinabuhi 1'], ['elder', 'KP2', 'Kristohanong Pagkinabuhi 2 (optional)'],
  ['elder', 'CBS', 'Tigdumala — Pagtuon sa Kongregasyon sa Bibliya'], ['elder', 'CLP', 'Closing Prayer'], ['elder', 'OP', 'Opening Prayer'],
  ['ms', 'PP1', 'Bahandi — Pakigpulong (10 min.)'], ['ms', 'ENB', 'Espirituwal nga Bahandi (10 min.)'],
  ['ms', 'PP2', 'Magmaepektibo — Pakigpulong (5 min.)'], ['ms', 'CBSR', 'Tig-basa sa Pagtuon sa Kongregasyon'],
  ['ms', 'OP', 'Opening Prayer'], ['ms', 'BR', 'Pagbasa sa Bibliya'], ['bible_reading', 'BR', 'Pagbasa sa Bibliya'],
  ['female', '4E', 'Magmaepektibo — #4 Estudyante'], ['female', '4A', 'Magmaepektibo — #4 Assistant'],
  ['female', '5E', 'Magmaepektibo — #5 Estudyante'], ['female', '5A', 'Magmaepektibo — #5 Assistant'],
  ['female', '6E', 'Magmaepektibo — #6 Estudyante'], ['female', '6A', 'Magmaepektibo — #6 Assistant'],
  ['female', '7E', 'Magmaepektibo — #7 Estudyante'], ['female', '7A', 'Magmaepektibo — #7 Assistant'],
];
let currentView = 'eskedyul';

/* ----------------------------- helpers -------------------------------- */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, attrs = {}, kids = []) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (v != null) n.setAttribute(k, v);
  }
  (Array.isArray(kids) ? kids : [kids]).forEach(c => c != null &&
    n.append(c.nodeType ? c : document.createTextNode(c)));
  return n;
};
const esc = s => (s ?? '').toString().replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2200);
}
const fmtShort = iso => { const d = new Date(iso + 'T00:00:00'); return (d.getMonth() + 1) + '/' + d.getDate(); };
const MONTHS = ['Ene','Peb','Mar','Abr','May','Hun','Hul','Ago','Sep','Okt','Nob','Dis'];
const fmtMonth = iso => MONTHS[new Date(iso + 'T00:00:00').getMonth()];

// ---- auto week-label (continues the sequence from existing weeks) ----
const CEBU_MONTHS = ['ENERO','PEBRERO','MARSO','ABRIL','MAYO','HUNYO','HULYO','AGOSTO','SEPTIYEMBRE','OKTUBRE','NOBYEMBRE','DISYEMBRE'];
function parseLabelEnd(label, year) {
  if (!label) return null;
  const s = label.trim().toUpperCase().replace(/[–—]/g, '-');
  let m = s.match(/^([A-ZÑ]+)\s+(\d+)\s*-\s*([A-ZÑ]+)\s+(\d+)$/);   // cross-month: "SEPTIYEMBRE 28 - OKTUBRE 4"
  if (m) { const sm = CEBU_MONTHS.indexOf(m[1]), em = CEBU_MONTHS.indexOf(m[3]); if (sm < 0 || em < 0) return null; return new Date(em < sm ? year + 1 : year, em, +m[4]); }
  m = s.match(/^([A-ZÑ]+)\s+(\d+)\s*-\s*(\d+)$/);                   // same-month: "OKTUBRE 5-11"
  if (m) { const mm = CEBU_MONTHS.indexOf(m[1]); if (mm < 0) return null; return new Date(year, mm, +m[3]); }
  return null;
}
function parseLabelStart(label, year) {
  if (!label) return null;
  const s = label.trim().toUpperCase().replace(/[–—]/g, '-');
  const m = s.match(/^([A-ZÑ]+)\s+(\d+)/);
  if (!m) return null;
  const mm = CEBU_MONTHS.indexOf(m[1]); if (mm < 0) return null;
  return new Date(year, mm, +m[2]);
}
function fmtWeekLabel(start, end) {
  const sM = CEBU_MONTHS[start.getMonth()], sD = start.getDate(), eM = CEBU_MONTHS[end.getMonth()], eD = end.getDate();
  return start.getMonth() === end.getMonth() ? `${sM} ${sD}-${eD}` : `${sM} ${sD} - ${eM} ${eD}`;
}
function baseYear() {
  const ys = state.assigns.map(a => +String(a.meeting_date).slice(0, 4)).filter(Boolean);
  return ys.length ? Math.max(...ys) : new Date().getFullYear();
}
// the next 7-day week after the latest existing week; falls back to the
// current week when nothing parseable exists yet.
function nextWeekLabel() {
  const mdm = meetingDateMap();
  let maxEnd = null;
  for (const mt of state.meetings) {
    const st = mdm.get(mt.id); if (!st) continue;
    const e = new Date(st); e.setDate(e.getDate() + 6);   // week end = start + 6
    if (!maxEnd || e > maxEnd) maxEnd = e;
  }
  let start;
  if (maxEnd) { start = new Date(maxEnd); start.setDate(start.getDate() + 1); }
  else { start = new Date(); start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); } // this week's Monday
  const end = new Date(start); end.setDate(end.getDate() + 6);
  return fmtWeekLabel(start, end);
}

// ---- per-code colour scheme (consistent everywhere a code is shown) ----
const CODE_COLORS = {
  CH: '#6e40c9', COP: '#8957e5', KP1: '#1f6feb', KP2: '#2f81f7', CBS: '#1a7f37', CLP: '#bf8700', OP: '#9a6700',
  PP1: '#0969da', ENB: '#cf222e', PP2: '#bc4c00', CBSR: '#117964', BR: '#8250df',
  '4E': '#1a7f37', '4A': '#2da44e', '5E': '#0969da', '5A': '#3a86e0',
  '6E': '#bc4c00', '6A': '#e16f24', '7E': '#8250df', '7A': '#8b63e0',
};
function codeColor(code) {
  let bg = CODE_COLORS[code];
  if (!bg) { let h = 0; for (const ch of String(code)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; bg = `hsl(${h % 360} 60% 42%)`; }
  return { bg, fg: '#fff' };
}
function codePill(code) {
  const { bg, fg } = codeColor(code);
  const p = el('span', { class: 'code-pill' }, code);
  p.style.background = bg; p.style.color = fg;
  return p;
}

// codes that are the SAME meeting slot across pools (one per meeting).
// Same-string shared codes (OP, BR) are covered by the cross-pool check itself.
const CODE_EQUIV = [['COP', 'PP1']];  // Treasures 10-min talk: elder=COP, MS=PP1
const equivCodes = code => CODE_EQUIV.find(g => g.includes(code)) || [code];

// one colour per month, for the Eskedyul cards
const MONTH_COLORS = ['#2b5ba7', '#1f8a5b', '#b3541e', '#8957e5', '#0e7490', '#be123c',
  '#a16207', '#4d7c0f', '#9d174d', '#0f766e', '#7c3aed', '#b45309'];
const monthColor = idx => MONTH_COLORS[((idx % 12) + 12) % 12];

// ---- Assign Bahin: empty columns added this session + Thursday helper ----
const extraDates = { elder: new Set(), ms: new Set(), bible_reading: new Set(), female: new Set() };
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// next midweek meeting date (Thursday): 7 days after the latest column, snapped
// to Thursday; or the upcoming Thursday when there are no columns yet.
function nextMeetingDate(dts) {
  let d;
  if (dts.length) { d = new Date(dts[dts.length - 1] + 'T00:00:00'); d.setDate(d.getDate() + 7); }
  else { d = new Date(); }
  d.setDate(d.getDate() + ((4 - d.getDay() + 7) % 7)); // snap forward to Thursday (day 4)
  return isoDate(d);
}

// ---- link a weekly program to the Assign Bahin grid by date ----
// Week labels ("SEPTIYEMBRE 7-13") carry no year, so a single baseYear() applied
// to every label makes Sep–Dec weeks wrap into the next year once Jan assignments
// exist — the grid then showed duplicate columns out of order. Instead we give
// each week its own year: match the week's Thursday (month+day) to the real
// assignment dates, which carry true years; weeks with no assignments yet fall
// back to whichever year lands them nearest the dated weeks. Returns a Map of
// meeting id -> corrected week-start (Monday) Date. Cache resets on loadAll().
let _mdCache = null;
function meetingDateMap() {
  if (_mdCache) return _mdCache;
  const thu = (sm, sd, y) => { const d = new Date(y, sm, sd); d.setDate(d.getDate() + 3); return d; }; // Thursday = Monday + 3
  const parsed = [];
  for (const mt of state.meetings) {
    const st = parseLabelStart(mt.week_label, 2000);
    if (st) parsed.push({ id: mt.id, sm: st.getMonth(), sd: st.getDate() });
  }
  // real assignment Thursdays: (month-day) -> set of years actually used
  const yByMD = new Map();
  for (const a of state.assigns) {
    if (!a.meeting_date) continue;
    const d = new Date(a.meeting_date + 'T00:00:00');
    const k = `${d.getMonth()}-${d.getDate()}`;
    (yByMD.get(k) || yByMD.set(k, new Set()).get(k)).add(d.getFullYear());
  }
  const dated = new Map(), anchors = [];
  // pass 1: weeks whose Thursday matches exactly one real assignment year
  for (const p of parsed) {
    const t0 = thu(p.sm, p.sd, 2000);
    const yrs = yByMD.get(`${t0.getMonth()}-${t0.getDate()}`);
    if (yrs && yrs.size === 1) { const d = thu(p.sm, p.sd, [...yrs][0]); dated.set(p.id, d); anchors.push(d); }
  }
  // pass 2: empty or ambiguous weeks -> the year that lands nearest the dated ones
  const yrs = anchors.length ? anchors.map(d => d.getFullYear()) : [baseYear()];
  const loY = Math.min(...yrs) - 1, hiY = Math.max(...yrs) + 1;
  for (const p of parsed) {
    if (dated.has(p.id)) continue;
    let best = null;
    for (let y = loY; y <= hiY; y++) {
      const d = thu(p.sm, p.sd, y);
      const dist = anchors.length ? Math.min(...anchors.map(a => Math.abs(a - d))) : 0;
      if (!best || dist < best.dist) best = { d, dist };
    }
    dated.set(p.id, best.d);
  }
  // store the week-start (Monday) = Thursday - 3, so the year is always consistent
  const map = new Map();
  for (const [id, th] of dated) { const s = new Date(th); s.setDate(s.getDate() - 3); map.set(id, s); }
  _mdCache = map;
  return map;
}
// the meeting's Thursday = (week start, a Monday) + 3 days.
function meetingThursday(mt) {
  const st = meetingDateMap().get(mt.id);
  if (!st) return null;
  const d = new Date(st); d.setDate(d.getDate() + 3);
  return isoDate(d);
}
// map of code -> member name for everyone assigned on a given date
function codeNameMap(dateIso) {
  const map = {};
  for (const a of state.assigns) {
    if (a.meeting_date === dateIso && a.code) {
      const m = memberById(a.member_id);
      if (m && !map[a.code]) map[a.code] = m.name;
    }
  }
  return map;
}
// which code(s) a program part draws from; kpIdx = running index of KP talks
function partCodes(p, kpIdx) {
  if (p.is_song) return {};
  const t = (p.title || '').toLowerCase();
  if (/pagbasa sa bibliya/.test(t)) return { a: ['BR'] };
  if (/espirituwal nga bahandi/.test(t)) return { a: ['ENB'] };
  if (/pagtuon sa kongregasyon/.test(t)) return { a: ['CBS'], b: ['CBSR'] };
  if (p.section === 'MAGMAEPEKTIBO' && /^\d+$/.test(p.item_no || '')) return { a: [p.item_no + 'E', 'PP2'], b: [p.item_no + 'A'] };
  if (p.section === 'BAHANDI' && p.item_no) return { a: ['PP1', 'COP'] };
  if (p.section === 'KRISTOHANONG PAGKINABUHI' && !p.is_song) return { a: [kpIdx === 0 ? 'KP1' : 'KP2'] };
  return {};
}
// fill mt + parts from the grid; returns how many fields were set. Only fills
// where the grid has someone (never clears existing names).
function autofillFromGrid(mt, parts) {
  const date = meetingThursday(mt);
  if (!date) return 0;
  const map = codeNameMap(date);
  const pick = codes => { for (const c of codes) if (map[c]) return map[c]; return null; };
  // ensure a Magmaepektibo student part exists for each grid number (#4..#7)
  const gridNums = new Set();
  for (const a of state.assigns) if (a.meeting_date === date && a.pool === 'female') { const g = /^(\d)[EA]$/.exec(a.code); if (g) gridNums.add(+g[1]); }
  const needed = gridNums.size ? Math.max(...gridNums) - 3 : 0;   // #4..#max → count
  const defaults = { 4: 3, 5: 4, 6: 5, 7: 4 };
  let count = () => parts.filter(p => p.section === 'MAGMAEPEKTIBO' && !p.is_song).length;
  while (count() < needed) {
    const idxs = parts.map((p, i) => p.section === 'MAGMAEPEKTIBO' && !p.is_song ? i : -1).filter(i => i >= 0);
    const at = idxs.length ? idxs[idxs.length - 1] + 1 : parts.length;
    const num = count() + 4;   // the grid number this part maps to
    parts.splice(at, 0, { section: 'MAGMAEPEKTIBO', item_no: '', title: `Bahin (${defaults[num] || 3} min.)`, setting: '', assignee_role: 'Estudyante', assistant_role: 'Assistant', is_song: false });
  }
  renumberParts(parts);
  let n = 0;
  const set = (obj, key, val) => { if (val) { obj[key] = val; n++; } };
  set(mt, 'chairman', map['CH']);
  set(mt, 'opening_prayer', map['OP']);
  set(mt, 'closing_prayer', map['CLP']);
  let kpIdx = 0;
  for (const p of parts) {
    const cc = partCodes(p, kpIdx);
    if (p.section === 'KRISTOHANONG PAGKINABUHI' && !p.is_song && !/pagtuon/.test((p.title || '').toLowerCase())) kpIdx++;
    if (cc.a) set(p, 'assignee', pick(cc.a));
    if (cc.b) set(p, 'assistant', pick(cc.b));
  }
  return n;
}

/* ----------------------------- data ----------------------------------- */
async function loadAll() {
  const cid = currentCong.id;
  const g = (t, order) => sb.from(t).select('*').eq('congregation_id', cid).order(order);
  const [m, c, a, mt, pt, mp] = await Promise.all([
    g('members', 'sort'), g('part_codes', 'sort'), g('assignments', 'meeting_date'),
    g('meetings', 'sort'), g('meeting_parts', 'pos'),
    sb.from('member_pools').select('*').order('member_id'),
  ]);
  for (const r of [m, c, a, mt, pt, mp]) if (r.error) throw r.error;
  state.members = m.data; state.codes = c.data; state.assigns = a.data;
  state.meetings = mt.data; state.parts = pt.data;
  _mdCache = null;
  const ids = new Set(state.members.map(x => x.id));
  state.pools = mp.data.filter(p => ids.has(p.member_id));
  applyCongTitle();
}
const memberById = id => state.members.find(x => x.id === id);
const memberByName = nm => state.members.find(x => x.name === nm);
const poolsOf = id => state.pools.filter(p => p.member_id === id);
const codesForPool = pool => state.codes.filter(c => c.pool === pool);
const membersInPool = pool =>
  state.pools.filter(p => p.pool === pool)
    .map(p => ({ ...memberById(p.member_id), note: p.note }))
    .filter(Boolean)
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));

/* program-level fairness: how many program parts each name is assigned */
function programLoad() {
  const map = {};
  for (const p of state.parts) {
    for (const nm of [p.assignee, p.assistant]) if (nm) map[nm] = (map[nm] || 0) + 1;
  }
  return map;
}

/* =========================================================================
   VIEW: ESKEDYUL (prepare weekly program)
   ========================================================================= */
function viewEskedyul() {
  const root = $('#view'); root.innerHTML = '';
  root.append(el('div', { class: 'page-head' }, [
    el('h2', {}, 'Eskedyul sa Midweek nga Tigom'),
    el('div', { class: 'spacer' }),
    el('button', { class: 'btn primary', onclick: () => newMeeting() }, '+ New week'),
  ]));
  const wkStart = m => meetingDateMap().get(m.id) || new Date(0);
  const meetings = [...state.meetings].sort((a, b) => wkStart(b) - wkStart(a) || (b.sort - a.sort)); // latest first
  if (!meetings.length) { root.append(el('p', { class: 'muted' }, 'No weeks yet — click “New week”.')); return; }
  const cards = el('div', { class: 'cards' });
  for (const mt of meetings) {
    const st = meetingDateMap().get(mt.id);
    const col = st ? monthColor(st.getMonth()) : 'var(--muted)';
    const h = el('h3', {}, mt.week_label || '(untitled)');
    h.style.color = col;
    const card = el('div', { class: 'card', onclick: () => editMeeting(mt.id) }, [
      h,
      el('div', { class: 'rd' }, mt.reading || ''),
      el('div', { class: 'meta' }, [
        mt.is_special ? el('span', { class: 'chip warn' }, 'Walay tigom')
                      : el('span', { class: 'chip' }, 'Tsirman: ' + (mt.chairman || '—')),
      ]),
    ]);
    card.style.borderLeft = `5px solid ${col}`;
    if (mt.printed) { card.style.position = 'relative'; card.append(el('span', { class: 'stamp' }, 'PRINTED')); }
    cards.append(card);
  }
  root.append(cards);
}

async function newMeeting() {
  const { data, error } = await sb.from('meetings')
    .insert({ week_label: nextWeekLabel(), sort: (state.meetings.length + 1) * 10, congregation_id: currentCong.id }).select().single();
  if (error) return toast('Error: ' + error.message);
  // standard skeleton
  const skel = [
    ['INTRO', null, 'Introduksyon (1 min.)', null, null, null],
    ['BAHANDI', '1', '[Ulohan sa pakigpulong] (10 min.)', null, null, null],
    ['BAHANDI', '2', 'Espirituwal nga Bahandi (10 min.)', null, null, null],
    ['BAHANDI', '3', 'Pagbasa sa Bibliya (4 min.)', null, 'Estudyante', null],
    ['MAGMAEPEKTIBO', '4', 'Dihang Magsugod ug Panag-estorya (3 min.)', 'PAGPAMALAYBALAY', 'Estudyante', 'Assistant'],
    ['MAGMAEPEKTIBO', '5', 'Dihang Makig-estorya Pag-usab (4 min.)', 'IMPORMAL NGA PAGSANGYAW', 'Estudyante', 'Assistant'],
    ['MAGMAEPEKTIBO', '6', 'Dihang Maghimog Tinun-an (5 min.)', 'PAGPAMALAYBALAY', 'Estudyante', 'Assistant'],
    ['KRISTOHANONG PAGKINABUHI', null, 'Awit', null, null, null, true],
    ['KRISTOHANONG PAGKINABUHI', '7', '[Ibutang ang Ulohan]', null, null, null],
    ['KRISTOHANONG PAGKINABUHI', '8', 'Pagtuon sa Kongregasyon sa Bibliya (30 min.)', null, 'Tigdumala', 'Tagabasa'],
    ['KONKLUSYON', null, 'Konklusyon (3 min.)', null, null, null],
    ['KONKLUSYON', null, 'Awit', null, null, null, true],
  ];
  const rows = skel.map((s, i) => ({
    meeting_id: data.id, pos: i, section: s[0], item_no: s[1], title: s[2],
    setting: s[3], assignee_role: s[4], assistant_role: s[5], is_song: !!s[6], congregation_id: currentCong.id,
  }));
  await sb.from('meeting_parts').insert(rows);
  await loadAll();
  editMeeting(data.id);
}

function editMeeting(id) {
  const mt = state.meetings.find(m => m.id === id);
  if (!mt) return viewEskedyul();
  const parts = state.parts.filter(p => p.meeting_id === id).sort((a, b) => a.pos - b.pos)
    .map(p => ({ ...p }));              // working copy
  const load = programLoad();
  const names = state.members.map(m => m.name).sort();

  const root = $('#view'); root.innerHTML = '';
  // datalist for member suggestions
  const dl = el('datalist', { id: 'memberlist' }, names.map(n => el('option', { value: n })));
  root.append(dl);

  // ---- auto-save (debounced; never re-renders, so the scroll/caret position stays put) ----
  let saveTimer = null, saving = false, pending = false, dirty = false;
  const statusEl = el('span', { class: 'save-status hint' }, '');
  function scheduleSave() { dirty = true; statusEl.textContent = '✎ nag-usab…'; clearTimeout(saveTimer); saveTimer = setTimeout(doSave, 700); }
  async function doSave() {
    clearTimeout(saveTimer);
    if (saving) { pending = true; return; }
    if (!dirty) return;
    saving = true; statusEl.textContent = 'nag-save…';
    const ok = await persistAll();
    saving = false;
    if (ok) {
      dirty = false; statusEl.textContent = 'Na-save ✓';
      // reflect the saved data into state in memory (no reload / no re-render)
      const m = state.meetings.find(x => x.id === id);
      if (m) Object.assign(m, { week_label: mt.week_label, reading: mt.reading, meeting_date: mt.meeting_date || null, is_special: !!mt.is_special, special_text: mt.special_text || null, chairman: mt.chairman, opening_prayer: mt.opening_prayer, closing_prayer: mt.closing_prayer, opening_song: mt.opening_song, printed: !!mt.printed });
      state.parts = state.parts.filter(p => p.meeting_id !== id).concat(parts.map((p, i) => ({ ...p, meeting_id: id, pos: i })));
    } else { statusEl.textContent = '⚠ wala ma-save'; dirty = true; }
    if (pending) { pending = false; doSave(); }
  }

  const printedBtn = el('button', { onclick: () => togglePrinted() });
  root.append(el('div', { class: 'page-head' }, [
    el('button', { class: 'btn ghost', onclick: async () => { await doSave(); viewEskedyul(); } }, '← Back'),
    el('h2', {}, mt.week_label || 'Week'),
    el('div', { class: 'spacer' }),
    statusEl,
    el('button', { class: 'btn', title: 'Kuhaa ang pangalan gikan sa Assign Bahin', onclick: syncNames }, '↻ Pangalan'),
    el('button', { class: 'btn', onclick: () => previewMeeting(mt, parts) }, '👁 Preview'),
    el('button', { class: 'btn', onclick: () => printMeeting(mt, parts) }, '🖨 Print'),
    downloadMenu(mt, parts),
    printedBtn,
    el('button', { class: 'btn danger', onclick: del }, 'Delete'),
  ]));
  function paintPrinted() { printedBtn.className = 'btn' + (mt.printed ? ' primary' : ''); printedBtn.textContent = mt.printed ? '✓ Printed' : 'Markahi Printed'; }
  async function togglePrinted() {
    mt.printed = !mt.printed; paintPrinted();
    const { error } = await sb.from('meetings').update({ printed: mt.printed }).eq('id', id);
    if (error) { mt.printed = !mt.printed; paintPrinted(); return toast('Error: ' + error.message); }
    toast(mt.printed ? 'Markado nga Printed ✓' : 'Gikuha ang Printed');
  }
  paintPrinted();
  // auto-fill names from the grid when the program has none yet
  if (!mt.is_special && !mt.chairman && !mt.opening_prayer && !parts.some(p => p.assignee || p.assistant))
    autofillFromGrid(mt, parts);

  // ---- header fields ----
  const hdr = el('div', { class: 'panel' });
  hdr.addEventListener('input', scheduleSave); hdr.addEventListener('change', scheduleSave);
  const field = (label, key, type = 'text') => {
    const inp = el('input', { type, value: mt[key] ?? '' });
    inp.addEventListener('input', () => { mt[key] = inp.value; });
    return el('label', { class: 'field' }, [el('span', {}, label), inp]);
  };
  // "Awit" is constant; only the number is typed
  const songField = (label, key) => {
    const num = (/(\d+)/.exec(mt[key] || '') || [])[1] || '';
    const inp = el('input', { value: num, placeholder: 'numero', inputmode: 'numeric', style: 'flex:1' });
    inp.addEventListener('input', () => { mt[key] = ('Awit ' + inp.value.trim()).trim(); });
    return el('label', { class: 'field' }, [el('span', {}, label),
      el('div', { class: 'row', style: 'gap:6px;align-items:center' }, [el('span', { style: 'font-weight:700;white-space:nowrap' }, 'Awit'), inp])]);
  };
  const grid2 = el('div', { class: 'hdr-grid' });
  [['Semana (week label)', 'week_label'], ['Teksto nga Tun-an sa Semana', 'reading'],
   ['Tsirman', 'chairman'],
   ['Awit pangbukas', 'opening_song', 'song'], ['Pag-ampo pangbukas', 'opening_prayer'],
   ['Pag-ampo panapos', 'closing_prayer']].forEach(f => {
    const w = el('div', {}, f[2] === 'song' ? songField(f[0], f[1]) : field(...f));
    grid2.append(w);
  });
  hdr.append(grid2);
  // special toggle
  const spWrap = el('div', { style: 'margin-top:8px' });
  const spChk = el('input', { type: 'checkbox' }); spChk.checked = !!mt.is_special;
  const spTxt = el('textarea', { rows: 3, style: 'width:100%;margin-top:6px', placeholder: 'e.g. WALAY MIDWEEK NGA TIGOM — SIRKITONG ASEMBLIYA…' }, mt.special_text || '');
  spTxt.style.display = mt.is_special ? 'block' : 'none';
  spTxt.addEventListener('input', () => mt.special_text = spTxt.value);
  spChk.addEventListener('change', () => { mt.is_special = spChk.checked; spTxt.style.display = spChk.checked ? 'block' : 'none'; });
  spWrap.append(el('label', { class: 'row' }, [spChk, el('span', {}, ' Special week (no midweek meeting / assembly)')]), spTxt);
  hdr.append(spWrap);
  root.append(hdr);

  // ---- parts editor ----
  const ed = el('div', { class: 'ed-grid' });
  ed.addEventListener('input', scheduleSave); ed.addEventListener('change', scheduleSave);
  function addMagma() {
    const idxs = parts.map((p, i) => p.section === 'MAGMAEPEKTIBO' && !p.is_song ? i : -1).filter(i => i >= 0);
    const at = idxs.length ? idxs[idxs.length - 1] + 1 : parts.length;
    parts.splice(at, 0, { section: 'MAGMAEPEKTIBO', item_no: '', title: 'Bag-ong bahin (3 min.)', setting: '', assignee_role: 'Estudyante', assistant_role: 'Assistant', is_song: false });
    scheduleSave(); redraw();
  }
  function addKP() {   // insert a KP part before the Congregation Bible Study (or at section end)
    const cbsIdx = parts.findIndex(p => p.section === 'KRISTOHANONG PAGKINABUHI' && /pagtuon sa kongregasyon/i.test(p.title || ''));
    const kpIdxs = parts.map((p, i) => p.section === 'KRISTOHANONG PAGKINABUHI' ? i : -1).filter(i => i >= 0);
    const at = cbsIdx >= 0 ? cbsIdx : (kpIdxs.length ? kpIdxs[kpIdxs.length - 1] + 1 : parts.length);
    parts.splice(at, 0, { section: 'KRISTOHANONG PAGKINABUHI', item_no: '', title: 'Bag-ong bahin (15 min.)', is_song: false });
    scheduleSave(); redraw();
  }
  function redraw() {
    renumberParts(parts);
    ed.innerHTML = '';
    let lastSec = null;
    const kpAddBtn = () => el('button', { class: 'btn sm', style: 'margin:2px 0 10px', onclick: addKP }, '+ Dugang # (Kristohanong Pagkinabuhi)');
    const isCBS = p => p.section === 'KRISTOHANONG PAGKINABUHI' && /pagtuon sa kongregasyon/i.test(p.title || '');
    const hasCBS = parts.some(isCBS);
    parts.forEach((p, idx) => {
      if (p.section !== lastSec) {
        lastSec = p.section;
        if (SECTION_TITLE[p.section]) {
          const bar = el('div', { class: 'sectionbar' }, SECTION_TITLE[p.section]);
          if (SEC_COLOR[p.section]) { bar.style.background = SEC_COLOR[p.section]; bar.style.color = '#fff'; }
          ed.append(bar);
        }
      }
      // the KP add-button sits just before the Congregation Bible Study, so new
      // Kristohanong parts land between the local needs and the CBS (which stays last)
      if (hasCBS && isCBS(p)) ed.append(kpAddBtn());
      ed.append(partRow(p, idx));
      const endOf = sec => p.section === sec && (idx === parts.length - 1 || parts[idx + 1].section !== sec);
      if (endOf('MAGMAEPEKTIBO'))
        ed.append(el('button', { class: 'btn sm', style: 'margin:2px 0 10px', onclick: addMagma }, '+ Dugang # (Magmaepektibo)'));
      if (!hasCBS && endOf('KRISTOHANONG PAGKINABUHI')) ed.append(kpAddBtn());
    });
    ed.append(el('button', { class: 'btn sm', style: 'margin-top:8px;justify-self:start', onclick: () => {
      parts.push({ section: 'KRISTOHANONG PAGKINABUHI', item_no: '', title: '', is_song: false }); scheduleSave(); redraw();
    } }, '+ Add part'));
  }
  function partRow(p, idx) {
    const f = partFlags(p);
    const body = el('div', { class: 'body' });
    const l1 = el('div', { class: 'ln' });
    // (number is auto-assigned and shown in the left badge)
    // title
    if (p.is_song) {
      // constant "Awit" label + manual number
      const numv = (/(\d+)/.exec(p.title || '') || [])[1] || '';
      const numInp = el('input', { class: 'title', style: 'max-width:110px', value: numv, placeholder: 'numero', inputmode: 'numeric' });
      numInp.addEventListener('input', () => p.title = ('Awit ' + numInp.value.trim()).trim());
      l1.append(el('span', { class: 'hint', style: 'font-weight:700;white-space:nowrap' }, 'Awit'), numInp);
    } else if (f.fixedTitle) {
      p.title = f.gems ? 'Espirituwal nga Bahandi (10 min.)' : 'Pagbasa sa Bibliya (4 min.)';
      l1.append(el('div', { class: 'title', style: 'flex:1;padding:.4em .5em;font-weight:600' }, p.title));
    } else if (f.constMin) {
      const { topic } = splitTime(p.title);
      // a bracketed [placeholder] shows as a greyed prompt, not a value you must delete
      const ph = /^\[(.+)\]$/.exec((topic || '').trim());
      const tInp = el('input', { class: 'title', value: ph ? '' : topic, placeholder: ph ? ph[1] : 'Ulohan sa pakigpulong' });
      tInp.addEventListener('input', () => p.title = withTime(tInp.value, f.constMin));
      if (!ph) p.title = withTime(topic, f.constMin);
      l1.append(tInp, el('span', { class: 'hint', style: 'white-space:nowrap' }, `(${f.constMin} min.)`));
    } else if (f.hasTime) {
      const parsed = splitTime(p.title);
      let topicVal = parsed.topic;
      const timeSel = el('select', {}, PART_TIMES.map(n => el('option', { value: n, ...(n === parsed.min ? { selected: '' } : {}) }, n + ' min.')));
      const apply = () => p.title = withTime(topicVal, +timeSel.value);
      // topic dropdown (6 standard + custom, alphabetical)
      let topics = magmaTopics();
      if (topicVal && !topics.includes(topicVal)) topics.push(topicVal);
      topics = topics.sort((a, b) => a.localeCompare(b));
      const topicSel = el('select', { class: 'title' });
      topicSel.append(el('option', { value: '', ...(topicVal ? {} : { selected: '' }) }, '— pilia ang bahin —'));
      for (const t of topics) topicSel.append(el('option', { value: t, ...(t === topicVal ? { selected: '' } : {}) }, t));
      topicSel.append(el('option', { value: '__new__' }, '➕ Bag-ong bahin…'));
      topicSel.addEventListener('change', () => {
        if (topicSel.value === '__new__') {
          const v = (prompt('Bag-ong bahin:') || '').trim();
          if (v) { addMagmaTopic(v); topicVal = v; apply(); }
          redraw(); return;
        }
        topicVal = topicSel.value; apply();
      });
      if (parsed.min == null) timeSel.value = '3';
      apply();
      timeSel.addEventListener('change', apply);
      l1.append(topicSel, timeSel);
    } else {
      // a bracketed [placeholder] shows as a greyed prompt, not a value you must delete
      const ph = /^\[(.+)\]$/.exec((p.title || '').trim());
      const titleInp = el('input', { class: 'title', value: ph ? '' : (p.title ?? ''), placeholder: ph ? ph[1] : 'Ulohan sa bahin' });
      titleInp.addEventListener('input', () => p.title = titleInp.value);
      l1.append(titleInp);
    }
    // setting (Magmaepektibo students only) — dropdown with a "+ new" option
    if (f.hasSetting) l1.append(settingSelect(p));
    else p.setting = null;
    body.append(l1);
    // line 2: assignee / assistant
    if (f.hasAssignee) body.append(assignLine(p, 'assignee', 'assignee_role', load));
    if (f.hasAssistant) {
      // student parts (#4-#6) and the CBS reader show the assistant/reader field by default
      if (p.assistant == null) p.assistant = '';
      if (!p.assistant_role) p.assistant_role = f.cbs ? 'Tagabasa' : 'Assistant';
      body.append(assignLine(p, 'assistant', 'assistant_role', load));
    } else { p.assistant = null; }
    // controls
    const ctl = el('div', { class: 'ln' }, [
      el('button', { class: 'btn sm', onclick: () => { if (idx > 0) { [parts[idx-1], parts[idx]] = [parts[idx], parts[idx-1]]; scheduleSave(); redraw(); } } }, '↑'),
      el('button', { class: 'btn sm', onclick: () => { if (idx < parts.length-1) { [parts[idx+1], parts[idx]] = [parts[idx], parts[idx+1]]; scheduleSave(); redraw(); } } }, '↓'),
      el('select', { onchange: (e) => { p.section = e.target.value; scheduleSave(); redraw(); } },
        SECTION_ORDER.map(s => el('option', { value: s, ...(s === p.section ? { selected: '' } : {}) }, s))),
      el('button', { class: 'btn sm danger', onclick: () => { parts.splice(idx, 1); scheduleSave(); redraw(); } }, '✕'),
    ]);
    body.append(ctl);
    return el('div', { class: 'part' }, [el('div', { class: 'no' }, p.is_song ? '♪' : (p.item_no || '')), body]);
  }
  redraw();
  root.append(ed);

  function assignLine(p, field, roleField, load) {
    const roleTxt = p[roleField] || (field === 'assignee' ? 'Bahin' : 'Assistant');
    const inp = el('input', { class: 'pick', list: 'memberlist', value: p[field] ?? '', placeholder: 'Pangalan…' });
    const hint = el('span', { class: 'fairness' });
    const upd = () => { const n = load[inp.value]; hint.textContent = inp.value ? ('• ' + (n || 0) + ' bahin karon') : ''; };
    inp.addEventListener('input', () => { p[field] = inp.value; upd(); });
    upd();
    return el('div', { class: 'assignline' }, [el('span', { class: 'role' }, roleTxt + ':'), inp, hint]);
  }

  async function persistAll() {
    const { error: e1 } = await sb.from('meetings').update({
      week_label: mt.week_label, reading: mt.reading, meeting_date: mt.meeting_date || null,
      is_special: !!mt.is_special, special_text: mt.special_text || null,
      chairman: mt.chairman, opening_prayer: mt.opening_prayer, closing_prayer: mt.closing_prayer,
      opening_song: mt.opening_song, printed: !!mt.printed,
    }).eq('id', id);
    if (e1) { toast('Error: ' + e1.message); return false; }
    await sb.from('meeting_parts').delete().eq('meeting_id', id);
    const rows = parts.map((p, i) => ({
      meeting_id: id, pos: i, section: p.section, item_no: p.item_no || null, title: p.title || null,
      setting: p.setting || null, assignee: p.assignee || null, assignee_role: p.assignee_role || null,
      assistant: p.assistant || null, assistant_role: p.assistant_role || null, is_song: !!p.is_song, congregation_id: currentCong.id,
    }));
    if (rows.length) { const { error: e2 } = await sb.from('meeting_parts').insert(rows); if (e2) { toast('Error: ' + e2.message); return false; } }
    return true;
  }
  async function syncNames() {
    const n = autofillFromGrid(mt, parts);
    if (!n) return toast('Walay assignment sa grid para niini nga semana');
    if (await persistAll()) { await loadAll(); toast(n + ' ka pangalan na-sync ✓'); editMeeting(id); }
  }
  async function del() {
    if (!confirm('Delete this week’s program?')) return;
    await sb.from('meetings').delete().eq('id', id);
    await loadAll(); toast('Deleted'); viewEskedyul();
  }
}

/* ---- printable sheet (A4, matches the posted layout) ---- */
const SEC_COLOR = { BAHANDI: '#2b5ba7', MAGMAEPEKTIBO: '#c0601f', 'KRISTOHANONG PAGKINABUHI': '#c21f24' };
const BARRED = new Set(['BAHANDI', 'MAGMAEPEKTIBO', 'KRISTOHANONG PAGKINABUHI']);
const PART_TIMES = [1, 2, 3, 4, 5];

// Magmaepektibo setting dropdown (fixed list + custom ones kept in localStorage)
const BASE_SETTINGS = ['N/A', 'PAGPAMALAYBALAY', 'IMPORMAL NGA PAGSANGYAW', 'PASUNDAYAG', 'PUBLIKONG PAGSANGYAW'];
function customSettings() { try { return JSON.parse(localStorage.getItem('mw_settings') || '[]'); } catch { return []; } }
function addCustomSetting(v) { const c = customSettings(); if (!c.includes(v)) { c.push(v); try { localStorage.setItem('mw_settings', JSON.stringify(c)); } catch {} } }
// Magmaepektibo part-title dropdown (fixed list + custom, alphabetical)
const MAGMA_TOPICS = ['Dihang Magsugod ug Panag-estorya', 'Dihang Makig-estorya Pag-usab', 'Dihang Maghimog Tinun-an', 'Unsay Imong Isulti?', 'Pagpatin-aw sa Imong Tinuohan', 'Pakigpulong'];
function customMagmaTopics() { try { return JSON.parse(localStorage.getItem('mw_magma_topics') || '[]'); } catch { return []; } }
function addMagmaTopic(v) { const c = customMagmaTopics(); if (!c.includes(v)) { c.push(v); try { localStorage.setItem('mw_magma_topics', JSON.stringify(c)); } catch {} } }
function magmaTopics() { return [...new Set([...MAGMA_TOPICS, ...customMagmaTopics()])]; }

function settingSelect(p) {
  const cur = p.setting || 'N/A';
  let list = [...new Set([...BASE_SETTINGS, ...customSettings()])];
  if (p.setting && !list.includes(p.setting)) list.push(p.setting);
  list = ['N/A', ...list.filter(x => x !== 'N/A').sort((a, b) => a.localeCompare(b))];
  const sel = el('select', { class: 'setting', style: 'flex:1;min-width:160px' });
  for (const opt of list) sel.append(el('option', { value: opt, ...(opt === cur ? { selected: '' } : {}) }, opt));
  sel.append(el('option', { value: '__new__' }, '➕ Bag-ong setting…'));
  sel.addEventListener('change', () => {
    if (sel.value === '__new__') {
      const v = (prompt('Bag-ong setting:') || '').trim().toUpperCase();
      if (v) { addCustomSetting(v); p.setting = v; }
      sel.replaceWith(settingSelect(p));
      return;
    }
    p.setting = sel.value === 'N/A' ? null : sel.value;
  });
  return sel;
}

// split "Topic (10 min.)" into {topic, min}; rebuild with withTime()
function splitTime(title) {
  const m = /^(.*?)\s*\((\d+)\s*min\.?\)\s*$/i.exec(title || '');
  return m ? { topic: m[1].trim(), min: +m[2] } : { topic: (title || '').trim(), min: null };
}
const withTime = (topic, min) => (topic || '').trim() + (min ? ` (${min} min.)` : '');

// renumber the numbered parts (skip songs / Introduksyon / Konklusyon) 1..N in order
function renumberParts(parts) {
  let n = 0;
  for (const p of parts) {
    if (p.is_song) continue;
    const t = (p.title || '').toLowerCase();
    if (p.section === 'INTRO' || /introduksyon/.test(t) || p.section === 'KONKLUSYON' || /konklusyon/.test(t)) continue;
    p.item_no = String(++n);
  }
}

// what inputs a program part needs, from its section + title
function partFlags(p) {
  const t = (p.title || '').toLowerCase();
  const reading = /pagbasa sa bibliya/.test(t);
  const gems = /espirituwal nga bahandi/.test(t);
  const cbs = /pagtuon sa kongregasyon/.test(t);
  const student = p.section === 'MAGMAEPEKTIBO' && !p.is_song;
  const treasures = p.section === 'BAHANDI' && !gems && !reading && !p.is_song && !!p.item_no;
  const intro = p.section === 'INTRO' || /introduksyon/.test(t);
  const konk = p.section === 'KONKLUSYON' && !p.is_song;
  return {
    reading, gems, cbs, student, treasures, intro, konk,
    hasAssignee: !p.is_song && !intro && !konk,
    hasSetting: student,
    hasAssistant: student || cbs,
    hasTime: student,
    constMin: treasures ? 10 : (gems ? 10 : (reading ? 4 : null)),
    fixedTitle: gems || reading,
  };
}
function meetingSheetHTML(mt, parts) {
  const h = [];
  const preRow = (text, bold, trCls) => `<tr class="${trCls || ''}"><td class="num"></td><td colspan="3" class="pre${bold ? ' song' : ''}">${esc(text)}</td></tr>`;
  const nmRow = (num, title, titleCls, role, name, trCls) => {
    // when there's no role label, let the title use the role column too (wider)
    const mid = role
      ? `<td class="ttl2 ${titleCls || ''}">${esc(title || '')}</td><td class="role">${esc(role)}</td>`
      : `<td class="ttl2 ${titleCls || ''}" colspan="2">${esc(title || '')}</td>`;
    return `<tr class="${trCls || ''}"><td class="num">${esc(num || '')}</td>${mid}<td class="nm2">${esc(name || '')}</td></tr>`;
  };

  h.push('<div class="sheet">');
  h.push(`<div class="hdr"><div class="cong">${esc(congForPrint())}</div>${congAddress() ? `<div class="addr">${esc(congAddress())}</div>` : ''}<div class="ttl">ESKEDYUL SA MIDWEEK NGA TIGOM</div></div>`);

  h.push('<div class="meta"><div class="left">');
  h.push(`<div class="wk">${esc(mt.week_label || '')}</div>`);
  if (mt.reading) h.push(`<div class="rd">${esc(mt.reading)}</div>`);
  h.push('</div>');
  // Tsirman / opening Pag-ampo now sit on the Awit / Introduksyon rows below
  h.push('</div>');

  if (mt.is_special) {
    h.push(`<div class="special">${esc(mt.special_text || 'WALAY MIDWEEK NGA TIGOM').replace(/\n/g, '<br>')}</div></div>`);
    return h.join('');
  }

  h.push('<table class="prog">');
  // opening song row carries the Tsirman on the right
  if (mt.opening_song || mt.chairman)
    h.push(nmRow('', mt.opening_song || '', 'song ind', mt.chairman ? 'Tsirman:' : '', mt.chairman || ''));
  const barred = new Set();
  let introDone = false;
  for (const p of parts) {
    if (BARRED.has(p.section) && !barred.has(p.section)) {
      barred.add(p.section);
      h.push(`<tr><td colspan="4"><div class="secbar" style="background:${SEC_COLOR[p.section]}">${esc(SECTION_TITLE[p.section])}</div></td></tr>`);
    }

    if (p.is_song) {
      if (p.section === 'KONKLUSYON' && mt.closing_prayer)
        h.push(nmRow('', p.title || 'Awit', 'song ind', 'Pag-ampo:', mt.closing_prayer));
      else h.push(preRow(p.title || 'Awit', true));
      continue;
    }
    if (!p.item_no) {
      const isIntro = p.section === 'INTRO' || /introduksyon/i.test(p.title || '');
      if (isIntro && !introDone) {   // Introduksyon row carries the opening Pag-ampo
        introDone = true;
        h.push(nmRow('', p.title || '', 'ind', mt.opening_prayer ? 'Pag-ampo:' : '', mt.opening_prayer || ''));
      } else {
        h.push(preRow(p.title || '', false, p.section === 'KONKLUSYON' ? 'itm' : ''));
      }
      continue;
    }

    h.push(nmRow(p.item_no, p.title, '', p.assignee_role ? p.assignee_role + ':' : '', p.assignee, 'itm'));
    // second line only when there's a setting or an actual assistant name —
    // no blank "Assistant: ____" lines when nobody is assigned
    if (p.setting || p.assistant) {
      const arole = p.assistant ? (p.assistant_role || 'Assistant') + ':' : '';
      h.push(nmRow('', p.setting || '', 'setting', arole, p.assistant || ''));
    }
  }
  h.push('</table></div>');
  return h.join('');
}
const A4_PRINT_PX = Math.round((297 - 24) / 25.4 * 96);  // printable height, 12mm margins (~1032)
const A4_WIDTH_PX = Math.round((210 - 24) / 25.4 * 96);   // printable width (~703)
// measure the sheet at print proportions; return per-gap px that spreads the
// content down to fill one page (0 when it already fills or would overflow)
function computeExtra(html) {
  const meas = el('div');
  meas.style.cssText = `position:fixed;left:-99999px;top:0;width:${A4_WIDTH_PX}px;background:#fff`;
  meas.innerHTML = html; document.body.appendChild(meas);
  const natural = meas.querySelector('.sheet').scrollHeight;
  const absorbers = meas.querySelectorAll('tr.itm').length + meas.querySelectorAll('.secbar').length;
  let extra = 0;
  if (absorbers > 0 && natural < A4_PRINT_PX * 0.97)
    extra = Math.min(46, (A4_PRINT_PX * 0.97 - natural) / absorbers);
  meas.remove();
  return extra;
}
function printMeeting(mt, parts) {
  const html = meetingSheetHTML(mt, [...parts].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)));
  const root = $('#print-root');
  root.innerHTML = html;
  root.querySelector('.sheet').style.setProperty('--extra', computeExtra(html).toFixed(1) + 'px');
  window.print();
}
function pdfMeeting(mt, parts) {
  if (!window.html2pdf) { toast('PDF library wala pa ma-load — sulayi usab'); return; }
  const html = meetingSheetHTML(mt, [...parts].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)));
  const holder = el('div');
  holder.style.cssText = `position:fixed;left:-10000px;top:0;width:${A4_WIDTH_PX}px;background:#fff`;
  holder.innerHTML = html;
  holder.querySelector('.sheet').style.setProperty('--extra', computeExtra(html).toFixed(1) + 'px');
  document.body.appendChild(holder);
  const fn = `Eskedyul ${mt.week_label || 'tigom'}.pdf`.replace(/[\\/:*?"<>|]/g, '-');
  window.html2pdf().set({
    margin: [12, 8, 12, 8], filename: fn, image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
  }).from(holder.firstElementChild).save().finally(() => holder.remove());
  toast('Gi-download ang PDF…');
}
function imageMeeting(mt, parts) {
  if (!window.html2canvas) { toast('Image library wala pa ma-load — sulayi usab'); return; }
  const html = meetingSheetHTML(mt, [...parts].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)));
  const PAD = 40; // px of white margin around the sheet in the exported image
  const holder = el('div');
  holder.style.cssText = `position:fixed;left:-10000px;top:0;width:${A4_WIDTH_PX + PAD * 2}px;padding:${PAD}px;box-sizing:border-box;background:#fff`;
  holder.innerHTML = html;
  holder.querySelector('.sheet').style.setProperty('--extra', computeExtra(html).toFixed(1) + 'px');
  document.body.appendChild(holder);
  toast('Gi-download ang image…');
  window.html2canvas(holder, { scale: 2, useCORS: true, backgroundColor: '#fff' })
    .then(canvas => {
      const a = el('a', { href: canvas.toDataURL('image/png'), download: `Eskedyul ${mt.week_label || 'tigom'}.png`.replace(/[\\/:*?"<>|]/g, '-') });
      document.body.appendChild(a); a.click(); a.remove();
    })
    .finally(() => holder.remove());
}
// on-screen A4 preview modal
function previewMeeting(mt, parts) {
  const html = meetingSheetHTML(mt, [...parts].sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0)));
  const bg = el('div', { class: 'modal-bg' });
  bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });
  const page = el('div', { class: 'preview-page' });
  page.innerHTML = html;
  page.querySelector('.sheet').style.setProperty('--extra', computeExtra(html).toFixed(1) + 'px');
  const scaler = el('div', { class: 'preview-scaler' }, page);
  const wrap = el('div', { class: 'preview-wrap' }, [
    el('div', { class: 'row', style: 'margin-bottom:10px' }, [
      el('span', { style: 'color:#fff;font-weight:700' }, 'Preview — ' + (mt.week_label || '')),
      el('div', { class: 'spacer' }),
      el('button', { class: 'btn', onclick: () => { bg.remove(); printMeeting(mt, parts); } }, '🖨 Print'),
      el('button', { class: 'btn', onclick: () => bg.remove() }, 'Sirado'),
    ]),
    scaler,
  ]);
  bg.append(wrap); document.body.append(bg);
  // scale the A4 page down to fit the screen width (reading offsetWidth forces layout)
  const avail = scaler.clientWidth, pw = page.offsetWidth;
  const s = Math.min(1, avail / pw);
  if (s < 1) { page.style.transform = `scale(${s})`; scaler.style.height = (page.offsetHeight * s) + 'px'; }
}
// Download ▾ dropdown (PDF / Image)
function downloadMenu(mt, parts) {
  const menu = el('div', { class: 'dl-menu hidden' }, [
    el('button', { class: 'btn block', onclick: () => { menu.classList.add('hidden'); pdfMeeting(mt, parts); } }, 'PDF'),
    el('button', { class: 'btn block', onclick: () => { menu.classList.add('hidden'); imageMeeting(mt, parts); } }, 'Image (PNG)'),
  ]);
  const btn = el('button', { class: 'btn', onclick: (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); } }, '⬇ Download ▾');
  document.addEventListener('click', () => menu.classList.add('hidden'));
  return el('div', { class: 'dl-wrap' }, [btn, menu]);
}

/* =========================================================================
   VIEW: ASSIGN BAHIN (scheduler grid)
   ========================================================================= */
let gridPool = 'elder';
const gridScroll = { left: 0, top: 0 };           // kept across re-renders
let gridHideBefore = '';
try { gridHideBefore = localStorage.getItem('mw_hidebefore') || ''; } catch {}
let gridSelectedDate = null;                       // focused column (date), or null
let gridScrollToSel = false;
function selectColumn(d) { const on = gridSelectedDate !== d; gridSelectedDate = on ? d : null; gridScrollToSel = on; viewAssign(); }
const fmtFull = iso => { const d = new Date(iso + 'T00:00:00'); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; };

// nearest same-pool assignment within <28 days of date d (excluding d itself)
function recencyWarning(memberId, pool, d) {
  const target = new Date(d + 'T00:00:00'); let best = null;
  for (const a of state.assigns) {
    if (a.member_id === memberId && a.pool === pool && a.meeting_date !== d) {
      const diff = Math.abs(new Date(a.meeting_date + 'T00:00:00') - target) / 86400000;
      if (diff < 35 && (!best || diff < best.diff)) best = { date: a.meeting_date, diff, code: a.code };
    }
  }
  return best;
}
// prior dates where two members were an Estudyante/Assistant pair (same #, female pool)
function priorGroupings(m1, m2) {
  const byDate = {};
  for (const a of state.assigns) {
    if (a.pool !== 'female') continue;
    const m = /^(\d)([EA])$/.exec(a.code); if (!m) continue;
    ((byDate[a.meeting_date] ||= {})[m[1]] ||= {})[m[2]] = a.member_id;
  }
  const dates = [];
  for (const [date, nums] of Object.entries(byDate))
    for (const g of Object.values(nums))
      if (g.E && g.A && ((g.E === m1 && g.A === m2) || (g.E === m2 && g.A === m1))) dates.push(date);
  return [...new Set(dates)].sort();
}
// warnings for assigning `code` to `mb` on date `d` (Publishers pool only)
function assignWarnings(mb, d, code) {
  const out = [];
  if (gridPool !== 'female') return out;
  const r = recencyWarning(mb.id, 'female', d);
  if (r) out.push(`⏱ Si ${mb.name} may bahin (${r.code}) niadtong ${fmtFull(r.date)} — ${Math.round(r.diff)} ka adlaw ra ang kalainan, ubos sa 5 ka semana.`);
  const mm = /^(\d)([EA])$/.exec(code);
  if (mm) {
    const partner = mm[1] + (mm[2] === 'E' ? 'A' : 'E');
    const pa = state.assigns.find(a => a.pool === 'female' && a.meeting_date === d && a.code === partner);
    if (pa && pa.member_id !== mb.id) {
      const P = memberById(pa.member_id);
      const g = priorGroupings(mb.id, pa.member_id).filter(x => x !== d);
      if (g.length) out.push(`👥 Si ${mb.name} ug ${P ? P.name : '?'} nag-grupo na niadtong ${g.map(fmtFull).join(', ')}.`);
    }
    // same role twice in a row (Estudyante→Estudyante or Assistant→Assistant)
    const prior = state.assigns
      .filter(a => a.member_id === mb.id && a.pool === 'female' && a.meeting_date < d)
      .sort((a, b) => b.meeting_date.localeCompare(a.meeting_date))[0];
    const pm = prior && /^\d([EA])$/.exec(prior.code);
    if (pm && pm[1] === mm[2]) {
      if (mm[2] === 'E')
        out.push(`📘 Si ${mb.name} kay Estudyante (${prior.code}) na niadtong ${fmtFull(prior.meeting_date)} — kini Estudyante (${code}) na usab, wala pa Assistant (A).`);
      else
        out.push(`📗 Si ${mb.name} kay Assistant (${prior.code}) na niadtong ${fmtFull(prior.meeting_date)} — kini Assistant (${code}) na usab, wala pa Estudyante (E).`);
    }
  }
  return out;
}
// styled yes/no modal, resolves true/false
function confirmModal(title, lines, yesLabel = 'Padayon', noLabel = 'Kanselahon') {
  return new Promise(resolve => {
    const bg = el('div', { class: 'modal-bg' });
    const done = v => { bg.remove(); resolve(v); };
    bg.addEventListener('click', e => { if (e.target === bg) done(false); });
    bg.append(el('div', { class: 'modal' }, [
      el('h3', {}, title),
      ...lines.map(l => el('p', { class: 'warnline' }, l)),
      el('div', { class: 'row', style: 'margin-top:14px' }, [
        el('div', { class: 'spacer' }),
        el('button', { class: 'btn', onclick: () => done(false) }, noLabel),
        el('button', { class: 'btn primary', onclick: () => done(true) }, yesLabel),
      ]),
    ]));
    document.body.append(bg);
  });
}

// a member already has an Elders/MS part that same week → can't take a Publishers part
function busyElsewhere(memberId, d) {
  return state.assigns.find(a => a.member_id === memberId && a.meeting_date === d && (a.pool === 'elder' || a.pool === 'ms'));
}
// a member who also serves in Elders/MS (the male publishers) is exempt from the
// Publishers 4-column recency lock — only the same-week Elders/MS conflict blocks them
function inElderOrMs(memberId) {
  return state.pools.some(p => p.member_id === memberId && (p.pool === 'elder' || p.pool === 'ms'));
}
// weeks since the member's last task (ANY pool) up to the reference date; Infinity if none
function weeksSinceLastTask(memberId, refIso) {
  const past = state.assigns
    .filter(a => a.member_id === memberId && a.code && a.meeting_date <= refIso)
    .map(a => a.meeting_date).sort();
  if (!past.length) return Infinity;
  return (new Date(refIso + 'T00:00:00') - new Date(past[past.length - 1] + 'T00:00:00')) / (7 * 86400000);
}
function viewAssign() {
  const root = $('#view'); root.innerHTML = '';
  root.append(el('div', { class: 'page-head' }, [
    el('h2', {}, 'Assign Bahin'),
    el('div', { class: 'spacer' }),
    el('div', { class: 'row' }, POOLS.map(p =>
      el('button', { class: 'tab' + (p.key === gridPool ? ' active' : ''), onclick: () => { gridPool = p.key; gridSelectedDate = null; viewAssign(); } }, p.label))),
  ]));

  // columns come from: existing assignments + session-added weeks + every
  // (non-special) Eskedyul week's Thursday, so a New Week shows up here too.
  const allDates = new Set([
    ...state.assigns.filter(a => a.pool === gridPool).map(a => a.meeting_date),
    ...extraDates[gridPool],
    ...state.meetings.filter(m => !m.is_special).map(m => meetingThursday(m)).filter(Boolean),
  ]);
  let dates = [...allDates].sort();
  const hiddenCount = gridHideBefore ? dates.filter(d => d < gridHideBefore).length : 0;
  if (gridHideBefore) dates = dates.filter(d => d >= gridHideBefore);
  const members = membersInPool(gridPool);
  const cell = (mid, d) => state.assigns.find(a => a.member_id === mid && a.pool === gridPool && a.meeting_date === d);

  const hideInp = el('input', { type: 'date', value: gridHideBefore, title: 'Itago ang mga semana una niini nga petsa', style: 'padding:.3em .4em;font-size:.85em' });
  hideInp.addEventListener('change', () => {
    gridHideBefore = hideInp.value;
    try { gridHideBefore ? localStorage.setItem('mw_hidebefore', gridHideBefore) : localStorage.removeItem('mw_hidebefore'); } catch {}
    viewAssign();
  });
  const selActive = !!gridSelectedDate && dates.includes(gridSelectedDate);
  const selIdx = selActive ? dates.indexOf(gridSelectedDate) : -1;
  const lastIsSel = selActive && selIdx === dates.length - 1;
  const bar = el('div', { class: 'panel row' }, [
    el('span', { class: 'hint' }, selActive
      ? `Gipili: ${fmtShort(gridSelectedDate)} · i-klik ra ang mga selda niini nga kolum`
      : `${members.length} eligible · ${dates.length} weeks${hiddenCount ? ` · ${hiddenCount} tago` : ''} · i-klik ang ulohan sa petsa aron pilion ang kolum`),
    el('div', { class: 'spacer' }),
    selActive ? el('button', { class: 'btn sm', onclick: () => editColumnDate(gridSelectedDate) }, 'Usba petsa') : null,
    selActive ? el('button', { class: 'btn sm', onclick: () => { gridSelectedDate = null; viewAssign(); } }, '✕ Tangtanga pili') : null,
    el('span', { class: 'hint' }, 'Itago una sa:'), hideInp,
    gridHideBefore ? el('button', { class: 'btn sm', onclick: () => { gridHideBefore = ''; try { localStorage.removeItem('mw_hidebefore'); } catch {} viewAssign(); } }, 'Ipakita tanan') : null,
    el('button', { class: 'btn sm', onclick: addWeek }, '+ Add week'),
    el('button', { class: 'btn sm', onclick: addToPool }, '+ Add member'),
  ]);
  root.append(bar);

  const tbl = el('table', { class: 'grid' });
  // header
  const thr = el('tr', {}, [el('th', { class: 'name' }, 'ELIGIBLES'), el('th', { class: 'cnt' }, 'Σ')]);
  let lastMonth = null;
  for (const d of dates) {
    const mo = fmtMonth(d);
    const th = el('th', { class: 'datehdr' + (d === gridSelectedDate ? ' sel-col' : ''), title: 'I-klik aron pilion kini nga kolum' }, fmtShort(d));
    th.addEventListener('click', () => selectColumn(d));
    if (mo !== lastMonth) { if (d !== gridSelectedDate) th.classList.add('month-sep'); lastMonth = mo; }
    thr.append(th);
  }
  if (lastIsSel) thr.append(el('th', { class: 'spacer-col' }));
  tbl.append(el('thead', {}, thr));
  // body
  const tb = el('tbody');
  const refIso = isoDate(new Date());
  // task dates per member (any pool) for the "4 columns before selected" check
  const taskDates = {};
  for (const a of state.assigns) if (a.code) (taskDates[a.member_id] ||= new Set()).add(a.meeting_date);
  const overdueBeforeSel = mid => {
    if (selIdx < 0) return false;
    const s = taskDates[mid] || new Set(); let last = -1;
    for (let j = 0; j < selIdx; j++) if (s.has(dates[j])) last = j;
    return (selIdx - last) >= 5;   // due if no bahin in the 5 columns before
  };
  for (const mb of members) {
    const total = state.assigns.filter(a => a.member_id === mb.id && a.pool === gridPool).length;
    const overdue = selActive ? overdueBeforeSel(mb.id) : (weeksSinceLastTask(mb.id, refIso) > 4);
    const nameTd = el('td', { class: 'name' + (overdue ? ' overdue' : ''), title: overdue ? (selActive ? 'Walay bahin sulod sa 5 ka semana una sa gipili' : 'Walay bahin sulod sa 4+ ka semana') : (mb.note || '') }, [mb.name, mb.note ? el('span', { class: 'sub' }, mb.note) : null]);
    const tr = el('tr', { class: overdue ? 'overdue-row' : '' }, [nameTd, el('td', { class: 'cnt' }, String(total))]);
    for (const d of dates) {
      const isSel = d === gridSelectedDate;
      const offSel = selActive && !isSel;
      const c = cell(mb.id, d);
      const busy = (gridPool === 'female' && !c) ? busyElsewhere(mb.id, d) : null;
      // in the selected column, only "due" members (no bahin in the 4 columns
      // before) may be assigned; recently-used names are locked. Members who
      // also serve in Elders/MS are exempt from the 4-column rule (only the
      // same-week Elders/MS conflict blocks them).
      const crossPool = gridPool === 'female' && inElderOrMs(mb.id);
      const assignableSel = isSel && !c && !busy && (overdue || crossPool);
      const recentLock = isSel && !c && !busy && !overdue && !crossPool;
      const td = el('td', { class: 'cell' + (busy ? ' blocked' : '') + (assignableSel ? ' sel-col' : '') + (recentLock ? ' recent-lock' : '') + (offSel ? ' off-col' : '') });
      if (c && c.code) td.append(codePill(c.code));
      else if (busy) { td.append(el('span', { class: 'lock' }, '🔒')); td.title = `May bahin na sa ${POOL_LABEL[busy.pool]} (${busy.code})`; }
      else if (recentLock) { td.append(el('span', { class: 'lock' }, '·')); td.title = 'May bahin sulod sa 5 ka semana una niini'; }
      td.addEventListener('click', () => {
        if (offSel) return toast(`Gipili ang kolum nga ${fmtShort(gridSelectedDate)} — kana ra ang pwede assign-an`);
        if (recentLock) return toast(`Si ${mb.name} may bahin sulod sa 5 ka semana — dili pa pwede`);
        if (busy) return toast(`Si ${mb.name} may bahin na sa ${POOL_LABEL[busy.pool]} (${busy.code}) niini nga semana`);
        pickCode(mb, d, c);
      });
      tr.append(td);
    }
    if (lastIsSel) tr.append(el('td', { class: 'spacer-col' }));
    tb.append(tr);
  }
  tbl.append(tb);
  // top horizontal scrollbar (mirrors the grid) + keep scroll position on re-render
  const topScroll = el('div', { class: 'gridscroll-top' }, el('div', { class: 'gridscroll-inner' }));
  const gridwrap = el('div', { class: 'gridwrap' }, tbl);
  root.append(topScroll, gridwrap);
  gridwrap.addEventListener('scroll', () => {
    topScroll.scrollLeft = gridwrap.scrollLeft;
    gridScroll.left = gridwrap.scrollLeft; gridScroll.top = gridwrap.scrollTop;
  });
  topScroll.addEventListener('scroll', () => { gridwrap.scrollLeft = topScroll.scrollLeft; });
  // reading scrollWidth forces layout, so this works without waiting for a frame
  topScroll.firstChild.style.width = gridwrap.scrollWidth + 'px';
  gridwrap.scrollLeft = gridScroll.left; gridwrap.scrollTop = gridScroll.top;
  topScroll.scrollLeft = gridScroll.left;
  // when a column was just selected, bring it into view so its date is visible
  if (gridScrollToSel && selActive) {
    const selTh = tbl.querySelector('thead th.datehdr.sel-col');
    if (selTh) {
      const nameW = tbl.querySelector('thead th.name')?.offsetWidth || 170;
      const want = selTh.offsetLeft - nameW - 80;
      gridwrap.scrollLeft = Math.max(0, Math.min(want, gridwrap.scrollWidth - gridwrap.clientWidth));
      topScroll.scrollLeft = gridwrap.scrollLeft; gridScroll.left = gridwrap.scrollLeft;
    }
    gridScrollToSel = false;
  }

  function pickCode(mb, d, existing) {
    const codes = codesForPool(gridPool);
    const bg = el('div', { class: 'modal-bg' });
    const close = () => bg.remove();
    bg.addEventListener('click', e => { if (e.target === bg) close(); });
    const counts = Object.fromEntries(codes.map(c =>
      [c.code, state.assigns.filter(a => a.member_id === mb.id && a.pool === gridPool && a.code === c.code).length]));
    // a code already used by someone else in this column — in ANY pool, or an
    // equivalent code (e.g. COP/PP1) — can't be re-picked
    const onDate = state.assigns.filter(a => a.meeting_date === d && a.member_id !== mb.id && a.code);
    const taken = {};
    for (const c of codes) {
      const group = equivCodes(c.code);
      const hit = onDate.find(a => group.includes(a.code));
      if (hit) taken[c.code] = memberById(hit.member_id)?.name || '';
    }
    const choose = async (code) => {
      if (taken[code]) return;
      const warns = assignWarnings(mb, d, code);
      if (warns.length) { const ok = await confirmModal('Pahimangno', warns); if (!ok) return; }
      await setCell(mb.id, d, code); close();
    };
    const btns = el('div', { class: 'codebtns' }, codes.map(c => {
      const used = taken[c.code];
      const btn = el('button', {
        onclick: () => choose(c.code),
        ...(used ? { disabled: '', title: 'Gihatag na kang ' + used } : {}),
      }, [codePill(c.code), ' ', el('span', { class: 'fairness' }, used ? '✓ ' + used : `(${counts[c.code]})`)]);
      if (used) btn.style.opacity = '.45';
      return btn;
    }));
    const m = el('div', { class: 'modal' }, [
      el('h3', {}, `${mb.name} — ${fmtShort(d)}`),
      el('div', { class: 'hint' }, POOL_LABEL[gridPool] + ' · number in () = times already given this code'),
      btns,
      el('div', { class: 'row' }, [
        existing ? el('button', { class: 'btn danger', onclick: async () => { await clearCell(mb.id, d); close(); } }, 'Clear') : null,
        el('div', { class: 'spacer' }),
        el('button', { class: 'btn', onclick: close }, 'Cancel'),
      ]),
    ]);
    bg.append(m); document.body.append(bg);
  }
  async function setCell(mid, d, code) {
    const { error } = await sb.from('assignments')
      .upsert({ member_id: mid, pool: gridPool, meeting_date: d, code, congregation_id: currentCong.id }, { onConflict: 'member_id,pool,meeting_date' });
    if (error) return toast('Error: ' + error.message);
    await loadAll(); viewAssign();
  }
  async function clearCell(mid, d) {
    await sb.from('assignments').delete().match({ member_id: mid, pool: gridPool, meeting_date: d });
    await loadAll(); viewAssign();
  }
  // auto-add the next Thursday as a new (empty) column — no prompt
  function addWeek() {
    const next = nextMeetingDate(dates);
    if (dates.includes(next)) { toast('Naa na: ' + fmtShort(next)); return; }
    extraDates[gridPool].add(next);
    toast('Gidugang: ' + fmtShort(next));
    viewAssign();
  }
  // click a column date to change it (moves any assignments in that column)
  async function editColumnDate(oldDate) {
    const v = prompt('Petsa sa tigom (YYYY-MM-DD):', oldDate);
    if (v == null) return;
    const nv = v.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nv)) { toast('Format: YYYY-MM-DD'); return; }
    if (nv === oldDate) return;
    if (dates.includes(nv)) { toast('Naa nay petsa nga ' + fmtShort(nv)); return; }
    const { error } = await sb.from('assignments').update({ meeting_date: nv })
      .match({ pool: gridPool, meeting_date: oldDate });
    if (error) return toast('Error: ' + error.message);
    const s = extraDates[gridPool]; if (s.has(oldDate)) { s.delete(oldDate); s.add(nv); }
    await loadAll(); viewAssign();
  }
  async function addToPool() {
    const name = prompt('Member name (existing or new):'); if (!name) return;
    let mb = memberByName(name.trim());
    if (!mb) { const { data } = await sb.from('members').insert({ name: name.trim(), sort: state.members.length, congregation_id: currentCong.id }).select().single(); mb = data; }
    await sb.from('member_pools').upsert({ member_id: mb.id, pool: gridPool }, { onConflict: 'member_id,pool' });
    await loadAll(); viewAssign();
  }
}

/* =========================================================================
   VIEW: MEMBERS
   ========================================================================= */
function viewMembers() {
  const root = $('#view'); root.innerHTML = '';
  root.append(el('div', { class: 'page-head' }, [
    el('h2', {}, 'Members'), el('div', { class: 'spacer' }),
    el('button', { class: 'btn primary', onclick: () => editMember(null) }, '+ Add member'),
  ]));
  const tbl = el('table', { class: 'list' });
  tbl.append(el('thead', {}, el('tr', {}, [el('th', {}, 'Name'), el('th', {}, 'Pools'), el('th', {}, 'Active'), el('th', {}, '')])));
  const tb = el('tbody');
  for (const mb of [...state.members].sort((a, b) => a.name.localeCompare(b.name))) {
    const chips = poolsOf(mb.id).map(p => el('span', { class: 'chip', title: p.note || '' }, POOL_LABEL[p.pool] + (p.note ? ' *' : '')));
    tb.append(el('tr', {}, [
      el('td', {}, mb.name),
      el('td', {}, el('div', { class: 'row' }, chips.length ? chips : [el('span', { class: 'muted' }, '—')])),
      el('td', {}, mb.active ? '✓' : '—'),
      el('td', {}, el('button', { class: 'btn sm', onclick: () => editMember(mb.id) }, 'Edit')),
    ]));
  }
  tbl.append(tb); root.append(el('div', { class: 'panel' }, tbl));
}
function editMember(id) {
  const mb = id ? state.members.find(m => m.id === id) : { name: '', active: true };
  const myPools = id ? poolsOf(id) : [];
  const bg = el('div', { class: 'modal-bg' }); const close = () => bg.remove();
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  const nameInp = el('input', { value: mb.name }); const actChk = el('input', { type: 'checkbox' }); actChk.checked = mb.active;
  const poolRows = POOLS.map(p => {
    const found = myPools.find(x => x.pool === p.key);
    const chk = el('input', { type: 'checkbox' }); chk.checked = !!found;
    const note = el('input', { value: found?.note || '', placeholder: 'note e.g. ENB only' });
    return { p, chk, note, row: el('label', { class: 'row', style: 'margin:4px 0' }, [chk, el('span', { style: 'min-width:190px' }, p.label), note]) };
  });
  const m = el('div', { class: 'modal' }, [
    el('h3', {}, id ? 'Edit member' : 'Add member'),
    el('label', { class: 'field' }, [el('span', {}, 'Name'), nameInp]),
    el('div', {}, poolRows.map(r => r.row)),
    el('label', { class: 'row', style: 'margin-top:6px' }, [actChk, el('span', {}, ' Active')]),
    el('div', { class: 'row', style: 'margin-top:12px' }, [
      id ? el('button', { class: 'btn danger', onclick: async () => { if (confirm('Delete member and all their data?')) { await sb.from('members').delete().eq('id', id); await loadAll(); close(); viewMembers(); } } }, 'Delete') : null,
      el('div', { class: 'spacer' }),
      el('button', { class: 'btn', onclick: close }, 'Cancel'),
      el('button', { class: 'btn primary', onclick: save }, 'Save'),
    ]),
  ]);
  bg.append(m); document.body.append(bg);
  async function save() {
    const name = nameInp.value.trim(); if (!name) return toast('Name required');
    let mid = id;
    if (id) await sb.from('members').update({ name, active: actChk.checked }).eq('id', id);
    else { const { data, error } = await sb.from('members').insert({ name, active: actChk.checked, sort: state.members.length, congregation_id: currentCong.id }).select().single(); if (error) return toast('Error: ' + error.message); mid = data.id; }
    for (const r of poolRows) {
      if (r.chk.checked) await sb.from('member_pools').upsert({ member_id: mid, pool: r.p.key, note: r.note.value.trim() || null }, { onConflict: 'member_id,pool' });
      else await sb.from('member_pools').delete().match({ member_id: mid, pool: r.p.key });
    }
    await loadAll(); close(); toast('Saved ✓'); viewMembers();
  }
}

/* =========================================================================
   VIEW: LEGEND (part codes)
   ========================================================================= */
function viewLegend() {
  const root = $('#view'); root.innerHTML = '';
  root.append(el('div', { class: 'page-head' }, [el('h2', {}, 'Legend — Part codes'), el('div', { class: 'spacer' }),
    el('button', { class: 'btn primary', onclick: addCode }, '+ Add code')]));
  for (const pool of POOLS) {
    const codes = codesForPool(pool.key); if (!codes.length) continue;
    const tbl = el('table', { class: 'list' });
    tbl.append(el('thead', {}, el('tr', {}, [el('th', { style: 'width:70px' }, 'Code'), el('th', {}, 'Label'), el('th', { style: 'width:40px' }, '')])));
    const tb = el('tbody');
    for (const c of codes) {
      const inp = el('input', { value: c.label, style: 'width:100%' });
      inp.addEventListener('change', async () => { await sb.from('part_codes').update({ label: inp.value, needs_review: false }).eq('id', c.id); c.label = inp.value; toast('Saved ✓'); });
      tb.append(el('tr', {}, [
        el('td', {}, [codePill(c.code), c.needs_review ? el('span', { class: 'chip warn', style: 'margin-left:4px' }, '?') : null]),
        el('td', {}, inp),
        el('td', {}, el('button', { class: 'btn sm danger', onclick: async () => { if (confirm('Delete code ' + c.code + '?')) { await sb.from('part_codes').delete().eq('id', c.id); await loadAll(); viewLegend(); } } }, '✕')),
      ]));
    }
    tbl.append(tb);
    root.append(el('div', { class: 'panel' }, [el('h3', { style: 'margin:.2em 0 .5em' }, pool.label), tbl]));
  }
  async function addCode() {
    const pool = prompt('Pool (elder / ms / bible_reading / female):'); if (!POOL_LABEL[pool]) return toast('Unknown pool');
    const code = prompt('Code (e.g. KP1):'); if (!code) return;
    const label = prompt('Label:') || code;
    await sb.from('part_codes').insert({ pool, code: code.trim(), label, sort: state.codes.length, congregation_id: currentCong.id }); await loadAll(); viewLegend();
  }
}

/* ----------------------------- router --------------------------------- */
/* =========================================================================
   VIEW: SETTINGS
   ========================================================================= */
let settingsTab = 'cong', registerTab = 'new';
function subTabBar(tabs, active, pick) {
  return el('div', { class: 'row subtabs', style: 'gap:4px;margin-bottom:12px;flex-wrap:wrap' },
    tabs.map(([k, l]) => el('button', { class: 'tab' + (active === k ? ' active' : ''), onclick: () => pick(k) }, l)));
}
function viewSettings() {
  const root = $('#view'); root.innerHTML = '';
  const isAdmin = currentUser?.role === 'admin';
  root.append(el('div', { class: 'page-head' }, [el('h2', {}, 'Settings'), el('div', { class: 'spacer' }),
    el('span', { class: 'hint' }, currentUser ? `${currentUser.full_name || currentUser.username} · ${currentUser.role}` : '')]));
  if (!isAdmin) { renderCongEditor(root); return; }
  root.append(subTabBar(
    [['cong', 'Kini nga Kongregasyon'], ['register', 'I-rehistro ang Bag-ong Kongregasyon'], ['users', 'Users']],
    settingsTab, k => { settingsTab = k; viewSettings(); }));
  if (settingsTab === 'cong') renderCongEditor(root);
  else if (settingsTab === 'register') renderRegister(root);
  else { const p = el('div', { class: 'panel' }, [el('h3', { style: 'margin:.1em 0 .6em' }, 'Users (Username + PIN)')]); root.append(p); loadUsers(p); }
}
function renderCongEditor(root) {
  const nameInp = el('input', { value: congName() });
  const addrInp = el('input', { value: congAddress() });
  async function saveCong() {
    const name = nameInp.value.trim() || currentCong.name, addr = addrInp.value.trim() || null;
    const { error } = await sb.from('congregations').update({ name, address: addr }).eq('id', currentCong.id);
    if (error) return toast('Error: ' + error.message);
    currentCong.name = name; currentCong.address = addr; applyCongTitle();
    const chip = $('#user-chip'); if (chip && currentUser) chip.textContent = currentUser.full_name || currentUser.username;
    toast('Saved ✓');
  }
  root.append(el('div', { class: 'panel' }, [
    el('h3', { style: 'margin:.1em 0 .6em' }, 'Kini nga Kongregasyon'),
    el('label', { class: 'field' }, [el('span', {}, 'Congregation Name'), nameInp]),
    el('label', { class: 'field' }, [el('span', {}, 'Address'), addrInp]),
    el('div', { class: 'row', style: 'margin-top:12px' }, [el('button', { class: 'btn primary', onclick: saveCong }, 'Save')]),
    el('p', { class: 'hint', style: 'margin-top:8px' }, 'Ang ngalan mogawas sa title ug sa giprint/download nga eskedyul.'),
  ]));
}
function renderRegister(root) {
  root.append(subTabBar([['new', 'Bag-ong Rehistro'], ['history', 'History']], registerTab, k => { registerTab = k; viewSettings(); }));
  if (registerTab === 'history') return renderCongHistory(root);
  const rName = el('input', { placeholder: 'Ngalan sa kongregasyon' });
  const rAddr = el('input', { placeholder: 'Address (optional)' });
  async function registerCong() {
    const name = rName.value.trim(); if (!name) return toast('Butangi ug ngalan');
    const { data, error } = await sb.from('congregations').insert({ name, address: rAddr.value.trim() || null }).select().single();
    if (error) return toast('Error: ' + error.message);
    await sb.from('part_codes').insert(DEFAULT_CODES.map((c, i) => ({ congregation_id: data.id, pool: c[0], code: c[1], label: c[2], sort: i })));
    rName.value = ''; rAddr.value = ''; toast('Narehistro ✓ — pagdugang ug user niini sa Users tab'); registerTab = 'history'; viewSettings();
  }
  root.append(el('div', { class: 'panel' }, [
    el('h3', { style: 'margin:.1em 0 .6em' }, 'I-rehistro ang Bag-ong Kongregasyon'),
    el('div', { class: 'row' }, [
      el('div', { style: 'flex:1;min-width:200px' }, el('label', { class: 'field' }, [el('span', {}, 'Name'), rName])),
      el('div', { style: 'flex:1;min-width:200px' }, el('label', { class: 'field' }, [el('span', {}, 'Address'), rAddr])),
    ]),
    el('div', { class: 'row', style: 'margin-top:10px' }, [el('button', { class: 'btn', onclick: registerCong }, '+ Register Congregation')]),
  ]));
}
async function renderCongHistory(root) {
  const panel = el('div', { class: 'panel' }, [el('h3', { style: 'margin:.1em 0 .6em' }, 'History sa mga Narehistro nga Kongregasyon')]);
  root.append(panel);
  const [{ data: congs }, { data: mem }, { data: mt }, { data: usr }] = await Promise.all([
    sb.from('congregations').select('*').order('created_at'),
    sb.from('members').select('congregation_id'), sb.from('meetings').select('congregation_id'), sb.from('app_users').select('congregation_id'),
  ]);
  const cnt = (arr, id) => (arr || []).filter(r => r.congregation_id === id).length;
  const tbl = el('table', { class: 'list' });
  tbl.append(el('thead', {}, el('tr', {}, ['Ngalan', 'Address', 'Narehistro', 'Members', 'Programs', 'Users'].map(h => el('th', {}, h)))));
  const tb = el('tbody');
  for (const c of (congs || [])) {
    const d = c.created_at ? new Date(c.created_at) : null;
    tb.append(el('tr', {}, [
      el('td', {}, [c.name, c.id === currentCong.id ? el('span', { class: 'chip', style: 'margin-left:6px' }, 'karon') : null]),
      el('td', {}, c.address || '—'),
      el('td', {}, d ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : '—'),
      el('td', {}, String(cnt(mem, c.id))), el('td', {}, String(cnt(mt, c.id))), el('td', {}, String(cnt(usr, c.id))),
    ]));
  }
  tbl.append(tb);
  panel.append(el('div', { style: 'overflow-x:auto' }, tbl),
    el('p', { class: 'hint', style: 'margin-top:8px' }, `${(congs || []).length} ka kongregasyon ang narehistro.`));
}
function permCheckboxes(current) {
  const boxes = ALL_VIEWS.map(v => { const chk = el('input', { type: 'checkbox' }); chk.checked = (current || []).includes(v.key); return { v, chk }; });
  const row = el('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, boxes.map(b => el('label', { class: 'row', style: 'gap:4px' }, [b.chk, el('span', {}, b.v.label)])));
  return { row, get: () => boxes.filter(b => b.chk.checked).map(b => b.v.key) };
}
const permLabel = u => u.role === 'admin' ? 'Tanan' : ((u.perms || []).map(k => ALL_VIEWS.find(v => v.key === k)?.label || k).join(', ') || '—');
async function loadUsers(panel) {
  const [{ data: congs }, { data: users }] = await Promise.all([
    sb.from('congregations').select('*').order('name'),
    sb.from('app_users').select('*').order('congregation_id'),
  ]);
  const cName = id => (congs || []).find(c => c.id === id)?.name || '';
  const tbl = el('table', { class: 'list' });
  tbl.append(el('thead', {}, el('tr', {}, ['Full Name', 'Username', 'PIN', 'Role', 'Access', 'Congregation', ''].map(h => el('th', {}, h)))));
  const tb = el('tbody');
  for (const u of (users || [])) tb.append(el('tr', {}, [
    el('td', {}, u.full_name || ''), el('td', {}, u.username),
    el('td', {}, el('code', {}, u.pin)), el('td', {}, u.role),
    el('td', { style: 'white-space:normal;max-width:220px' }, permLabel(u)), el('td', {}, cName(u.congregation_id)),
    el('td', {}, el('div', { class: 'row', style: 'gap:4px' }, [
      el('button', { class: 'btn sm', onclick: () => editUser(u, panel) }, 'Edit'),
      el('button', { class: 'btn sm danger', onclick: async () => { if (confirm('Delete user ' + u.username + '?')) { await sb.from('app_users').delete().eq('id', u.id); loadUsers(panel); } } }, '✕'),
    ])),
  ]));
  tbl.append(tb);
  const fName = el('input', { placeholder: 'Full Name', style: 'min-width:130px' });
  const fUser = el('input', { placeholder: 'Username', style: 'min-width:110px' });
  const fPin = el('input', { placeholder: 'PIN', style: 'min-width:70px' });
  const fRole = el('select', {}, [el('option', { value: 'user' }, 'user'), el('option', { value: 'admin' }, 'admin')]);
  const fCong = el('select', {}, (congs || []).map(c => el('option', { value: c.id, ...(c.id === currentCong.id ? { selected: '' } : {}) }, c.name)));
  const pk = permCheckboxes(['eskedyul']);
  async function addUser() {
    const un = fUser.value.trim(), pin = fPin.value.trim();
    if (!un || !pin) return toast('Username ug PIN gikinahanglan');
    const perms = fRole.value === 'admin' ? ALL_VIEWS.map(v => v.key) : pk.get();
    const { error } = await sb.from('app_users').insert({ congregation_id: +fCong.value, username: un, pin, full_name: fName.value.trim(), role: fRole.value, perms });
    if (error) return toast('Error: ' + error.message);
    fName.value = fUser.value = fPin.value = ''; toast('User added ✓'); loadUsers(panel);
  }
  while (panel.children.length > 1) panel.lastChild.remove();
  panel.append(el('div', { style: 'overflow-x:auto' }, tbl),
    el('div', { class: 'row', style: 'margin-top:12px;gap:8px;flex-wrap:wrap;align-items:flex-start' }, [fName, fUser, fPin, fRole, fCong, el('button', { class: 'btn', onclick: addUser }, '+ Add User')]),
    el('div', { style: 'margin-top:8px' }, [el('span', { class: 'hint' }, 'Access (unsa makita sa user):'), pk.row]));
}
function editUser(u, panel) {
  const bg = el('div', { class: 'modal-bg' }); const close = () => bg.remove();
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  const fn = el('input', { value: u.full_name || '' });
  const pin = el('input', { value: u.pin });
  const role = el('select', {}, [el('option', { value: 'user', ...(u.role === 'user' ? { selected: '' } : {}) }, 'user'), el('option', { value: 'admin', ...(u.role === 'admin' ? { selected: '' } : {}) }, 'admin')]);
  const pk = permCheckboxes(u.perms || []);
  async function save() {
    const perms = role.value === 'admin' ? ALL_VIEWS.map(v => v.key) : pk.get();
    const { error } = await sb.from('app_users').update({ full_name: fn.value.trim(), pin: pin.value.trim(), role: role.value, perms }).eq('id', u.id);
    if (error) return toast('Error: ' + error.message);
    if (currentUser && currentUser.id === u.id) { currentUser.role = role.value; currentUser.perms = perms; applyNav(); }
    close(); toast('Saved ✓'); loadUsers(panel);
  }
  bg.append(el('div', { class: 'modal' }, [
    el('h3', {}, 'Edit: ' + u.username),
    el('label', { class: 'field' }, [el('span', {}, 'Full Name'), fn]),
    el('label', { class: 'field' }, [el('span', {}, 'PIN'), pin]),
    el('label', { class: 'field' }, [el('span', {}, 'Role'), role]),
    el('div', { style: 'margin:.5em 0' }, [el('span', { class: 'hint' }, 'Access:'), pk.row]),
    el('div', { class: 'row', style: 'margin-top:12px' }, [el('div', { class: 'spacer' }), el('button', { class: 'btn', onclick: close }, 'Cancel'), el('button', { class: 'btn primary', onclick: save }, 'Save')]),
  ]));
  document.body.append(bg);
}

function render() {
  const allowed = allowedViews();
  if (allowed.length && !allowed.includes(currentView)) currentView = allowed[0];
  applyNav();
  $$('.tab[data-view]').forEach(t => t.classList.toggle('active', t.dataset.view === currentView));
  ({ eskedyul: viewEskedyul, assign: viewAssign, members: viewMembers, legend: viewLegend, settings: viewSettings }[currentView] || viewEskedyul)();
}

/* ----------------------------- boot ----------------------------------- */
function makeClient(url, key) {
  return window.supabase.createClient(url, key, { db: { schema: (window.MW_CONFIG?.schema) || 'midweek' } });
}
async function boot() {
  // theme
  const savedTheme = localStorage.getItem('mw_theme');
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  $('#theme-btn')?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next; localStorage.setItem('mw_theme', next);
  });
  $$('.tab[data-view]').forEach(t => t.addEventListener('click', () => { currentView = t.dataset.view; render(); }));

  $('#logout-btn')?.addEventListener('click', logout);

  const cfg = window.MW_CONFIG || {};
  const url = cfg.url || localStorage.getItem('mw_url');
  const key = cfg.key || localStorage.getItem('mw_key');
  if (!url || !key) return showSetup();
  sb = makeClient(url, key);
  try {
    const { sess, remember } = readSession();
    if (sess?.userId) {
      const { data: u } = await sb.from('app_users').select('*').eq('id', sess.userId).maybeSingle();
      if (u && u.active) {
        const { data: cg } = await sb.from('congregations').select('*').eq('id', u.congregation_id).maybeSingle();
        if (cg) return enterApp(cg, u, remember);
      }
    }
  } catch (e) { console.error(e); }
  showLogin();
}
// session persistence: localStorage remembers across app restarts; sessionStorage
// is cleared when the app/tab closes, so an un-remembered login must sign in again
function saveSession(userId, remember) {
  try {
    const data = JSON.stringify({ userId });
    if (remember) { localStorage.setItem('mw_session', data); sessionStorage.removeItem('mw_session'); }
    else { sessionStorage.setItem('mw_session', data); localStorage.removeItem('mw_session'); }
  } catch {}
}
function readSession() {
  try {
    const l = localStorage.getItem('mw_session');
    if (l) return { sess: JSON.parse(l), remember: true };
    const s = sessionStorage.getItem('mw_session');
    if (s) return { sess: JSON.parse(s), remember: false };
  } catch {}
  return { sess: null, remember: true };
}
function clearSession() { try { localStorage.removeItem('mw_session'); sessionStorage.removeItem('mw_session'); } catch {} }
async function enterApp(cg, u, remember = true) {
  currentCong = cg; currentUser = u;
  saveSession(u.id, remember);
  $('#login-screen')?.remove();
  try { await loadAll(); } catch (e) { console.error(e); return showLogin('Dili ma-load ang datos: ' + (e.message || e)); }
  $('#app').classList.remove('hidden');
  const chip = $('#user-chip'); if (chip) chip.textContent = u.full_name || u.username;
  applyCongTitle(); applyNav();
  const allowed = allowedViews();
  currentView = allowed.includes('eskedyul') ? 'eskedyul' : (allowed[0] || 'eskedyul');
  render();
}
function logout() { clearSession(); location.reload(); }
async function showLogin(msg) {
  $('#app')?.classList.add('hidden');
  $('#login-screen')?.remove();
  const scr = el('section', { id: 'login-screen', class: 'fullscreen' });
  const congSel = el('select', {});
  const userInp = el('input', { placeholder: 'Username', autocomplete: 'username' });
  const pinInp = el('input', { type: 'password', placeholder: 'PIN', inputmode: 'numeric' });
  const rememberChk = el('input', { type: 'checkbox' }); rememberChk.checked = true;
  const msgP = el('p', { class: 'msg' }, msg || '');
  let congs = [];
  try { const { data, error } = await sb.from('congregations').select('*').order('name'); if (error) throw error; congs = data || []; } catch (e) { msgP.textContent = 'Dili makuha ang kongregasyon: ' + (e.message || e); }
  for (const c of congs) congSel.append(el('option', { value: c.id }, c.name));
  if (!congs.length) msgP.textContent = msgP.textContent || 'Walay narehistro nga kongregasyon.';
  async function login() {
    const cid = +congSel.value; const cg = congs.find(c => c.id === cid);
    if (!cg) { msgP.textContent = 'Pilia ang kongregasyon.'; return; }
    const { data: users, error } = await sb.from('app_users').select('*').eq('congregation_id', cid).eq('username', userInp.value.trim());
    if (error) { msgP.textContent = 'Error: ' + error.message; return; }
    const u = (users || [])[0];
    if (!u || !u.active) { msgP.textContent = 'Sayop nga username.'; return; }
    if (String(u.pin) !== pinInp.value.trim()) { msgP.textContent = 'Sayop nga PIN.'; return; }
    enterApp(cg, u, rememberChk.checked);
  }
  pinInp.addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
  scr.append(el('div', { class: 'auth-card' }, [
    el('div', { class: 'brand' }, [el('div', { class: 'brand-mark' }, '🗓️'),
      el('div', {}, [el('h1', {}, 'Eskedyul sa Midweek nga Tigom'), el('p', { class: 'sub' }, 'Pag-login')])]),
    el('label', { class: 'field' }, [el('span', {}, 'Kongregasyon'), congSel]),
    el('label', { class: 'field' }, [el('span', {}, 'Username'), userInp]),
    el('label', { class: 'field' }, [el('span', {}, 'PIN'), pinInp]),
    el('label', { class: 'remember' }, [rememberChk, el('span', {}, 'Hinumdumi ko (direkta na pag-abli sunod)')]),
    el('button', { class: 'btn primary block', onclick: login }, 'Log in'),
    msgP,
  ]));
  document.body.append(scr);
}
function showSetup(msg) {
  $('#setup-screen').classList.remove('hidden');
  if (msg) $('#cfg-msg').textContent = msg;
  $('#cfg-url').value = window.MW_CONFIG?.url || '';
  $('#cfg-save').onclick = async () => {
    const url = $('#cfg-url').value.trim(), key = $('#cfg-key').value.trim();
    if (!url || !key) return;
    localStorage.setItem('mw_url', url); localStorage.setItem('mw_key', key);
    location.reload();
  };
}
boot();
