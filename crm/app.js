// Freshline CRM: clients, leads, schedule, cleaners, quotes, invoices and numbers.
// Plain JavaScript, no build step. Data lives in Firebase (Firestore) or, in demo mode, in this browser.

const CFG = window.FRESHLINE_CRM_CONFIG || {};
const SDK = (CFG.sdkBase || 'https://www.gstatic.com/firebasejs/10.12.2').replace(/\/$/, '');
const DEMO_KEY = 'freshline-crm-demo-v1';
const COLS = ['clients', 'leads', 'jobs', 'cleaners', 'expenses'];

const JOB_STATUS = ['Scheduled', 'Confirmed', 'Completed', 'Late cancel', 'Cancelled'];
const LEAD_STATUS = ['New', 'Contacted', 'Quoted', 'Follow up', 'Booked', 'Lost'];
const CLIENT_STATUS = ['Active', 'Paused', 'Past'];
const REVIEW = ['Not asked', 'Asked', 'Left review'];
const PAID = ['Unpaid', 'Paid', 'Refunded'];
const CLEANER_STATUS = ['Active', 'Training', 'Inactive'];

const DEFAULTS = {
  business: { name: 'Freshline Cleaning Co.', phone: '(615) 510-7493', email: 'freshlinecleaningco@gmail.com', website: 'freshlinecleaningco.com', area: 'Nashville and Middle Tennessee' },
  lateFee: 50, cardPct: 0.029, cardFixed: 0.30, defaultPayPct: 0.5, monthlyGoal: 10000, reviewLink: '',
  pricing: { base: 80, bed: 20, bath: 25, sqftIncluded: 2000, sqftRate: 5, roundTo: 5 },
  services: [
    { name: 'Standard Clean', mult: 1 },
    { name: 'Deep Clean', mult: 1.5 },
    { name: 'Move-In / Move-Out', mult: 1.75 }
  ],
  frequencies: [
    { name: 'One-time', discount: 0, days: 0 },
    { name: 'Weekly', discount: 0.2, days: 7 },
    { name: 'Every 2 weeks', discount: 0.15, days: 14 },
    { name: 'Monthly', discount: 0.1, days: 30 }
  ],
  addons: [
    { name: 'Inside oven', price: 35 }, { name: 'Inside fridge', price: 35 }, { name: 'Inside cabinets', price: 40 },
    { name: 'Interior windows and glass doors', price: 40 }, { name: 'Detailed blinds', price: 30 },
    { name: 'Laundry and bed linens', price: 20 }, { name: 'Kitchen reset', price: 25 },
    { name: 'Garage sweep-out', price: 25 }, { name: 'Organization (per hour)', price: 40 },
    { name: 'Heavy pet hair or buildup', price: 30 }
  ],
  leadSources: ['Website', 'Facebook Ads', 'Facebook Groups', 'Nextdoor', 'Thumbtack', 'Google Ads', 'Google (organic)', 'TikTok', 'Referral', 'Repeat customer', 'Other'],
  expenseCategories: ['Facebook Ads', 'Google Ads', 'Thumbtack', 'Nextdoor', 'Supplies', 'Equipment', 'Insurance', 'License and fees', 'Software', 'Phone', 'Background checks', 'Other']
};

const state = {
  mode: null, user: null, loaded: new Set(),
  settings: clone(DEFAULTS),
  clients: [], leads: [], jobs: [], cleaners: [], expenses: [],
  weekOffset: 0, leadFilter: 'open', clientFilter: 'active', q: {}, expMonth: null, reportYear: null,
  quote: null
};
let store = null;

/* ================================================================ helpers */
function clone(o) { return JSON.parse(JSON.stringify(o)); }
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round2 = (n) => Math.round(n * 100) / 100;
const sum = (arr, f) => arr.reduce((a, x) => a + num(f(x)), 0);
const S = () => state.settings;
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const $$ = (n) => (Math.abs(n - Math.round(n)) < 0.005 ? usd0.format(Math.round(n)) : usd2.format(n));
const pct = (n) => `${Math.round(num(n) * 100)}%`;
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
function clean(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[k] = (typeof v === 'number' && !Number.isFinite(v)) ? null : v;
  }
  return out;
}

// dates are stored as local 'YYYY-MM-DD' strings, times as 'HH:MM'
function ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function parseYmd(s) { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); }
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + num(n)); return ymd(d); };
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
function weekStart(s) { const d = parseYmd(s); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return ymd(d); }
function fmtDate(s, opts = { weekday: 'short', month: 'numeric', day: 'numeric' }) { return s ? parseYmd(s).toLocaleDateString('en-US', opts) : ''; }
const fmtLong = (s) => fmtDate(s, { weekday: 'long', month: 'long', day: 'numeric' });
const fmtShort = (s) => fmtDate(s, { month: 'short', day: 'numeric' });
function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${ap}`;
}
function monthRange(s) { const d = parseYmd(s); const a = new Date(d.getFullYear(), d.getMonth(), 1); const b = new Date(d.getFullYear(), d.getMonth() + 1, 0); return [ymd(a), ymd(b)]; }
function relDay(s) {
  const diff = daysBetween(today(), s);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff === -1) return 'yesterday';
  return fmtDate(s);
}

const digits = (p) => String(p || '').replace(/[^\d+]/g, '');
const telHref = (p) => (digits(p) ? `tel:${digits(p)}` : '');
const smsHref = (p, body = '') => (digits(p) ? `sms:${digits(p)}?&body=${encodeURIComponent(body)}` : '');
const mapHref = (addr) => (addr ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}` : '');

/* ================================================================ icons */
const P = {
  today: '<path d="M6 3v18"/><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><path d="M11 6h9M11 12h9M11 18h6"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  leads: '<path d="M4 6.5h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 7l8 6 8-6"/>',
  clients: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 5.2a3.5 3.5 0 0 1 0 6.6M18.2 14.8c1.7.9 2.9 2.6 3.3 5.2"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  phone: '<path d="M5 3.5h3.5l1.7 4.3-2.2 1.4a11 11 0 0 0 6.8 6.8l1.4-2.2 4.3 1.7V19a1.5 1.5 0 0 1-1.6 1.5C10.6 20 4 13.4 3.5 5.1A1.5 1.5 0 0 1 5 3.5z"/>',
  text: '<path d="M4 5.5h16v10H9l-5 4z"/>',
  map: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  check: '<path d="M4.5 12.5l4.5 4.5 10.5-10.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  money: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c1-4 3.9-6 7.5-6s6.5 2 7.5 6"/>',
  star: '<path d="M12 3.8l2.5 5.2 5.6.7-4.1 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.7z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  repeat: '<path d="M4 11V9a3 3 0 0 1 3-3h12l-3-3M20 13v2a3 3 0 0 1-3 3H5l3 3"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  broom: '<path d="M14 3l-4 9M7 12h8l2 9H5z"/>'
};
const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;

/* ================================================================ data access */
const byId = (col, id) => state[col].find((x) => x.id === id);
const clientOf = (j) => byId('clients', j.clientId);
const cleanerOf = (j) => byId('cleaners', j.cleanerId);
const clientName = (j) => clientOf(j)?.name || 'Unknown client';
const fullAddr = (c) => (c ? [c.address, c.city].filter(Boolean).join(', ') : '');
const freqOf = (name) => S().frequencies.find((f) => f.name === name);
const serviceOf = (name) => S().services.find((s) => s.name === name);
const sortJobs = (a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99'));
const isEarning = (j) => j.status === 'Completed' || j.status === 'Late cancel';
const isUpcoming = (j) => j.status === 'Scheduled' || j.status === 'Confirmed';
const isOff = (j) => j.status === 'Cancelled' || j.status === 'Late cancel';

function charged(j) {
  if (j.status === 'Cancelled') return 0;
  if (j.status === 'Late cancel') return num(S().lateFee);
  return Math.max(0, num(j.price) - num(j.discount));
}
function cardFee(j) { const c = charged(j); return c > 0 ? round2(c * num(S().cardPct) + num(S().cardFixed)) : 0; }
function cleanerPay(j) {
  if (j.payOverride !== null && j.payOverride !== undefined && j.payOverride !== '') return num(j.payOverride);
  if (!j.cleanerId || isOff(j)) return 0;
  const c = cleanerOf(j);
  if (c && c.payType === 'hourly') return round2(num(j.hours) * num(c.hourly));
  const p = c && c.payPct !== null && c.payPct !== undefined && c.payPct !== '' ? num(c.payPct) : num(S().defaultPayPct);
  return round2(charged(j) * p);
}
const profit = (j) => round2(charged(j) - cardFee(j) - cleanerPay(j));

function totals(from, to) {
  const js = state.jobs.filter((j) => j.date >= from && j.date <= to && isEarning(j));
  const revenue = sum(js, charged);
  const pay = sum(js, cleanerPay);
  const fees = sum(js, cardFee);
  const expenses = sum(state.expenses.filter((e) => e.date >= from && e.date <= to), (e) => e.amount);
  const cleans = js.filter((j) => j.status === 'Completed').length;
  return { revenue, pay, fees, expenses, cleans, net: round2(revenue - pay - fees - expenses) };
}

function clientStats(c) {
  const t = today();
  const js = state.jobs.filter((j) => j.clientId === c.id).sort(sortJobs);
  const done = js.filter((j) => j.status === 'Completed');
  const last = done.length ? done[done.length - 1] : null;
  const upcoming = js.find((j) => isUpcoming(j) && j.date >= t) || null;
  const f = freqOf(c.frequency);
  const recurring = !!(f && num(f.days) > 0);
  const nextDue = recurring ? (last ? addDays(last.date, f.days) : t) : null;
  return {
    jobs: js, done, last, upcoming, recurring, nextDue,
    revenue: sum(js.filter(isEarning), charged),
    needsBooking: (c.status || 'Active') === 'Active' && recurring && !upcoming,
    needsReview: done.length > 0 && (c.review || 'Not asked') === 'Not asked'
  };
}

function leadAction(l) {
  const t = today();
  if (l.status === 'Booked' || l.status === 'Lost') return null;
  if (!l.status || l.status === 'New') return { tone: 'red', text: 'Reply now' };
  if (!l.followUp) return { tone: 'amber', text: 'Set a follow-up' };
  if (l.followUp < t) return { tone: 'red', text: 'Follow-up overdue' };
  if (l.followUp === t) return { tone: 'amber', text: 'Follow up today' };
  return null;
}

function cleanerOwed(c) {
  const js = state.jobs.filter((j) => j.cleanerId === c.id && j.status === 'Completed' && !j.cleanerPaid);
  return { jobs: js, amount: sum(js, cleanerPay) };
}

/* ================================================================ message templates */
const biz = () => S().business.name || 'Freshline Cleaning Co.';
function reminderText(j) {
  const c = clientOf(j);
  return `Hi ${firstName(c?.name)}, this is ${biz()} with a reminder: your cleaning is ${fmtLong(j.date)}${j.time ? ` at ${fmtTime(j.time)}` : ''}. Reply YES to confirm. Thank you!`;
}
function cleanerText(j) {
  const c = clientOf(j);
  const lines = [
    `New job: ${fmtLong(j.date)}${j.time ? `, ${fmtTime(j.time)}` : ''}`,
    `${c?.name || ''}`,
    fullAddr(c),
    `${j.service || ''}${j.hours ? `, about ${j.hours} hrs` : ''}`,
    c?.entry ? `Entry: ${c.entry}` : '',
    c?.pets ? `Pets: ${c.pets}` : '',
    j.notes ? `Notes: ${j.notes}` : '',
    'Text me when you arrive and when you finish. Thanks!'
  ];
  return lines.filter(Boolean).join('\n');
}
function reviewText(c) {
  const link = (S().reviewLink || '').trim();
  return `Hi ${firstName(c.name)}! Thanks for choosing ${biz()}! If you were happy with your clean, would you leave us a quick Google review? It helps a small local business a lot.${link ? ` ${link}` : ''}`;
}

/* ================================================================ stores */
class DemoStore {
  constructor() {
    this.mode = 'demo';
    try { this.data = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch { this.data = null; }
    if (!this.data || !this.data.jobs) this.data = seedDemo();
  }
  save() { try { localStorage.setItem(DEMO_KEY, JSON.stringify(this.data)); } catch { /* storage full or blocked */ } }
  start(onData) {
    this.onData = onData;
    COLS.forEach((c) => this.emit(c));
    onData('settings', this.data.settings || null);
  }
  emit(col) { this.onData(col, Object.entries(this.data[col]).map(([id, v]) => ({ ...v, id }))); }
  newId() { return (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())).replace(/-/g, '').slice(0, 20); }
  add(col, obj) { const id = this.newId(); this.data[col][id] = clean({ ...obj, createdAt: Date.now() }); this.save(); this.emit(col); return id; }
  update(col, id, patch) { if (!this.data[col][id]) return; Object.assign(this.data[col][id], clean(patch)); this.save(); this.emit(col); }
  remove(col, id) { delete this.data[col][id]; this.save(); this.emit(col); }
  saveSettings(s) { this.data.settings = clone(s); this.save(); this.onData('settings', this.data.settings); }
  reset() { localStorage.removeItem(DEMO_KEY); this.data = seedDemo(); this.save(); this.start(this.onData); }
}

class FirebaseStore {
  constructor() { this.mode = 'live'; }
  async init() {
    const [appM, authM, fsM] = await Promise.all([
      import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`)
    ]);
    this.A = authM; this.F = fsM;
    this.app = appM.initializeApp(CFG.firebase);
    this.auth = authM.getAuth(this.app);
    try {
      this.db = fsM.initializeFirestore(this.app, { localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() }) });
    } catch {
      this.db = fsM.getFirestore(this.app);
    }
  }
  onAuth(cb) { this.A.onAuthStateChanged(this.auth, cb); }
  async signIn() {
    const p = new this.A.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return this.A.signInWithPopup(this.auth, p);
  }
  signOut() { return this.A.signOut(this.auth); }
  start(onData) {
    const { collection, doc, onSnapshot } = this.F;
    const fail = (err) => onData('error', err);
    this.unsubs = COLS.map((c) => onSnapshot(collection(this.db, c), (snap) => onData(c, snap.docs.map((d) => ({ ...d.data(), id: d.id }))), fail));
    this.unsubs.push(onSnapshot(doc(this.db, 'settings', 'main'), (d) => onData('settings', d.exists() ? d.data() : null), fail));
  }
  stop() { (this.unsubs || []).forEach((u) => u()); }
  write(p) { p.catch((err) => { console.error(err); toast(err && err.code === 'permission-denied' ? 'Not saved: this account doesn\'t have access.' : 'Not saved. Check your connection and try again.'); }); }
  add(col, obj) { const ref = this.F.doc(this.F.collection(this.db, col)); this.write(this.F.setDoc(ref, clean({ ...obj, createdAt: Date.now() }))); return ref.id; }
  update(col, id, patch) { this.write(this.F.updateDoc(this.F.doc(this.db, col, id), clean(patch))); }
  remove(col, id) { this.write(this.F.deleteDoc(this.F.doc(this.db, col, id))); }
  saveSettings(s) { this.write(this.F.setDoc(this.F.doc(this.db, 'settings', 'main'), clone(s))); }
}

function seedDemo() {
  const t = today();
  const d = (n) => addDays(t, n);
  const data = { settings: null, clients: {}, leads: {}, jobs: {}, cleaners: {}, expenses: {} };
  let i = 0; const id = (p) => `${p}${++i}`;
  const put = (col, obj) => { const k = id(col.slice(0, 2)); data[col][k] = { ...obj, createdAt: Date.now() + i }; return k; };
  const maria = put('cleaners', { name: 'Maria Lopez', phone: '(615) 555-0142', area: 'Franklin', status: 'Active', payType: 'percent', payPct: 0.5, days: 'Mon to Fri', bgCheck: true, paperwork: true, startDate: d(-20) });
  const ashley = put('cleaners', { name: 'Ashley Carter', phone: '(615) 555-0187', area: 'Brentwood', status: 'Training', payType: 'hourly', hourly: 22, days: 'Tue, Wed, Sat', bgCheck: true, paperwork: false, startDate: d(-8) });
  const jess = put('clients', { name: 'Jessica Miller', phone: '(615) 555-0110', email: 'jessica@example.com', address: '214 Maple Ridge Dr', city: 'Franklin', beds: 3, baths: 2, sqft: 1850, service: 'Standard Clean', frequency: 'Every 2 weeks', price: 150, preferredTime: 'Tuesday mornings', entry: 'Garage code 4417', pets: 'One friendly dog', cardOnFile: true, source: 'Facebook Ads', status: 'Active', review: 'Left review' });
  const kara = put('clients', { name: 'Kara Reed', phone: '(615) 555-0133', email: 'kara@example.com', address: '88 Cool Springs Blvd', city: 'Brentwood', beds: 4, baths: 3, sqft: 2600, service: 'Standard Clean', frequency: 'Weekly', price: 160, preferredTime: 'Wednesday afternoons', entry: 'Lockbox on back door, 2290', pets: 'Two cats', cardOnFile: true, source: 'Thumbtack', status: 'Active', review: 'Not asked' });
  const dana = put('clients', { name: 'Dana Brooks', phone: '(615) 555-0168', email: 'dana@example.com', address: '1402 Old Fort Pkwy', city: 'Murfreesboro', beds: 2, baths: 2, sqft: 1100, service: 'Move-In / Move-Out', frequency: 'One-time', price: 260, entry: 'Landlord lets the crew in', cardOnFile: true, source: 'Nextdoor', status: 'Active', review: 'Not asked', notes: 'Got the 15% launch offer' });
  const tom = put('clients', { name: 'Tom Whitaker', phone: '(615) 555-0124', address: '9 Hillsboro Ct', city: 'Nashville', beds: 3, baths: 2.5, service: 'Standard Clean', frequency: 'Monthly', price: 175, cardOnFile: true, source: 'Referral', status: 'Active', review: 'Not asked' });
  put('jobs', { clientId: jess, date: d(-3), time: '09:00', service: 'Standard Clean', cleanerId: maria, hours: 3, status: 'Completed', price: 150, paid: 'Paid', cleanerPaid: false });
  put('jobs', { clientId: kara, date: d(-2), time: '13:00', service: 'Standard Clean', cleanerId: ashley, hours: 3, status: 'Completed', price: 160, paid: 'Unpaid', cleanerPaid: false });
  put('jobs', { clientId: tom, date: d(-30), time: '10:00', service: 'Standard Clean', cleanerId: maria, hours: 3, status: 'Completed', price: 175, paid: 'Paid', cleanerPaid: true });
  put('jobs', { clientId: dana, date: t, time: '10:00', service: 'Move-In / Move-Out', cleanerId: maria, hours: 5, status: 'Confirmed', price: 260, discount: 39, paid: 'Unpaid', notes: 'Empty unit. Focus on kitchen and baths.' });
  put('jobs', { clientId: kara, date: t, time: '14:00', service: 'Standard Clean', cleanerId: ashley, hours: 3, status: 'Scheduled', price: 160, paid: 'Unpaid' });
  put('jobs', { clientId: kara, date: d(7), time: '13:00', service: 'Standard Clean', hours: 3, status: 'Scheduled', price: 160, paid: 'Unpaid' });
  put('jobs', { clientId: tom, date: d(1), time: '09:30', service: 'Standard Clean', cleanerId: maria, hours: 3, status: 'Scheduled', price: 175, paid: 'Unpaid' });
  put('leads', { name: 'Brianna Hayes', dateIn: d(-1), phone: '(615) 555-0177', city: 'Nolensville', source: 'Facebook Ads', service: 'Standard Clean', beds: 3, baths: 2, quote: 180, status: 'Quoted', followUp: t, notes: 'Wants every 2 weeks. Asked about pets.' });
  put('leads', { name: 'Marcus Webb', dateIn: t, phone: '(615) 555-0193', city: 'Smyrna', source: 'Thumbtack', service: 'Deep Clean', beds: 4, baths: 2, status: 'New' });
  put('leads', { name: 'Lauren Price', dateIn: d(-6), phone: '(615) 555-0151', city: 'Spring Hill', source: 'Facebook Groups', service: 'Deep Clean', beds: 3, baths: 2.5, quote: 240, status: 'Lost', notes: 'Went with a cheaper option' });
  put('leads', { name: 'Jessica Miller', dateIn: d(-12), phone: '(615) 555-0110', city: 'Franklin', source: 'Facebook Ads', service: 'Standard Clean', beds: 3, baths: 2, quote: 150, status: 'Booked', clientId: jess });
  put('leads', { name: 'Kara Reed', dateIn: d(-11), phone: '(615) 555-0133', city: 'Brentwood', source: 'Thumbtack', service: 'Standard Clean', beds: 4, baths: 3, quote: 160, status: 'Booked', clientId: kara });
  put('expenses', { date: d(-4), category: 'Facebook Ads', description: 'Meta ads', amount: 60 });
  put('expenses', { date: d(-3), category: 'Thumbtack', description: 'Lead credits', amount: 45 });
  put('expenses', { date: d(-2), category: 'Supplies', description: 'Microfiber cloths and sprays', amount: 38 });
  return data;
}

/* ================================================================ data events */
let renderQueued = false;
let pendingRender = false;
function onData(col, rows) {
  if (col === 'error') {
    const denied = rows && rows.code === 'permission-denied';
    renderGate(denied
      ? { title: 'This account can’t open the CRM yet', body: 'Firebase blocked the request. Make sure your Firestore rules list this Google account (step 6 in the setup guide), then reload.', signOut: true }
      : { title: 'Couldn’t load your data', body: 'Check your connection and reload the page.', signOut: true });
    return;
  }
  if (col === 'settings') {
    const r = rows || {};
    state.settings = { ...clone(DEFAULTS), ...r, business: { ...DEFAULTS.business, ...(r.business || {}) }, pricing: { ...DEFAULTS.pricing, ...(r.pricing || {}) } };
  } else {
    state[col] = rows;
  }
  state.loaded.add(col);
  queueRender();
}
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    const ae = document.activeElement;
    if (ae && $('#main') && $('#main').contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) { pendingRender = true; return; }
    render();
  });
}
document.addEventListener('focusout', () => { if (pendingRender) { pendingRender = false; setTimeout(queueRender, 0); } });

/* ================================================================ boot */
async function boot() {
  const hasFirebase = CFG.firebase && CFG.firebase.apiKey && CFG.firebase.projectId;
  if (!hasFirebase) {
    if (localStorage.getItem('freshline-crm-force-demo') === '1') return startDemo();
    return renderGate({
      title: 'Freshline CRM', setup: true,
      body: 'This CRM isn’t connected to its database yet. Follow the setup guide to connect Firebase (about 10 minutes), then reload this page. You can try it with sample data while you wait.'
    });
  }
  try {
    store = new FirebaseStore();
    await store.init();
  } catch (err) {
    console.error(err);
    return renderGate({ title: 'Couldn’t start the CRM', body: 'The Firebase settings in config.js look wrong, or the connection failed. Check config.js and reload.' });
  }
  store.onAuth((user) => {
    if (!user) { state.user = null; return renderGate({ title: 'Sign in to Freshline CRM', body: 'Use the Google account you set up for the CRM.', signIn: true }); }
    const allowed = (CFG.allowedEmails || []).map((e) => e.toLowerCase());
    if (allowed.length && !allowed.includes(String(user.email).toLowerCase())) {
      return renderGate({ title: 'This Google account doesn’t have access', body: `You’re signed in as ${user.email}. Sign out and use the account listed in config.js.`, signOut: true });
    }
    state.user = user; state.mode = 'live';
    $('#app').innerHTML = '<p class="boot-msg">Loading your data…</p>';
    store.start(onData);
  });
}

function startDemo() {
  store = new DemoStore();
  state.mode = 'demo';
  store.start(onData);
}

function renderGate({ title, body, signIn, signOut, setup }) {
  const app = $('#app');
  app.className = 'boot';
  app.innerHTML = `<div class="gate">
    <img src="/assets/img/freshline-icon-512.png" alt="">
    <h1>${esc(title)}</h1>
    <p>${esc(body)}</p>
    ${signIn ? `<button class="btn btn-navy" data-act="sign-in">Sign in with Google</button>` : ''}
    ${setup ? `<button class="btn btn-leaf" data-act="try-demo">Try it with sample data</button><p class="fine muted">Sample data stays in this browser only.</p>` : ''}
    ${signOut ? `<button class="btn btn-quiet" data-act="sign-out">Sign out</button>` : ''}
  </div>`;
}

/* ================================================================ routing & shell */
const TABS = [
  { r: 'today', label: 'Today', icon: 'today' },
  { r: 'schedule', label: 'Schedule', icon: 'calendar' },
  { r: 'leads', label: 'Leads', icon: 'leads' },
  { r: 'clients', label: 'Clients', icon: 'clients' },
  { r: 'more', label: 'More', icon: 'more' }
];
const SIDE_EXTRA = [
  { r: 'cleaners', label: 'Cleaners', icon: 'broom' },
  { r: 'quote', label: 'Quote', icon: 'money' },
  { r: 'expenses', label: 'Expenses', icon: 'doc' },
  { r: 'reports', label: 'Reports', icon: 'star' },
  { r: 'settings', label: 'Settings', icon: 'more' }
];
const TAB_OF = { client: 'clients', cleaners: 'more', expenses: 'more', quote: 'more', reports: 'more', settings: 'more', backup: 'more', invoice: 'schedule' };

function route() {
  const [r, id] = location.hash.replace(/^#\/?/, '').split('/');
  return { r: VIEWS[r] ? r : 'today', id: id ? decodeURIComponent(id) : '' };
}

function needsCount() { return needsYou().length; }
function openLeadCount() { return state.leads.filter((l) => leadAction(l)?.tone === 'red').length; }

function render() {
  if (!store || COLS.some((c) => !state.loaded.has(c)) || !state.loaded.has('settings')) return;
  const { r, id } = route();
  const v = VIEWS[r](id) || {};
  const app = $('#app');
  const scrollY = app.dataset.route === location.hash ? window.scrollY : 0;
  app.className = '';
  const tab = TAB_OF[r] || r;
  const leadBadge = openLeadCount();
  const navItem = (t, cls) => `<a class="${cls}" href="#/${t.r}"${(TAB_OF[r] === t.r || r === t.r) && !(cls === 'nav' && t.r === 'more') ? ' aria-current="page"' : ''}>${icon(t.icon)}<span>${t.label}</span>${t.r === 'leads' && leadBadge ? `<span class="badge">${leadBadge}</span>` : ''}</a>`;
  const sideLinks = TABS.filter((t) => t.r !== 'more').concat(SIDE_EXTRA)
    .map((t) => `<a class="nav" href="#/${t.r}"${(r === t.r || TAB_OF[r] === t.r) ? ' aria-current="page"' : ''}>${icon(t.icon)}<span>${t.label}</span>${t.r === 'leads' && leadBadge ? `<span class="badge">${leadBadge}</span>` : ''}</a>`).join('');
  app.innerHTML = `
    ${state.mode === 'demo' ? `<div class="demo-flag">Sample data, saved in this browser only. <button class="linkish" data-act="leave-demo">Leave demo</button></div>` : ''}
    <div class="shell">
      <nav class="side" aria-label="Main">
        <a class="brand" href="#/today"><img src="/assets/img/freshline-icon-white-112.png" alt=""><span><b>Freshline</b><small>CRM</small></span></a>
        ${sideLinks}
        <span class="grow"></span>
        <a class="nav" href="#/backup">${icon('doc')}<span>Backup</span></a>
        ${state.user ? `<div class="who">${esc(state.user.email)}</div><a class="nav" href="#" data-act="sign-out">${icon('user')}<span>Sign out</span></a>` : ''}
      </nav>
      <div>
        <header class="topbar">
          <img class="logo" src="/assets/img/freshline-icon-112.png" alt="">
          <h1>${esc(v.title || '')}</h1>
          ${v.action || ''}
        </header>
        <main id="main" class="main">${v.body || ''}</main>
      </div>
    </div>
    <nav class="tabbar" aria-label="Main">${TABS.map((t) => navItem(t, '')).join('')}</nav>`;
  app.dataset.route = location.hash;
  window.scrollTo(0, scrollY);
  if (v.after) v.after();
  void tab;
}
window.addEventListener('hashchange', () => { closeSheet(); render(); });

/* ================================================================ shared bits */
function statusPill(j) {
  const map = { Scheduled: '', Confirmed: 'navy', Completed: 'leaf', 'Late cancel': 'amber', Cancelled: 'gone' };
  return `<span class="pill ${map[j.status] || ''}">${esc(j.status || 'Scheduled')}</span>`;
}
function leadPill(l) {
  const map = { New: 'red', Contacted: 'navy', Quoted: 'navy', 'Follow up': 'amber', Booked: 'leaf', Lost: 'gone' };
  return `<span class="pill ${map[l.status] || 'red'}">${esc(l.status || 'New')}</span>`;
}
function actBtn(label, ic, href, cls = 'btn-quiet') {
  if (!href) return `<span class="btn btn-sm ${cls} is-disabled">${icon(ic)}${label}</span>`;
  const ext = href.startsWith('http') ? ' target="_blank" rel="noopener"' : '';
  return `<a class="btn btn-sm ${cls}" href="${esc(href)}"${ext}>${icon(ic)}${label}</a>`;
}
const addBtn = (label, act, extra = '') => `<button class="btn btn-leaf btn-sm" data-act="${act}"${extra}>${icon('plus')}${esc(label)}</button>`;
function emptyBox(text, btn = '') { return `<div class="empty">${esc(text)}${btn ? `<div>${btn}</div>` : ''}</div>`; }

function jobRow(j, opts = {}) {
  const c = clientOf(j);
  const cl = cleanerOf(j);
  const who = cl ? cl.name : (isOff(j) ? '' : '<span class="warn">No cleaner</span>');
  return `<li><div class="row tap ${j.status === 'Cancelled' ? 'job-cancel' : ''}" data-act="edit-job" data-id="${esc(j.id)}">
    ${opts.dateCol ? `<div class="t">${esc(fmtDate(j.date))}</div>` : ''}
    <div class="main-col"><div class="title">${esc(c?.name || 'Unknown client')}</div>
      <div class="sub">${esc(j.time ? fmtTime(j.time) : 'No time')}${j.service ? `, ${esc(j.service)}` : ''}${who ? `, ${who}` : ''}</div></div>
    <div class="end-col"><span class="amt">${$$(charged(j))}</span>${statusPill(j)}</div>
  </div></li>`;
}

/* ================================================================ needs-you engine */
function needsYou() {
  const t = today();
  const items = [];
  state.leads.forEach((l) => {
    const a = leadAction(l);
    if (!a) return;
    const age = l.dateIn ? daysBetween(l.dateIn, t) : 0;
    items.push({
      tone: a.tone, ic: 'leads', pri: a.tone === 'red' ? 1 : 3,
      title: !l.status || l.status === 'New' ? `${l.name} is waiting on a reply` : `Follow up with ${l.name}`,
      sub: `${l.source || 'Lead'}${l.quote ? `, quoted ${$$(num(l.quote))}` : ''}${age > 0 ? `, ${age} day${age === 1 ? '' : 's'} ago` : ', today'}`,
      act: `data-act="edit-lead" data-id="${esc(l.id)}"`
    });
  });
  state.jobs.filter((j) => isUpcoming(j) && !j.cleanerId && j.date >= t && j.date <= addDays(t, 7)).sort(sortJobs).forEach((j) => {
    items.push({ tone: 'amber', ic: 'broom', pri: 2, title: `${clientName(j)} needs a cleaner`, sub: `${relDay(j.date)}${j.time ? ` at ${fmtTime(j.time)}` : ''}`, act: `data-act="edit-job" data-id="${esc(j.id)}"` });
  });
  state.jobs.filter((j) => j.status === 'Completed' && (j.paid || 'Unpaid') === 'Unpaid').sort(sortJobs).forEach((j) => {
    items.push({ tone: 'red', ic: 'money', pri: 2, title: `${clientName(j)} hasn’t paid ${$$(charged(j))}`, sub: `Clean on ${fmtShort(j.date)}. Charge the card on file.`, btn: `<button class="btn btn-sm btn-quiet" data-act="mark-paid" data-id="${esc(j.id)}">Mark paid</button>`, act: `data-act="edit-job" data-id="${esc(j.id)}"` });
  });
  state.clients.forEach((c) => {
    const st = clientStats(c);
    if (st.needsBooking) {
      items.push({ tone: 'navy', ic: 'repeat', pri: 4, title: `Book ${c.name}’s next clean`, sub: `${c.frequency}, due ${st.nextDue <= t ? 'now' : fmtShort(st.nextDue)}`, btn: `<button class="btn btn-sm btn-quiet" data-act="book-next" data-id="${esc(c.id)}">Book</button>`, act: `data-href="#/client/${esc(c.id)}"` });
    }
    if (st.needsReview) {
      items.push({ tone: 'leaf', ic: 'star', pri: 6, title: `Ask ${c.name} for a review`, sub: 'They’ve had a clean and haven’t been asked yet.', btn: `<button class="btn btn-sm btn-quiet" data-act="ask-review" data-id="${esc(c.id)}">Text</button>`, act: `data-href="#/client/${esc(c.id)}"` });
    }
  });
  state.cleaners.forEach((cl) => {
    const o = cleanerOwed(cl);
    if (o.amount > 0) items.push({ tone: 'navy', ic: 'money', pri: 5, title: `You owe ${cl.name} ${$$(o.amount)}`, sub: `${o.jobs.length} clean${o.jobs.length === 1 ? '' : 's'} not paid out yet`, btn: `<button class="btn btn-sm btn-quiet" data-act="pay-cleaner" data-id="${esc(cl.id)}">Mark paid</button>`, act: `data-href="#/cleaners"` });
  });
  return items.sort((a, b) => a.pri - b.pri);
}

/* ================================================================ views */
const VIEWS = {};

VIEWS.today = () => {
  const t = today();
  const jobsToday = state.jobs.filter((j) => j.date === t && j.status !== 'Cancelled').sort(sortJobs);
  const tmr = addDays(t, 1);
  const jobsTmr = state.jobs.filter((j) => j.date === tmr && isUpcoming(j)).sort(sortJobs);
  const [m0, m1] = monthRange(t);
  const mt = totals(m0, m1);
  const goal = num(S().monthlyGoal);
  const pctGoal = goal > 0 ? Math.min(100, (mt.revenue / goal) * 100) : 0;
  const needs = needsYou();

  const stops = jobsToday.map((j) => {
    const c = clientOf(j);
    const cl = cleanerOf(j);
    const done = j.status === 'Completed';
    const cls = done ? 'is-done' : (isOff(j) ? 'is-off' : (!cl ? 'is-warn' : ''));
    return `<li class="stop ${cls}"><span class="dot"></span>
      <div class="stop-card">
        <div class="stop-head" data-act="edit-job" data-id="${esc(j.id)}"><span class="stop-time">${esc(j.time ? fmtTime(j.time) : 'Any time')}</span><span class="stop-name">${esc(c?.name || 'Unknown client')}</span>${statusPill(j)}</div>
        <div class="stop-meta" data-act="edit-job" data-id="${esc(j.id)}">${esc(j.service || '')}${cl ? ` with ${esc(cl.name)}` : (isOff(j) ? '' : ' <span class="warn">No cleaner assigned</span>')}<br>${esc(fullAddr(c))}</div>
        <div class="stop-acts">
          ${actBtn('Call', 'phone', telHref(c?.phone))}
          ${actBtn('Text', 'text', smsHref(c?.phone, `Hi ${firstName(c?.name)}, `))}
          ${actBtn('Map', 'map', mapHref(fullAddr(c)))}
          ${done ? `<button class="btn btn-sm btn-quiet" data-act="edit-job" data-id="${esc(j.id)}">${icon('check')}Done</button>` : (isOff(j) ? '<span></span>' : `<button class="btn btn-sm btn-leaf" data-act="job-done" data-id="${esc(j.id)}">${icon('check')}Done</button>`)}
        </div>
      </div></li>`;
  }).join('');

  const tmrRows = jobsTmr.map((j) => {
    const c = clientOf(j); const cl = cleanerOf(j);
    return `<li><div class="row stack">
      <div class="main-col tap" data-act="edit-job" data-id="${esc(j.id)}" style="cursor:pointer"><div class="title">${esc(j.time ? fmtTime(j.time) : 'Any time')}, ${esc(c?.name || 'Unknown client')}</div>
      <div class="sub">${cl ? esc(cl.name) : '<span class="pill amber">No cleaner</span>'}</div></div>
      <div class="acts">${actBtn('Remind', 'text', smsHref(c?.phone, reminderText(j)))}${cl ? actBtn('Cleaner', 'broom', smsHref(cl.phone, cleanerText(j))) : ''}</div>
    </div></li>`;
  }).join('');

  const needRows = needs.slice(0, 12).map((n) => `<li><div class="row need ${n.act.includes('data-href') ? 'tap' : 'tap'}" ${n.act}>
      <span class="ic ${n.tone}">${icon(n.ic)}</span>
      <div class="main-col"><div class="title">${esc(n.title)}</div><div class="sub">${esc(n.sub)}</div></div>
      ${n.btn || ''}
    </div></li>`).join('');

  return {
    title: fmtLong(t),
    action: addBtn('Job', 'new-job', ` data-date="${t}"`),
    body: `<div class="today-grid">
      <div>
        <h2 class="sec">Today’s route <span class="count">${jobsToday.length ? `${jobsToday.length} clean${jobsToday.length === 1 ? '' : 's'}, ${$$(sum(jobsToday, charged))}` : ''}</span></h2>
        ${jobsToday.length ? `<ol class="route">${stops}</ol>` : `<div class="panel">${emptyBox('Nothing on the schedule today.', addBtn('Add a job', 'new-job', ` data-date="${t}"`))}</div>`}
        <h2 class="sec">Tomorrow <span class="count">${jobsTmr.length ? `${jobsTmr.length} booked` : ''}</span><a class="end" href="#/schedule">Full schedule</a></h2>
        <div class="panel">${jobsTmr.length ? `<ul class="rows">${tmrRows}</ul>` : emptyBox('Nothing booked for tomorrow yet.')}</div>
      </div>
      <div>
        <h2 class="sec">Needs you <span class="count">${needs.length || ''}</span></h2>
        <div class="panel">${needs.length ? `<ul class="rows">${needRows}</ul>` : emptyBox('You’re all caught up.')}</div>
        <h2 class="sec">${esc(fmtDate(t, { month: 'long' }))} so far <a class="end" href="#/reports">Reports</a></h2>
        <div class="panel goal">
          <div><span class="big">${$$(mt.revenue)}</span> <span class="of">of ${usd0.format(goal)} goal</span></div>
          <div class="bar" role="progressbar" aria-valuenow="${Math.round(pctGoal)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pctGoal.toFixed(1)}%"></span></div>
          <div class="stats">
            <div class="stat"><b>${$$(mt.net)}</b><span>Profit after costs</span></div>
            <div class="stat"><b>${mt.cleans}</b><span>Cleans done</span></div>
            <div class="stat"><b>${$$(mt.pay)}</b><span>Cleaner pay</span></div>
          </div>
        </div>
      </div>
    </div>`
  };
};

VIEWS.schedule = () => {
  const t = today();
  const start = addDays(weekStart(t), state.weekOffset * 7);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const end = days[6];
  const label = state.weekOffset === 0 ? 'This week' : state.weekOffset === 1 ? 'Next week' : state.weekOffset === -1 ? 'Last week' : `${fmtShort(start)} to ${fmtShort(end)}`;
  const weekJobs = state.jobs.filter((j) => j.date >= start && j.date <= end && j.status !== 'Cancelled');
  const cols = days.map((d) => {
    const js = state.jobs.filter((j) => j.date === d).sort(sortJobs);
    const live = js.filter((j) => j.status !== 'Cancelled');
    return `<section class="day ${d === t ? 'is-today' : ''}">
      <div class="day-head"><b>${esc(fmtDate(d, { weekday: 'short' }))} ${esc(fmtDate(d, { month: 'numeric', day: 'numeric' }))}</b><span>${live.length ? `${live.length} job${live.length === 1 ? '' : 's'}<span class="dh-money">, ${$$(sum(live, charged))}</span>` : ''}</span></div>
      ${js.length ? `<ul class="rows">${js.map((j) => {
        const cl = cleanerOf(j);
        return `<li><div class="row tap ${j.status === 'Cancelled' ? 'job-cancel' : ''}" data-act="edit-job" data-id="${esc(j.id)}">
          <div class="t">${esc(j.time ? fmtTime(j.time) : 'Any time')}</div>
          <div class="main-col"><div class="title">${esc(clientName(j))}</div>
          <div class="sub">${cl ? esc(cl.name) : (isOff(j) ? esc(j.status) : '<span class="pill amber">No cleaner</span>')}${j.status === 'Completed' ? ', done' : ''}</div></div>
        </div></li>`;
      }).join('')}</ul>` : ''}
      <button class="add" data-act="new-job" data-date="${d}">+ Add job</button>
    </section>`;
  }).join('');
  return {
    title: 'Schedule',
    action: addBtn('Job', 'new-job'),
    body: `<div class="weeknav">
        <button class="btn btn-quiet btn-sm" data-act="week" data-d="-1" aria-label="Previous week">${icon('left')}</button>
        <div class="label">${esc(label)}<div class="muted" style="font-family:var(--body);font-weight:400;font-size:.88rem">${esc(fmtShort(start))} to ${esc(fmtShort(end))}, ${weekJobs.length} job${weekJobs.length === 1 ? '' : 's'}, ${$$(sum(weekJobs, charged))}</div></div>
        <button class="btn btn-quiet btn-sm" data-act="week" data-d="1" aria-label="Next week">${icon('right')}</button>
      </div>
      ${state.weekOffset !== 0 ? `<p style="margin:-4px 0 12px;text-align:center"><button class="linkish" data-act="week" data-d="0">Back to this week</button></p>` : ''}
      <div class="week">${cols}</div>`
  };
};

VIEWS.leads = () => {
  const f = state.leadFilter;
  const filters = [['open', 'Open'], ['booked', 'Booked'], ['lost', 'Lost'], ['all', 'All']];
  const listHtml = () => {
    const q = (state.q.leads || '').toLowerCase();
    let ls = state.leads.slice();
    if (f === 'open') ls = ls.filter((l) => l.status !== 'Booked' && l.status !== 'Lost');
    if (f === 'booked') ls = ls.filter((l) => l.status === 'Booked');
    if (f === 'lost') ls = ls.filter((l) => l.status === 'Lost');
    if (q) ls = ls.filter((l) => `${l.name} ${l.phone} ${l.city} ${l.source}`.toLowerCase().includes(q));
    ls.sort((a, b) => {
      const pa = leadAction(a) ? (leadAction(a).tone === 'red' ? 0 : 1) : 2;
      const pb = leadAction(b) ? (leadAction(b).tone === 'red' ? 0 : 1) : 2;
      return pa - pb || String(b.dateIn || '').localeCompare(String(a.dateIn || ''));
    });
    if (!ls.length) return emptyBox(f === 'open' ? 'No open leads. New quote requests will show up here.' : 'No leads here yet.', f === 'open' ? addBtn('Add a lead', 'new-lead') : '');
    return `<ul class="rows">${ls.map((l) => {
      const a = leadAction(l);
      return `<li><div class="row tap" data-act="edit-lead" data-id="${esc(l.id)}">
        <div class="main-col"><div class="title">${esc(l.name)}</div>
        <div class="sub">${esc([l.source, l.service, l.city].filter(Boolean).join(', '))}${l.dateIn ? `, ${esc(fmtShort(l.dateIn))}` : ''}</div></div>
        <div class="end-col">${l.quote ? `<span class="amt">${$$(num(l.quote))}</span>` : ''}${a ? `<span class="pill ${a.tone}">${esc(a.text)}</span>` : leadPill(l)}</div>
      </div></li>`;
    }).join('')}</ul>`;
  };
  return {
    title: 'Leads',
    action: addBtn('Lead', 'new-lead'),
    body: `<div class="toolbar"><input class="search" type="search" placeholder="Search leads" value="${esc(state.q.leads || '')}" data-search="leads" aria-label="Search leads">
      <div class="chips">${filters.map(([k, l]) => `<button class="chip" data-act="lead-filter" data-f="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div></div>
      <div class="panel" id="list">${listHtml()}</div>`,
    list: listHtml
  };
};

VIEWS.clients = () => {
  const f = state.clientFilter;
  const filters = [['active', 'Active'], ['book', 'Needs booking'], ['all', 'All']];
  const listHtml = () => {
    const q = (state.q.clients || '').toLowerCase();
    let cs = state.clients.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const stats = new Map(cs.map((c) => [c.id, clientStats(c)]));
    if (f === 'active') cs = cs.filter((c) => (c.status || 'Active') === 'Active');
    if (f === 'book') cs = cs.filter((c) => stats.get(c.id).needsBooking);
    if (q) cs = cs.filter((c) => `${c.name} ${c.phone} ${c.address} ${c.city}`.toLowerCase().includes(q));
    if (!cs.length) return emptyBox(f === 'book' ? 'Every recurring client has their next clean booked.' : 'No clients yet. Add one, or book a lead.', f === 'book' ? '' : addBtn('Add a client', 'new-client'));
    return `<ul class="rows">${cs.map((c) => {
      const st = stats.get(c.id);
      const right = st.upcoming ? `<span class="sub">Next ${esc(fmtDate(st.upcoming.date))}</span>` : (st.needsBooking ? '<span class="pill navy">Needs booking</span>' : '');
      return `<li><a class="row tap" href="#/client/${esc(c.id)}">
        <div class="main-col"><div class="title">${esc(c.name)}</div><div class="sub">${esc([c.city, c.frequency, c.price ? $$(num(c.price)) : ''].filter(Boolean).join(', '))}</div></div>
        <div class="end-col">${right}${(c.status && c.status !== 'Active') ? `<span class="pill">${esc(c.status)}</span>` : ''}</div>
      </a></li>`;
    }).join('')}</ul>`;
  };
  return {
    title: 'Clients',
    action: addBtn('Client', 'new-client'),
    body: `<div class="toolbar"><input class="search" type="search" placeholder="Search name, phone or address" value="${esc(state.q.clients || '')}" data-search="clients" aria-label="Search clients">
      <div class="chips">${filters.map(([k, l]) => `<button class="chip" data-act="client-filter" data-f="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div></div>
      <div class="panel" id="list">${listHtml()}</div>`,
    list: listHtml
  };
};

VIEWS.client = (id) => {
  const c = byId('clients', id);
  if (!c) return { title: 'Client', body: `<a class="back" href="#/clients">${icon('left')}Clients</a>${emptyBox('This client was deleted or doesn’t exist.')}` };
  const st = clientStats(c);
  const kv = (k, v, wide) => (v === undefined || v === null || v === '' ? '' : `<div class="${wide ? 'wide' : ''}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`);
  const past = st.jobs.slice().reverse();
  return {
    title: c.name,
    action: `<button class="btn btn-quiet btn-sm" data-act="edit-client" data-id="${esc(c.id)}">Edit</button>`,
    body: `<a class="back" href="#/clients">${icon('left')}Clients</a>
      <div class="contact-acts">
        ${actBtn('Call', 'phone', telHref(c.phone))}
        ${actBtn('Text', 'text', smsHref(c.phone, `Hi ${firstName(c.name)}, `))}
        ${actBtn('Map', 'map', mapHref(fullAddr(c)))}
        <button class="btn btn-sm btn-leaf" data-act="new-job" data-client="${esc(c.id)}">${icon('plus')}Job</button>
      </div>
      <div class="panel"><div class="kv">
        <div><dt>Next clean</dt><dd>${st.upcoming ? `${esc(fmtLong(st.upcoming.date))}${st.upcoming.time ? `, ${esc(fmtTime(st.upcoming.time))}` : ''}` : (st.needsBooking ? `<button class="linkish" data-act="book-next" data-id="${esc(c.id)}">Book it (due ${esc(st.nextDue <= today() ? 'now' : fmtShort(st.nextDue))})</button>` : 'None booked')}</dd></div>
        <div><dt>Cleans done</dt><dd>${st.done.length}${st.last ? `, last ${esc(fmtShort(st.last.date))}` : ''}</dd></div>
        <div><dt>Lifetime revenue</dt><dd>${$$(st.revenue)}</dd></div>
        <div><dt>Review</dt><dd>${esc(c.review || 'Not asked')}${st.done.length && (c.review || 'Not asked') !== 'Left review' ? ` <button class="linkish" data-act="ask-review" data-id="${esc(c.id)}">Ask</button>` : ''}</dd></div>
      </div></div>
      <h2 class="sec">Details</h2>
      <div class="panel"><dl class="kv kv-list" style="margin:0">
        ${kv('Phone', c.phone)}${kv('Email', c.email)}
        ${kv('Address', fullAddr(c), true)}
        ${kv('Service', c.service)}${kv('How often', c.frequency)}
        ${kv('Usual price', c.price ? $$(num(c.price)) : '')}${kv('Home', [c.beds ? `${c.beds} bed` : '', c.baths ? `${c.baths} bath` : '', c.sqft ? `${c.sqft} sq ft` : ''].filter(Boolean).join(', '))}
        ${kv('Preferred time', c.preferredTime)}${kv('Card on file', c.cardOnFile ? 'Yes' : 'No')}
        ${kv('Entry', c.entry, true)}${kv('Pets', c.pets)}${kv('Lead source', c.source)}
        ${kv('Status', c.status || 'Active')}${kv('Notes', c.notes, true)}
      </dl></div>
      <h2 class="sec">Jobs <span class="count">${st.jobs.length || ''}</span></h2>
      <div class="panel">${past.length ? `<ul class="rows">${past.map((j) => jobRow(j, { dateCol: true })).join('')}</ul>` : emptyBox('No jobs yet.', `<button class="btn btn-leaf btn-sm" data-act="new-job" data-client="${esc(c.id)}">${icon('plus')}Add the first job</button>`)}</div>`
  };
};

VIEWS.more = () => {
  const links = [
    ['cleaners', 'Cleaners', 'Your team, pay setup, and what you owe', 'broom'],
    ['quote', 'Quote calculator', 'Price a home and text the quote', 'money'],
    ['expenses', 'Expenses', 'Ads, supplies, insurance and other costs', 'doc'],
    ['reports', 'Reports', 'Monthly results and which lead sources book', 'star'],
    ['settings', 'Settings', 'Prices, fees, goal, and dropdown options', 'more'],
    ['backup', 'Backup and export', 'Download your data', 'doc']
  ];
  return {
    title: 'More',
    body: `<div class="panel"><ul class="rows">${links.map(([r, t, s, ic]) => `<li><a class="row tap need" href="#/${r}"><span class="ic navy">${icon(ic)}</span><div class="main-col"><div class="title">${t}</div><div class="sub">${s}</div></div>${icon('right').replace('<svg', '<svg width="18" height="18"')}</a></li>`).join('')}</ul></div>
      ${state.user ? `<p class="muted" style="margin-top:18px">Signed in as ${esc(state.user.email)}. <button class="linkish" data-act="sign-out">Sign out</button></p>` : ''}`
  };
};

VIEWS.cleaners = () => {
  const cs = state.cleaners.slice().sort((a, b) => (a.status === 'Inactive') - (b.status === 'Inactive') || String(a.name).localeCompare(String(b.name)));
  const t = today();
  const ws = weekStart(t); const we = addDays(ws, 6);
  return {
    title: 'Cleaners',
    action: addBtn('Cleaner', 'new-cleaner'),
    body: `<div class="panel">${cs.length ? `<ul class="rows">${cs.map((c) => {
      const o = cleanerOwed(c);
      const week = state.jobs.filter((j) => j.cleanerId === c.id && j.date >= ws && j.date <= we && !isOff(j)).length;
      const pay = c.payType === 'hourly' ? `${$$(num(c.hourly))}/hr` : `${pct(c.payPct ?? S().defaultPayPct)} of each job`;
      return `<li><div class="row stack">
        <div class="main-col tap" data-act="edit-cleaner" data-id="${esc(c.id)}" style="cursor:pointer"><div class="title">${esc(c.name)} ${c.status && c.status !== 'Active' ? `<span class="pill">${esc(c.status)}</span>` : ''}</div>
          <div class="sub">${esc(pay)}, ${week} job${week === 1 ? '' : 's'} this week${!c.paperwork ? ', paperwork missing' : ''}</div></div>
        <div class="end-col">${o.amount > 0 ? `<span class="amt">${$$(o.amount)} owed</span><button class="btn btn-sm btn-quiet" data-act="pay-cleaner" data-id="${esc(c.id)}">Mark paid</button>` : '<span class="sub">Paid up</span>'}</div>
        <div class="acts">${actBtn('Text', 'text', smsHref(c.phone, `Hi ${firstName(c.name)}, `))}</div>
      </div></li>`;
    }).join('')}</ul>` : emptyBox('Add your cleaners so you can assign them to jobs and track what you owe them.', addBtn('Add a cleaner', 'new-cleaner'))}</div>`
  };
};

VIEWS.expenses = () => {
  const m = state.expMonth || today().slice(0, 7);
  const [a, b] = monthRange(`${m}-01`);
  const es = state.expenses.filter((e) => e.date >= a && e.date <= b).sort((x, y) => String(y.date).localeCompare(String(x.date)));
  const byCat = {};
  es.forEach((e) => { byCat[e.category || 'Other'] = (byCat[e.category || 'Other'] || 0) + num(e.amount); });
  const prev = monthRange(addDays(a, -1))[0].slice(0, 7);
  const next = addDays(b, 1).slice(0, 7);
  return {
    title: 'Expenses',
    action: addBtn('Expense', 'new-expense'),
    body: `<div class="weeknav">
        <button class="btn btn-quiet btn-sm" data-act="exp-month" data-m="${prev}" aria-label="Previous month">${icon('left')}</button>
        <div class="label">${esc(fmtDate(a, { month: 'long', year: 'numeric' }))}<div class="muted" style="font-family:var(--body);font-weight:400;font-size:.88rem">${$$(sum(es, (e) => e.amount))} total</div></div>
        <button class="btn btn-quiet btn-sm" data-act="exp-month" data-m="${next}" aria-label="Next month">${icon('right')}</button>
      </div>
      ${Object.keys(byCat).length ? `<p class="muted" style="margin:0 0 12px">${Object.entries(byCat).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${esc(k)} ${$$(v)}`).join(', ')}</p>` : ''}
      <div class="panel">${es.length ? `<ul class="rows">${es.map((e) => `<li><div class="row tap" data-act="edit-expense" data-id="${esc(e.id)}">
        <div class="main-col"><div class="title">${esc(e.description || e.category)}</div><div class="sub">${esc(fmtShort(e.date))}, ${esc(e.category || '')}</div></div>
        <div class="end-col"><span class="amt">${$$(num(e.amount))}</span></div></div></li>`).join('')}</ul>` : emptyBox('No expenses logged this month.', addBtn('Add an expense', 'new-expense'))}</div>
      <p class="muted" style="margin-top:12px;font-size:.9rem">Ad spend logged under the same name as a lead source (like Facebook Ads or Thumbtack) shows up as cost per booking in Reports.</p>`
  };
};

VIEWS.reports = () => {
  const y = state.reportYear || Number(today().slice(0, 4));
  const months = Array.from({ length: 12 }, (_, i) => {
    const s = `${y}-${String(i + 1).padStart(2, '0')}-01`;
    const [a, b] = monthRange(s);
    return { s, ...totals(a, b) };
  });
  const tot = totals(`${y}-01-01`, `${y}-12-31`);
  const maxRev = Math.max(1, ...months.map((m) => m.revenue));
  const sources = Array.from(new Set([...S().leadSources, ...state.leads.map((l) => l.source).filter(Boolean)]));
  const srcRows = sources.map((src) => {
    const ls = state.leads.filter((l) => l.source === src);
    const booked = ls.filter((l) => l.status === 'Booked').length;
    const spend = sum(state.expenses.filter((e) => e.category === src), (e) => e.amount);
    const rev = sum(state.jobs.filter((j) => isEarning(j) && clientOf(j)?.source === src), charged);
    return { src, leads: ls.length, booked, spend, rev };
  }).filter((r) => r.leads || r.spend || r.rev);
  return {
    title: 'Reports',
    body: `<div class="weeknav">
        <button class="btn btn-quiet btn-sm" data-act="report-year" data-y="${y - 1}" aria-label="Previous year">${icon('left')}</button>
        <div class="label">${y}<div class="muted" style="font-family:var(--body);font-weight:400;font-size:.88rem">${$$(tot.revenue)} revenue, ${$$(tot.net)} profit</div></div>
        <button class="btn btn-quiet btn-sm" data-act="report-year" data-y="${y + 1}" aria-label="Next year">${icon('right')}</button>
      </div>
      <h2 class="sec">By month</h2>
      <div class="panel table-wrap"><table class="tbl">
        <thead><tr><th>Month</th><th>Cleans</th><th>Revenue</th><th>Cleaner pay</th><th>Card fees</th><th>Expenses</th><th>Profit</th></tr></thead>
        <tbody>${months.map((m) => `<tr><td>${esc(fmtDate(m.s, { month: 'short' }))}<span class="minibar" style="width:${Math.round((m.revenue / maxRev) * 60)}px"></span></td><td>${m.cleans}</td><td>${$$(m.revenue)}</td><td>${$$(m.pay)}</td><td>${$$(m.fees)}</td><td>${$$(m.expenses)}</td><td class="${m.net < 0 ? 'neg' : ''}">${$$(m.net)}</td></tr>`).join('')}
        <tr class="total"><td>Total</td><td>${tot.cleans}</td><td>${$$(tot.revenue)}</td><td>${$$(tot.pay)}</td><td>${$$(tot.fees)}</td><td>${$$(tot.expenses)}</td><td class="${tot.net < 0 ? 'neg' : ''}">${$$(tot.net)}</td></tr></tbody>
      </table></div>
      <h2 class="sec">Lead sources <span class="count">all time</span></h2>
      <div class="panel table-wrap"><table class="tbl">
        <thead><tr><th>Source</th><th>Leads</th><th>Booked</th><th>Booking rate</th><th>Ad spend</th><th>Cost per booking</th><th>Revenue from clients</th></tr></thead>
        <tbody>${srcRows.length ? srcRows.map((r) => `<tr><td>${esc(r.src)}</td><td>${r.leads}</td><td>${r.booked}</td><td>${r.leads ? pct(r.booked / r.leads) : '-'}</td><td>${r.spend ? $$(r.spend) : '-'}</td><td>${r.booked && r.spend ? $$(r.spend / r.booked) : '-'}</td><td>${r.rev ? $$(r.rev) : '-'}</td></tr>`).join('') : '<tr><td colspan="7" class="muted" style="text-align:left">Add leads with a source to see which marketing books clients.</td></tr>'}</tbody>
      </table></div>`
  };
};

VIEWS.quote = () => {
  const q = state.quote || (state.quote = { name: '', phone: '', beds: 3, baths: 2, sqft: '', service: S().services[0]?.name || '', frequency: S().frequencies[0]?.name || '', firstPct: 0, addons: {} });
  return {
    title: 'Quote calculator',
    body: `<div class="quote-grid">
      <form class="panel pad" id="quote-form" autocomplete="off">
        <div class="fields">
          <div class="field half"><label for="q-name">Customer name</label><input id="q-name" name="name" value="${esc(q.name)}"></div>
          <div class="field half"><label for="q-phone">Phone</label><input id="q-phone" name="phone" type="tel" value="${esc(q.phone)}"></div>
          <div class="field half"><label for="q-beds">Bedrooms</label><input id="q-beds" name="beds" type="number" inputmode="decimal" min="0" step="1" value="${esc(q.beds)}"></div>
          <div class="field half"><label for="q-baths">Bathrooms</label><input id="q-baths" name="baths" type="number" inputmode="decimal" min="0" step="0.5" value="${esc(q.baths)}"></div>
          <div class="field half"><label for="q-sqft">Square feet</label><input id="q-sqft" name="sqft" type="number" inputmode="numeric" min="0" step="50" value="${esc(q.sqft)}"></div>
          <div class="field half"><label for="q-first">First-visit discount</label><div class="affix post"><input id="q-first" name="firstPct" type="number" inputmode="decimal" min="0" max="100" step="1" value="${esc(q.firstPct)}"><span>%</span></div></div>
          <div class="field half"><label for="q-service">Service</label><select id="q-service" name="service">${S().services.map((s) => `<option${s.name === q.service ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
          <div class="field half"><label for="q-freq">How often</label><select id="q-freq" name="frequency">${S().frequencies.map((f) => `<option${f.name === q.frequency ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>
          <div class="form-sec">Add-ons</div>
          <div class="field addon-list">${S().addons.map((a, i) => `<label><input type="checkbox" name="addon" value="${i}"${q.addons[i] ? ' checked' : ''}> ${esc(a.name)} <span class="p">${$$(num(a.price))}</span></label>`).join('')}</div>
        </div>
      </form>
      <div class="panel pad" id="quote-out"></div>
    </div>`,
    after: () => {
      const form = $('#quote-form');
      const upd = () => {
        const fd = new FormData(form);
        Object.assign(q, { name: fd.get('name'), phone: fd.get('phone'), beds: fd.get('beds'), baths: fd.get('baths'), sqft: fd.get('sqft'), service: fd.get('service'), frequency: fd.get('frequency'), firstPct: fd.get('firstPct') });
        q.addons = {}; fd.getAll('addon').forEach((i) => { q.addons[i] = true; });
        $('#quote-out').innerHTML = quoteResult(q);
      };
      form.addEventListener('input', upd);
      form.addEventListener('change', upd);
      upd();
    }
  };
};

function calcQuote(q) {
  const p = S().pricing;
  const home = num(p.base) + num(q.beds) * num(p.bed) + num(q.baths) * num(p.bath) + Math.ceil(Math.max(0, num(q.sqft) - num(p.sqftIncluded)) / 100) * num(p.sqftRate);
  const mult = num(serviceOf(q.service)?.mult || 1);
  const addons = sum(Object.keys(q.addons || {}), (i) => S().addons[i]?.price);
  const disc = num(freqOf(q.frequency)?.discount);
  const r = num(p.roundTo) || 1;
  const perVisit = Math.round(((home * mult + addons) * (1 - disc)) / r) * r;
  const first = Math.round((perVisit * (1 - num(q.firstPct) / 100)) / r) * r;
  const pay = round2(perVisit * num(S().defaultPayPct));
  const fee = round2(perVisit * num(S().cardPct) + num(S().cardFixed));
  return { home, mult, addons, disc, perVisit, first, pay, fee, profit: round2(perVisit - pay - fee) };
}
function quoteText(q, r) {
  const recurring = q.frequency && num(freqOf(q.frequency)?.days) > 0;
  return `Hi ${firstName(q.name)}! Thanks for reaching out to ${biz()}! Your ${String(q.service || 'cleaning').toLowerCase()} for a ${num(q.beds)} bed, ${num(q.baths)} bath home is ${usd0.format(r.perVisit)}${recurring ? ` per visit (${String(q.frequency).toLowerCase()})` : ''}${r.first < r.perVisit ? `, and your first visit is just ${usd0.format(r.first)}` : ''}. All supplies are included. Want me to get you on the schedule?`;
}
function quoteResult(q) {
  const r = calcQuote(q);
  const msg = quoteText(q, r);
  return `<div class="muted">Price per visit</div>
    <div class="price-big">${usd0.format(r.perVisit)}</div>
    ${r.first < r.perVisit ? `<div style="margin-top:6px">First visit <b>${usd0.format(r.first)}</b></div>` : ''}
    <div class="calc" style="grid-template-columns:repeat(3,1fr)">
      <div><span>Cleaner pay</span><b>${$$(r.pay)}</b></div>
      <div><span>Card fee</span><b>${$$(r.fee)}</b></div>
      <div><span>Your profit</span><b>${$$(r.profit)}</b></div>
    </div>
    <div class="msg-box" id="quote-msg">${esc(msg)}</div>
    <div class="btn-row">
      ${actBtn('Text quote', 'text', smsHref(q.phone, msg), 'btn-leaf')}
      <button class="btn btn-sm btn-quiet" data-act="copy" data-src="#quote-msg">Copy text</button>
      <button class="btn btn-sm btn-quiet" data-act="quote-to-lead">Save as lead</button>
    </div>
    <p class="muted" style="font-size:.85rem;margin:12px 0 0">Prices come from Settings. Estimates use your default cleaner pay of ${pct(S().defaultPayPct)}.</p>`;
}

VIEWS.settings = () => {
  const s = S();
  const field = (k, label, val, type = 'text', extra = '') => `<div class="field half"><label for="s-${k}">${label}</label>${type === 'money'
    ? `<div class="affix pre"><span>$</span><input id="s-${k}" name="${k}" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(val)}"${extra}></div>`
    : type === 'pct' ? `<div class="affix post"><input id="s-${k}" name="${k}" type="number" inputmode="decimal" step="0.1" min="0" value="${esc(round2(num(val) * 100))}"${extra}><span>%</span></div>`
      : `<input id="s-${k}" name="${k}" type="${type}" value="${esc(val)}"${extra}>`}</div>`;
  const table = (key, cols, rows) => `<div class="field"><table class="ed-table" data-table="${key}">
      <thead><tr>${cols.map((c) => `<th>${c.l}</th>`).join('')}<th class="x"></th></tr></thead>
      <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td><input data-k="${c.k}" data-t="${c.t || 'text'}" type="${c.t === 'text' || !c.t ? 'text' : 'number'}" step="any" value="${esc(c.t === 'pct' ? round2(num(r[c.k]) * 100) : (typeof r === 'string' ? r : r[c.k]))}" aria-label="${c.l}"></td>`).join('')}<td class="x"><button type="button" data-act="row-del" aria-label="Remove row">×</button></td></tr>`).join('')}</tbody>
    </table><button type="button" class="linkish" data-act="row-add" data-table="${key}">+ Add row</button></div>`;
  return {
    title: 'Settings',
    body: `<form id="settings-form" class="panel pad">
      <div class="fields">
        <div class="form-sec" style="margin-top:0;padding-top:0;border:0">Business</div>
        ${field('b_name', 'Business name', s.business.name)}${field('b_phone', 'Phone', s.business.phone, 'tel')}
        ${field('b_email', 'Email', s.business.email, 'email')}${field('b_website', 'Website', s.business.website)}
        <div class="field"><label for="s-reviewLink">Google review link</label><input id="s-reviewLink" name="reviewLink" type="url" placeholder="Paste it once your Google Business Profile is live" value="${esc(s.reviewLink)}"><p class="hint">Added to review request texts.</p></div>
        <div class="form-sec">Money</div>
        ${field('lateFee', 'Late cancel fee', s.lateFee, 'money')}${field('monthlyGoal', 'Monthly revenue goal', s.monthlyGoal, 'money')}
        ${field('cardPct', 'Card fee (percent)', s.cardPct, 'pct')}${field('cardFixed', 'Card fee (per charge)', s.cardFixed, 'money')}
        ${field('defaultPayPct', 'Default cleaner pay', s.defaultPayPct, 'pct')}
        <div class="form-sec">Quote pricing</div>
        ${field('p_base', 'Base price', s.pricing.base, 'money')}${field('p_bed', 'Per bedroom', s.pricing.bed, 'money')}
        ${field('p_bath', 'Per bathroom', s.pricing.bath, 'money')}${field('p_sqftRate', 'Per 100 sq ft over limit', s.pricing.sqftRate, 'money')}
        ${field('p_sqftIncluded', 'Square feet included', s.pricing.sqftIncluded, 'number')}${field('p_roundTo', 'Round quotes to nearest', s.pricing.roundTo, 'money')}
        <div class="form-sec">Services</div>
        ${table('services', [{ k: 'name', l: 'Service' }, { k: 'mult', l: 'Price × (1.5 = 50% more)', t: 'number' }], s.services)}
        <div class="form-sec">How often</div>
        ${table('frequencies', [{ k: 'name', l: 'Name' }, { k: 'discount', l: 'Discount %', t: 'pct' }, { k: 'days', l: 'Days between', t: 'number' }], s.frequencies)}
        <div class="form-sec">Add-ons</div>
        ${table('addons', [{ k: 'name', l: 'Add-on' }, { k: 'price', l: 'Price', t: 'number' }], s.addons)}
        <div class="form-sec">Lead sources</div>
        ${table('leadSources', [{ k: 'v', l: 'Source' }], s.leadSources.map((v) => ({ v })))}
        <div class="form-sec">Expense categories</div>
        ${table('expenseCategories', [{ k: 'v', l: 'Category' }], s.expenseCategories.map((v) => ({ v })))}
      </div>
      <div class="btn-row" style="margin-top:18px"><button class="btn btn-leaf" type="submit">Save settings</button></div>
    </form>`,
    after: () => {
      $('#settings-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.target; const v = (n) => f.elements[n].value.trim(); const n = (k) => num(v(k));
        const readTable = (key) => Array.from(f.querySelectorAll(`[data-table="${key}"] tbody tr`)).map((tr) => {
          const o = {};
          tr.querySelectorAll('input').forEach((inp) => { o[inp.dataset.k] = inp.dataset.t === 'pct' ? num(inp.value) / 100 : inp.dataset.t === 'number' ? num(inp.value) : inp.value.trim(); });
          return o;
        });
        const next = {
          ...S(),
          business: { name: v('b_name'), phone: v('b_phone'), email: v('b_email'), website: v('b_website'), area: S().business.area },
          reviewLink: v('reviewLink'),
          lateFee: n('lateFee'), monthlyGoal: n('monthlyGoal'), cardPct: n('cardPct') / 100, cardFixed: n('cardFixed'), defaultPayPct: n('defaultPayPct') / 100,
          pricing: { base: n('p_base'), bed: n('p_bed'), bath: n('p_bath'), sqftRate: n('p_sqftRate'), sqftIncluded: n('p_sqftIncluded'), roundTo: n('p_roundTo') || 1 },
          services: readTable('services').filter((r) => r.name).map((r) => ({ name: r.name, mult: r.mult || 1 })),
          frequencies: readTable('frequencies').filter((r) => r.name),
          addons: readTable('addons').filter((r) => r.name),
          leadSources: readTable('leadSources').map((r) => r.v).filter(Boolean),
          expenseCategories: readTable('expenseCategories').map((r) => r.v).filter(Boolean)
        };
        store.saveSettings(next);
        toast('Settings saved');
      });
    }
  };
};

VIEWS.backup = () => ({
  title: 'Backup and export',
  body: `<div class="panel pad">
      <p style="margin-top:0">Download a copy of everything. Keep one somewhere safe now and then.</p>
      <div class="btn-row"><button class="btn btn-leaf" data-act="export-json">Download full backup</button></div>
      <p class="muted" style="margin:16px 0 8px">Spreadsheet files (open in Google Sheets or Excel):</p>
      <div class="btn-row">${['jobs', 'clients', 'leads', 'cleaners', 'expenses'].map((c) => `<button class="btn btn-sm btn-quiet" data-act="export-csv" data-col="${c}">${c[0].toUpperCase() + c.slice(1)}</button>`).join('')}</div>
    </div>
    ${state.mode === 'demo' ? `<div class="panel pad" style="margin-top:12px"><p style="margin-top:0">You’re using sample data.</p><div class="btn-row"><button class="btn btn-quiet" data-act="reset-demo">Reset sample data</button><button class="btn btn-quiet" data-act="leave-demo">Leave demo</button></div></div>` : ''}`
});

VIEWS.invoice = (id) => {
  const j = byId('jobs', id);
  if (!j) return { title: 'Invoice', body: emptyBox('Job not found.') };
  const c = clientOf(j) || {};
  const b = S().business;
  const late = j.status === 'Late cancel';
  const paid = j.paid === 'Paid';
  const invNo = `FL-${j.date.replace(/-/g, '').slice(2)}-${String(j.id).slice(0, 4).toUpperCase()}`;
  return {
    title: 'Invoice',
    action: `<button class="btn btn-leaf btn-sm no-print" data-act="print">${icon('doc')}Save PDF</button>`,
    body: `<p class="no-print"><button class="linkish" data-act="edit-job" data-id="${esc(j.id)}">Back to job</button> <span class="muted">Tap Save PDF, then choose Save as PDF.</span></p>
    <article class="invoice">
      <div class="inv-top"><img src="/assets/img/freshline-wordmark.png" alt="${esc(b.name)}"><div class="who">${esc(b.phone)}<br>${esc(b.email)}<br>${esc(b.website)}</div></div>
      <div class="inv-meta">
        <div><h2>${paid ? 'Receipt' : 'Invoice'}</h2><div class="muted">${esc(invNo)}</div></div>
        <div style="text-align:right"><div class="muted">Service date</div><b>${esc(fmtDate(j.date, { month: 'long', day: 'numeric', year: 'numeric' }))}</b></div>
      </div>
      <div><div class="muted">Bill to</div><b>${esc(c.name || '')}</b><br>${esc(fullAddr(c))}${c.phone ? `<br>${esc(c.phone)}` : ''}${c.email ? `<br>${esc(c.email)}` : ''}</div>
      <table class="inv-lines">
        <tr><td>${late ? 'Late cancellation fee' : esc(j.service || 'Cleaning')}</td><td>${$$(late ? num(S().lateFee) : num(j.price))}</td></tr>
        ${!late && num(j.discount) ? `<tr><td>Discount</td><td>-${$$(num(j.discount))}</td></tr>` : ''}
        <tr class="total"><td>${paid ? 'Paid' : 'Total due'}</td><td>${$$(charged(j))}</td></tr>
      </table>
      <p class="inv-note">${paid ? 'Paid in full with the card on file.' : 'This amount will be charged to the card on file.'} Thank you for choosing ${esc(b.name)}!</p>
      <p class="inv-note">Cancellations within 24 hours of an appointment have a ${$$(num(S().lateFee))} fee.</p>
    </article>`
  };
};

/* ================================================================ forms (sheet) */
const sheet = () => $('#sheet');
function closeSheet() { const d = sheet(); if (d && d.open) d.close(); }

function fieldHTML(f, v) {
  const id = `f-${f.k}`;
  const req = f.req ? ' required' : '';
  let input;
  if (f.t === 'textarea') input = `<textarea id="${id}" name="${f.k}" rows="3"${req}>${esc(v)}</textarea>`;
  else if (f.t === 'select') {
    const opts = (typeof f.o === 'function' ? f.o() : f.o).map((o) => (typeof o === 'string' ? { v: o, l: o } : o));
    if (v && !opts.some((o) => String(o.v) === String(v))) opts.push({ v, l: v });
    input = `<select id="${id}" name="${f.k}"${req}>${f.blank !== undefined ? `<option value="">${esc(f.blank)}</option>` : ''}${opts.map((o) => `<option value="${esc(o.v)}"${String(o.v) === String(v ?? '') ? ' selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
  } else if (f.t === 'toggle') {
    return `<div class="field ${f.w === 'half' ? 'half' : ''}"><label class="toggle"><input type="checkbox" name="${f.k}"${v ? ' checked' : ''}> ${esc(f.l)}</label></div>`;
  } else if (f.t === 'money') input = `<div class="affix pre"><span>$</span><input id="${id}" name="${f.k}" type="number" inputmode="decimal" step="0.01" min="0" value="${v ?? ''}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}${req}></div>`;
  else if (f.t === 'percent') input = `<div class="affix post"><input id="${id}" name="${f.k}" type="number" inputmode="decimal" step="0.1" min="0" max="100" value="${v === null || v === undefined || v === '' ? '' : round2(num(v) * 100)}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}><span>%</span></div>`;
  else if (f.t === 'number') input = `<input id="${id}" name="${f.k}" type="number" inputmode="decimal" step="any" min="0" value="${v ?? ''}"${req}>`;
  else input = `<input id="${id}" name="${f.k}" type="${f.t || 'text'}" value="${esc(v)}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}${f.t === 'tel' ? ' autocomplete="tel"' : ''}${req}>`;
  return `<div class="field ${f.w === 'half' ? 'half' : ''}"><label for="${id}">${esc(f.l)}</label>${input}${f.hint ? `<p class="hint">${esc(f.hint)}</p>` : ''}</div>`;
}
function readForm(form, fields) {
  const out = {};
  fields.forEach((f) => {
    if (f.t === 'section') return;
    const el = form.elements[f.k];
    if (!el) return;
    if (f.t === 'toggle') out[f.k] = el.checked;
    else if (f.t === 'money' || f.t === 'number') out[f.k] = el.value === '' ? null : Number(el.value);
    else if (f.t === 'percent') out[f.k] = el.value === '' ? null : Number(el.value) / 100;
    else out[f.k] = el.value.trim();
  });
  return out;
}

function openForm({ title, fields, values = {}, onSave, onDelete, quick = '', buttons = [], onInput, saveLabel = 'Save' }) {
  const d = sheet();
  d.innerHTML = `<form class="sheet" novalidate>
    <div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>
    <div class="sheet-body">
      ${quick ? `<div class="sheet-quick">${quick}</div>` : ''}
      <div class="fields">${fields.map((f) => (f.t === 'section' ? `<div class="form-sec">${esc(f.l)}</div>` : fieldHTML(f, values[f.k]))).join('')}</div>
      <div id="sheet-calc"></div>
    </div>
    <div class="sheet-foot">
      ${onDelete ? '<button type="button" class="btn btn-danger" data-del>Delete</button>' : ''}
      <span class="spacer"></span>
      ${buttons.map((b, i) => `<button type="button" class="btn btn-quiet" data-extra="${i}">${esc(b.label)}</button>`).join('')}
      <button type="submit" class="btn btn-leaf">${esc(saveLabel)}</button>
    </div>
  </form>`;
  const form = d.querySelector('form');
  const vals = () => readForm(form, fields);
  const valid = () => {
    const bad = fields.find((f) => f.req && !String(form.elements[f.k]?.value || '').trim());
    if (bad) { form.elements[bad.k].focus(); toast(`${bad.l} is required`); return false; }
    return true;
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); if (!valid()) return; if (onSave(vals()) !== false) d.close(); });
  d.querySelector('[data-close]').addEventListener('click', () => d.close());
  if (onDelete) d.querySelector('[data-del]').addEventListener('click', () => { if (confirm('Delete this for good?')) { onDelete(); d.close(); } });
  buttons.forEach((b, i) => d.querySelector(`[data-extra="${i}"]`).addEventListener('click', () => { if (!valid()) return; if (b.fn(vals()) !== false) d.close(); }));
  if (onInput) { const h = (e) => onInput(form, vals(), e); form.addEventListener('input', h); form.addEventListener('change', h); onInput(form, vals(), null); }
  if (!d.open) d.showModal();
  d.querySelector('.sheet-body').scrollTop = 0;
  return form;
}

function openConfirm(title, text, okLabel, fn) {
  const d = sheet();
  d.innerHTML = `<form class="sheet"><div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>
    <div class="sheet-body"><p class="sheet-msg">${text}</p></div>
    <div class="sheet-foot"><span class="spacer"></span><button type="button" class="btn btn-quiet" data-close>Cancel</button><button type="submit" class="btn btn-leaf">${esc(okLabel)}</button></div></form>`;
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
  d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); fn(); d.close(); });
  if (!d.open) d.showModal();
}

/* ---------- field specs ---------- */
const clientOptions = () => state.clients.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map((c) => ({ v: c.id, l: c.name }));
const cleanerOptions = () => state.cleaners.filter((c) => c.status !== 'Inactive').sort((a, b) => String(a.name).localeCompare(String(b.name))).map((c) => ({ v: c.id, l: c.name }));
const svcNames = () => S().services.map((s) => s.name);
const freqNames = () => S().frequencies.map((f) => f.name);

const JOB_FIELDS = [
  { k: 'clientId', l: 'Client', t: 'select', o: clientOptions, blank: 'Choose a client', req: true },
  { k: 'date', l: 'Date', t: 'date', w: 'half', req: true },
  { k: 'time', l: 'Start time', t: 'time', w: 'half' },
  { k: 'service', l: 'Service', t: 'select', o: svcNames, w: 'half' },
  { k: 'cleanerId', l: 'Cleaner', t: 'select', o: cleanerOptions, blank: 'No cleaner yet', w: 'half' },
  { k: 'status', l: 'Status', t: 'select', o: JOB_STATUS, w: 'half' },
  { k: 'hours', l: 'Hours (estimate)', t: 'number', w: 'half' },
  { k: 'price', l: 'Price', t: 'money', w: 'half' },
  { k: 'discount', l: 'Discount', t: 'money', w: 'half' },
  { k: 'paid', l: 'Client paid?', t: 'select', o: PAID, w: 'half' },
  { k: 'payOverride', l: 'Cleaner pay', t: 'money', w: 'half', ph: 'Automatic' },
  { k: 'cleanerPaid', l: 'I’ve paid the cleaner for this job', t: 'toggle' },
  { k: 'notes', l: 'Notes', t: 'textarea' }
];
const CLIENT_FIELDS = [
  { k: 'name', l: 'Name', req: true },
  { k: 'phone', l: 'Phone', t: 'tel', w: 'half' }, { k: 'email', l: 'Email', t: 'email', w: 'half' },
  { k: 'address', l: 'Street address' }, { k: 'city', l: 'City', w: 'half' }, { k: 'sqft', l: 'Square feet', t: 'number', w: 'half' },
  { k: 'beds', l: 'Bedrooms', t: 'number', w: 'half' }, { k: 'baths', l: 'Bathrooms', t: 'number', w: 'half' },
  { k: 'service', l: 'Service', t: 'select', o: svcNames, w: 'half' }, { k: 'frequency', l: 'How often', t: 'select', o: freqNames, w: 'half' },
  { k: 'price', l: 'Price per clean', t: 'money', w: 'half' }, { k: 'preferredTime', l: 'Preferred day and time', w: 'half' },
  { k: 'entry', l: 'How the crew gets in', ph: 'Garage code, lockbox, key' }, { k: 'pets', l: 'Pets' },
  { k: 'source', l: 'Lead source', t: 'select', o: () => S().leadSources, blank: 'Choose one', w: 'half' },
  { k: 'status', l: 'Status', t: 'select', o: CLIENT_STATUS, w: 'half' },
  { k: 'review', l: 'Google review', t: 'select', o: REVIEW, w: 'half' },
  { k: 'cardOnFile', l: 'Card on file', t: 'toggle', w: 'half' },
  { k: 'notes', l: 'Notes', t: 'textarea' }
];
const LEAD_FIELDS = [
  { k: 'name', l: 'Name', req: true },
  { k: 'phone', l: 'Phone', t: 'tel', w: 'half' }, { k: 'email', l: 'Email', t: 'email', w: 'half' },
  { k: 'city', l: 'City or ZIP', w: 'half' }, { k: 'dateIn', l: 'Came in', t: 'date', w: 'half' },
  { k: 'source', l: 'Source', t: 'select', o: () => S().leadSources, blank: 'Choose one', w: 'half' },
  { k: 'service', l: 'Service wanted', t: 'select', o: svcNames, w: 'half' },
  { k: 'beds', l: 'Bedrooms', t: 'number', w: 'half' }, { k: 'baths', l: 'Bathrooms', t: 'number', w: 'half' },
  { k: 'quote', l: 'Quoted price', t: 'money', w: 'half' },
  { k: 'status', l: 'Status', t: 'select', o: LEAD_STATUS, w: 'half' },
  { k: 'followUp', l: 'Next follow-up', t: 'date', w: 'half' },
  { k: 'notes', l: 'Notes', t: 'textarea' }
];
const CLEANER_FIELDS = [
  { k: 'name', l: 'Name', req: true, hint: 'A two-person team can be one entry, like “Maria and Ana”.' },
  { k: 'phone', l: 'Phone', t: 'tel', w: 'half' }, { k: 'email', l: 'Email', t: 'email', w: 'half' },
  { k: 'area', l: 'Area', w: 'half' }, { k: 'status', l: 'Status', t: 'select', o: CLEANER_STATUS, w: 'half' },
  { k: 'payType', l: 'Pay type', t: 'select', o: [{ v: 'percent', l: 'Percent of each job' }, { v: 'hourly', l: 'Hourly' }], w: 'half' },
  { k: 'payPct', l: 'Pay percent', t: 'percent', w: 'half', ph: 'Default' },
  { k: 'hourly', l: 'Hourly rate', t: 'money', w: 'half' },
  { k: 'days', l: 'Available days', w: 'half' },
  { k: 'startDate', l: 'Start date', t: 'date', w: 'half' },
  { k: 'bgCheck', l: 'Background check done', t: 'toggle' },
  { k: 'paperwork', l: 'W-9 and contractor agreement signed', t: 'toggle' },
  { k: 'notes', l: 'Notes', t: 'textarea' }
];
const EXPENSE_FIELDS = [
  { k: 'date', l: 'Date', t: 'date', w: 'half', req: true },
  { k: 'amount', l: 'Amount', t: 'money', w: 'half', req: true },
  { k: 'category', l: 'Category', t: 'select', o: () => S().expenseCategories, w: 'half' },
  { k: 'description', l: 'What for', w: 'half' }
];

/* ---------- editors ---------- */
function openJob(id, preset = {}) {
  const j = id ? byId('jobs', id) : null;
  const values = j ? { ...j } : { date: today(), status: 'Scheduled', paid: 'Unpaid', service: svcNames()[0], ...preset };
  if (!j && values.clientId) {
    const c = byId('clients', values.clientId);
    if (c) { if (values.price === undefined) values.price = c.price; if (c.service) values.service = c.service; }
  }
  const c0 = values.clientId ? byId('clients', values.clientId) : null;
  const cl0 = values.cleanerId ? byId('cleaners', values.cleanerId) : null;
  const quick = j ? [
    actBtn('Remind client', 'text', smsHref(c0?.phone, reminderText(j))),
    cl0 ? actBtn('Send to cleaner', 'broom', smsHref(cl0.phone, cleanerText(j))) : '',
    actBtn('Map', 'map', mapHref(fullAddr(c0))),
    `<a class="btn btn-sm btn-quiet" href="#/invoice/${esc(j.id)}">${icon('doc')}Invoice</a>`
  ].join('') : '';
  const save = (v) => {
    if (!v.clientId) { toast('Choose a client'); return false; }
    const data = { ...v };
    if (j) { store.update('jobs', j.id, data); toast('Job saved'); return data; }
    const newId = store.add('jobs', data);
    toast('Job added');
    return { ...data, id: newId };
  };
  const buttons = [];
  const recurringOf = (cid) => { const c = byId('clients', cid); const f = c && freqOf(c.frequency); return f && num(f.days) > 0 ? f : null; };
  if (recurringOf(values.clientId) || !j) {
    buttons.push({
      label: 'Save + book next',
      fn: (v) => {
        const f = recurringOf(v.clientId);
        if (!f) { toast('This client isn’t set to recurring. Set How often on their profile.'); return false; }
        const saved = save(v);
        if (saved === false) return false;
        store.add('jobs', { clientId: v.clientId, date: addDays(v.date, f.days), time: v.time, service: v.service, cleanerId: v.cleanerId, hours: v.hours, status: 'Scheduled', price: v.price, paid: 'Unpaid' });
        toast(`Next clean booked for ${fmtShort(addDays(v.date, f.days))}`);
        return true;
      }
    });
  }
  openForm({
    title: j ? `${clientName(j)}` : 'New job',
    fields: JOB_FIELDS, values, quick, buttons,
    onSave: (v) => save(v) !== false,
    onDelete: j ? () => { store.remove('jobs', j.id); toast('Job deleted'); } : null,
    onInput: (form, v, e) => {
      if (e && e.target && e.target.name === 'clientId') {
        const c = byId('clients', v.clientId);
        if (c) {
          if (c.price !== undefined && c.price !== null && c.price !== '') form.elements.price.value = c.price;
          if (c.service) form.elements.service.value = c.service;
          v = readForm(form, JOB_FIELDS);
        }
      }
      const tmp = { ...v, id: 'tmp' };
      $('#sheet-calc').innerHTML = `<div class="calc">
        <div><span>Charged</span><b>${$$(charged(tmp))}</b></div>
        <div><span>Card fee</span><b>${$$(cardFee(tmp))}</b></div>
        <div><span>Cleaner pay</span><b>${$$(cleanerPay(tmp))}</b></div>
        <div><span>Profit</span><b>${$$(profit(tmp))}</b></div></div>`;
    }
  });
}

function openClient(id, preset = {}, after) {
  const c = id ? byId('clients', id) : null;
  openForm({
    title: c ? 'Edit client' : 'New client',
    fields: CLIENT_FIELDS,
    values: c ? { ...c } : { status: 'Active', review: 'Not asked', service: svcNames()[0], frequency: freqNames()[0], ...preset },
    onSave: (v) => {
      if (c) { store.update('clients', c.id, v); toast('Client saved'); return true; }
      const newId = store.add('clients', v);
      toast('Client added');
      if (after) whenExists('clients', newId, after); else location.hash = `#/client/${newId}`;
      return true;
    },
    onDelete: c ? () => {
      const n = state.jobs.filter((j) => j.clientId === c.id).length;
      store.remove('clients', c.id);
      toast(n ? `Client deleted. Their ${n} job${n === 1 ? '' : 's'} stay in your records.` : 'Client deleted');
      location.hash = '#/clients';
    } : null
  });
}

function openLead(id, preset = {}) {
  const l = id ? byId('leads', id) : null;
  const quick = l ? [
    actBtn('Call', 'phone', telHref(l.phone)),
    actBtn(l.quote ? 'Text quote' : 'Text', 'text', smsHref(l.phone, l.quote ? quoteText({ name: l.name, service: l.service, beds: l.beds, baths: l.baths, frequency: '' }, { perVisit: num(l.quote), first: num(l.quote) }) : `Hi ${firstName(l.name)}, this is ${biz()}, thanks for reaching out! `)),
    l.status !== 'Booked' ? `<button type="button" class="btn btn-sm btn-leaf" data-act="book-lead" data-id="${esc(l.id)}">${icon('check')}Book as client</button>` : ''
  ].join('') : '';
  openForm({
    title: l ? l.name : 'New lead',
    fields: LEAD_FIELDS, quick,
    values: l ? { ...l } : { dateIn: today(), status: 'New', service: svcNames()[0], ...preset },
    onSave: (v) => {
      if (l) { store.update('leads', l.id, v); toast('Lead saved'); } else { store.add('leads', v); toast('Lead added'); }
      return true;
    },
    onDelete: l ? () => { store.remove('leads', l.id); toast('Lead deleted'); } : null
  });
}

// wait until a just-added record shows up in state (Firestore applies local writes a moment later)
function whenExists(col, id, fn, tries = 40) {
  if (byId(col, id) || tries <= 0) { setTimeout(() => fn(id), 30); return; }
  setTimeout(() => whenExists(col, id, fn, tries - 1), 50);
}

function bookLead(id) {
  const l = byId('leads', id);
  if (!l) return;
  openClient(null, { name: l.name, phone: l.phone, email: l.email, city: l.city, beds: l.beds, baths: l.baths, service: l.service || svcNames()[0], price: l.quote, source: l.source, notes: l.notes }, (clientId) => {
    store.update('leads', l.id, { status: 'Booked', clientId });
    openJob(null, { clientId, price: l.quote, service: l.service || svcNames()[0] });
  });
}

function openCleaner(id) {
  const c = id ? byId('cleaners', id) : null;
  openForm({
    title: c ? c.name : 'New cleaner',
    fields: CLEANER_FIELDS,
    values: c ? { ...c } : { status: 'Active', payType: 'percent', startDate: today() },
    onSave: (v) => { if (c) { store.update('cleaners', c.id, v); toast('Cleaner saved'); } else { store.add('cleaners', v); toast('Cleaner added'); } return true; },
    onDelete: c ? () => { store.remove('cleaners', c.id); toast('Cleaner deleted'); } : null
  });
}

function openExpense(id) {
  const e = id ? byId('expenses', id) : null;
  openForm({
    title: e ? 'Edit expense' : 'New expense',
    fields: EXPENSE_FIELDS,
    values: e ? { ...e } : { date: today(), category: S().expenseCategories[0] },
    onSave: (v) => { if (e) { store.update('expenses', e.id, v); toast('Expense saved'); } else { store.add('expenses', v); toast('Expense added'); } return true; },
    onDelete: e ? () => { store.remove('expenses', e.id); toast('Expense deleted'); } : null
  });
}

function bookNext(clientId) {
  const c = byId('clients', clientId);
  if (!c) return;
  const st = clientStats(c);
  const t = today();
  const last = st.last || st.jobs[st.jobs.length - 1];
  openJob(null, {
    clientId, date: st.nextDue && st.nextDue > t ? st.nextDue : t,
    time: last?.time || '', cleanerId: last?.cleanerId || '', hours: last?.hours ?? null, price: c.price, service: c.service
  });
}

/* ================================================================ toast */
let toastTimer;
function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { el.classList.remove('show'); action.fn(); };
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 6000 : 2600);
}

/* ================================================================ export */
function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function toCsv(col) {
  const rows = state[col];
  const extra = col === 'jobs' ? (j) => ({ client: clientName(j), cleaner: cleanerOf(j)?.name || '', charged: charged(j), cardFee: cardFee(j), cleanerPayAmount: cleanerPay(j), profit: profit(j) }) : () => ({});
  const objs = rows.map((r) => ({ ...r, ...extra(r) }));
  const keys = Array.from(new Set(objs.flatMap((o) => Object.keys(o))));
  const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [keys.join(','), ...objs.map((o) => keys.map((k) => cell(o[k])).join(','))].join('\n');
}

/* ================================================================ actions */
const ACTIONS = {
  'sign-in': async () => { try { await store.signIn(); } catch (err) { console.error(err); toast(err && err.code === 'auth/popup-blocked' ? 'Allow pop-ups for this site, then try again.' : err && err.code === 'auth/unauthorized-domain' ? 'This website isn’t on the Firebase authorized domains list yet (setup step 4).' : 'Sign-in didn’t finish. Try again.'); } },
  'sign-out': async () => { if (store && store.signOut) { await store.signOut(); location.hash = ''; location.reload(); } },
  'try-demo': () => { localStorage.setItem('freshline-crm-force-demo', '1'); startDemo(); },
  'leave-demo': () => { localStorage.removeItem('freshline-crm-force-demo'); localStorage.removeItem(DEMO_KEY); location.hash = ''; location.reload(); },
  'reset-demo': () => { store.reset(); toast('Sample data reset'); },
  'new-job': (el) => openJob(null, { ...(el.dataset.date ? { date: el.dataset.date } : {}), ...(el.dataset.client ? { clientId: el.dataset.client } : {}) }),
  'edit-job': (el) => openJob(el.dataset.id),
  'job-done': (el) => {
    const j = byId('jobs', el.dataset.id); if (!j) return;
    store.update('jobs', j.id, { status: 'Completed' });
    toast(`${clientName(j)} marked done`, j.paid === 'Paid' ? null : { label: 'Mark paid', fn: () => { store.update('jobs', j.id, { paid: 'Paid' }); toast('Marked paid'); } });
  },
  'mark-paid': (el) => { store.update('jobs', el.dataset.id, { paid: 'Paid' }); toast('Marked paid'); },
  'new-client': () => openClient(null),
  'edit-client': (el) => openClient(el.dataset.id),
  'new-lead': () => openLead(null),
  'edit-lead': (el) => openLead(el.dataset.id),
  'book-lead': (el) => bookLead(el.dataset.id),
  'new-cleaner': () => openCleaner(null),
  'edit-cleaner': (el) => openCleaner(el.dataset.id),
  'new-expense': () => openExpense(null),
  'edit-expense': (el) => openExpense(el.dataset.id),
  'book-next': (el) => bookNext(el.dataset.id),
  'ask-review': (el) => {
    const c = byId('clients', el.dataset.id); if (!c) return;
    const href = smsHref(c.phone, reviewText(c));
    if (!href) { toast('Add a phone number for this client first'); return; }
    window.location.href = href;
    store.update('clients', c.id, { review: 'Asked' });
    toast(`Marked ${c.name} as asked`);
  },
  'pay-cleaner': (el) => {
    const c = byId('cleaners', el.dataset.id); if (!c) return;
    const o = cleanerOwed(c);
    openConfirm(`Pay ${c.name}`, `Mark <b>${$$(o.amount)}</b> as paid to ${esc(c.name)}? That covers ${o.jobs.length} clean${o.jobs.length === 1 ? '' : 's'}: ${o.jobs.map((j) => `${esc(clientName(j))} on ${esc(fmtShort(j.date))}`).join(', ')}.`, 'Mark paid', () => {
      o.jobs.forEach((j) => store.update('jobs', j.id, { cleanerPaid: true }));
      toast(`${c.name} marked paid`);
    });
  },
  week: (el) => { const d = Number(el.dataset.d); state.weekOffset = d === 0 ? 0 : state.weekOffset + d; render(); },
  'lead-filter': (el) => { state.leadFilter = el.dataset.f; render(); },
  'client-filter': (el) => { state.clientFilter = el.dataset.f; render(); },
  'exp-month': (el) => { state.expMonth = el.dataset.m; render(); },
  'report-year': (el) => { state.reportYear = Number(el.dataset.y); render(); },
  copy: async (el) => {
    const text = $(el.dataset.src)?.textContent || '';
    try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Couldn’t copy. Press and hold the text to copy it.'); }
  },
  'quote-to-lead': () => {
    const q = state.quote; const r = calcQuote(q);
    openLead(null, { name: q.name, phone: q.phone, beds: num(q.beds), baths: num(q.baths), service: q.service, quote: r.perVisit, status: 'Quoted', followUp: addDays(today(), 2), notes: `${q.frequency}${num(q.firstPct) ? `, first visit ${usd0.format(r.first)}` : ''}` });
  },
  'row-add': (el) => {
    const tb = $(`[data-table="${el.dataset.table}"] tbody`);
    const first = tb.querySelector('tr');
    if (!first) return;
    const tr = first.cloneNode(true);
    tr.querySelectorAll('input').forEach((i) => { i.value = ''; });
    tb.appendChild(tr);
    tr.querySelector('input').focus();
  },
  'row-del': (el) => { const tr = el.closest('tr'); if (tr.parentElement.children.length > 1) tr.remove(); else tr.querySelectorAll('input').forEach((i) => { i.value = ''; }); },
  'export-json': () => {
    const data = { exportedAt: new Date().toISOString(), settings: state.settings };
    COLS.forEach((c) => { data[c] = state[c]; });
    download(`freshline-backup-${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
  },
  'export-csv': (el) => download(`freshline-${el.dataset.col}-${today()}.csv`, toCsv(el.dataset.col), 'text/csv'),
  print: () => window.print()
};

document.addEventListener('click', (e) => {
  const hrefEl = e.target.closest('[data-href]');
  const actEl = e.target.closest('[data-act]');
  if (actEl && (!hrefEl || hrefEl.contains(actEl))) {
    const fn = ACTIONS[actEl.dataset.act];
    if (fn) { e.preventDefault(); fn(actEl, e); }
    return;
  }
  if (hrefEl && !e.target.closest('a')) { location.hash = hrefEl.dataset.href; }
});
document.addEventListener('input', (e) => {
  const key = e.target.dataset && e.target.dataset.search;
  if (!key) return;
  state.q[key] = e.target.value;
  const v = VIEWS[route().r]();
  if (v.list) $('#list').innerHTML = v.list();
});
sheet().addEventListener('close', () => { if (pendingRender) { pendingRender = false; queueRender(); } else queueRender(); });

boot();
