const express = require('express');
const mongoose = require('mongoose');
const { restrictTo } = require('../middlewares/auth');

const router = express.Router();

/* =========================== SETTINGS =========================== */
// ⚠️ Ye medical limits standard guideline wali defaults hain. Apne blood bank ke medical officer se confirm kar lena

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const COMPONENTS = ['Whole Blood', 'PRBC', 'Platelets', 'FFP', 'Cryoprecipitate'];
const EXPIRY_DAYS = { 'Whole Blood': 35, PRBC: 42, Platelets: 5, FFP: 365, Cryoprecipitate: 365 };
const TEST_KEYS = ['hiv', 'hbsag', 'hcv', 'syphilis', 'malaria'];
const POLICY = { minHb: 12.5, minWeightKg: 45, minAge: 18, maxAge: 65, gapMonthsMale: 3, gapMonthsFemale: 4 };

/* =========================== HELPERS =========================== */

const M = (name) => mongoose.models[name];
const getUid = (req) => req.user?._id || req.user?.id || req.user?.userId;
const isId = (v) => mongoose.isValidObjectId(v);
const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const addDays = (d, n) => new Date(new Date(d).getTime() + n * 86400000);
const addMonths = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const ymd = (d) => { const x = new Date(d); return `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`; };
const ym = (d) => ymd(d).slice(0, 6);

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate: ye record pehle se maujood hai' });
    const code = err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500;
    res.status(code).json({ success: false, message: err.message });
  }
};
const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });

const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== '') out[k] = obj[k];
  return out;
};

const paging = (q, def = 20, max = 200) => {
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.min(max, Number(q.limit) || def);
  return { page, limit, skip: (page - 1) * limit };
};

const uniqueIds = (arr) => (Array.isArray(arr) && arr.length && arr.every(isId) ? [...new Set(arr.map(String))] : null);

// Auto number: DNR-0001, BU-20261204-0001, BR-202612-0001
const createWithNumber = async (Model, field, prefix, data, pad = 4) => {
  const rx = new RegExp('^' + escapeRegex(prefix));
  for (let i = 0; i < 5; i++) {
    const last = await Model.findOne({ [field]: rx }).sort({ [field]: -1 }).select(field).lean();
    const lastSeq = last ? Number(String(last[field]).slice(prefix.length)) : 0;
    const base = Number.isFinite(lastSeq) ? lastSeq : await Model.countDocuments({ [field]: rx });
    const seq = base + 1 + (Number.isFinite(lastSeq) ? 0 : i);
    try {
      return await Model.create({ ...data, [field]: prefix + String(seq).padStart(pad, '0') });
    } catch (e) {
      if (e.code !== 11000 || i === 4) throw e;
    }
  }
};

const pushHistory = (doc, status, note, req) => doc.history.push({ status, note, by: getUid(req), at: new Date() });

// Notification module (pichla step) ho to use karta hai, warna ignore
const tryNotify = async (userIds, title, message, refId) => {
  try {
    const { notify } = require('./notification');
    for (const uid of userIds) {
      await notify({ userId: uid, type: 'General', title, message, refModel: 'BloodRequest', refId, channels: { inApp: true } });
    }
  } catch (e) { /* ignore */ }
};

const bloodBankUserIds = async () => {
  const ids = new Set();
  if (M('User')) (await M('User').find({ role: 'ADMIN', isActive: true }).select('_id').lean()).forEach((u) => ids.add(String(u._id)));
  if (M('Staff')) (await M('Staff').find({ designation: 'Pathologist', isActive: true }).select('userId').lean()).forEach((s) => ids.add(String(s.userId)));
  return [...ids];
};

/* =========================== MODELS =========================== */

const objId = mongoose.Schema.Types.ObjectId;
const testField = { type: String, enum: ['Pending', 'Negative', 'Positive'], default: 'Pending' };

const BloodDonor =
  mongoose.models.BloodDonor ||
  mongoose.model('BloodDonor', new mongoose.Schema({
    donorId: { type: String, required: true, unique: true },            // DNR-0001
    name: { type: String, required: true, trim: true },
    gender: { type: String, enum: ['Male', 'Female', 'Other'], required: true },
    dob: Date,
    age: Number,
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    phone: { type: String, required: true, trim: true },
    email: String,
    address: String,
    weightKg: Number,
    donorType: { type: String, enum: ['Voluntary', 'Replacement', 'Camp'], default: 'Voluntary' },
    replacementForPatientId: { type: objId, ref: 'Patient' },
    lastDonationDate: Date,
    nextEligibleDate: Date,
    totalDonations: { type: Number, default: 0 },
    isDeferred: { type: Boolean, default: false },
    deferralReason: String,
    deferredUntil: Date,
    isActive: { type: Boolean, default: true },
    notes: String,
    createdBy: { type: objId, ref: 'User' }
  }, { timestamps: true }));

const BloodUnit =
  mongoose.models.BloodUnit ||
  mongoose.model('BloodUnit', new mongoose.Schema({
    unitNumber: { type: String, required: true, unique: true, trim: true },   // bag number
    donorId: { type: objId, ref: 'BloodDonor' },
    source: { type: String, enum: ['Donation', 'Purchase'], default: 'Donation' },
    supplierName: String,
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    component: { type: String, enum: COMPONENTS, default: 'Whole Blood' },
    volumeMl: { type: Number, default: 350 },
    collectionDate: { type: Date, default: Date.now },
    expiryDate: { type: Date, required: true },
    screening: { hemoglobin: Number, weightKg: Number, bp: String, pulse: Number, temperature: Number },
    tests: { hiv: testField, hbsag: testField, hcv: testField, syphilis: testField, malaria: testField },
    status: { type: String, enum: ['Quarantine', 'Available', 'Reserved', 'Issued', 'Expired', 'Discarded'], default: 'Quarantine' },
    storageLocation: String,
    reservedFor: { type: objId, ref: 'BloodRequest' },
    issued: {
      requestId: { type: objId, ref: 'BloodRequest' },
      patientId: { type: objId, ref: 'Patient' },
      issuedAt: Date,
      issuedBy: { type: objId, ref: 'User' },
      crossMatchResult: String,
      processingFee: Number
    },
    discardReason: String,
    discardedAt: Date,
    discardedBy: { type: objId, ref: 'User' },
    createdBy: { type: objId, ref: 'User' }
  }, { timestamps: true }));
BloodUnit.schema.index({ status: 1, bloodGroup: 1, component: 1, expiryDate: 1 });

const BloodRequest =
  mongoose.models.BloodRequest ||
  mongoose.model('BloodRequest', new mongoose.Schema({
    requestNumber: { type: String, required: true, unique: true },            // BR-202612-0001
    patientId: { type: objId, ref: 'Patient', required: true },
    ipdAdmissionId: { type: objId, ref: 'IPDAdmission' },
    visitId: { type: objId, ref: 'Visit' },
    doctorId: { type: objId, ref: 'Doctor' },
    requestedBy: { type: objId, ref: 'User' },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },         // patient ka blood group
    component: { type: String, enum: COMPONENTS, required: true },
    unitsRequired: { type: Number, required: true, min: 1, max: 20 },
    priority: { type: String, enum: ['Routine', 'Urgent', 'Emergency'], default: 'Routine' },
    diagnosis: String,
    requiredBy: Date,
    status: { type: String, enum: ['Pending', 'Approved', 'Partially Issued', 'Issued', 'Rejected', 'Cancelled'], default: 'Pending' },
    units: [{ type: objId, ref: 'BloodUnit' }],                               // issue ho chuki units
    approvedBy: { type: objId, ref: 'User' },
    approvedAt: Date,
    rejectionReason: String,
    cancelReason: String,
    history: [{ status: String, note: String, by: { type: objId, ref: 'User' }, at: { type: Date, default: Date.now }, _id: false }]
  }, { timestamps: true }));
BloodRequest.schema.index({ status: 1, priority: 1, createdAt: -1 });

/* =========================== COMPATIBILITY =========================== */
// Basic ABO/Rh rules. Final crossmatch hamesha lab me hota hai

const RED_CELL = {  // donor group -> recipient groups (PRBC)
  'O-': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
  'O+': ['O+', 'A+', 'B+', 'AB+'],
  'A-': ['A-', 'A+', 'AB-', 'AB+'],
  'A+': ['A+', 'AB+'],
  'B-': ['B-', 'B+', 'AB-', 'AB+'],
  'B+': ['B+', 'AB+'],
  'AB-': ['AB-', 'AB+'],
  'AB+': ['AB+']
};
const PLASMA = { O: ['O'], A: ['A', 'O'], B: ['B', 'O'], AB: ['O', 'A', 'B', 'AB'] }; // donor ABO -> recipient ABO (FFP / Platelets / Cryo)
const abo = (g) => g.replace(/[+-]$/, '');

const isCompatible = (unitGroup, patientGroup, component) => {
  if (component === 'Whole Blood') return unitGroup === patientGroup;            // whole blood: same group
  if (component === 'PRBC') return !!RED_CELL[unitGroup]?.includes(patientGroup);
  return !!PLASMA[abo(unitGroup)]?.includes(abo(patientGroup));                   // plasma wale components
};

const unitProblem = (u, r, now, allowOwnReserved) => {
  const own = allowOwnReserved && u.status === 'Reserved' && String(u.reservedFor) === String(r._id);
  if (u.status !== 'Available' && !own) return `Unit ${u.unitNumber} available nahi hai (${u.status})`;
  if (u.expiryDate <= now) return `Unit ${u.unitNumber} expire ho chuki hai`;
  if (u.component !== r.component) return `Unit ${u.unitNumber} ka component (${u.component}) request (${r.component}) se alag hai`;
  if (!isCompatible(u.bloodGroup, r.bloodGroup, u.component)) {
    return `Unit ${u.unitNumber} (${u.bloodGroup}) patient ke group (${r.bloodGroup}) ke liye compatible nahi hai`;
  }
  return null;
};

const testsOf = (unit) => {
  const t = {};
  TEST_KEYS.forEach((k) => { t[k] = unit.get(`tests.${k}`); });
  return t;
};

/* =========================== DONOR HELPERS =========================== */

const ageOf = (d) => {
  if (d.dob) return Math.floor((Date.now() - new Date(d.dob).getTime()) / (365.25 * 86400000));
  return d.age || null;
};

const donorBlockers = (donor) => {
  const reasons = [];
  if (!donor.isActive) reasons.push('Donor inactive hai');
  if (donor.isDeferred && (!donor.deferredUntil || donor.deferredUntil > new Date())) {
    reasons.push(`Donor deferred hai${donor.deferralReason ? `: ${donor.deferralReason}` : ''}`);
  }
  if (donor.nextEligibleDate && donor.nextEligibleDate > startOfDay()) {
    reasons.push(`Agli donation ${fmtDate(donor.nextEligibleDate)} ke baad hi ho sakti hai`);
  }
  const age = ageOf(donor);
  if (age != null && (age < POLICY.minAge || age > POLICY.maxAge)) reasons.push(`Age ${POLICY.minAge}-${POLICY.maxAge} saal ke beech honi chahiye`);
  return reasons;
};

const staffOnly = restrictTo(['ADMIN', 'STAFF']);   // blood bank staff / admin
const adminOnly = restrictTo(['ADMIN']);

/* =========================== DONORS =========================== */

const DONOR_FIELDS = ['name', 'gender', 'dob', 'age', 'bloodGroup', 'phone', 'email', 'address', 'weightKg', 'donorType', 'replacementForPatientId', 'notes'];

router.post('/donors', staffOnly, wrap(async (req, res) => {
  const { name, gender, bloodGroup, phone } = req.body;
  if (!name || !gender || !BLOOD_GROUPS.includes(bloodGroup) || !phone) {
    return bad(res, 'name, gender, bloodGroup (A+, O- ...) aur phone required hain');
  }
  const data = await createWithNumber(BloodDonor, 'donorId', 'DNR-', { ...pick(req.body, DONOR_FIELDS), createdBy: getUid(req) });
  res.status(201).json({ success: true, data });
}));

// GET /donors?q=&bloodGroup=&eligible=true&active=all&page=1
router.get('/donors', staffOnly, wrap(async (req, res) => {
  const { q, bloodGroup, eligible, active } = req.query;
  const { page, limit, skip } = paging(req.query, 25);
  const and = [];
  const filter = {};
  if (active !== 'all') filter.isActive = active === 'false' ? false : true;
  if (bloodGroup) filter.bloodGroup = bloodGroup;
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    and.push({ $or: [{ name: rx }, { phone: rx }, { donorId: rx }] });
  }
  if (eligible === 'true') {
    and.push({ $or: [{ isDeferred: false }, { deferredUntil: { $lte: new Date() } }] });
    and.push({ $or: [{ nextEligibleDate: null }, { nextEligibleDate: { $lte: startOfDay() } }] });
  }
  if (and.length) filter.$and = and;

  const [data, total] = await Promise.all([
    BloodDonor.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    BloodDonor.countDocuments(filter)
  ]);
  res.json({ success: true, data, total, page, limit });
}));

router.get('/donors/:id', staffOnly, wrap(async (req, res) => {
  const donor = await BloodDonor.findById(req.params.id).lean();
  if (!donor) return bad(res, 'Donor not found', 404);
  const donations = await BloodUnit.find({ donorId: donor._id })
    .select('unitNumber component bloodGroup collectionDate expiryDate status').sort({ collectionDate: -1 }).limit(20).lean();
  res.json({ success: true, data: donor, donations, blockers: donorBlockers(donor) });
}));

// GET /donors/:id/eligibility
router.get('/donors/:id/eligibility', staffOnly, wrap(async (req, res) => {
  const donor = await BloodDonor.findById(req.params.id);
  if (!donor) return bad(res, 'Donor not found', 404);
  const reasons = donorBlockers(donor);
  res.json({ success: true, eligible: reasons.length === 0, reasons });
}));

router.put('/donors/:id', staffOnly, wrap(async (req, res) => {
  const donor = await BloodDonor.findById(req.params.id);
  if (!donor) return bad(res, 'Donor not found', 404);
  const fields = pick(req.body, DONOR_FIELDS);
  Object.entries(fields).forEach(([k, v]) => donor.set(k, v));
  await donor.save();
  res.json({ success: true, data: donor });
}));

// PATCH /donors/:id/defer  { reason, until? }
router.patch('/donors/:id/defer', staffOnly, wrap(async (req, res) => {
  if (!req.body.reason) return bad(res, 'reason required hai');
  const donor = await BloodDonor.findByIdAndUpdate(
    req.params.id,
    { isDeferred: true, deferralReason: req.body.reason, deferredUntil: req.body.until ? new Date(req.body.until) : undefined },
    { new: true }
  );
  if (!donor) return bad(res, 'Donor not found', 404);
  res.json({ success: true, data: donor });
}));

router.patch('/donors/:id/undefer', staffOnly, wrap(async (req, res) => {
  const donor = await BloodDonor.findByIdAndUpdate(
    req.params.id, { $set: { isDeferred: false }, $unset: { deferralReason: 1, deferredUntil: 1 } }, { new: true }
  );
  if (!donor) return bad(res, 'Donor not found', 404);
  res.json({ success: true, data: donor });
}));

router.delete('/donors/:id', adminOnly, wrap(async (req, res) => {
  if (await BloodUnit.exists({ donorId: req.params.id })) {
    await BloodDonor.findByIdAndUpdate(req.params.id, { isActive: false });
    return res.json({ success: true, message: 'Donor ki units maujood hain, isliye delete ki jagah inactive kar diya' });
  }
  const d = await BloodDonor.findByIdAndDelete(req.params.id);
  if (!d) return bad(res, 'Donor not found', 404);
  res.json({ success: true, message: 'Donor deleted' });
}));

// POST /donors/:id/donate
// { component?, volumeMl?, collectionDate?, storageLocation?, unitNumber?, expiryDate?,
//   screening:{ hemoglobin, weightKg?, bp?, pulse?, temperature? } }
router.post('/donors/:id/donate', staffOnly, wrap(async (req, res) => {
  const donor = await BloodDonor.findById(req.params.id);
  if (!donor) return bad(res, 'Donor not found', 404);

  const blockers = donorBlockers(donor);
  if (blockers.length) return bad(res, blockers.join(' | '));

  const { component = 'Whole Blood', volumeMl, collectionDate, storageLocation, unitNumber, expiryDate, screening = {} } = req.body;
  if (!COMPONENTS.includes(component)) return bad(res, `component: ${COMPONENTS.join(', ')}`);

  const hb = Number(screening.hemoglobin);
  if (!(hb >= POLICY.minHb)) return bad(res, `Hemoglobin ${POLICY.minHb} g/dL ya usse zyada hona chahiye (screening.hemoglobin do)`);
  const wt = Number(screening.weightKg ?? donor.weightKg);
  if (!(wt >= POLICY.minWeightKg)) return bad(res, `Weight ${POLICY.minWeightKg} kg ya usse zyada hona chahiye`);

  const collection = collectionDate ? new Date(collectionDate) : new Date();
  const unitData = {
    donorId: donor._id, source: 'Donation', bloodGroup: donor.bloodGroup, component,
    volumeMl: Number(volumeMl) || 350, collectionDate: collection,
    expiryDate: expiryDate ? new Date(expiryDate) : addDays(collection, EXPIRY_DAYS[component]),
    screening: { hemoglobin: hb, weightKg: wt, bp: screening.bp, pulse: screening.pulse, temperature: screening.temperature },
    storageLocation, status: 'Quarantine', createdBy: getUid(req)
  };

  const unit = unitNumber
    ? await BloodUnit.create({ ...unitData, unitNumber: String(unitNumber).trim() })
    : await createWithNumber(BloodUnit, 'unitNumber', `BU-${ymd(collection)}-`, unitData);

  donor.lastDonationDate = collection;
  donor.nextEligibleDate = addMonths(collection, donor.gender === 'Female' ? POLICY.gapMonthsFemale : POLICY.gapMonthsMale);
  donor.totalDonations = (donor.totalDonations || 0) + 1;
  donor.weightKg = wt;
  await donor.save();

  res.status(201).json({ success: true, message: 'Donation record ho gayi. Unit tests ke liye Quarantine me hai', unit, donor });
}));

/* =========================== BLOOD UNITS =========================== */

// POST /units  (bahar se kharidi hui ya manual unit)
// { bloodGroup, component, expiryDate?, collectionDate?, volumeMl?, source?, supplierName?, storageLocation?, unitNumber?, tests? }
router.post('/units', staffOnly, wrap(async (req, res) => {
  const { bloodGroup, component = 'Whole Blood', collectionDate, expiryDate, unitNumber, tests = {} } = req.body;
  if (!BLOOD_GROUPS.includes(bloodGroup)) return bad(res, 'bloodGroup galat hai');
  if (!COMPONENTS.includes(component)) return bad(res, `component: ${COMPONENTS.join(', ')}`);

  const collection = collectionDate ? new Date(collectionDate) : new Date();
  const data = {
    ...pick(req.body, ['source', 'supplierName', 'volumeMl', 'storageLocation']),
    donorId: isId(req.body.donorId) ? req.body.donorId : undefined,
    bloodGroup, component, collectionDate: collection,
    expiryDate: expiryDate ? new Date(expiryDate) : addDays(collection, EXPIRY_DAYS[component]),
    createdBy: getUid(req)
  };
  TEST_KEYS.forEach((k) => {
    if (tests[k] !== undefined) {
      if (!['Pending', 'Negative', 'Positive'].includes(tests[k])) throw new Error(`tests.${k}: Pending / Negative / Positive`);
      data[`tests.${k}`] = tests[k];
    }
  });

  const t = TEST_KEYS.map((k) => tests[k] || 'Pending');
  data.status = t.includes('Positive') ? 'Discarded' : t.every((v) => v === 'Negative') ? 'Available' : 'Quarantine';
  if (data.status === 'Discarded') { data.discardReason = 'Reactive screening test'; data.discardedAt = new Date(); }

  const unit = unitNumber
    ? await BloodUnit.create({ ...data, unitNumber: String(unitNumber).trim() })
    : await createWithNumber(BloodUnit, 'unitNumber', `BU-${ymd(collection)}-`, data);
  res.status(201).json({ success: true, data: unit });
}));

// GET /units?status=&bloodGroup=&component=&q=&expiringInDays=3&page=1
router.get('/units', staffOnly, wrap(async (req, res) => {
  const { status, bloodGroup, component, q, expiringInDays, donorId } = req.query;
  const { page, limit, skip } = paging(req.query, 50);
  const filter = {};
  if (status) filter.status = status;
  if (bloodGroup) filter.bloodGroup = bloodGroup;
  if (component) filter.component = component;
  if (donorId && isId(donorId)) filter.donorId = donorId;
  if (q) filter.unitNumber = new RegExp(escapeRegex(q), 'i');
  if (expiringInDays) {
    filter.expiryDate = { $gt: new Date(), $lte: addDays(new Date(), Number(expiringInDays) || 3) };
    if (!status) filter.status = { $in: ['Quarantine', 'Available', 'Reserved'] };
  }

  const [data, total] = await Promise.all([
    BloodUnit.find(filter).populate('donorId', 'donorId name').sort({ expiryDate: 1 }).skip(skip).limit(limit).lean(),
    BloodUnit.countDocuments(filter)
  ]);
  res.json({ success: true, data, total, page, limit });
}));

// GET /inventory?threshold=3  => group x component ka stock matrix
router.get('/inventory', staffOnly, wrap(async (req, res) => {
  const threshold = Number(req.query.threshold) || 3;
  const now = new Date();
  const rows = await BloodUnit.aggregate([
    { $match: { status: 'Available', expiryDate: { $gt: now } } },
    { $group: { _id: { g: '$bloodGroup', c: '$component' }, units: { $sum: 1 }, nearestExpiry: { $min: '$expiryDate' } } }
  ]);
  const map = new Map(rows.map((r) => [`${r._id.g}|${r._id.c}`, r]));
  const matrix = [];
  for (const g of BLOOD_GROUPS) {
    for (const c of COMPONENTS) {
      const r = map.get(`${g}|${c}`);
      const units = r?.units || 0;
      matrix.push({ bloodGroup: g, component: c, units, nearestExpiry: r?.nearestExpiry || null, low: units < threshold });
    }
  }
  res.json({ success: true, threshold, matrix });
}));

router.get('/units/:id', staffOnly, wrap(async (req, res) => {
  const data = await BloodUnit.findById(req.params.id)
    .populate('donorId', 'donorId name phone').populate('issued.patientId', 'fullName patientId').lean();
  if (!data) return bad(res, 'Unit not found', 404);
  res.json({ success: true, data });
}));

// PUT /units/:id  { storageLocation?, volumeMl? }
router.put('/units/:id', staffOnly, wrap(async (req, res) => {
  const unit = await BloodUnit.findById(req.params.id);
  if (!unit) return bad(res, 'Unit not found', 404);
  if (['Issued', 'Expired', 'Discarded'].includes(unit.status)) return bad(res, `${unit.status} unit edit nahi hoti`);
  Object.entries(pick(req.body, ['storageLocation', 'volumeMl'])).forEach(([k, v]) => unit.set(k, v));
  await unit.save();
  res.json({ success: true, data: unit });
}));

// PATCH /units/:id/tests  { hiv?, hbsag?, hcv?, syphilis?, malaria? }  (Pending / Negative / Positive)
router.patch('/units/:id/tests', staffOnly, wrap(async (req, res) => {
  const unit = await BloodUnit.findById(req.params.id);
  if (!unit) return bad(res, 'Unit not found', 404);
  if (['Issued', 'Discarded', 'Expired'].includes(unit.status)) return bad(res, `${unit.status} unit ke tests nahi badal sakte`);

  for (const k of TEST_KEYS) {
    const v = req.body[k];
    if (v === undefined) continue;
    if (!['Pending', 'Negative', 'Positive'].includes(v)) return bad(res, `${k}: Pending / Negative / Positive`);
    unit.set(`tests.${k}`, v);
  }

  const t = Object.values(testsOf(unit));
  if (t.includes('Positive')) {
    unit.status = 'Discarded';
    unit.discardReason = 'Reactive screening test';
    unit.discardedAt = new Date();
    unit.discardedBy = getUid(req);
    unit.reservedFor = undefined;
    // donor ko defer karte hain (infection ka naam donor record me nahi likhte, privacy ke liye)
    if (unit.donorId) {
      await BloodDonor.findByIdAndUpdate(unit.donorId, { isDeferred: true, deferralReason: 'Screening reactive - counselling / referral zaruri' });
    }
  } else if (unit.status === 'Quarantine' && t.every((v) => v === 'Negative')) {
    unit.status = 'Available';
  }
  await unit.save();
  res.json({ success: true, data: unit });
}));

// PATCH /units/:id/discard  { reason }
router.patch('/units/:id/discard', staffOnly, wrap(async (req, res) => {
  if (!req.body.reason) return bad(res, 'reason required hai');
  const unit = await BloodUnit.findById(req.params.id);
  if (!unit) return bad(res, 'Unit not found', 404);
  if (['Issued', 'Discarded'].includes(unit.status)) return bad(res, `${unit.status} unit discard nahi hoti`);
  unit.status = 'Discarded';
  unit.discardReason = req.body.reason;
  unit.discardedAt = new Date();
  unit.discardedBy = getUid(req);
  unit.reservedFor = undefined;
  await unit.save();
  res.json({ success: true, data: unit });
}));

/* =========================== BLOOD REQUESTS =========================== */

const REQUEST_POPULATE = [
  { path: 'patientId', select: 'fullName patientId age gender contactNumber' },
  { path: 'doctorId', select: 'userId', populate: { path: 'userId', select: 'name' } }
];

// POST /requests  (doctor / nurse / staff)
// { patientId, bloodGroup, component, unitsRequired, priority?, diagnosis?, requiredBy?, ipdAdmissionId?, visitId?, doctorId? }
router.post('/requests', wrap(async (req, res) => {
  const { patientId, bloodGroup, component, unitsRequired, priority = 'Routine', diagnosis, requiredBy, ipdAdmissionId, visitId } = req.body;
  if (!isId(patientId)) return bad(res, 'patientId required hai');
  if (!BLOOD_GROUPS.includes(bloodGroup)) return bad(res, 'bloodGroup (patient ka) galat hai');
  if (!COMPONENTS.includes(component)) return bad(res, `component: ${COMPONENTS.join(', ')}`);
  if (!(Number(unitsRequired) >= 1 && Number(unitsRequired) <= 20)) return bad(res, 'unitsRequired 1 se 20 ke beech do');
  if (!['Routine', 'Urgent', 'Emergency'].includes(priority)) return bad(res, 'priority: Routine / Urgent / Emergency');

  const patient = await M('Patient').findById(patientId).select('fullName patientId').lean();
  if (!patient) return bad(res, 'Patient not found', 404);

  if (ipdAdmissionId) {
    const adm = M('IPDAdmission') ? await M('IPDAdmission').findById(ipdAdmissionId).select('patientId').lean() : null;
    if (!adm || String(adm.patientId) !== String(patientId)) return bad(res, 'IPD admission is patient ki nahi hai');
  }

  let doctorId = isId(req.body.doctorId) ? req.body.doctorId : undefined;
  if (req.user?.role === 'DOCTOR' && M('Doctor')) {
    const d = await M('Doctor').findOne({ userId: getUid(req) }).select('_id').lean();
    if (d) doctorId = d._id;
  }

  const request = await createWithNumber(BloodRequest, 'requestNumber', `BR-${ym(new Date())}-`, {
    patientId, ipdAdmissionId, visitId, doctorId, requestedBy: getUid(req),
    bloodGroup, component, unitsRequired: Number(unitsRequired), priority, diagnosis,
    requiredBy: requiredBy ? new Date(requiredBy) : undefined,
    history: [{ status: 'Pending', note: 'Request created', by: getUid(req) }]
  });

  if (priority !== 'Routine') {
    await tryNotify(
      await bloodBankUserIds(), `${priority} blood request`,
      `${request.requestNumber}: ${patient.fullName} ke liye ${unitsRequired} unit ${component} (${bloodGroup})`, request._id
    );
  }
  res.status(201).json({ success: true, data: request });
}));

// GET /requests?status=Pending,Approved&priority=&patientId=&from=&to=&page=1
router.get('/requests', wrap(async (req, res) => {
  const { status, priority, patientId, from, to } = req.query;
  const { page, limit, skip } = paging(req.query, 25);
  const filter = {};
  if (status) filter.status = { $in: String(status).split(',') };
  if (priority) filter.priority = priority;
  if (patientId && isId(patientId)) filter.patientId = patientId;
  if (req.user?.role === 'DOCTOR') filter.requestedBy = getUid(req);   // doctor sirf apni requests dekhe
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = startOfDay(from);
    if (to) filter.createdAt.$lte = endOfDay(to);
  }

  const [data, total] = await Promise.all([
    BloodRequest.find(filter).select('-history').populate(REQUEST_POPULATE).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    BloodRequest.countDocuments(filter)
  ]);
  res.json({ success: true, data, total, page, limit });
}));

router.get('/requests/:id', wrap(async (req, res) => {
  const data = await BloodRequest.findById(req.params.id)
    .populate(REQUEST_POPULATE)
    .populate('units', 'unitNumber bloodGroup component expiryDate status')
    .populate('approvedBy', 'name')
    .populate('history.by', 'name')
    .lean();
  if (!data) return bad(res, 'Request not found', 404);
  if (req.user?.role === 'DOCTOR' && String(data.requestedBy) !== String(getUid(req))) return bad(res, 'Ye request aapki nahi hai', 403);
  res.json({ success: true, data });
}));

// GET /requests/:id/suggest  => compatible units (pehle expire hone wali sabse upar)
router.get('/requests/:id/suggest', staffOnly, wrap(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id).lean();
  if (!r) return bad(res, 'Request not found', 404);

  const units = await BloodUnit.find({
    component: r.component,
    expiryDate: { $gt: new Date() },
    $or: [{ status: 'Available' }, { status: 'Reserved', reservedFor: r._id }]
  }).select('unitNumber bloodGroup component expiryDate status storageLocation volumeMl').lean();

  const data = units
    .filter((u) => isCompatible(u.bloodGroup, r.bloodGroup, u.component))
    .sort((a, b) => Number(a.bloodGroup !== r.bloodGroup) - Number(b.bloodGroup !== r.bloodGroup) || a.expiryDate - b.expiryDate)
    .slice(0, 30)
    .map((u) => ({ ...u, exactMatch: u.bloodGroup === r.bloodGroup }));

  res.json({ success: true, needed: r.unitsRequired - r.units.length, data });
}));

// PUT /requests/:id  (sirf Pending)
router.put('/requests/:id', wrap(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) return bad(res, 'Request not found', 404);
  if (r.status !== 'Pending') return bad(res, 'Sirf Pending request edit hoti hai');
  if (req.user?.role === 'DOCTOR' && String(r.requestedBy) !== String(getUid(req))) return bad(res, 'Ye request aapki nahi hai', 403);

  const { bloodGroup, component, unitsRequired, priority, diagnosis, requiredBy } = req.body;
  if (bloodGroup !== undefined) { if (!BLOOD_GROUPS.includes(bloodGroup)) return bad(res, 'bloodGroup galat hai'); r.bloodGroup = bloodGroup; }
  if (component !== undefined) { if (!COMPONENTS.includes(component)) return bad(res, 'component galat hai'); r.component = component; }
  if (unitsRequired !== undefined) { if (!(Number(unitsRequired) >= 1 && Number(unitsRequired) <= 20)) return bad(res, 'unitsRequired 1-20'); r.unitsRequired = Number(unitsRequired); }
  if (priority !== undefined) { if (!['Routine', 'Urgent', 'Emergency'].includes(priority)) return bad(res, 'priority galat hai'); r.priority = priority; }
  if (diagnosis !== undefined) r.diagnosis = diagnosis;
  if (requiredBy !== undefined) r.requiredBy = requiredBy ? new Date(requiredBy) : undefined;
  await r.save();
  res.json({ success: true, data: r });
}));

// PATCH /requests/:id/approve
router.patch('/requests/:id/approve', staffOnly, wrap(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) return bad(res, 'Request not found', 404);
  if (r.status !== 'Pending') return bad(res, `Request pehle se ${r.status} hai`);
  r.status = 'Approved';
  r.approvedBy = getUid(req);
  r.approvedAt = new Date();
  pushHistory(r, 'Approved', req.body.note, req);
  await r.save();
  res.json({ success: true, data: r });
}));

const releaseReserved = (requestId) =>
  BloodUnit.updateMany({ reservedFor: requestId, status: 'Reserved' }, { $set: { status: 'Available' }, $unset: { reservedFor: 1 } });

// PATCH /requests/:id/reject  { reason }
router.patch('/requests/:id/reject', staffOnly, wrap(async (req, res) => {
  if (!req.body.reason) return bad(res, 'reason required hai');
  const r = await BloodRequest.findById(req.params.id);
  if (!r) return bad(res, 'Request not found', 404);
  if (!['Pending', 'Approved'].includes(r.status)) return bad(res, `${r.status} request reject nahi hoti`);
  r.status = 'Rejected';
  r.rejectionReason = req.body.reason;
  pushHistory(r, 'Rejected', req.body.reason, req);
  await r.save();
  await releaseReserved(r._id);
  await tryNotify(r.requestedBy ? [r.requestedBy] : [], 'Blood request rejected', `${r.requestNumber} reject hui: ${req.body.reason}`, r._id);
  res.json({ success: true, data: r });
}));

// PATCH /requests/:id/cancel  { reason? }  (doctor apni request cancel kar sakta hai)
router.patch('/requests/:id/cancel', wrap(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) return bad(res, 'Request not found', 404);
  if (req.user?.role === 'DOCTOR' && String(r.requestedBy) !== String(getUid(req))) return bad(res, 'Ye request aapki nahi hai', 403);
  if (!['Pending', 'Approved'].includes(r.status)) return bad(res, `${r.status} request cancel nahi hoti (units issue ho chuki hain)`);
  r.status = 'Cancelled';
  r.cancelReason = req.body.reason;
  pushHistory(r, 'Cancelled', req.body.reason, req);
  await r.save();
  await releaseReserved(r._id);
  res.json({ success: true, data: r });
}));

// POST /requests/:id/reserve  { unitIds:[...] }  (crossmatch ke liye units hold karna)
router.post('/requests/:id/reserve', staffOnly, wrap(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) return bad(res, 'Request not found', 404);
  if (!['Approved', 'Partially Issued'].includes(r.status)) return bad(res, 'Reserve sirf Approved / Partially Issued request par hoti hai');

  const ids = uniqueIds(req.body.unitIds);
  if (!ids) return bad(res, 'unitIds (array) required hai');

  const already = await BloodUnit.countDocuments({ reservedFor: r._id, status: 'Reserved' });
  const remaining = r.unitsRequired - r.units.length - already;
  if (ids.length > remaining) return bad(res, `Sirf ${Math.max(0, remaining)} unit aur reserve ho sakti hain`);

  const units = await BloodUnit.find({ _id: { $in: ids } });
  if (units.length !== ids.length) return bad(res, 'Kuch units nahi mili');
  const now = new Date();
  for (const u of units) {
    const err = unitProblem(u, r, now, false);
    if (err) return bad(res, err);
  }

  const done = [];
  for (const u of units) {
    const upd = await BloodUnit.findOneAndUpdate({ _id: u._id, status: 'Available' }, { $set: { status: 'Reserved', reservedFor: r._id } }, { new: true });
    if (!upd) {
      for (const id of done) await BloodUnit.findByIdAndUpdate(id, { $set: { status: 'Available' }, $unset: { reservedFor: 1 } });
      return bad(res, `Unit ${u.unitNumber} abhi kisi aur ne le li. Dobara try karo`, 409);
    }
    done.push(u._id);
  }
  res.json({ success: true, message: `${done.length} unit reserve ho gayi` });
}));

// POST /requests/:id/issue  { unitIds:[...], crossMatchResult:'Compatible'|'Emergency Release', processingFeePerUnit?, note? }
router.post('/requests/:id/issue', staffOnly, wrap(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) return bad(res, 'Request not found', 404);
  if (['Rejected', 'Cancelled', 'Issued'].includes(r.status)) return bad(res, `${r.status} request par issue nahi hoti`);

  const emergency = r.priority === 'Emergency';
  if (r.status === 'Pending' && !emergency) return bad(res, 'Pehle request Approve karo (sirf Emergency direct issue hoti hai)');

  const { crossMatchResult, processingFeePerUnit, note } = req.body;
  const ids = uniqueIds(req.body.unitIds);
  if (!ids) return bad(res, 'unitIds (array) required hai');

  const remaining = r.unitsRequired - r.units.length;
  if (ids.length > remaining) return bad(res, `Sirf ${remaining} unit aur issue ho sakti hain`);

  const allowed = emergency ? ['Compatible', 'Emergency Release'] : ['Compatible'];
  if (!allowed.includes(crossMatchResult)) return bad(res, `crossMatchResult: ${allowed.join(' / ')}`);

  const units = await BloodUnit.find({ _id: { $in: ids } });
  if (units.length !== ids.length) return bad(res, 'Kuch units nahi mili');
  const now = new Date();
  for (const u of units) {
    const err = unitProblem(u, r, now, true);
    if (err) return bad(res, err);
  }

  const done = [];
  for (const u of units) {
    const upd = await BloodUnit.findOneAndUpdate(
      { _id: u._id, $or: [{ status: 'Available' }, { status: 'Reserved', reservedFor: r._id }] },
      {
        $set: {
          status: 'Issued',
          issued: { requestId: r._id, patientId: r.patientId, issuedAt: now, issuedBy: getUid(req), crossMatchResult, processingFee: Number(processingFeePerUnit) || 0 }
        },
        $unset: { reservedFor: 1 }
      },
      { new: true }
    );
    if (!upd) {
      for (const d of done) {
        await BloodUnit.findByIdAndUpdate(d.id, {
          $set: { status: d.prevStatus, ...(d.prevReserved ? { reservedFor: d.prevReserved } : {}) },
          $unset: { issued: 1 }
        });
      }
      return bad(res, `Unit ${u.unitNumber} abhi kisi aur ne le li. Dobara try karo`, 409);
    }
    done.push({ id: u._id, prevStatus: u.status, prevReserved: u.reservedFor });
  }

  r.units.push(...units.map((u) => u._id));
  r.status = r.units.length >= r.unitsRequired ? 'Issued' : 'Partially Issued';
  pushHistory(r, r.status, note || `${units.length} unit issue (${crossMatchResult}): ${units.map((u) => u.unitNumber).join(', ')}`, req);
  await r.save();
  if (r.status === 'Issued') await releaseReserved(r._id);

  await tryNotify(r.requestedBy ? [r.requestedBy] : [], 'Blood issued', `${r.requestNumber}: ${units.length} unit issue ho gayi (${r.status})`, r._id);
  res.json({ success: true, data: r });
}));

/* =========================== DASHBOARD =========================== */

router.get('/dashboard', staffOnly, wrap(async (req, res) => {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const toMap = (rows) => rows.reduce((o, r) => ({ ...o, [r._id]: r.count }), {});

  const [unitsByStatus, requestsByStatus, donationsThisMonth, expiringIn3Days, openEmergency] = await Promise.all([
    BloodUnit.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    BloodRequest.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    BloodUnit.countDocuments({ source: 'Donation', collectionDate: { $gte: monthStart } }),
    BloodUnit.countDocuments({ status: { $in: ['Available', 'Reserved'] }, expiryDate: { $gt: now, $lte: addDays(now, 3) } }),
    BloodRequest.countDocuments({ priority: 'Emergency', status: { $in: ['Pending', 'Approved', 'Partially Issued'] } })
  ]);

  res.json({
    success: true,
    units: toMap(unitsByStatus), requests: toMap(requestsByStatus),
    donationsThisMonth, expiringIn3Days, openEmergency
  });
}));

/* =========================== BACKGROUND: EXPIRY =========================== */

const expireJob = async () => {
  try {
    const r = await BloodUnit.updateMany(
      { status: { $in: ['Quarantine', 'Available', 'Reserved'] }, expiryDate: { $lt: new Date() } },
      { $set: { status: 'Expired' }, $unset: { reservedFor: 1 } }
    );
    if (r.modifiedCount) console.log(`[bloodbank] ${r.modifiedCount} unit(s) expire mark hui`);
  } catch (e) {
    console.error('[bloodbank] expire job error:', e.message);
  }
};

const startJobs = () => {
  if (global.__bloodJobsStarted) return;
  global.__bloodJobsStarted = true;
  setTimeout(expireJob, 30000);
  setInterval(expireJob, 60 * 60 * 1000);
};
if (mongoose.connection.readyState === 1) startJobs();
else mongoose.connection.once('open', startJobs);

module.exports = router;