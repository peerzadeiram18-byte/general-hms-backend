const express = require('express');
const mongoose = require('mongoose');
const { restrictTo } = require('../middlewares/auth');

const router = express.Router();

/* =========================== HELPERS =========================== */

const M = (name) => mongoose.models[name];
const getUid = (req) => req.user?._id || req.user?.id || req.user?.userId;
const isId = (v) => mongoose.isValidObjectId(v);
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const addDays = (d, n) => new Date(new Date(d).getTime() + n * 86400000);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ym = (d) => `${new Date(d).getFullYear()}${String(new Date(d).getMonth() + 1).padStart(2, '0')}`;

class HttpError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate: ye record pehle se maujood hai' });
    const code = err.status || (err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500);
    res.status(code).json({ success: false, message: err.message });
  }
};
const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });

const pick = (obj, keys) => {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== '') out[k] = obj[k];
  return out;
};

const paging = (q, def = 25, max = 200) => {
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.min(max, Number(q.limit) || def);
  return { page, limit, skip: (page - 1) * limit };
};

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

const tryNotify = async (userId, title, message, refId) => {
  try {
    if (!userId) return;
    const { notify } = require('./notification');
    await notify({ userId, type: 'General', title, message, refModel: 'AmbulanceTrip', refId, channels: { inApp: true } });
  } catch (e) { /* ignore */ }
};

const staffOnly = restrictTo(['ADMIN', 'STAFF']);
const adminOnly = restrictTo(['ADMIN']);

/* =========================== MODELS =========================== */

const objId = mongoose.Schema.Types.ObjectId;
const PAY_MODES = ['Cash', 'Card', 'UPI', 'Insurance', 'Hospital Account'];

const AmbulanceVehicle =
  mongoose.models.AmbulanceVehicle ||
  mongoose.model('AmbulanceVehicle', new mongoose.Schema({
    registrationNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
    type: { type: String, enum: ['BLS', 'ALS', 'Patient Transport', 'Neonatal', 'Mortuary'], default: 'BLS' },
    makeModel: String,
    seats: Number,
    equipment: [String],                                   // Oxygen, Ventilator, Stretcher...
    status: { type: String, enum: ['Available', 'On Trip', 'Maintenance', 'Inactive'], default: 'Available' },
    currentOdometer: { type: Number, default: 0, min: 0 },
    baseCharge: { type: Number, default: 0, min: 0 },
    ratePerKm: { type: Number, default: 0, min: 0 },
    insuranceExpiry: Date,
    fitnessExpiry: Date,
    pucExpiry: Date,
    lastServiceDate: Date,
    nextServiceDueKm: Number,
    notes: String,
    isActive: { type: Boolean, default: true }
  }, { timestamps: true }));

const AmbulanceDriver =
  mongoose.models.AmbulanceDriver ||
  mongoose.model('AmbulanceDriver', new mongoose.Schema({
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    licenseNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
    licenseExpiry: { type: Date, required: true },
    userId: { type: objId, ref: 'User' },                  // driver ka login ho to (optional)
    address: String,
    joiningDate: Date,
    status: { type: String, enum: ['Available', 'On Trip', 'Off Duty', 'Inactive'], default: 'Available' },
    isActive: { type: Boolean, default: true }
  }, { timestamps: true }));

const AmbulanceTrip =
  mongoose.models.AmbulanceTrip ||
  mongoose.model('AmbulanceTrip', new mongoose.Schema({
    tripNumber: { type: String, required: true, unique: true },     // AT-202612-0001
    vehicleId: { type: objId, ref: 'AmbulanceVehicle' },
    driverId: { type: objId, ref: 'AmbulanceDriver' },
    attendantName: String,
    attendantUserId: { type: objId, ref: 'User' },

    patientId: { type: objId, ref: 'Patient' },
    ipdAdmissionId: { type: objId, ref: 'IPDAdmission' },
    patientName: { type: String, required: true },
    patientPhone: String,
    patientCondition: String,

    tripType: { type: String, enum: ['Emergency Pickup', 'Hospital Transfer', 'Discharge Drop', 'Inter-hospital', 'Other'], default: 'Emergency Pickup' },
    isEmergency: { type: Boolean, default: false },
    pickupLocation: { type: String, required: true },
    dropLocation: { type: String, required: true },

    requestedAt: { type: Date, default: Date.now },
    requestedBy: { type: objId, ref: 'User' },
    scheduledAt: Date,
    dispatchedAt: Date,
    pickedUpAt: Date,
    completedAt: Date,
    status: { type: String, enum: ['Requested', 'Dispatched', 'Picked Up', 'Completed', 'Cancelled'], default: 'Requested' },

    odometerStart: Number,
    odometerEnd: Number,
    distanceKm: { type: Number, default: 0 },
    baseCharge: { type: Number, default: 0 },
    ratePerKm: { type: Number, default: 0 },
    waitingCharge: { type: Number, default: 0 },
    extraCharge: { type: Number, default: 0 },
    totalCharge: { type: Number, default: 0 },

    paymentStatus: { type: String, enum: ['Pending', 'Paid', 'Waived'], default: 'Pending' },
    paymentMode: { type: String, enum: PAY_MODES },
    paidAmount: { type: Number, default: 0 },

    notes: String,
    cancelReason: String,
    history: [{ status: String, note: String, by: { type: objId, ref: 'User' }, at: { type: Date, default: Date.now }, _id: false }]
  }, { timestamps: true }));
AmbulanceTrip.schema.index({ status: 1, requestedAt: -1 });

/* =========================== LOGIC HELPERS =========================== */

const docIssues = (vehicle, driver) => {
  const today = startOfDay();
  const issues = [];
  if (vehicle?.insuranceExpiry && vehicle.insuranceExpiry < today) issues.push('Vehicle ka insurance expire hai');
  if (vehicle?.fitnessExpiry && vehicle.fitnessExpiry < today) issues.push('Vehicle ka fitness expire hai');
  if (driver?.licenseExpiry && driver.licenseExpiry < today) issues.push('Driver ka license expire hai');
  return issues;
};

const applyPayment = (trip, { paymentStatus, paymentMode, paidAmount }) => {
  if (paymentStatus === undefined) return;
  if (!['Pending', 'Paid', 'Waived'].includes(paymentStatus)) throw new HttpError('paymentStatus: Pending / Paid / Waived');
  if (paymentStatus === 'Paid') {
    if (!PAY_MODES.includes(paymentMode)) throw new HttpError(`Paid ke liye paymentMode do: ${PAY_MODES.join(', ')}`);
    trip.paymentMode = paymentMode;
    trip.paidAmount = paidAmount !== undefined ? Number(paidAmount) : trip.totalCharge;
  } else if (paymentStatus === 'Waived') {
    trip.paidAmount = 0;
  }
  trip.paymentStatus = paymentStatus;
};

// Vehicle + driver ko trip se jodta hai (dono available hone chahiye)
const dispatchTrip = async (trip, { vehicleId, driverId, force }, req) => {
  if (trip.status !== 'Requested') throw new HttpError('Sirf Requested trip dispatch hoti hai');
  if (!isId(vehicleId) || !isId(driverId)) throw new HttpError('vehicleId aur driverId required hain');

  const [vehicle, driver] = await Promise.all([AmbulanceVehicle.findById(vehicleId), AmbulanceDriver.findById(driverId)]);
  if (!vehicle || !vehicle.isActive) throw new HttpError('Vehicle nahi mili ya inactive hai');
  if (!driver || !driver.isActive) throw new HttpError('Driver nahi mila ya inactive hai');
  if (vehicle.status !== 'Available') throw new HttpError(`Vehicle abhi "${vehicle.status}" hai`);
  if (driver.status !== 'Available') throw new HttpError(`Driver abhi "${driver.status}" hai`);

  const issues = docIssues(vehicle, driver);
  if (issues.length && !(force && req.user?.role === 'ADMIN')) {
    throw new HttpError(`Dispatch nahi ho sakti: ${issues.join(', ')} (sirf Admin force:true se override kar sakta hai)`);
  }

  // atomic claim: do log ek hi vehicle/driver na le jayein
  const v = await AmbulanceVehicle.findOneAndUpdate({ _id: vehicle._id, status: 'Available' }, { status: 'On Trip' });
  if (!v) throw new HttpError('Vehicle abhi kisi aur trip par chali gayi', 409);
  const d = await AmbulanceDriver.findOneAndUpdate({ _id: driver._id, status: 'Available' }, { status: 'On Trip' });
  if (!d) {
    await AmbulanceVehicle.findByIdAndUpdate(vehicle._id, { status: 'Available' });
    throw new HttpError('Driver abhi kisi aur trip par chala gaya', 409);
  }

  try {
    trip.vehicleId = vehicle._id;
    trip.driverId = driver._id;
    trip.baseCharge = vehicle.baseCharge;
    trip.ratePerKm = vehicle.ratePerKm;
    trip.odometerStart = vehicle.currentOdometer;
    trip.status = 'Dispatched';
    trip.dispatchedAt = new Date();
    pushHistory(trip, 'Dispatched', `${vehicle.registrationNumber} / ${driver.name}`, req);
    await trip.save();
  } catch (e) {
    await AmbulanceVehicle.findByIdAndUpdate(vehicle._id, { status: 'Available' });
    await AmbulanceDriver.findByIdAndUpdate(driver._id, { status: 'Available' });
    throw e;
  }

  await tryNotify(driver.userId, 'New ambulance trip', `${trip.tripNumber}: ${trip.pickupLocation} se ${trip.dropLocation}`, trip._id);
  return trip;
};

const freeResources = async (trip) => {
  if (trip.vehicleId) await AmbulanceVehicle.findOneAndUpdate({ _id: trip.vehicleId, status: 'On Trip' }, { status: 'Available' });
  if (trip.driverId) await AmbulanceDriver.findOneAndUpdate({ _id: trip.driverId, status: 'On Trip' }, { status: 'Available' });
};

/* =========================== VEHICLES =========================== */

const VEHICLE_FIELDS = [
  'registrationNumber', 'type', 'makeModel', 'seats', 'equipment', 'currentOdometer', 'baseCharge', 'ratePerKm',
  'insuranceExpiry', 'fitnessExpiry', 'pucExpiry', 'lastServiceDate', 'nextServiceDueKm', 'notes'
];

router.post('/vehicles', adminOnly, wrap(async (req, res) => {
  if (!req.body.registrationNumber) return bad(res, 'registrationNumber required hai');
  const data = await AmbulanceVehicle.create(pick(req.body, VEHICLE_FIELDS));
  res.status(201).json({ success: true, data });
}));

// GET /vehicles?status=&type=&q=&active=all
router.get('/vehicles', wrap(async (req, res) => {
  const { status, type, q, active } = req.query;
  const filter = {};
  if (active !== 'all') filter.isActive = active === 'false' ? false : true;
  if (status) filter.status = status;
  if (type) filter.type = type;
  if (q) filter.registrationNumber = new RegExp(escapeRegex(q), 'i');
  const data = await AmbulanceVehicle.find(filter).sort({ registrationNumber: 1 }).lean();
  res.json({ success: true, data: data.map((v) => ({ ...v, issues: docIssues(v, null) })) });
}));

// GET /vehicles/available  (dispatch dropdown ke liye)
router.get('/vehicles/available', wrap(async (req, res) => {
  const data = await AmbulanceVehicle.find({ isActive: true, status: 'Available' }).sort({ registrationNumber: 1 }).lean();
  res.json({ success: true, data: data.map((v) => ({ ...v, issues: docIssues(v, null) })) });
}));

router.get('/vehicles/:id', wrap(async (req, res) => {
  const data = await AmbulanceVehicle.findById(req.params.id).lean();
  if (!data) return bad(res, 'Vehicle not found', 404);
  res.json({ success: true, data: { ...data, issues: docIssues(data, null) } });
}));

router.put('/vehicles/:id', adminOnly, wrap(async (req, res) => {
  const v = await AmbulanceVehicle.findById(req.params.id);
  if (!v) return bad(res, 'Vehicle not found', 404);
  Object.entries(pick(req.body, VEHICLE_FIELDS)).forEach(([k, val]) => v.set(k, val));
  if (req.body.isActive !== undefined) v.isActive = !!req.body.isActive;
  await v.save();
  res.json({ success: true, data: v });
}));

// PATCH /vehicles/:id/status  { status:'Available'|'Maintenance'|'Inactive' }
router.patch('/vehicles/:id/status', staffOnly, wrap(async (req, res) => {
  const { status } = req.body;
  if (!['Available', 'Maintenance', 'Inactive'].includes(status)) return bad(res, 'status: Available / Maintenance / Inactive');
  const v = await AmbulanceVehicle.findById(req.params.id);
  if (!v) return bad(res, 'Vehicle not found', 404);
  if (v.status === 'On Trip') return bad(res, 'Vehicle abhi trip par hai, pehle trip complete/cancel karo');
  v.status = status;
  if (status === 'Maintenance' && req.body.serviceDone) v.lastServiceDate = new Date();
  await v.save();
  res.json({ success: true, data: v });
}));

router.delete('/vehicles/:id', adminOnly, wrap(async (req, res) => {
  const v = await AmbulanceVehicle.findById(req.params.id);
  if (!v) return bad(res, 'Vehicle not found', 404);
  if (v.status === 'On Trip') return bad(res, 'Vehicle abhi trip par hai');
  if (await AmbulanceTrip.exists({ vehicleId: v._id })) {
    v.isActive = false;
    v.status = 'Inactive';
    await v.save();
    return res.json({ success: true, message: 'Vehicle ki trips maujood hain, isliye delete ki jagah inactive kar di' });
  }
  await v.deleteOne();
  res.json({ success: true, message: 'Vehicle deleted' });
}));

/* =========================== DRIVERS =========================== */

const DRIVER_FIELDS = ['name', 'phone', 'licenseNumber', 'licenseExpiry', 'userId', 'address', 'joiningDate'];

router.post('/drivers', adminOnly, wrap(async (req, res) => {
  const { name, phone, licenseNumber, licenseExpiry } = req.body;
  if (!name || !phone || !licenseNumber || !licenseExpiry) return bad(res, 'name, phone, licenseNumber aur licenseExpiry required hain');
  const data = await AmbulanceDriver.create(pick(req.body, DRIVER_FIELDS));
  res.status(201).json({ success: true, data });
}));

router.get('/drivers', wrap(async (req, res) => {
  const { status, q, active } = req.query;
  const filter = {};
  if (active !== 'all') filter.isActive = active === 'false' ? false : true;
  if (status) filter.status = status;
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ name: rx }, { phone: rx }, { licenseNumber: rx }];
  }
  const data = await AmbulanceDriver.find(filter).sort({ name: 1 }).lean();
  res.json({ success: true, data: data.map((d) => ({ ...d, issues: docIssues(null, d) })) });
}));

router.get('/drivers/available', wrap(async (req, res) => {
  const data = await AmbulanceDriver.find({ isActive: true, status: 'Available' }).sort({ name: 1 }).lean();
  res.json({ success: true, data: data.map((d) => ({ ...d, issues: docIssues(null, d) })) });
}));

router.get('/drivers/:id', wrap(async (req, res) => {
  const data = await AmbulanceDriver.findById(req.params.id).lean();
  if (!data) return bad(res, 'Driver not found', 404);
  res.json({ success: true, data: { ...data, issues: docIssues(null, data) } });
}));

router.put('/drivers/:id', adminOnly, wrap(async (req, res) => {
  const d = await AmbulanceDriver.findById(req.params.id);
  if (!d) return bad(res, 'Driver not found', 404);
  Object.entries(pick(req.body, DRIVER_FIELDS)).forEach(([k, val]) => d.set(k, val));
  if (req.body.isActive !== undefined) d.isActive = !!req.body.isActive;
  await d.save();
  res.json({ success: true, data: d });
}));

// PATCH /drivers/:id/status  { status:'Available'|'Off Duty'|'Inactive' }
router.patch('/drivers/:id/status', staffOnly, wrap(async (req, res) => {
  const { status } = req.body;
  if (!['Available', 'Off Duty', 'Inactive'].includes(status)) return bad(res, 'status: Available / Off Duty / Inactive');
  const d = await AmbulanceDriver.findById(req.params.id);
  if (!d) return bad(res, 'Driver not found', 404);
  if (d.status === 'On Trip') return bad(res, 'Driver abhi trip par hai');
  d.status = status;
  await d.save();
  res.json({ success: true, data: d });
}));

router.delete('/drivers/:id', adminOnly, wrap(async (req, res) => {
  const d = await AmbulanceDriver.findById(req.params.id);
  if (!d) return bad(res, 'Driver not found', 404);
  if (d.status === 'On Trip') return bad(res, 'Driver abhi trip par hai');
  if (await AmbulanceTrip.exists({ driverId: d._id })) {
    d.isActive = false;
    d.status = 'Inactive';
    await d.save();
    return res.json({ success: true, message: 'Driver ki trips maujood hain, isliye delete ki jagah inactive kar diya' });
  }
  await d.deleteOne();
  res.json({ success: true, message: 'Driver deleted' });
}));

/* =========================== TRIPS =========================== */

const TRIP_POPULATE = [
  { path: 'vehicleId', select: 'registrationNumber type' },
  { path: 'driverId', select: 'name phone' },
  { path: 'patientId', select: 'fullName patientId contactNumber' }
];

// POST /trips  (doctor / staff)
// { patientId? | patientName, patientPhone?, patientCondition?, tripType?, isEmergency?,
//   pickupLocation, dropLocation, scheduledAt?, ipdAdmissionId?, attendantName?, notes?,
//   dispatchNow?: true, vehicleId?, driverId?, force? }
router.post('/trips', wrap(async (req, res) => {
  const { pickupLocation, dropLocation, tripType, isEmergency, scheduledAt, ipdAdmissionId, attendantName, notes, patientCondition } = req.body;
  if (!pickupLocation || !dropLocation) return bad(res, 'pickupLocation aur dropLocation required hain');
  if (tripType && !['Emergency Pickup', 'Hospital Transfer', 'Discharge Drop', 'Inter-hospital', 'Other'].includes(tripType)) return bad(res, 'tripType galat hai');

  let patientId;
  let patientName = req.body.patientName;
  let patientPhone = req.body.patientPhone;
  if (req.body.patientId) {
    if (!isId(req.body.patientId)) return bad(res, 'patientId galat hai');
    const p = await M('Patient').findById(req.body.patientId).select('fullName contactNumber').lean();
    if (!p) return bad(res, 'Patient not found', 404);
    patientId = p._id;
    patientName = patientName || p.fullName;
    patientPhone = patientPhone || p.contactNumber;
  }
  if (!patientName) return bad(res, 'patientId ya patientName dena zaruri hai');

  const trip = await createWithNumber(AmbulanceTrip, 'tripNumber', `AT-${ym(new Date())}-`, {
    patientId, ipdAdmissionId: isId(ipdAdmissionId) ? ipdAdmissionId : undefined,
    patientName, patientPhone, patientCondition, tripType, isEmergency: !!isEmergency || tripType === 'Emergency Pickup',
    pickupLocation, dropLocation, scheduledAt: scheduledAt ? new Date(scheduledAt) : undefined,
    attendantName, notes, requestedBy: getUid(req),
    history: [{ status: 'Requested', note: 'Trip requested', by: getUid(req) }]
  });

  // emergency me seedha dispatch
  let dispatchError;
  if (req.body.dispatchNow) {
    try {
      await dispatchTrip(trip, { vehicleId: req.body.vehicleId, driverId: req.body.driverId, force: req.body.force }, req);
    } catch (e) {
      dispatchError = e.message;
    }
  }
  res.status(201).json({ success: true, data: trip, dispatchError });
}));

// GET /trips/active  (abhi chal rahi / pending trips, emergency pehle)
router.get('/trips/active', wrap(async (req, res) => {
  const data = await AmbulanceTrip.find({ status: { $in: ['Requested', 'Dispatched', 'Picked Up'] } })
    .select('-history').populate(TRIP_POPULATE).sort({ isEmergency: -1, requestedAt: 1 }).lean();
  res.json({ success: true, data });
}));

// GET /trips?status=&vehicleId=&driverId=&patientId=&from=&to=&q=&page=1
router.get('/trips', wrap(async (req, res) => {
  const { status, vehicleId, driverId, patientId, from, to, q } = req.query;
  const { page, limit, skip } = paging(req.query);
  const filter = {};
  if (status) filter.status = { $in: String(status).split(',') };
  if (vehicleId && isId(vehicleId)) filter.vehicleId = vehicleId;
  if (driverId && isId(driverId)) filter.driverId = driverId;
  if (patientId && isId(patientId)) filter.patientId = patientId;
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ tripNumber: rx }, { patientName: rx }, { patientPhone: rx }];
  }
  if (from || to) {
    filter.requestedAt = {};
    if (from) filter.requestedAt.$gte = startOfDay(from);
    if (to) filter.requestedAt.$lte = endOfDay(to);
  }

  const [data, total] = await Promise.all([
    AmbulanceTrip.find(filter).select('-history').populate(TRIP_POPULATE).sort({ requestedAt: -1 }).skip(skip).limit(limit).lean(),
    AmbulanceTrip.countDocuments(filter)
  ]);
  res.json({ success: true, data, total, page, limit });
}));

router.get('/trips/:id', wrap(async (req, res) => {
  const data = await AmbulanceTrip.findById(req.params.id)
    .populate(TRIP_POPULATE).populate('history.by', 'name').lean();
  if (!data) return bad(res, 'Trip not found', 404);
  res.json({ success: true, data });
}));

// PUT /trips/:id  (details edit; Completed / Cancelled me sirf notes)
router.put('/trips/:id', staffOnly, wrap(async (req, res) => {
  const trip = await AmbulanceTrip.findById(req.params.id);
  if (!trip) return bad(res, 'Trip not found', 404);

  if (['Completed', 'Cancelled'].includes(trip.status)) {
    if (req.body.notes !== undefined) trip.notes = req.body.notes;
  } else {
    const fields = pick(req.body, [
      'patientName', 'patientPhone', 'patientCondition', 'tripType', 'pickupLocation', 'dropLocation',
      'attendantName', 'notes', 'waitingCharge', 'extraCharge'
    ]);
    Object.entries(fields).forEach(([k, v]) => trip.set(k, v));
    if (req.body.isEmergency !== undefined) trip.isEmergency = !!req.body.isEmergency;
    if (req.body.scheduledAt !== undefined) trip.scheduledAt = req.body.scheduledAt ? new Date(req.body.scheduledAt) : undefined;
  }
  await trip.save();
  res.json({ success: true, data: trip });
}));

// POST /trips/:id/dispatch  { vehicleId, driverId, force? }
router.post('/trips/:id/dispatch', staffOnly, wrap(async (req, res) => {
  const trip = await AmbulanceTrip.findById(req.params.id);
  if (!trip) return bad(res, 'Trip not found', 404);
  await dispatchTrip(trip, { vehicleId: req.body.vehicleId, driverId: req.body.driverId, force: req.body.force }, req);
  res.json({ success: true, data: trip });
}));

// PATCH /trips/:id/pickup  (patient ambulance me chadh gaya)
router.patch('/trips/:id/pickup', staffOnly, wrap(async (req, res) => {
  const trip = await AmbulanceTrip.findById(req.params.id);
  if (!trip) return bad(res, 'Trip not found', 404);
  if (trip.status !== 'Dispatched') return bad(res, 'Pickup sirf Dispatched trip ka hota hai');
  trip.status = 'Picked Up';
  trip.pickedUpAt = new Date();
  pushHistory(trip, 'Picked Up', req.body.note, req);
  await trip.save();
  res.json({ success: true, data: trip });
}));

// POST /trips/:id/complete
// { odometerEnd | distanceKm, waitingCharge?, extraCharge?, paymentStatus?, paymentMode?, paidAmount?, notes? }
router.post('/trips/:id/complete', staffOnly, wrap(async (req, res) => {
  const trip = await AmbulanceTrip.findById(req.params.id);
  if (!trip) return bad(res, 'Trip not found', 404);
  if (!['Dispatched', 'Picked Up'].includes(trip.status)) return bad(res, 'Sirf Dispatched / Picked Up trip complete hoti hai');

  const { odometerEnd, distanceKm, waitingCharge, extraCharge, notes } = req.body;
  let distance;
  if (odometerEnd !== undefined && odometerEnd !== '') {
    if (Number(odometerEnd) < (trip.odometerStart || 0)) return bad(res, `odometerEnd (${odometerEnd}) start (${trip.odometerStart}) se kam nahi ho sakta`);
    distance = Number(odometerEnd) - (trip.odometerStart || 0);
    trip.odometerEnd = Number(odometerEnd);
  } else if (distanceKm !== undefined && distanceKm !== '') {
    distance = Number(distanceKm);
    trip.odometerEnd = (trip.odometerStart || 0) + distance;
  } else {
    return bad(res, 'odometerEnd ya distanceKm dena zaruri hai');
  }
  if (!(distance >= 0)) return bad(res, 'distance galat hai');

  trip.distanceKm = round2(distance);
  if (waitingCharge !== undefined) trip.waitingCharge = Number(waitingCharge) || 0;
  if (extraCharge !== undefined) trip.extraCharge = Number(extraCharge) || 0;
  trip.totalCharge = round2(trip.baseCharge + trip.distanceKm * trip.ratePerKm + trip.waitingCharge + trip.extraCharge);
  applyPayment(trip, req.body);

  trip.status = 'Completed';
  trip.completedAt = new Date();
  if (notes) trip.notes = notes;
  pushHistory(trip, 'Completed', `${trip.distanceKm} km, total Rs. ${trip.totalCharge}`, req);
  await trip.save();

  if (trip.vehicleId) await AmbulanceVehicle.findByIdAndUpdate(trip.vehicleId, { status: 'Available', currentOdometer: trip.odometerEnd });
  if (trip.driverId) await AmbulanceDriver.findByIdAndUpdate(trip.driverId, { status: 'Available' });

  res.json({ success: true, data: trip });
}));

// PATCH /trips/:id/cancel  { reason }
router.patch('/trips/:id/cancel', staffOnly, wrap(async (req, res) => {
  if (!req.body.reason) return bad(res, 'reason required hai');
  const trip = await AmbulanceTrip.findById(req.params.id);
  if (!trip) return bad(res, 'Trip not found', 404);
  if (['Completed', 'Cancelled'].includes(trip.status)) return bad(res, `${trip.status} trip cancel nahi hoti`);

  await freeResources(trip);
  trip.status = 'Cancelled';
  trip.cancelReason = req.body.reason;
  pushHistory(trip, 'Cancelled', req.body.reason, req);
  await trip.save();
  res.json({ success: true, data: trip });
}));

// PATCH /trips/:id/payment  { paymentStatus, paymentMode?, paidAmount? }
router.patch('/trips/:id/payment', staffOnly, wrap(async (req, res) => {
  const trip = await AmbulanceTrip.findById(req.params.id);
  if (!trip) return bad(res, 'Trip not found', 404);
  if (trip.status === 'Cancelled') return bad(res, 'Cancelled trip ka payment nahi hota');
  if (req.body.paymentStatus === undefined) return bad(res, 'paymentStatus required hai');
  applyPayment(trip, req.body);
  await trip.save();
  res.json({ success: true, data: trip });
}));

router.delete('/trips/:id', adminOnly, wrap(async (req, res) => {
  const trip = await AmbulanceTrip.findById(req.params.id);
  if (!trip) return bad(res, 'Trip not found', 404);
  if (!['Requested', 'Cancelled'].includes(trip.status)) return bad(res, 'Sirf Requested / Cancelled trip delete hoti hai');
  await trip.deleteOne();
  res.json({ success: true, message: 'Trip deleted' });
}));

/* =========================== ALERTS + SUMMARY =========================== */

// GET /alerts?days=30  => expire hone wale documents aur service due
router.get('/alerts', staffOnly, wrap(async (req, res) => {
  const days = Number(req.query.days) || 30;
  const limit = addDays(new Date(), days);
  const now = new Date();
  const alerts = [];

  const vehicles = await AmbulanceVehicle.find({ isActive: true }).lean();
  for (const v of vehicles) {
    [['Insurance', v.insuranceExpiry], ['Fitness', v.fitnessExpiry], ['PUC', v.pucExpiry]].forEach(([doc, date]) => {
      if (date && date <= limit) alerts.push({ type: 'Vehicle', ref: v.registrationNumber, doc, expiry: date, expired: date < now });
    });
    if (v.nextServiceDueKm && v.currentOdometer >= v.nextServiceDueKm - 500) {
      alerts.push({ type: 'Vehicle', ref: v.registrationNumber, doc: 'Service due', dueAtKm: v.nextServiceDueKm, currentKm: v.currentOdometer });
    }
  }

  const drivers = await AmbulanceDriver.find({ isActive: true, licenseExpiry: { $lte: limit } }).lean();
  drivers.forEach((d) => alerts.push({ type: 'Driver', ref: d.name, doc: 'License', expiry: d.licenseExpiry, expired: d.licenseExpiry < now }));

  res.json({ success: true, count: alerts.length, alerts });
}));

// GET /summary?from=&to=
router.get('/summary', staffOnly, wrap(async (req, res) => {
  const match = {};
  if (req.query.from || req.query.to) {
    match.requestedAt = {};
    if (req.query.from) match.requestedAt.$gte = startOfDay(req.query.from);
    if (req.query.to) match.requestedAt.$lte = endOfDay(req.query.to);
  }

  const [r] = await AmbulanceTrip.aggregate([
    { $match: match },
    {
      $facet: {
        byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        totals: [
          { $match: { status: 'Completed' } },
          { $group: { _id: null, trips: { $sum: 1 }, km: { $sum: '$distanceKm' }, revenue: { $sum: '$totalCharge' }, collected: { $sum: '$paidAmount' } } }
        ],
        byVehicle: [
          { $match: { status: 'Completed' } },
          { $group: { _id: '$vehicleId', trips: { $sum: 1 }, km: { $sum: '$distanceKm' }, revenue: { $sum: '$totalCharge' } } },
          { $lookup: { from: 'ambulancevehicles', localField: '_id', foreignField: '_id', as: 'v' } },
          { $project: { _id: 0, vehicleId: '$_id', registrationNumber: { $arrayElemAt: ['$v.registrationNumber', 0] }, trips: 1, km: 1, revenue: 1 } }
        ],
        byDriver: [
          { $match: { status: 'Completed' } },
          { $group: { _id: '$driverId', trips: { $sum: 1 }, km: { $sum: '$distanceKm' } } },
          { $lookup: { from: 'ambulancedrivers', localField: '_id', foreignField: '_id', as: 'd' } },
          { $project: { _id: 0, driverId: '$_id', name: { $arrayElemAt: ['$d.name', 0] }, trips: 1, km: 1 } }
        ]
      }
    }
  ]);

  res.json({
    success: true,
    byStatus: r.byStatus,
    totals: r.totals[0] || { trips: 0, km: 0, revenue: 0, collected: 0 },
    byVehicle: r.byVehicle,
    byDriver: r.byDriver
  });
}));

module.exports = router;