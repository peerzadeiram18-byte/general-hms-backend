require('dotenv').config();
const { AsyncLocalStorage } = require('async_hooks');
const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');

/* =========================== SETTINGS =========================== */

const ENABLED = process.env.AUDIT_ENABLED !== 'false'; // .env me AUDIT_ENABLED=false = poora band

// In models ka audit nahi hota (noise / khud audit)
const SKIP_MODELS = new Set([
  'AuditLog', 'Notification', 'NotifyClaim', 'BiometricLog',
  ...(process.env.AUDIT_SKIP_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean)
]);

// Logs me in fields ki value "***" ho jati hai
const SENSITIVE = new Set([
  'password', 'token', 'refreshToken', 'accessToken', 'apiKey', 'secret', 'otp',
  'accountNumber', 'aadhaarNumber', 'abhaNumber'
]);

const IGNORE_FIELDS = new Set(['updatedAt', '__v']);
const MAX_BULK_DOCS = 100;     // updateMany/deleteMany me max itne records ka log
const MAX_JSON = 20000;        // ek value ka max size (chhars)

// Model ka naam -> module ka naam (jo screen par dikhega)
const MODULE_MAP = {
  User: 'Users', Staff: 'Users', Doctor: 'Users', Department: 'Users', Specialty: 'Users',
  Patient: 'Patient', Appointment: 'Appointment', Visit: 'OPD', OPDConsultation: 'OPD',
  IPDAdmission: 'IPD', Ward: 'IPD', Room: 'IPD', DailyProgressReport: 'IPD',
  Procedure: 'OT', ProcedureSchedule: 'OT', AnesthesiaRecord: 'OT', OperationTheater: 'OT',
  LabourRoom: 'OT', LabourRoomDetail: 'OT', FumigationEntry: 'OT',
  LabTest: 'Lab', LabPayment: 'Lab', RadiologyOrder: 'Radiology', Sonography: 'Sonography',
  Bill: 'Billing', Payment: 'Billing', ManualChargeItem: 'Billing', ReferralPartner: 'Billing',
  InventoryItem: 'Inventory', StockTransaction: 'Inventory',
  Attendance: 'Attendance', Shift: 'Attendance', DutyRoster: 'Attendance', BiometricDevice: 'Attendance', BiometricMapping: 'Attendance',
  Payroll: 'Payroll', SalaryStructure: 'Payroll',
    BloodDonor: 'Blood Bank', BloodUnit: 'Blood Bank', BloodRequest: 'Blood Bank',
  AmbulanceVehicle: 'Ambulance', AmbulanceDriver: 'Ambulance', AmbulanceTrip: 'Ambulance',
  InsuranceProvider: 'Insurance', PatientInsurance: 'Insurance', InsuranceClaim: 'Insurance'
};
const moduleOf = (modelName) => MODULE_MAP[modelName] || modelName;

const URL_MODULE = {
  auth: 'Auth', admin: 'Admin', receptionist: 'Reception', appointments: 'Appointment', doctor: 'Doctor',
  ipd: 'IPD', procedures: 'OT', inventory: 'Inventory', reports: 'Reports', billing: 'Billing', lab: 'Lab',
  sonography: 'Sonography', attendance: 'Attendance', biometric: 'Attendance', notifications: 'Notification',
  payroll: 'Payroll', insurance: 'Insurance', audit: 'Audit'
};
const moduleFromUrl = (url) => {
  const seg = url.split('?')[0].split('/').filter(Boolean);
  const first = seg[0] === 'api' ? seg[1] : seg[0];
  if (!first) return 'General';
  return URL_MODULE[first.toLowerCase()] || first.charAt(0).toUpperCase() + first.slice(1);
};

/* =========================== HELPERS =========================== */

const als = new AsyncLocalStorage();

// value ko saaf karta hai: JSON me badalna, sensitive fields mask, bahut bada ho to chhota
const clean = (value) => {
  if (value === undefined) return undefined;
  let plain;
  try { plain = JSON.parse(JSON.stringify(value)); } catch (e) { return undefined; }
  const walk = (x) => {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') {
      const o = {};
      for (const [k, v] of Object.entries(x)) o[k] = SENSITIVE.has(k) ? '***' : walk(v);
      return o;
    }
    return x;
  };
  const out = walk(plain);
  const s = JSON.stringify(out);
  if (s && s.length > MAX_JSON) return { _truncated: true, preview: s.slice(0, 5000) };
  return out;
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const diffDocs = (oldDoc = {}, newDoc = {}, only) => {
  const keys = only || [...new Set([...Object.keys(oldDoc), ...Object.keys(newDoc)])];
  const changed = [];
  const o = {};
  const n = {};
  for (const k of keys) {
    if (IGNORE_FIELDS.has(k)) continue;
    if (!same(oldDoc[k], newDoc[k])) { changed.push(k); o[k] = oldDoc[k]; n[k] = newDoc[k]; }
  }
  return { changed, o, n };
};

const userCache = new Map();
const lookupUser = async (id) => {
  const key = String(id);
  const hit = userCache.get(key);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.v;
  const User = mongoose.models.User;
  if (!User) return null;
  const v = await User.findById(id).select('name email role').lean();
  userCache.set(key, { v, t: Date.now() });
  return v;
};

// Abhi request kaun kar raha hai (req.user se)
const actorFrom = async (store) => {
  const req = store?.req;
  if (!req) return { userName: 'System' };

  const base = {
    method: req.method,
    endpoint: (req.originalUrl || '').split('?')[0],
    ip: (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress,
    userAgent: (req.headers['user-agent'] || '').slice(0, 250)
  };

  const u = req.user;
  if (!u) return { ...base, userName: 'System' };

  const rawId = u._id || u.id || u.userId;
  let name = u.name;
  let role = u.role;
  let email = u.email;
  if ((!name || !role) && rawId && mongoose.isValidObjectId(rawId)) {
    const info = await lookupUser(rawId);
    name = name || info?.name;
    role = role || info?.role;
    email = email || info?.email;
  }
  return {
    ...base,
    userId: rawId && mongoose.isValidObjectId(rawId) ? rawId : undefined,
    userName: name, userRole: role, userEmail: email
  };
};

// Kahin se bhi manual log karna ho: require('../middlewares/audit').logAudit({...})
const logAudit = async (partial, store = als.getStore()) => {
  try {
    if (!ENABLED) return;
    if (store && partial.source !== 'Request') store.dataLogged += 1;
    const actor = await actorFrom(store);
    await AuditLog.create({
      ...actor,
      source: 'Data',
      ...partial,
      oldValue: clean(partial.oldValue),
      newValue: clean(partial.newValue)
    });
  } catch (e) {
    console.error('[audit] log save nahi hua:', e.message);
  }
};

/* =========================== MONGOOSE PLUGIN =========================== */
// Ye har model par apne aap lagta hai (create / update / delete ka old-new value pakadta hai)

function auditPlugin(schema) {
  const cur = () => als.getStore();
  const skip = (name) => !name || SKIP_MODELS.has(name);

  // koi bhi error aaye to app ko kabhi nahi rokta
  const safe = (fn) => async function (...args) {
    try { return await fn.apply(this, args); } catch (e) { console.error('[audit] hook error:', e.message); }
  };

  /* ---------- save() : CREATE / UPDATE ---------- */
  schema.pre('save', safe(async function () {
    const name = this.constructor?.modelName;
    if (skip(name)) return;
    const a = { store: cur(), isNew: this.isNew };
    if (!this.isNew) {
      const tops = [...new Set(this.modifiedPaths().map((p) => p.split('.')[0]))].filter((k) => !IGNORE_FIELDS.has(k));
      if (!tops.length) return;
      a.tops = tops;
      a.old = await this.constructor.findById(this._id).lean();
    }
    this.$locals.__audit = a;
  }));

  schema.post('save', safe(async function () {
    const a = this.$locals.__audit;
    if (!a) return;
    this.$locals.__audit = undefined;
    const name = this.constructor.modelName;
    const now = this.toObject({ depopulate: true });

    if (a.isNew) {
      await logAudit({
        action: 'CREATE', module: moduleOf(name), collectionName: name, recordId: String(this._id),
        newValue: now, changedFields: Object.keys(now).filter((k) => !IGNORE_FIELDS.has(k)),
        description: `Created ${name}`
      }, a.store);
    } else {
      const { changed, o, n } = diffDocs(a.old || {}, now, a.tops);
      if (!changed.length) return;
      await logAudit({
        action: 'UPDATE', module: moduleOf(name), collectionName: name, recordId: String(this._id),
        oldValue: o, newValue: n, changedFields: changed, description: `Updated ${name}: ${changed.join(', ')}`
      }, a.store);
    }
  }));

  /* ---------- insertMany ---------- */
  schema.post('insertMany', safe(async function (docs) {
    const name = this.modelName;
    if (skip(name) || !Array.isArray(docs)) return;
    for (const d of docs.slice(0, MAX_BULK_DOCS)) {
      await logAudit({
        action: 'CREATE', module: moduleOf(name), collectionName: name, recordId: String(d._id),
        newValue: d.toObject ? d.toObject() : d, description: `Created ${name}`
      }, cur());
    }
  }));

  /* ---------- Query updates: updateOne / updateMany / findOneAndUpdate ---------- */
  const ONE = ['updateOne', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'];
  const MANY = ['updateMany'];

  [...ONE, ...MANY].forEach((op) => {
    schema.pre(op, { document: false, query: true }, safe(async function () {
      const name = this.model?.modelName;
      if (skip(name)) return;
      const q = this.model.find(this.getFilter()).limit(MANY.includes(op) ? MAX_BULK_DOCS : 1);
      const sort = this.getOptions()?.sort;
      if (sort && !MANY.includes(op)) q.sort(sort);
      this._audit = { store: cur(), old: await q.lean() };
    }));

    schema.post(op, { document: false, query: true }, safe(async function () {
      const a = this._audit;
      if (!a) return;
      const name = this.model.modelName;

      // koi purana record nahi mila: upsert se naya bana ho sakta hai
      if (!a.old.length) {
        if (this.getOptions()?.upsert) {
          const d = await this.model.findOne(this.getFilter()).lean();
          if (d) {
            await logAudit({
              action: 'CREATE', module: moduleOf(name), collectionName: name, recordId: String(d._id),
              newValue: d, description: `Created ${name} (upsert)`
            }, a.store);
          }
        }
        return;
      }

      const fresh = await this.model.find({ _id: { $in: a.old.map((d) => d._id) } }).lean();
      const map = new Map(fresh.map((d) => [String(d._id), d]));
      for (const oldDoc of a.old) {
        const newDoc = map.get(String(oldDoc._id));
        if (!newDoc) continue;
        const { changed, o, n } = diffDocs(oldDoc, newDoc);
        if (!changed.length) continue;
        await logAudit({
          action: 'UPDATE', module: moduleOf(name), collectionName: name, recordId: String(oldDoc._id),
          oldValue: o, newValue: n, changedFields: changed, description: `Updated ${name}: ${changed.join(', ')}`
        }, a.store);
      }
    }));
  });

  /* ---------- Query deletes ---------- */
  ['deleteOne', 'deleteMany', 'findOneAndDelete'].forEach((op) => {
    schema.pre(op, { document: false, query: true }, safe(async function () {
      const name = this.model?.modelName;
      if (skip(name)) return;
      this._audit = {
        store: cur(),
        old: await this.model.find(this.getFilter()).limit(op === 'deleteMany' ? MAX_BULK_DOCS : 1).lean()
      };
    }));

    schema.post(op, { document: false, query: true }, safe(async function (res) {
      const a = this._audit;
      if (!a || !a.old.length) return;
      if (res && res.deletedCount === 0) return;
      const name = this.model.modelName;
      for (const oldDoc of a.old) {
        await logAudit({
          action: 'DELETE', module: moduleOf(name), collectionName: name, recordId: String(oldDoc._id),
          oldValue: oldDoc, description: `Deleted ${name}`
        }, a.store);
      }
    }));
  });

  /* ---------- Document delete: doc.deleteOne() ---------- */
  schema.pre('deleteOne', { document: true, query: false }, safe(async function () {
    const name = this.constructor?.modelName;
    if (skip(name)) return;
    this.$locals.__auditDel = { store: cur(), old: this.toObject({ depopulate: true }) };
  }));

  schema.post('deleteOne', { document: true, query: false }, safe(async function () {
    const a = this.$locals.__auditDel;
    if (!a) return;
    const name = this.constructor.modelName;
    await logAudit({
      action: 'DELETE', module: moduleOf(name), collectionName: name, recordId: String(a.old._id),
      oldValue: a.old, description: `Deleted ${name}`
    }, a.store);
  }));
}

// ⚠️ Plugin models compile hone se PEHLE register hona chahiye (isliye index.js ki sabse pehli line)
if (ENABLED) mongoose.plugin(auditPlugin);

/* =========================== EXPRESS MIDDLEWARES =========================== */

// Har request ka context banata hai taaki model hooks ko pata ho ki kaun user hai
const auditContext = (req, res, next) => {
  if (!ENABLED) return next();
  const store = { req, dataLogged: 0 };
  req._auditStore = store;
  als.run(store, next);
};

const SKIP_ALWAYS = ['/iclock'];
const SKIP_NON_SECURITY = ['/api/device', '/api/audit', '/api/notifications'];

// Request khatam hone ke baad: login, access denied, aur model-hook se na pakde gaye actions log karta hai
const auditRequestLogger = (req, res, next) => {
  if (!ENABLED) return next();

  res.on('finish', async () => {
    try {
      const url = (req.originalUrl || '').split('?')[0];
      if (req.method === 'OPTIONS' || req.method === 'HEAD') return;
      if (SKIP_ALWAYS.some((p) => url.startsWith(p))) return;

      const store = req._auditStore;
      const code = res.statusCode;
      const noisy = SKIP_NON_SECURITY.some((p) => url.startsWith(p));
      const mod = moduleFromUrl(url);
      const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);

      // ---- Login / Logout ----
      if (req.method === 'POST' && /\/auth\/(login|signin)\/?$/i.test(url)) {
        const email = req.body?.email;
        const actor = { userEmail: email, userName: 'Unknown' };
        if (email && mongoose.models.User) {
          const u = await mongoose.models.User.findOne({ email }).select('name role email').lean();
          if (u) Object.assign(actor, { userId: u._id, userName: u.name, userRole: u.role, userEmail: u.email });
        }
        return logAudit({
          ...actor, source: 'Request', module: 'Auth', statusCode: code,
          action: code < 400 ? 'LOGIN' : 'LOGIN_FAILED',
          description: code < 400 ? 'User logged in' : `Login failed (${code})`
        }, store);
      }
      if (req.method === 'POST' && /\/auth\/logout\/?$/i.test(url)) {
        return logAudit({ source: 'Request', module: 'Auth', action: 'LOGOUT', statusCode: code, description: 'User logged out' }, store);
      }

      // ---- Access denied ----
      if (code === 401 || code === 403) {
        return logAudit({
          source: 'Request', module: mod, action: 'ACCESS_DENIED', statusCode: code,
          description: `${code === 401 ? 'Unauthorized' : 'Forbidden'}: ${req.method} ${url}`
        }, store);
      }

      if (noisy || code >= 400) return;

      // ---- Mutating request jiska model-level log nahi bana (bulkWrite, custom actions) ----
      if (mutating && store && store.dataLogged === 0) {
        return logAudit({
          source: 'Request', module: mod, action: 'REQUEST', statusCode: code,
          newValue: req.body, description: `${req.method} ${url}`
        }, store);
      }

      // ---- Records dekhna (optional) ----
      if (req.method === 'GET' && process.env.AUDIT_LOG_READS === 'true') {
        return logAudit({
          source: 'Request', module: mod, action: 'VIEW', statusCode: code, description: `Viewed ${url}`
        }, store);
      }
    } catch (e) {
      console.error('[audit] request log error:', e.message);
    }
  });

  next();
};

module.exports = { auditContext, auditRequestLogger, logAudit };