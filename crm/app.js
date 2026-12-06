// Freshline CRM: clients, leads, schedule, cleaners, quotes, invoices and numbers.
// Plain JavaScript, no build step. Data lives in Firebase (Firestore) or, in demo mode, in this browser.

const CFG = window.FRESHLINE_CRM_CONFIG || {};
const SDK = (CFG.sdkBase || 'https://www.gstatic.com/firebasejs/10.12.2').replace(/\/$/, '');
const DEMO_KEY = 'freshline-crm-demo-v1';
const COLS = ['clients', 'leads', 'jobs', 'cleaners', 'expenses'];

const JOB_STATUS = ['Scheduled', 'Confirmed', 'Completed', 'Late cancel', 'Cancelled'];
const LEAD_STATUS = ['New', 'Contacted', 'Quoted', 'Follow up', 'Card saved', 'Booked', 'Lost'];
const CLIENT_STATUS = ['Active', 'Paused', 'Past'];
const REVIEW = ['Not asked', 'Asked', 'Left review'];
const PAID = ['Unpaid', 'Paid', 'Refunded'];
const CLEANER_STATUS = ['Active', 'Training', 'Inactive'];

const DEFAULTS = {
  business: { name: 'Freshline Cleaning Co.', phone: '(615) 510-7493', email: 'freshlinecleaningco@gmail.com', website: 'freshlinecleaningco.com', area: 'Nashville and Middle Tennessee' },
  lateFee: 50, cardPct: 0.029, cardFixed: 0.30, defaultPayPct: 0.5, monthlyGoal: 10000, reviewLink: '',
  textApp: 'googlevoice', stripeUrl: '', requireCard: true,
  // Prices from freshlinecleaningco.com/pricing (December 2026)
  pricingVersion: 2,
  pricing: {
    sizes: [
      { label: 'Studio', beds: 0, baths: 1, standard: 120, deep: 200, move: 225 },
      { label: '1 bedroom', beds: 1, baths: 1, standard: 130, deep: 215, move: 245 },
      { label: '2 bedrooms', beds: 2, baths: 2, standard: 150, deep: 260, move: 295 },
      { label: '3 bedrooms', beds: 3, baths: 2, standard: 180, deep: 320, move: 365 },
      { label: '4 bedrooms', beds: 4, baths: 3, standard: 220, deep: 390, move: 440 },
      { label: '5 bedrooms', beds: 5, baths: 3, standard: 265, deep: 460, move: 520 },
      { label: '6+ bedrooms', beds: 6, baths: 4, standard: 310, deep: 540, move: 600 }
    ],
    extraBath: { standard: 25, deep: 40, move: 45 },
    minimum: 120,
    roundTo: 5
  },
  services: [
    { key: 'standard', name: 'Standard cleaning' },
    { key: 'deep', name: 'Deep cleaning' },
    { key: 'move', name: 'Move-in / move-out' }
  ],
  frequencies: [
    { name: 'One time', discount: 0, days: 0 },
    { name: 'Weekly', discount: 0.15, days: 7 },
    { name: 'Every 2 weeks', discount: 0.10, days: 14 },
    { name: 'Monthly', discount: 0.05, days: 28 }
  ],
  addons: [
    { name: 'Inside the oven', price: 35, unit: '' },
    { name: 'Inside the refrigerator', price: 35, unit: '' },
    { name: 'Inside cabinets', price: 45, unit: '' },
    { name: 'Interior windows', price: 6, unit: 'window' },
    { name: 'Blinds', price: 8, unit: 'blind' },
    { name: 'Laundry (wash, dry, fold)', price: 25, unit: 'load' },
    { name: 'Change bed linens', price: 10, unit: 'bed' },
    { name: 'Kitchen reset (dishes put away)', price: 20, unit: '' },
    { name: 'Garage sweep-out', price: 35, unit: '' },
    { name: 'Light organizing', price: 40, unit: 'hour' },
    { name: 'Heavy pet hair or buildup', price: 30, unit: '' }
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
  if (l.card || l.status === 'Card saved') return { tone: 'leaf', text: 'Ready to schedule' };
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
const bizDot = () => (/[.!?]$/.test(biz()) ? biz() : `${biz()}.`);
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
  getToken() { return this.auth.currentUser ? this.auth.currentUser.getIdToken() : Promise.reject(new Error('Not signed in')); }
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
  const STD = 'Standard cleaning'; const DEEP = 'Deep cleaning'; const MOVE = 'Move-in / move-out';
  const jess = put('clients', { name: 'Jessica Miller', phone: '(615) 555-0110', email: 'jessica@example.com', address: '214 Maple Ridge Dr', city: 'Franklin', beds: 3, baths: 2, sqft: 1850, service: STD, frequency: 'Every 2 weeks', price: 160, preferredTime: 'Tuesday mornings', entry: 'Garage code 4417', pets: 'One friendly dog', cardOnFile: true, stripeCustomerId: 'cus_demo_jess', card: { brand: 'visa', last4: '4242', expMonth: 4, expYear: 2029 }, source: 'Facebook Ads', status: 'Active', review: 'Left review' });
  const kara = put('clients', { name: 'Kara Reed', phone: '(615) 555-0133', email: 'kara@example.com', address: '88 Cool Springs Blvd', city: 'Brentwood', beds: 4, baths: 3, sqft: 2600, service: STD, frequency: 'Weekly', price: 185, preferredTime: 'Wednesday afternoons', entry: 'Lockbox on back door, 2290', pets: 'Two cats', cardOnFile: false, source: 'Thumbtack', status: 'Active', review: 'Not asked' });
  const dana = put('clients', { name: 'Dana Brooks', phone: '(615) 555-0168', email: 'dana@example.com', address: '1402 Old Fort Pkwy', city: 'Murfreesboro', beds: 2, baths: 2, sqft: 1100, service: MOVE, frequency: 'One time', price: 295, entry: 'Landlord lets the crew in', cardOnFile: true, stripeCustomerId: 'cus_demo_dana', card: { brand: 'mastercard', last4: '4444', expMonth: 9, expYear: 2028 }, source: 'Nextdoor', status: 'Active', review: 'Not asked', notes: 'Got the 15% launch offer' });
  const tom = put('clients', { name: 'Tom Whitaker', phone: '(615) 555-0124', address: '9 Hillsboro Ct', city: 'Nashville', beds: 3, baths: 2.5, service: STD, frequency: 'Monthly', price: 185, cardOnFile: false, source: 'Referral', status: 'Active', review: 'Not asked' });
  put('jobs', { clientId: jess, date: d(-3), time: '09:00', service: STD, cleanerId: maria, hours: 3, status: 'Completed', price: 160, paid: 'Paid', cleanerPaid: false });
  put('jobs', { clientId: kara, date: d(-2), time: '13:00', service: STD, cleanerId: ashley, hours: 3, status: 'Completed', price: 185, paid: 'Unpaid', cleanerPaid: false });
  put('jobs', { clientId: tom, date: d(-30), time: '10:00', service: STD, cleanerId: maria, hours: 3, status: 'Completed', price: 185, paid: 'Paid', cleanerPaid: true });
  put('jobs', { clientId: dana, date: t, time: '10:00', service: MOVE, cleanerId: maria, hours: 5, status: 'Confirmed', price: 295, discount: 44, paid: 'Unpaid', notes: 'Empty unit. Focus on kitchen and baths.' });
  put('jobs', { clientId: kara, date: t, time: '14:00', service: STD, cleanerId: ashley, hours: 3, status: 'Scheduled', price: 185, paid: 'Unpaid' });
  put('jobs', { clientId: kara, date: d(7), time: '13:00', service: STD, hours: 3, status: 'Scheduled', price: 185, paid: 'Unpaid' });
  put('jobs', { clientId: tom, date: d(1), time: '09:30', service: STD, cleanerId: maria, hours: 3, status: 'Scheduled', price: 185, paid: 'Unpaid' });
  put('leads', { name: 'Brianna Hayes', dateIn: d(-1), phone: '(615) 555-0177', city: 'Nolensville', source: 'Facebook Ads', service: STD, frequency: 'Every 2 weeks', beds: 3, baths: 2, quote: 160, status: 'Quoted', followUp: t, notes: 'Wants every 2 weeks. Asked about pets.' });
  put('leads', { name: 'Olivia Grant', dateIn: d(-2), phone: '(615) 555-0145', email: 'olivia@example.com', city: 'Brentwood', source: 'Google (organic)', service: STD, frequency: 'Every 2 weeks', beds: 3, baths: 2, quote: 160, quoteNote: 'First visit (deep clean): $320', status: 'Card saved', stripeCustomerId: 'cus_demo_olivia', card: { brand: 'visa', last4: '1881', expMonth: 6, expYear: 2029 }, quoteSentAt: Date.now() });
  put('leads', { name: 'Marcus Webb', dateIn: t, phone: '(615) 555-0193', city: 'Smyrna', source: 'Thumbtack', service: DEEP, beds: 4, baths: 2, status: 'New' });
  put('leads', { name: 'Lauren Price', dateIn: d(-6), phone: '(615) 555-0151', city: 'Spring Hill', source: 'Facebook Groups', service: DEEP, beds: 3, baths: 2.5, quote: 340, status: 'Lost', notes: 'Went with a cheaper option' });
  put('leads', { name: 'Jessica Miller', dateIn: d(-12), phone: '(615) 555-0110', city: 'Franklin', source: 'Facebook Ads', service: STD, beds: 3, baths: 2, quote: 160, status: 'Booked', clientId: jess });
  put('leads', { name: 'Kara Reed', dateIn: d(-11), phone: '(615) 555-0133', city: 'Brentwood', source: 'Thumbtack', service: STD, beds: 4, baths: 3, quote: 185, status: 'Booked', clientId: kara });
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
    const r = { ...(rows || {}) };
    if (r.pricingVersion !== DEFAULTS.pricingVersion) {
      // older saved settings used placeholder prices: switch to the website price list
      ['pricing', 'services', 'frequencies', 'addons', 'pricingVersion'].forEach((k) => delete r[k]);
    }
    state.settings = { ...clone(DEFAULTS), ...r, business: { ...DEFAULTS.business, ...(r.business || {}) }, pricing: { ...clone(DEFAULTS.pricing), ...(r.pricing || {}) } };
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
  if (r === 'today' || r === 'leads') autoCheckLeadCards();
  void tab;
}
window.addEventListener('hashchange', () => { closeSheet(); render(); });

/* ================================================================ shared bits */
function statusPill(j) {
  const map = { Scheduled: '', Confirmed: 'navy', Completed: 'leaf', 'Late cancel': 'amber', Cancelled: 'gone' };
  return `<span class="pill ${map[j.status] || ''}">${esc(j.status || 'Scheduled')}</span>`;
}
function leadPill(l) {
  const map = { New: 'red', Contacted: 'navy', Quoted: 'navy', 'Follow up': 'amber', 'Card saved': 'leaf', Booked: 'leaf', Lost: 'gone' };
  return `<span class="pill ${map[l.status] || 'red'}">${esc(l.status || 'New')}</span>`;
}
function actBtn(label, ic, href, cls = 'btn-quiet') {
  if (!href) return `<span class="btn btn-sm ${cls} is-disabled">${icon(ic)}${label}</span>`;
  const ext = href.startsWith('http') ? ' target="_blank" rel="noopener"' : '';
  return `<a class="btn btn-sm ${cls}" href="${esc(href)}"${ext}>${icon(ic)}${label}</a>`;
}
const addBtn = (label, act, extra = '') => `<button class="btn btn-leaf btn-sm" data-act="${act}"${extra}>${icon('plus')}${esc(label)}</button>`;

/* ---------- phone numbers, calls and texts (Google Voice) ---------- */
function toE164(p) {
  const raw = String(p || '').trim();
  const d = raw.replace(/\D/g, '');
  if (!d) return '';
  if (raw.startsWith('+')) return `+${d}`;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d[0] === '1') return `+${d}`;
  return `+${d}`;
}
function fmtPhone(p) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(toE164(p));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : String(p || '');
}
const isAndroid = () => /Android/i.test(navigator.userAgent);
const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
function callHref(p) {
  const e = toE164(p);
  if (!e) return '';
  // on a computer (like your Chromebook) calls go through Google Voice on the web
  if (!isPhone() && S().textApp !== 'sms') return `https://voice.google.com/u/0/calls?a=nc,${encodeURIComponent(e)}`;
  return `tel:${e}`;
}
function textBtn(label, phone, body, cls = 'btn-quiet', name = '', ic = 'text') {
  if (!digits(phone)) return `<span class="btn btn-sm ${cls} is-disabled">${icon(ic)}${esc(label)}</span>`;
  return `<button type="button" class="btn btn-sm ${cls}" data-act="text" data-phone="${esc(phone)}" data-body="${esc(body)}" data-name="${esc(name || '')}">${icon(ic)}${esc(label)}</button>`;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* fall back below */ }
  const ta = document.createElement('textarea');
  ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
function openGoogleVoice(phone, body) {
  const web = 'https://voice.google.com/u/0/messages';
  if (isAndroid()) {
    // opens the Google Voice app to this number; falls back to the website if the app isn't installed
    location.href = `intent:${toE164(phone)}#Intent;scheme=smsto;action=android.intent.action.SENDTO;package=com.google.android.apps.googlevoice;S.sms_body=${encodeURIComponent(body)};S.browser_fallback_url=${encodeURIComponent(web)};end`;
  } else {
    window.open(web, '_blank', 'noopener');
  }
}
function sendText({ phone, body, name = '', email = '', subject = '', note = '' }) {
  const hasPhone = !!digits(phone);
  if (hasPhone && S().textApp === 'sms') { location.href = smsHref(phone, body); return; }
  const d = sheet();
  const hasLink = /https?:\/\//.test(body);
  d.innerHTML = `<form class="sheet">
    <div class="sheet-head"><h2 id="sheet-title">${hasPhone ? 'Text' : 'Send to'} ${esc(name || fmtPhone(phone) || 'client')}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>
    <div class="sheet-body">
      <div class="field"><label for="tx-body">Message</label><textarea id="tx-body" rows="6">${esc(body)}</textarea></div>
      ${hasPhone ? `<p class="tx-to">To <b>${esc(fmtPhone(phone))}</b> <button type="button" class="linkish" data-copy-num>Copy number</button></p>` : '<p class="hint">No phone number on file. Email it or copy it.</p>'}
      ${note ? `<p class="hint">${esc(note)}</p>` : ''}
      ${hasPhone && hasLink ? '<p class="hint">Google Voice sometimes blocks texts that have links in them. If it won’t send, use Email or your phone’s messages app.</p>' : ''}
      ${hasPhone ? `<p class="hint">${isAndroid() ? 'Google Voice opens to this number. If the message isn’t filled in, press and hold the message box and tap Paste.' : 'Google Voice opens in a new tab. Start a message to this number, then paste.'}</p>` : ''}
    </div>
    <div class="sheet-foot" style="flex-wrap:wrap">
      ${hasPhone ? '<a class="btn btn-quiet btn-sm" data-sms href="#">Messages app</a>' : ''}
      ${email ? '<a class="btn btn-quiet btn-sm" data-mail href="#">Email</a>' : ''}
      <span class="spacer"></span>
      ${hasPhone ? `<button type="submit" class="btn btn-leaf">${icon('text')}Copy and open Google Voice</button>` : '<button type="submit" class="btn btn-leaf">Copy message</button>'}
    </div></form>`;
  const ta = d.querySelector('#tx-body');
  d.querySelector('[data-close]').addEventListener('click', () => d.close());
  if (hasPhone) {
    d.querySelector('[data-copy-num]').addEventListener('click', async () => toast((await copyText(fmtPhone(phone))) ? 'Number copied' : 'Couldn’t copy'));
    d.querySelector('[data-sms]').addEventListener('click', (e) => { e.preventDefault(); location.href = smsHref(phone, ta.value); d.close(); });
  }
  if (email) d.querySelector('[data-mail]').addEventListener('click', (e) => { e.preventDefault(); location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject || biz())}&body=${encodeURIComponent(ta.value)}`; d.close(); });
  d.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await copyText(ta.value);
    if (hasPhone) openGoogleVoice(phone, ta.value);
    d.close();
    toast(ok ? (hasPhone ? 'Message copied. Paste it in Google Voice.' : 'Message copied') : 'Couldn’t copy the message. Copy it by hand.');
  });
  if (!d.open) d.showModal();
}

/* ---------- Stripe (through the payments helper) ---------- */
const payments = {
  on: () => state.mode === 'demo' || !!String(S().stripeUrl || '').trim(),
  async call(path, body = {}, urlOverride) {
    if (state.mode === 'demo') return demoPay(path, body);
    const base = String(urlOverride || S().stripeUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('Connect Stripe in Settings first.');
    const token = await store.getToken();
    let res;
    try {
      res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    } catch {
      throw new Error('Couldn’t reach the payments helper. Check its address in Settings.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) { const e = new Error(data.error || `Payments helper error (${res.status})`); e.code = data.code; throw e; }
    return data;
  }
};
const demoCards = {};
async function demoPay(path, body) {
  await new Promise((r) => setTimeout(r, 300));
  const now = Date.now();
  if (path === '/health') return { ok: true, mode: 'test' };
  if (path === '/setup-link' || path === '/pay-link') {
    const customerId = body.customerId || `cus_demo_${String(body.clientId || now).slice(0, 8)}`;
    demoCards[customerId] = { id: 'pm_demo', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 };
    return { ok: true, customerId, url: `https://checkout.stripe.com/c/pay/cs_test_demo${now}`, sessionId: `cs_test_demo${now}` };
  }
  if (path === '/card') {
    const known = state.clients.find((c) => c.stripeCustomerId === body.customerId && c.card);
    return { ok: true, card: demoCards[body.customerId] || (known ? known.card : null) };
  }
  if (path === '/card-link') {
    const customerId = body.customerId || `cus_demo_${String(body.clientId || body.leadId || now).slice(0, 8)}`;
    demoCards[customerId] = { id: 'pm_demo', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2030 };
    return { ok: true, customerId, url: `https://freshline-payments.demo.workers.dev/save-card/${customerId}.demo` };
  }
  if (path === '/charge') return { ok: true, status: 'succeeded', id: `pi_demo${now}`, amountCents: body.amountCents };
  if (path === '/session') return { ok: true, status: 'complete', paymentStatus: 'paid', paymentIntent: `pi_demo${now}` };
  throw new Error('Unknown request');
}
function cardLabel(card) {
  if (!card) return '';
  const b = String(card.brand || 'card');
  const name = { visa: 'Visa', mastercard: 'Mastercard', amex: 'Amex', discover: 'Discover' }[b] || (b[0].toUpperCase() + b.slice(1));
  return `${name} ending ${card.last4}`;
}
const charging = new Set();

async function sendCardLink(clientId) {
  const c = byId('clients', clientId);
  if (!c) return;
  if (!payments.on()) { toast('Connect Stripe in Settings first'); return; }
  toast('Making a secure card link…');
  try {
    const r = await payments.call('/card-link', { clientId: c.id, name: c.name, email: c.email || '', phone: toE164(c.phone), customerId: c.stripeCustomerId || '' });
    if (r.customerId && r.customerId !== c.stripeCustomerId) store.update('clients', c.id, { stripeCustomerId: r.customerId });
    const b = S().business;
    openSendSheet({
      title: `Card link for ${c.name}`, email: c.email, phone: c.phone,
      subject: `Save your card for ${biz()}`,
      emailBody: `Hi ${firstName(c.name)},\n\nTo lock in your cleaning, please save a card on file with this secure Stripe link. You won't be charged until your clean is finished:\n${r.url}\n\nThank you,\n${biz()}\n${b.phone}`,
      textBody: `Hi ${firstName(c.name)}, this is ${bizDot()} I just emailed you a secure link to save your card on file. You won’t be charged until your clean is finished.`,
      note: 'The link doesn’t expire. After they save a card, open their page and tap Check for card.',
      onEmail: (to) => { if (to !== c.email) store.update('clients', c.id, { email: to }); }
    });
  } catch (err) { toast(err.message); }
}
async function checkCard(clientId, quiet) {
  const c = byId('clients', clientId);
  if (!c || !c.stripeCustomerId) { if (!quiet) toast('Send them a card link first'); return null; }
  try {
    const r = await payments.call('/card', { customerId: c.stripeCustomerId });
    if (r.card) {
      if (!c.card || c.card.id !== r.card.id || c.card.last4 !== r.card.last4) store.update('clients', c.id, { card: r.card, cardOnFile: true });
      if (!quiet) toast(`${cardLabel(r.card)} is on file`);
    } else if (!quiet) toast('No card saved yet');
    return r.card || null;
  } catch (err) { if (!quiet) toast(err.message); return null; }
}
function chargeJob(jobId) {
  const j = byId('jobs', jobId);
  if (!j) return;
  const c = clientOf(j);
  const amt = charged(j);
  if (j.paid === 'Paid') { toast('This job is already paid'); return; }
  if (amt < 0.5) { toast('Nothing to charge for this job'); return; }
  if (!c || !c.stripeCustomerId || !c.card) { toast('No card on file. Send a payment link instead.', { label: 'Send link', fn: () => sendPayLink(j.id) }); return; }
  openConfirm(`Charge ${c.name}`, `Charge <b>${$$(amt)}</b> to ${esc(cardLabel(c.card))} for the ${esc(String(j.service || 'cleaning').toLowerCase())} on ${esc(fmtShort(j.date))}?`, `Charge ${$$(amt)}`, async () => {
    if (charging.has(j.id)) return;
    charging.add(j.id);
    toast('Charging…');
    try {
      const r = await payments.call('/charge', { customerId: c.stripeCustomerId, clientId: c.id, jobId: j.id, amountCents: Math.round(amt * 100), description: `${j.service || 'Cleaning'} on ${fmtShort(j.date)} for ${c.name}` });
      if (r.ok) {
        store.update('jobs', j.id, { paid: 'Paid', paidBy: 'card', stripePaymentId: r.id, paidAt: Date.now() });
        toast(`Charged ${$$(amt)} to ${cardLabel(c.card)}`);
      } else {
        toast(`Stripe says the charge is ${r.status}. Check your Stripe dashboard.`);
      }
    } catch (err) {
      toast(err.message, { label: 'Send link', fn: () => sendPayLink(j.id) });
    } finally { charging.delete(j.id); }
  });
}
async function sendPayLink(jobId) {
  const j = byId('jobs', jobId);
  if (!j) return;
  const c = clientOf(j) || {};
  const amt = charged(j);
  if (!payments.on()) { toast('Connect Stripe in Settings first'); return; }
  if (amt < 0.5) { toast('Nothing to charge for this job'); return; }
  toast('Making a payment link…');
  try {
    const r = await payments.call('/pay-link', { customerId: c.stripeCustomerId || '', clientId: c.id || '', jobId: j.id, amountCents: Math.round(amt * 100), description: `${j.service || 'House cleaning'} on ${fmtShort(j.date)}`, name: c.name || '', email: c.email || '', phone: toE164(c.phone) });
    store.update('jobs', j.id, { stripeSessionId: r.sessionId });
    if (c.id && r.customerId && r.customerId !== c.stripeCustomerId) store.update('clients', c.id, { stripeCustomerId: r.customerId });
    openSendSheet({
      title: `Payment link for ${c.name || 'client'}`, email: c.email, phone: c.phone,
      subject: `Your ${biz()} payment link`,
      emailBody: `Hi ${firstName(c.name)},\n\nThanks for letting us clean your home! Here's the secure link to pay ${$$(amt)} for your clean on ${fmtShort(j.date)}:\n${r.url}\n\nThis link works for 24 hours. Your card is saved for next time when you pay.\n\nThank you,\n${biz()}\n${S().business.phone}`,
      textBody: `Hi ${firstName(c.name)}, this is ${bizDot()} I just emailed you a secure link to pay for your clean. Thank you!`,
      note: 'Payment links last 24 hours. Afterward, open the job and tap Check payment.',
      onEmail: (to) => { if (c.id && to !== c.email) store.update('clients', c.id, { email: to }); }
    });
  } catch (err) { toast(err.message); }
}
async function checkPayment(jobId) {
  const j = byId('jobs', jobId);
  if (!j || !j.stripeSessionId) { toast('No payment link was sent for this job'); return; }
  try {
    const r = await payments.call('/session', { sessionId: j.stripeSessionId });
    if (r.paymentStatus === 'paid') {
      store.update('jobs', j.id, { paid: 'Paid', paidBy: 'link', stripePaymentId: r.paymentIntent || '', paidAt: Date.now() });
      toast('Payment received');
      if (j.clientId) checkCard(j.clientId, true);
    } else toast('Not paid yet');
  } catch (err) { toast(err.message); }
}
function payButtons(j, small = true) {
  if (!payments.on() || j.paid === 'Paid' || charged(j) < 0.5 || !(j.status === 'Completed' || j.status === 'Late cancel')) return '';
  const c = clientOf(j);
  const sz = small ? ' btn-sm' : '';
  return [
    c && c.card ? `<button type="button" class="btn${sz} btn-leaf" data-act="charge-job" data-id="${esc(j.id)}">${icon('money')}Charge ${$$(charged(j))}</button>` : '',
    `<button type="button" class="btn${sz} btn-quiet" data-act="pay-link" data-id="${esc(j.id)}">Payment link</button>`,
    j.stripeSessionId ? `<button type="button" class="btn${sz} btn-quiet" data-act="check-pay" data-id="${esc(j.id)}">Check payment</button>` : ''
  ].join('');
}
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


/* ---------- card-first booking: quote email, card link, then schedule ---------- */
const cardOverride = new Set(); // clients you chose to schedule without a card
const hasCard = (c) => !!(c && (c.card || c.cardOnFile));
const needsCardBlock = (clientId) => S().requireCard !== false && !hasCard(byId('clients', clientId)) && !cardOverride.has(clientId);

function openEmail(to, subject, body) {
  if (isPhone()) {
    location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  } else {
    const from = (S().business.email || '').trim();
    window.open(`https://mail.google.com/mail/?${from ? `authuser=${encodeURIComponent(from)}&` : ''}view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
  }
}

// One screen to email something (with a link) and text a short note through Google Voice (no link).
function openSendSheet({ title, email = '', phone = '', subject = '', emailBody = '', textBody = '', note = '', textFirst = false, onEmail, onText }) {
  const d = sheet();
  const hasPhone = !!digits(phone);
  const emailSec = `<section class="send-sec">
      <h3>${textFirst ? 'Email (optional)' : 'Email'}</h3>
      <div class="field"><label for="sd-to">To</label><input id="sd-to" type="email" inputmode="email" placeholder="name@email.com" value="${esc(email)}"></div>
      <div class="field"><label for="sd-subj">Subject</label><input id="sd-subj" value="${esc(subject)}"></div>
      <div class="field"><label for="sd-body">Message</label><textarea id="sd-body" rows="${textFirst ? 6 : 10}">${esc(emailBody)}</textarea></div>
      <button type="button" class="btn ${textFirst ? 'btn-quiet' : 'btn-leaf'}" data-send-email>${icon('leads')}Open in Gmail</button>
    </section>`;
  const textSec = hasPhone && textBody ? `<section class="send-sec">
      <h3>${textFirst ? 'Text' : 'Then text them'} <span class="muted">${S().textApp === 'sms' ? 'messages app' : 'Google Voice'}, no link</span></h3>
      <div class="field"><textarea id="sd-text" rows="4" aria-label="Text message">${esc(textBody)}</textarea></div>
      <p class="tx-to">To <b>${esc(fmtPhone(phone))}</b> <button type="button" class="linkish" data-copy-num>Copy number</button></p>
      <button type="button" class="btn ${textFirst ? 'btn-leaf' : 'btn-quiet'}" data-send-text>${icon('text')}${S().textApp === 'sms' ? 'Open messages' : 'Copy and open Google Voice'}</button>
    </section>` : '';
  d.innerHTML = `<form class="sheet" novalidate>
    <div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>
    <div class="sheet-body">
      ${note ? `<p class="hint" style="margin-top:0">${esc(note)}</p>` : ''}
      ${textFirst ? textSec + emailSec : emailSec + textSec}
    </div>
    <div class="sheet-foot"><span class="spacer"></span><button type="button" class="btn btn-quiet" data-close>Done</button></div>
  </form>`;
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
  d.querySelector('form').addEventListener('submit', (e) => e.preventDefault());
  d.querySelector('[data-send-email]').addEventListener('click', () => {
    const to = d.querySelector('#sd-to').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { toast('Add their email address first'); d.querySelector('#sd-to').focus(); return; }
    if (onEmail) onEmail(to);
    openEmail(to, d.querySelector('#sd-subj').value, d.querySelector('#sd-body').value);
    toast(hasPhone && textBody && !textFirst ? 'Email opened. Send it, then text them.' : 'Email opened. Tap send in Gmail.');
  });
  if (textSec) {
    d.querySelector('[data-copy-num]').addEventListener('click', async () => toast((await copyText(fmtPhone(phone))) ? 'Number copied' : 'Couldn’t copy'));
    d.querySelector('[data-send-text]').addEventListener('click', async () => {
      const t = d.querySelector('#sd-text').value;
      if (onText) onText();
      if (S().textApp === 'sms') { location.href = smsHref(phone, t); return; }
      const ok = await copyText(t);
      openGoogleVoice(phone, t);
      toast(ok ? 'Text copied. Paste it in Google Voice.' : 'Couldn’t copy. Copy the text by hand.');
    });
  }
  if (!d.open) d.showModal();
  d.querySelector('.sheet-body').scrollTop = 0;
}

function quoteSummary(l) {
  const recurring = serviceKey(l.service) === 'standard' && num(freqOf(l.frequency)?.days) > 0;
  const lines = [
    `${l.service || 'Cleaning'} for a ${homeLabel(l.beds)}${l.baths ? `, ${num(l.baths)} bath` : ''} home`,
    `${usd0.format(num(l.quote))}${recurring ? ` per visit (${String(l.frequency).toLowerCase()})` : ''}`
  ];
  if (l.quoteNote) lines.push(...String(l.quoteNote).split('\n').filter(Boolean));
  return { recurring, lines };
}
const quoteSubject = (l) => `Your ${biz()} quote: ${usd0.format(num(l.quote))}${quoteSummary(l).recurring ? ' per visit' : ''}`;
function quoteEmail(l, url) {
  const b = S().business;
  return [
    `Hi ${firstName(l.name)},`, '',
    `Thanks for reaching out to ${biz()}! Here's your quote:`, '',
    ...quoteSummary(l).lines,
    'All supplies and equipment are included.', '',
    url
      ? `To lock in your clean, save a card on file with this secure Stripe link. You won't be charged until your clean is finished:\n${url}\n\nOnce your card is saved, we'll text you to set up your cleaning date.`
      : `Reply to this email or text us at ${b.phone} to book.`,
    '', `Cancellations within 24 hours of an appointment have a ${usd0.format(num(S().lateFee))} fee.`, '',
    'Thank you,', biz(), b.phone, b.website
  ].join('\n');
}
const quoteSentText = (l, hasLink) => `Hi ${firstName(l.name)}, this is ${bizDot()} I just emailed your quote.${hasLink ? ' To lock in your clean, save a card on file from that email. You won’t be charged until your clean is finished, and then we’ll get you on the schedule!' : ' Reply here with any questions!'} If you don’t see it, check your spam folder.`;
function scheduledText(j) {
  const c = clientOf(j);
  return `Hi ${firstName(c?.name)}! You’re all set. Your ${biz()} clean is scheduled for ${fmtLong(j.date)}${j.time ? ` at ${fmtTime(j.time)}` : ''}. We’ll text you a reminder the day before. Reply here with any questions!`;
}
function scheduledEmail(j) {
  const c = clientOf(j) || {};
  const b = S().business;
  return [
    `Hi ${firstName(c.name)},`, '',
    'Your clean is scheduled:', '',
    `${fmtLong(j.date)}${j.time ? ` at ${fmtTime(j.time)}` : ''}`,
    j.service || '', fullAddr(c), '',
    'Your card on file is charged when the clean is finished.',
    `Need to reschedule? Let us know at least 24 hours ahead to avoid the ${usd0.format(num(S().lateFee))} late cancellation fee.`, '',
    'Thank you,', biz(), b.phone
  ].filter((x, i, arr) => !(x === '' && arr[i - 1] === '')).join('\n');
}

async function sendQuote(id, patch = {}) {
  const l0 = byId('leads', id);
  if (!l0) return;
  const l = { ...l0, ...patch };
  if (!num(l.quote)) { toast('Add a quoted price first'); return; }
  let url = '';
  if (payments.on()) {
    toast('Making a secure card link…');
    try {
      const r = await payments.call('/card-link', { customerId: l.stripeCustomerId || '', leadId: l.id, name: l.name, email: l.email || '', phone: toE164(l.phone) });
      url = r.url;
      if (r.customerId && r.customerId !== l.stripeCustomerId) store.update('leads', l.id, { stripeCustomerId: r.customerId });
    } catch (err) { toast(err.message); return; }
  }
  openSendSheet({
    title: `Send quote to ${l.name}`,
    email: l.email, phone: l.phone,
    subject: quoteSubject(l), emailBody: quoteEmail(l, url), textBody: quoteSentText(l, !!url),
    note: url ? 'The card link doesn’t expire. When they save a card, this lead moves to Ready to schedule.' : 'Connect Stripe in Settings to include a card link.',
    onEmail: (to) => {
      const next = { email: to, quoteSentAt: Date.now() };
      if (!l.status || ['New', 'Contacted', 'Follow up'].includes(l.status)) next.status = 'Quoted';
      if (!l.followUp) next.followUp = addDays(today(), 1);
      store.update('leads', l.id, next);
    }
  });
}

async function checkLeadCard(id, quiet) {
  const l = byId('leads', id);
  if (!l || !l.stripeCustomerId) { if (!quiet) toast('Send them the quote and card link first'); return null; }
  try {
    const r = await payments.call('/card', { customerId: l.stripeCustomerId });
    if (r.card) {
      const fresh = byId('leads', id) || l;
      if (!fresh.card) {
        store.update('leads', l.id, { card: r.card, status: fresh.status === 'Booked' ? 'Booked' : 'Card saved' });
        toast(`${l.name} saved a card. Ready to schedule.`, { label: 'Schedule', fn: () => scheduleLead(l.id) });
      } else if (!quiet) toast(`${cardLabel(r.card)} is on file`);
    } else if (!quiet) toast('No card saved yet');
    return r.card || null;
  } catch (err) { if (!quiet) toast(err.message); return null; }
}
const leadCheckedAt = new Map();
function autoCheckLeadCards() {
  if (!payments.on()) return;
  const now = Date.now();
  state.leads
    .filter((l) => l.stripeCustomerId && !l.card && l.status !== 'Booked' && l.status !== 'Lost')
    .filter((l) => now - (leadCheckedAt.get(l.id) || 0) > 3 * 60 * 1000)
    .slice(0, 8)
    .forEach((l) => { leadCheckedAt.set(l.id, now); checkLeadCard(l.id, true); });
}

function scheduleLead(id, patch = {}) {
  const l0 = byId('leads', id);
  if (!l0) return;
  const l = { ...l0, ...patch };
  const go = () => {
    const existing = l.clientId ? byId('clients', l.clientId) : null;
    if (existing) {
      store.update('leads', l.id, { status: 'Booked' });
      if (l.card && !existing.card) store.update('clients', existing.id, { stripeCustomerId: l.stripeCustomerId, card: l.card, cardOnFile: true });
      if (!l.card) cardOverride.add(existing.id);
      openJob(null, { clientId: existing.id, price: l.quote, service: l.service || svcNames()[0] });
      return;
    }
    openClient(null, {
      name: l.name, phone: l.phone, email: l.email, city: l.city, beds: l.beds, baths: l.baths,
      service: l.service || svcNames()[0], frequency: l.frequency || freqNames()[0], price: l.quote, source: l.source, notes: l.notes,
      stripeCustomerId: l.stripeCustomerId || '', card: l.card || null, cardOnFile: !!l.card
    }, (clientId) => {
      store.update('leads', l.id, { status: 'Booked', clientId });
      if (!l.card) cardOverride.add(clientId);
      openJob(null, { clientId, price: l.quote, service: l.service || svcNames()[0] });
    });
  };
  if (!l.card && S().requireCard !== false) {
    openConfirm('No card saved yet', `${esc(l.name)} hasn’t saved a card yet, and you lock in a card before scheduling. Send the quote and card link first, or book anyway?`, 'Book anyway', go,
      { label: 'Send quote', fn: () => sendQuote(l.id, patch) });
    return;
  }
  go();
}

function showCardBlock(clientId) {
  const c = byId('clients', clientId);
  const box = $('#sheet-calc');
  if (!box) return;
  box.innerHTML = `<div class="block-card"><b>${esc(c?.name || 'This client')} doesn’t have a card on file.</b> Lock in a card before you schedule.
    <div class="btn-row" style="margin-top:10px"><button type="button" class="btn btn-sm btn-leaf" data-block-link>Send card link</button><button type="button" class="btn btn-sm btn-quiet" data-block-anyway>Schedule anyway</button></div></div>`;
  box.querySelector('[data-block-link]').addEventListener('click', () => { sheet().close(); sendCardLink(clientId); });
  box.querySelector('[data-block-anyway]').addEventListener('click', () => { cardOverride.add(clientId); box.closest('form').requestSubmit(); });
  box.scrollIntoView({ block: 'nearest' });
}

function confirmScheduled(j) {
  const c = clientOf(j);
  if (!c || (!digits(c.phone) && !c.email) || !isUpcoming(j) || j.date < today()) return;
  openSendSheet({
    title: `Let ${c.name} know`,
    email: c.email, phone: c.phone, textFirst: true,
    subject: `Your ${biz()} clean is scheduled`, emailBody: scheduledEmail(j), textBody: scheduledText(j),
    onEmail: (to) => { if (to !== c.email) store.update('clients', c.id, { email: to }); }
  });
}

/* ================================================================ needs-you engine */
function needsYou() {
  const t = today();
  const items = [];
  state.leads.forEach((l) => {
    const a = leadAction(l);
    if (!a) return;
    if (a.tone === 'leaf') {
      items.push({ tone: 'leaf', ic: 'check', pri: 0, title: `${l.name} saved a card`, sub: `Ready to schedule${l.quote ? `, quoted ${$$(num(l.quote))}` : ''}`, btn: `<button class="btn btn-sm btn-leaf" data-act="schedule-lead" data-id="${esc(l.id)}">Schedule</button>`, act: `data-act="edit-lead" data-id="${esc(l.id)}"` });
      return;
    }
    const age = l.dateIn ? daysBetween(l.dateIn, t) : 0;
    items.push({
      tone: a.tone, ic: 'leads', pri: a.tone === 'red' ? 1 : 3,
      title: !l.status || l.status === 'New' ? `${l.name} is waiting on a reply` : (l.stripeCustomerId ? `${l.name} hasn’t saved a card yet` : `Follow up with ${l.name}`),
      sub: `${l.source || 'Lead'}${l.quote ? `, quoted ${$$(num(l.quote))}` : ''}${age > 0 ? `, ${age} day${age === 1 ? '' : 's'} ago` : ', today'}`,
      act: `data-act="edit-lead" data-id="${esc(l.id)}"`
    });
  });
  state.jobs.filter((j) => isUpcoming(j) && !j.cleanerId && j.date >= t && j.date <= addDays(t, 7)).sort(sortJobs).forEach((j) => {
    items.push({ tone: 'amber', ic: 'broom', pri: 2, title: `${clientName(j)} needs a cleaner`, sub: `${relDay(j.date)}${j.time ? ` at ${fmtTime(j.time)}` : ''}`, act: `data-act="edit-job" data-id="${esc(j.id)}"` });
  });
  state.jobs.filter((j) => j.status === 'Completed' && (j.paid || 'Unpaid') === 'Unpaid').sort(sortJobs).forEach((j) => {
    items.push({ tone: 'red', ic: 'money', pri: 2, title: `${clientName(j)} hasn’t paid ${$$(charged(j))}`, sub: `Clean on ${fmtShort(j.date)}. Charge the card on file.`, btn: payments.on() && clientOf(j)?.card ? `<button class="btn btn-sm btn-leaf" data-act="charge-job" data-id="${esc(j.id)}">Charge</button>` : `<button class="btn btn-sm btn-quiet" data-act="mark-paid" data-id="${esc(j.id)}">Mark paid</button>`, act: `data-act="edit-job" data-id="${esc(j.id)}"` });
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
          ${actBtn('Call', 'phone', callHref(c?.phone))}
          ${textBtn('Text', c?.phone, `Hi ${firstName(c?.name)}, `, 'btn-quiet', c?.name)}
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
      <div class="acts">${textBtn('Remind', c?.phone, reminderText(j), 'btn-quiet', c?.name)}${cl ? textBtn('Cleaner', cl.phone, cleanerText(j), 'btn-quiet', cl.name, 'broom') : ''}</div>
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
        ${actBtn('Call', 'phone', callHref(c.phone))}
        ${textBtn('Text', c.phone, `Hi ${firstName(c.name)}, `, 'btn-quiet', c.name)}
        ${actBtn('Map', 'map', mapHref(fullAddr(c)))}
        <button class="btn btn-sm btn-leaf" data-act="new-job" data-client="${esc(c.id)}">${icon('plus')}Job</button>
      </div>
      <div class="panel"><div class="kv">
        <div><dt>Next clean</dt><dd>${st.upcoming ? `${esc(fmtLong(st.upcoming.date))}${st.upcoming.time ? `, ${esc(fmtTime(st.upcoming.time))}` : ''}` : (st.needsBooking ? `<button class="linkish" data-act="book-next" data-id="${esc(c.id)}">Book it (due ${esc(st.nextDue <= today() ? 'now' : fmtShort(st.nextDue))})</button>` : 'None booked')}</dd></div>
        <div><dt>Cleans done</dt><dd>${st.done.length}${st.last ? `, last ${esc(fmtShort(st.last.date))}` : ''}</dd></div>
        <div><dt>Lifetime revenue</dt><dd>${$$(st.revenue)}</dd></div>
        <div><dt>Review</dt><dd>${esc(c.review || 'Not asked')}${st.done.length && (c.review || 'Not asked') !== 'Left review' ? ` <button class="linkish" data-act="ask-review" data-id="${esc(c.id)}">Ask</button>` : ''}</dd></div>
      </div></div>
      <h2 class="sec">Card on file</h2>
      <div class="panel pad card-panel">
        ${c.card ? `<div><b>${esc(cardLabel(c.card))}</b> <span class="muted">expires ${esc(c.card.expMonth)}/${esc(String(c.card.expYear).slice(-2))}</span></div>`
          : `<div class="muted">${c.stripeCustomerId ? 'Card link sent. No card saved yet.' : 'No card saved in Stripe yet.'}</div>`}
        <div class="btn-row" style="margin-top:10px">${payments.on()
          ? `<button class="btn btn-sm ${c.card ? 'btn-quiet' : 'btn-leaf'}" data-act="card-link" data-id="${esc(c.id)}">${c.card ? 'Send a new card link' : 'Text a card link'}</button>${c.stripeCustomerId ? `<button class="btn btn-sm btn-quiet" data-act="card-check" data-id="${esc(c.id)}">Check for card</button>` : ''}`
          : '<a class="linkish" href="#/settings">Connect Stripe in Settings</a> to save cards and charge them here.'}</div>
      </div>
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
      <div class="panel">${past.length ? `<ul class="rows">${past.map((j) => jobRow(j, { dateCol: true })).join('')}</ul>` : emptyBox('No jobs yet.', `<button class="btn btn-leaf btn-sm" data-act="new-job" data-client="${esc(c.id)}">${icon('plus')}Add the first job</button>`)}</div>`,
    after: () => {
      // if a card link went out, quietly look for the saved card once per visit
      if (payments.on() && c.stripeCustomerId && !c.card && !cardChecked.has(c.id)) { cardChecked.add(c.id); checkCard(c.id, true); }
    }
  };
};
const cardChecked = new Set();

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
        <div class="acts">${textBtn('Text', c.phone, `Hi ${firstName(c.name)}, `, 'btn-quiet', c.name)}</div>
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

/* ---------- pricing (matches freshlinecleaningco.com/pricing) ---------- */
const sizesSorted = () => (S().pricing.sizes || []).slice().sort((a, b) => num(a.beds) - num(b.beds));
function serviceKey(name) {
  const s = S().services.find((x) => x.name === name);
  if (s && s.key) return s.key;
  return /deep/i.test(name || '') ? 'deep' : /move/i.test(name || '') ? 'move' : 'standard';
}
const serviceName = (key) => (S().services.find((s) => s.key === key) || {}).name || key;
function sizeRow(beds) {
  const rows = sizesSorted();
  const b = Math.max(0, Math.floor(num(beds)));
  return rows.filter((r) => num(r.beds) <= b).pop() || rows[0] || {};
}
const roundPrice = (n) => { const r = num(S().pricing.roundTo) || 1; return Math.round(n / r) * r; };
const homeLabel = (beds) => (Math.floor(num(beds)) <= 0 ? 'studio' : `${Math.floor(num(beds))} bedroom`);
function cleaningPrice(beds, baths, service, frequency) {
  const p = S().pricing;
  const key = serviceKey(service);
  const row = sizeRow(beds);
  const base = num(row[key]);
  const extraBaths = Math.max(0, num(baths) - num(row.baths));
  const extra = extraBaths * num((p.extraBath || {})[key]);
  const disc = key === 'standard' ? num(freqOf(frequency)?.discount) : 0;
  return { key, row, base, extraBaths, extra, disc, cleaning: (base + extra) * (1 - disc) };
}
function priceFor({ beds, baths, service, frequency, addons = 0 }) {
  const c = cleaningPrice(beds, baths, service, frequency);
  return Math.max(num(S().pricing.minimum), roundPrice(c.cleaning + num(addons)));
}
function calcQuote(q) {
  const c = cleaningPrice(q.beds, q.baths, q.service, q.frequency);
  const addons = sum(Object.entries(q.addons || {}), ([i, n]) => num(S().addons[i]?.price) * num(n));
  const min = num(S().pricing.minimum);
  const raw = roundPrice(c.cleaning + addons);
  const perVisit = Math.max(min, raw);
  const recurring = c.key === 'standard' && num(freqOf(q.frequency)?.days) > 0;
  const deepFirst = q.firstDeep && c.key !== 'deep' ? priceFor({ beds: q.beds, baths: q.baths, service: serviceName('deep'), frequency: '', addons }) : null;
  const first = roundPrice((deepFirst ?? perVisit) * (1 - num(q.firstPct) / 100));
  const pay = round2(perVisit * num(S().defaultPayPct));
  const fee = round2(perVisit * num(S().cardPct) + num(S().cardFixed));
  return { ...c, addons, min, minApplied: raw < min, perVisit, recurring, deepFirst, first, pay, fee, profit: round2(perVisit - pay - fee) };
}
function quoteNoteFor(q, r) {
  const lines = [];
  if (r.deepFirst) lines.push(`First visit (deep clean): ${usd0.format(r.first)}`);
  else if (r.first < r.perVisit) lines.push(`First visit: ${usd0.format(r.first)}`);
  const adds = Object.entries(q.addons || {}).map(([i, n]) => { const a = S().addons[i]; return a ? `${a.name}${num(n) > 1 ? ` x${num(n)}` : ''}` : ''; }).filter(Boolean);
  if (adds.length) lines.push(`Includes: ${adds.join(', ')}`);
  return lines.join('\n');
}
function quoteText(q, r) {
  let s = `Hi ${firstName(q.name)}! Thanks for reaching out to ${biz()}! Your ${String(q.service || 'cleaning').toLowerCase()} for a ${homeLabel(q.beds)}, ${num(q.baths)} bath home is ${usd0.format(r.perVisit)}`;
  if (r.recurring) s += ` per visit (${String(q.frequency).toLowerCase()})`;
  s += '.';
  if (r.deepFirst) s += ` We start with a one-time deep clean for ${usd0.format(r.first)}, then your regular price after that.`;
  else if (r.first < r.perVisit) s += ` Your first visit is just ${usd0.format(r.first)}.`;
  return `${s} All supplies are included. Want me to get you on the schedule?`;
}
function quoteResult(q) {
  const r = calcQuote(q);
  const msg = quoteText(q, r);
  const lines = [
    [`${r.row.label || ''}, ${serviceName(r.key).toLowerCase()} (${num(r.row.baths)} bath${num(r.row.baths) === 1 ? '' : 's'} included)`, $$(r.base)],
    r.extraBaths ? [`${r.extraBaths} extra bath${r.extraBaths === 1 ? '' : 's'}`, $$(r.extra)] : null,
    r.disc ? [`${q.frequency} discount (${pct(r.disc)})`, `-${$$((r.base + r.extra) * r.disc)}`] : null,
    r.addons ? ['Add-ons', $$(r.addons)] : null,
    r.minApplied ? ['Raised to the visit minimum', $$(r.min)] : null
  ].filter(Boolean);
  const freqDays = num(freqOf(q.frequency)?.days);
  return `<div class="muted">${r.recurring ? 'Price per visit' : 'Price'}</div>
    <div class="price-big">${usd0.format(r.perVisit)}</div>
    ${r.first !== r.perVisit ? `<div style="margin-top:6px">${r.deepFirst ? 'First visit (deep clean)' : 'First visit'} <b>${usd0.format(r.first)}</b></div>` : ''}
    ${freqDays > 0 && r.key !== 'standard' ? '<p class="hint" style="margin:6px 0 0">Recurring discounts apply to standard cleaning only.</p>' : ''}
    <table class="qlines">${lines.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${b}</td></tr>`).join('')}</table>
    <div class="calc" style="grid-template-columns:repeat(3,1fr)">
      <div><span>Cleaner pay</span><b>${$$(r.pay)}</b></div>
      <div><span>Card fee</span><b>${$$(r.fee)}</b></div>
      <div><span>Your profit</span><b>${$$(r.profit)}</b></div>
    </div>
    <div class="msg-box" id="quote-msg">${esc(msg)}</div>
    <div class="btn-row">
      <button class="btn btn-sm btn-leaf" data-act="quote-send">${icon('leads')}Email quote + card link</button>
      ${textBtn('Text quote', q.phone, msg, 'btn-quiet', q.name)}
      <button class="btn btn-sm btn-quiet" data-act="copy" data-src="#quote-msg">Copy text</button>
      <button class="btn btn-sm btn-quiet" data-act="quote-to-lead">Save as lead</button>
    </div>
    <p class="muted" style="font-size:.85rem;margin:12px 0 0">Prices come from your price list in Settings, the same as your website. Estimates use your default cleaner pay of ${pct(S().defaultPayPct)}.</p>`;
}

VIEWS.quote = () => {
  const sizes = sizesSorted();
  const q = state.quote || (state.quote = { name: '', phone: '', beds: 3, baths: 2, service: S().services[0]?.name || '', frequency: S().frequencies[0]?.name || '', firstPct: 0, firstDeep: false, addons: {} });
  const bathOpts = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6];
  return {
    title: 'Quote calculator',
    body: `<div class="quote-grid">
      <form class="panel pad" id="quote-form" autocomplete="off">
        <div class="fields">
          <div class="field half"><label for="q-name">Customer name</label><input id="q-name" name="name" value="${esc(q.name)}"></div>
          <div class="field half"><label for="q-phone">Phone</label><input id="q-phone" name="phone" type="tel" value="${esc(q.phone)}"></div>
          <div class="field"><label for="q-email">Email</label><input id="q-email" name="email" type="email" inputmode="email" value="${esc(q.email || '')}" placeholder="Where the quote and card link go"></div>
          <div class="field half"><label for="q-beds">Home size</label><select id="q-beds" name="beds">${sizes.map((r) => `<option value="${num(r.beds)}"${num(q.beds) === num(r.beds) ? ' selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div>
          <div class="field half"><label for="q-baths">Bathrooms</label><select id="q-baths" name="baths">${bathOpts.map((b) => `<option value="${b}"${num(q.baths) === b ? ' selected' : ''}>${b}</option>`).join('')}</select></div>
          <div class="field half"><label for="q-service">Service</label><select id="q-service" name="service">${S().services.map((s) => `<option${s.name === q.service ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
          <div class="field half"><label for="q-freq">How often</label><select id="q-freq" name="frequency">${S().frequencies.map((f) => `<option${f.name === q.frequency ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>
          <div class="field half"><label for="q-first">First-visit discount</label><div class="affix post"><input id="q-first" name="firstPct" type="number" inputmode="decimal" min="0" max="100" step="1" value="${esc(q.firstPct)}"><span>%</span></div></div>
          <div class="field half" style="align-self:end"><label class="toggle"><input type="checkbox" name="firstDeep"${q.firstDeep ? ' checked' : ''}> First visit is a deep clean</label></div>
          <div class="form-sec">Add-ons <span class="muted" style="font-family:var(--body);font-weight:400;font-size:.85rem">enter how many</span></div>
          <div class="field addon-list">${S().addons.map((a, i) => `<label class="addon"><span class="an">${esc(a.name)}<small>${$$(num(a.price))}${a.unit ? ` per ${esc(a.unit)}` : ''}</small></span><input type="number" inputmode="numeric" min="0" step="1" name="addon-${i}" value="${q.addons[i] || ''}" placeholder="0" aria-label="How many: ${esc(a.name)}"></label>`).join('')}</div>
        </div>
      </form>
      <div class="panel pad" id="quote-out"></div>
    </div>`,
    after: () => {
      const form = $('#quote-form');
      const upd = () => {
        const fd = new FormData(form);
        Object.assign(q, { name: fd.get('name'), phone: fd.get('phone'), email: fd.get('email'), beds: num(fd.get('beds')), baths: num(fd.get('baths')), service: fd.get('service'), frequency: fd.get('frequency'), firstPct: fd.get('firstPct'), firstDeep: !!fd.get('firstDeep') });
        q.addons = {};
        S().addons.forEach((a, i) => { const v = num(fd.get(`addon-${i}`)); if (v > 0) q.addons[i] = v; });
        $('#quote-out').innerHTML = quoteResult(q);
      };
      form.addEventListener('input', upd);
      upd();
    }
  };
};

VIEWS.settings = () => {
  const s = S();
  const p = s.pricing;
  const field = (k, label, val, type = 'text', extra = '') => `<div class="field half"><label for="s-${k}">${label}</label>${type === 'money'
    ? `<div class="affix pre"><span>$</span><input id="s-${k}" name="${k}" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(val)}"${extra}></div>`
    : type === 'pct' ? `<div class="affix post"><input id="s-${k}" name="${k}" type="number" inputmode="decimal" step="0.1" min="0" value="${esc(round2(num(val) * 100))}"${extra}><span>%</span></div>`
      : `<input id="s-${k}" name="${k}" type="${type}" value="${esc(val)}"${extra}>`}</div>`;
  const table = (key, cols, rows) => `<div class="field table-wrap"><table class="ed-table" data-table="${key}">
      <thead><tr>${cols.map((c) => `<th>${c.l}</th>`).join('')}<th class="x"></th></tr></thead>
      <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td${c.w ? ` style="min-width:${c.w}px"` : ''}><input data-k="${c.k}" data-t="${c.t || 'text'}" type="${c.t === 'text' || !c.t ? 'text' : 'number'}" step="any" inputmode="${c.t && c.t !== 'text' ? 'decimal' : 'text'}" value="${esc(c.t === 'pct' ? round2(num(r[c.k]) * 100) : r[c.k])}" aria-label="${c.l}"></td>`).join('')}<td class="x"><button type="button" data-act="row-del" aria-label="Remove row">×</button></td></tr>`).join('')}</tbody>
    </table><button type="button" class="linkish" data-act="row-add" data-table="${key}">+ Add row</button></div>`;
  const svcName = (k) => (s.services.find((x) => x.key === k) || {}).name || '';
  return {
    title: 'Settings',
    body: `<form id="settings-form" class="panel pad">
      <div class="fields">
        <div class="form-sec" style="margin-top:0;padding-top:0;border:0">Business</div>
        ${field('b_name', 'Business name', s.business.name)}${field('b_phone', 'Phone', s.business.phone, 'tel')}
        ${field('b_email', 'Email', s.business.email, 'email')}${field('b_website', 'Website', s.business.website)}
        <div class="field"><label for="s-reviewLink">Google review link</label><input id="s-reviewLink" name="reviewLink" type="url" placeholder="Paste it once your Google Business Profile is live" value="${esc(s.reviewLink)}"><p class="hint">Added to review request texts.</p></div>

        <div class="form-sec">Texting and payments</div>
        <div class="field half"><label for="s-textApp">Text buttons open</label><select id="s-textApp" name="textApp">
          <option value="googlevoice"${s.textApp !== 'sms' ? ' selected' : ''}>Google Voice</option>
          <option value="sms"${s.textApp === 'sms' ? ' selected' : ''}>My phone’s messages app</option></select></div>
        <div class="field half"><label class="toggle" style="margin-top:22px"><input type="checkbox" name="requireCard"${s.requireCard !== false ? ' checked' : ''}> Require a card on file before scheduling</label></div>
        <div class="field"><label for="s-stripeUrl">Stripe payments helper address</label><input id="s-stripeUrl" name="stripeUrl" type="url" placeholder="https://freshline-payments.yourname.workers.dev" value="${esc(s.stripeUrl)}">
          <p class="hint">From setup guide part 2. Lets you save client cards, charge them after a clean, and send payment links. <button type="button" class="linkish" data-act="stripe-test">Test connection</button></p></div>

        <div class="form-sec">Money</div>
        ${field('lateFee', 'Late cancel fee', s.lateFee, 'money')}${field('monthlyGoal', 'Monthly revenue goal', s.monthlyGoal, 'money')}
        ${field('cardPct', 'Card fee (percent)', s.cardPct, 'pct')}${field('cardFixed', 'Card fee (per charge)', s.cardFixed, 'money')}
        ${field('defaultPayPct', 'Default cleaner pay', s.defaultPayPct, 'pct')}

        <div class="form-sec">Price list <span class="muted" style="font-family:var(--body);font-weight:400;font-size:.85rem">matches your website pricing page</span></div>
        <p class="field hint" style="margin:0">Starting price by home size. Each price includes the bathrooms shown.</p>
        ${table('sizes', [{ k: 'label', l: 'Home size', w: 110 }, { k: 'beds', l: 'Beds', t: 'number', w: 54 }, { k: 'baths', l: 'Baths incl.', t: 'number', w: 60 }, { k: 'standard', l: 'Standard', t: 'number', w: 70 }, { k: 'deep', l: 'Deep', t: 'number', w: 70 }, { k: 'move', l: 'Move', t: 'number', w: 70 }], sizesSorted())}
        ${field('xb_standard', 'Extra bath, standard', p.extraBath.standard, 'money')}${field('xb_deep', 'Extra bath, deep', p.extraBath.deep, 'money')}
        ${field('xb_move', 'Extra bath, move-in/out', p.extraBath.move, 'money')}${field('p_minimum', 'Visit minimum', p.minimum, 'money')}
        ${field('p_roundTo', 'Round prices to nearest', p.roundTo, 'money')}
        <div class="field half"><p class="hint" style="margin-top:26px">Half baths cost half of an extra bath before rounding.</p></div>
        ${field('svc_standard', 'Name for standard', svcName('standard'))}${field('svc_deep', 'Name for deep', svcName('deep'))}
        ${field('svc_move', 'Name for move-in/out', svcName('move'))}

        <div class="form-sec">How often</div>
        <p class="field hint" style="margin:0">Discounts apply to standard cleaning only. Days between cleans sets each client’s next due date.</p>
        ${table('frequencies', [{ k: 'name', l: 'Name', w: 110 }, { k: 'discount', l: 'Discount %', t: 'pct', w: 70 }, { k: 'days', l: 'Days between', t: 'number', w: 70 }], s.frequencies)}
        <div class="form-sec">Add-ons</div>
        ${table('addons', [{ k: 'name', l: 'Add-on', w: 150 }, { k: 'price', l: 'Price', t: 'number', w: 60 }, { k: 'unit', l: 'Per (blank = flat)', w: 80 }], s.addons)}
        <div class="field"><button type="button" class="linkish" data-act="reset-prices">Reset prices to the website price list</button></div>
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
        const sizes = readTable('sizes').filter((r) => r.label);
        if (!sizes.length) { toast('Add at least one home size to the price list'); return; }
        const next = {
          ...S(),
          business: { name: v('b_name'), phone: v('b_phone'), email: v('b_email'), website: v('b_website'), area: S().business.area },
          reviewLink: v('reviewLink'), textApp: v('textApp'), stripeUrl: v('stripeUrl').replace(/\/+$/, ''), requireCard: f.elements.requireCard.checked,
          lateFee: n('lateFee'), monthlyGoal: n('monthlyGoal'), cardPct: n('cardPct') / 100, cardFixed: n('cardFixed'), defaultPayPct: n('defaultPayPct') / 100,
          pricingVersion: DEFAULTS.pricingVersion,
          pricing: { sizes, extraBath: { standard: n('xb_standard'), deep: n('xb_deep'), move: n('xb_move') }, minimum: n('p_minimum'), roundTo: n('p_roundTo') || 1 },
          services: [{ key: 'standard', name: v('svc_standard') || 'Standard cleaning' }, { key: 'deep', name: v('svc_deep') || 'Deep cleaning' }, { key: 'move', name: v('svc_move') || 'Move-in / move-out' }],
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
      <p class="inv-note">${paid ? `Paid in full${c.card && j.paidBy ? ` with ${esc(cardLabel(c.card))}` : ''}.` : 'This amount will be charged to the card on file.'} Thank you for choosing ${esc(b.name)}!</p>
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
  // 'input' only: a 'change' on blur would redraw buttons the user is about to tap
  if (onInput) { const h = (e) => onInput(form, vals(), e); form.addEventListener('input', h); onInput(form, vals(), null); }
  if (!d.open) d.showModal();
  d.querySelector('.sheet-body').scrollTop = 0;
  return form;
}

function openConfirm(title, text, okLabel, fn, alt) {
  const d = sheet();
  d.innerHTML = `<form class="sheet"><div class="sheet-head"><h2 id="sheet-title">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('close')}</button></div>
    <div class="sheet-body"><p class="sheet-msg">${text}</p></div>
    <div class="sheet-foot"><span class="spacer"></span>${alt ? `<button type="button" class="btn btn-leaf" data-alt>${esc(alt.label)}</button><button type="submit" class="btn btn-quiet">${esc(okLabel)}</button>` : `<button type="button" class="btn btn-quiet" data-close>Cancel</button><button type="submit" class="btn btn-leaf">${esc(okLabel)}</button>`}</div></form>`;
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
  if (alt) d.querySelector('[data-alt]').addEventListener('click', () => { d.close(); alt.fn(); });
  // close first: fn may open another sheet in this same dialog
  d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); d.close(); fn(); });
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
  { k: 'cardOnFile', l: 'Card on file (if saved outside Stripe)', t: 'toggle' },
  { k: 'notes', l: 'Notes', t: 'textarea' }
];
const LEAD_FIELDS = [
  { k: 'name', l: 'Name', req: true },
  { k: 'phone', l: 'Phone', t: 'tel', w: 'half' }, { k: 'email', l: 'Email', t: 'email', w: 'half' },
  { k: 'city', l: 'City or ZIP', w: 'half' }, { k: 'dateIn', l: 'Came in', t: 'date', w: 'half' },
  { k: 'source', l: 'Source', t: 'select', o: () => S().leadSources, blank: 'Choose one', w: 'half' },
  { k: 'service', l: 'Service wanted', t: 'select', o: svcNames, w: 'half' },
  { k: 'frequency', l: 'How often', t: 'select', o: freqNames, w: 'half' },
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
    textBtn('Remind client', c0?.phone, reminderText(j), 'btn-quiet', c0?.name),
    cl0 ? textBtn('Send to cleaner', cl0.phone, cleanerText(j), 'btn-quiet', cl0.name, 'broom') : '',
    actBtn('Map', 'map', mapHref(fullAddr(c0))),
    `<a class="btn btn-sm btn-quiet" href="#/invoice/${esc(j.id)}">${icon('doc')}Invoice</a>`,
    payButtons(j),
    j.paid === 'Paid' && j.paidBy ? `<span class="pill leaf" style="align-self:center">Paid by ${j.paidBy === 'card' ? 'card on file' : 'payment link'}</span>` : ''
  ].join('') : '';
  const save = (v) => {
    if (!v.clientId) { toast('Choose a client'); return false; }
    const data = { ...v };
    if (j) { store.update('jobs', j.id, data); toast('Job saved'); return data; }
    if (needsCardBlock(v.clientId)) { showCardBlock(v.clientId); return false; }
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
    onSave: (v) => {
      const r = save(v);
      if (r === false) return false;
      if (!j && r.id) setTimeout(() => confirmScheduled(r), 80);
      return true;
    },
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

function suggestPrice(form, v, field) {
  const box = $('#sheet-calc');
  if (!box) return;
  if (v.beds === null || v.beds === undefined || v.baths === null || v.baths === undefined) { box.innerHTML = '<p class="hint" style="margin:12px 0 0">Add bedrooms and bathrooms to see the price from your price list.</p>'; return; }
  const price = priceFor({ beds: v.beds, baths: v.baths, service: v.service, frequency: v.frequency });
  const recurring = serviceKey(v.service) === 'standard' && num(freqOf(v.frequency)?.days) > 0;
  const same = num(v[field]) === price;
  box.innerHTML = `<div class="suggest">Price list: <b>${usd0.format(price)}</b>${recurring ? ' per visit' : ''} for a ${esc(homeLabel(v.beds))}, ${num(v.baths)} bath ${esc(String(v.service || '').toLowerCase())}${same ? '' : ` <button type="button" class="linkish" data-use-price="${price}" data-field="${field}">Use this price</button>`}</div>`;
}

function openClient(id, preset = {}, after) {
  const c = id ? byId('clients', id) : null;
  openForm({
    title: c ? 'Edit client' : 'New client',
    fields: CLIENT_FIELDS,
    values: c ? { ...c } : { status: 'Active', review: 'Not asked', service: svcNames()[0], frequency: freqNames()[0], ...preset },
    onInput: (form, v) => suggestPrice(form, v, 'price'),
    onSave: (v) => {
      if (c) { store.update('clients', c.id, v); toast('Client saved'); return true; }
      const extras = {};
      Object.keys(preset).forEach((k) => { if (!CLIENT_FIELDS.some((f) => f.k === k) && preset[k] !== undefined) extras[k] = preset[k]; });
      const newId = store.add('clients', { ...extras, ...v });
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
  const open = l && l.status !== 'Booked' && l.status !== 'Lost';
  const quick = l ? [
    open && l.card ? `<button type="button" class="btn btn-sm btn-leaf" data-act="schedule-lead" data-id="${esc(l.id)}">${icon('calendar')}Schedule clean</button>` : '',
    open && !l.card ? `<button type="button" class="btn btn-sm btn-leaf" data-act="send-quote" data-id="${esc(l.id)}">${icon('leads')}${l.stripeCustomerId ? 'Resend quote + card link' : 'Send quote + card link'}</button>` : '',
    open && !l.card && l.stripeCustomerId ? `<button type="button" class="btn btn-sm btn-quiet" data-act="lead-card-check" data-id="${esc(l.id)}">Check for card</button>` : '',
    l.card ? `<span class="pill leaf" style="align-self:center">${esc(cardLabel(l.card))} saved</span>` : '',
    actBtn('Call', 'phone', callHref(l.phone)),
    textBtn('Text', l.phone, `Hi ${firstName(l.name)}, this is ${biz()}, thanks for reaching out! `, 'btn-quiet', l.name),
    open && !l.card ? `<button type="button" class="btn btn-sm btn-quiet" data-act="schedule-lead" data-id="${esc(l.id)}">Schedule</button>` : ''
  ].join('') : '';
  openForm({
    title: l ? l.name : 'New lead',
    fields: LEAD_FIELDS, quick,
    values: l ? { ...l } : { dateIn: today(), status: 'New', service: svcNames()[0], frequency: freqNames()[0], ...preset },
    onInput: (form, v) => suggestPrice(form, v, 'quote'),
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

function sheetLeadValues(el) {
  const form = el.closest && el.closest('#sheet form');
  if (!form || !form.elements.name || !form.elements.quote) return {};
  const v = readForm(form, LEAD_FIELDS);
  return v.name ? v : {};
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
    const c = clientOf(j);
    const action = j.paid === 'Paid' ? null
      : (payments.on() && c && c.card && charged({ ...j, status: 'Completed' }) >= 0.5)
        ? { label: `Charge ${$$(charged({ ...j, status: 'Completed' }))}`, fn: () => chargeJob(j.id) }
        : { label: 'Mark paid', fn: () => { store.update('jobs', j.id, { paid: 'Paid' }); toast('Marked paid'); } };
    toast(`${clientName(j)} marked done`, action);
  },
  'mark-paid': (el) => { store.update('jobs', el.dataset.id, { paid: 'Paid' }); toast('Marked paid'); },
  text: (el) => sendText({ phone: el.dataset.phone, body: el.dataset.body, name: el.dataset.name }),
  'charge-job': (el) => chargeJob(el.dataset.id),
  'pay-link': (el) => sendPayLink(el.dataset.id),
  'check-pay': (el) => checkPayment(el.dataset.id),
  'card-link': (el) => sendCardLink(el.dataset.id),
  'card-check': (el) => checkCard(el.dataset.id, false),
  'stripe-test': async () => {
    const url = ($('#s-stripeUrl') || {}).value || S().stripeUrl;
    if (state.mode !== 'demo' && !String(url || '').trim()) { toast('Paste the payments helper address first'); return; }
    toast('Checking…');
    try { const r = await payments.call('/health', {}, url); toast(`Connected to Stripe (${r.mode} mode)${state.mode !== 'demo' && url !== S().stripeUrl ? '. Tap Save settings.' : ''}`); } catch (err) { toast(err.message); }
  },
  'reset-prices': () => {
    openConfirm('Reset prices', 'Put the price list, add-ons and recurring discounts back to the prices on your website?', 'Reset prices', () => {
      store.saveSettings({ ...S(), pricingVersion: DEFAULTS.pricingVersion, pricing: clone(DEFAULTS.pricing), services: clone(DEFAULTS.services), frequencies: clone(DEFAULTS.frequencies), addons: clone(DEFAULTS.addons) });
      toast('Prices reset');
      setTimeout(render, 50);
    });
  },
  'new-client': () => openClient(null),
  'edit-client': (el) => openClient(el.dataset.id),
  'new-lead': () => openLead(null),
  'edit-lead': (el) => openLead(el.dataset.id),
  'book-lead': (el) => scheduleLead(el.dataset.id),
  'schedule-lead': (el) => scheduleLead(el.dataset.id, sheetLeadValues(el)),
  'send-quote': (el) => {
    const patch = sheetLeadValues(el);
    if (Object.keys(patch).length) store.update('leads', el.dataset.id, patch);
    sendQuote(el.dataset.id, patch);
  },
  'lead-card-check': (el) => checkLeadCard(el.dataset.id, false),
  'quote-send': () => {
    const q = state.quote; const r = calcQuote(q);
    if (!String(q.name || '').trim()) { toast('Add the customer’s name'); return; }
    const id = store.add('leads', { name: q.name, phone: q.phone, email: q.email || '', dateIn: today(), beds: num(q.beds), baths: num(q.baths), service: q.service, frequency: q.frequency, quote: r.perVisit, quoteNote: quoteNoteFor(q, r), status: 'Quoted', followUp: addDays(today(), 1) });
    whenExists('leads', id, () => sendQuote(id));
  },
  'new-cleaner': () => openCleaner(null),
  'edit-cleaner': (el) => openCleaner(el.dataset.id),
  'new-expense': () => openExpense(null),
  'edit-expense': (el) => openExpense(el.dataset.id),
  'book-next': (el) => bookNext(el.dataset.id),
  'ask-review': (el) => {
    const c = byId('clients', el.dataset.id); if (!c) return;
    if (!digits(c.phone)) { toast('Add a phone number for this client first'); return; }
    store.update('clients', c.id, { review: 'Asked' });
    sendText({ phone: c.phone, body: reviewText(c), name: c.name, email: c.email, subject: `Thanks from ${biz()}` });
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
    openLead(null, { name: q.name, phone: q.phone, email: q.email || '', beds: num(q.beds), baths: num(q.baths), service: q.service, frequency: q.frequency, quote: r.perVisit, quoteNote: quoteNoteFor(q, r), status: 'Quoted', followUp: addDays(today(), 2) });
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
  const use = e.target.closest('[data-use-price]');
  if (use) {
    const form = use.closest('form');
    const el = form && form.elements[use.dataset.field];
    if (el) { el.value = use.dataset.usePrice; el.dispatchEvent(new Event('input', { bubbles: true })); toast('Price filled in'); }
    return;
  }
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
