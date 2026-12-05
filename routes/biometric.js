const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { restrictToLoggedInUserOnly, restrictTo } = require('../middlewares/auth');
const Attendance = require('../models/Attendance');
const DutyRoster = require('../models/DutyRoster');
const Doctor = require('../models/Doctor');

const router = express.Router();

/* =========================== MODELS (isi file me) =========================== */

const BiometricDevice =
  mongoose.models.BiometricDevice ||
  mongoose.model(
    'BiometricDevice',
    new mongoose.Schema(
      {
        name: { type: String, required: true, trim: true },
        serialNumber: { type: String, required: true, unique: true, trim: true },
        location: String,
        apiKey: { type: String, required: true },
        isActive: { type: Boolean, default: true },
        lastSyncAt: Date
      },
      { timestamps: true }
    )
  );

// device ke andar ka user ID (PIN) <-> hamara User
const BiometricMapping =
  mongoose.models.BiometricMapping ||
  mongoose.model(
    'BiometricMapping',
    new mongoose.Schema(
      {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
        biometricId: { type: String, required: true, unique: true, trim: true }
      },
      { timestamps: true }
    )
  );

const logSchema = new mongoose.Schema(
  {
    deviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'BiometricDevice' },
    serialNumber: { type: String, required: true },
    biometricId: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    punchTime: { type: Date, required: true },
    status: { type: String, enum: ['Processed', 'Unmapped', 'Duplicate', 'Error'], default: 'Processed' },
    attendanceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Attendance' },
    note: String
  },
  { timestamps: true }
);
logSchema.index({ serialNumber: 1, biometricId: 1, punchTime: 1 }, { unique: true });
const BiometricLog = mongoose.models.BiometricLog || mongoose.model('BiometricLog', logSchema);

/* =========================== HELPERS =========================== */

const MIN_GAP_MS = 2 * 60 * 1000;          // 2 min ke andar dobara punch = duplicate
const MAX_OPEN_MS = 18 * 60 * 60 * 1000;   // 18 ghante se purana open check-in ignore

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const timeOn = (date, hhmm) => { const [h, m] = hhmm.split(':').map(Number); const x = new Date(date); x.setHours(h, m, 0, 0); return x; };
const shiftWindow = (date, shift) => {
  const start = timeOn(date, shift.startTime);
  const end = timeOn(date, shift.endTime);
  if (end <= start) end.setDate(end.getDate() + 1);
  return { start, end };
};
const setDoctorAvailability = async (userId, val) => {
  try { await Doctor.updateOne({ userId }, { isAvailable: val }); } catch (e) { /* ignore */ }
};

// har handler ke liye common try/catch
const h = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    const code = err.name === 'ValidationError' || err.code === 11000 ? 400 : 500;
    const message = err.code === 11000 ? 'Duplicate value: ye pehle se maujood hai' : err.message;
    res.status(code).json({ success: false, message });
  }
};

/* =========================== CORE: PUNCH PROCESS =========================== */
// Pehla punch = Check-in, agla punch = Check-out

const processPunch = async ({ device, biometricId, punchTime }) => {
  biometricId = String(biometricId).trim();
  punchTime = new Date(punchTime);
  if (isNaN(punchTime)) return { status: 'Error', note: 'Invalid punchTime' };

  const dup = await BiometricLog.findOne({ serialNumber: device.serialNumber, biometricId, punchTime });
  if (dup) return { status: 'Duplicate', note: 'Ye punch pehle aa chuka hai' };

  const log = new BiometricLog({ deviceId: device._id, serialNumber: device.serialNumber, biometricId, punchTime });

  const mapping = await BiometricMapping.findOne({ biometricId });
  if (!mapping) {
    log.status = 'Unmapped';
    log.note = 'Is biometricId ka koi user mapped nahi hai';
    await log.save();
    return { status: 'Unmapped' };
  }

  const uid = mapping.userId;
  log.userId = uid;

  const open = await Attendance.findOne({ userId: uid, checkIn: { $lte: punchTime }, checkOut: null }).sort({ checkIn: -1 });

  // ---------- CHECK-OUT ----------
  if (open && punchTime - open.checkIn < MAX_OPEN_MS) {
    const lastPunch = open.punches?.length ? open.punches[open.punches.length - 1] : open.checkIn;
    if (punchTime - lastPunch < MIN_GAP_MS) {
      log.status = 'Duplicate';
      log.note = '2 minute ke andar dobara punch';
      log.attendanceId = open._id;
      await log.save();
      return { status: 'Duplicate' };
    }

    open.checkOut = punchTime;
    open.workedMinutes = Math.floor((punchTime - open.checkIn) / 60000);
    open.punches.push(punchTime);

    if (open.shiftId) {
      await open.populate('shiftId');
      const { start, end } = shiftWindow(open.date, open.shiftId);
      const shiftMinutes = Math.floor((end - start) / 60000);
      if (open.workedMinutes < shiftMinutes / 2) open.status = 'Half Day';
      open.shiftId = open.shiftId._id;
    }
    await open.save();

    if (open.rosterId) await DutyRoster.findByIdAndUpdate(open.rosterId, { status: 'Completed' });
    await setDoctorAvailability(uid, false);

    log.attendanceId = open._id;
    await log.save();
    return { status: 'Processed', action: 'CHECK_OUT', userId: uid, attendanceId: open._id };
  }

  // ---------- CHECK-IN ----------
  const day = startOfDay(punchTime);
  const rosters = await DutyRoster.find({ userId: uid, date: day, status: { $ne: 'Cancelled' } }).populate('shiftId');

  let roster = null;
  let minDiff = Infinity;
  for (const r of rosters) {
    if (!r.shiftId) continue;
    const used = await Attendance.exists({ userId: uid, rosterId: r._id });
    if (used) continue;
    const { start } = shiftWindow(day, r.shiftId);
    const diff = Math.abs(punchTime - start);
    if (diff < minDiff) { minDiff = diff; roster = r; }
  }

  let status = 'Present';
  let lateByMinutes = 0;
  if (roster) {
    const { start } = shiftWindow(day, roster.shiftId);
    const lateMin = Math.floor((punchTime - start) / 60000) - (roster.shiftId.graceMinutes || 0);
    if (lateMin > 0) { status = 'Late'; lateByMinutes = lateMin; }
  }

  const att = await Attendance.create({
    userId: uid,
    date: day,
    rosterId: roster?._id,
    shiftId: roster?.shiftId?._id,
    checkIn: punchTime,
    punches: [punchTime],
    status,
    lateByMinutes,
    source: 'Biometric',
    biometricDeviceId: device._id,
    remarks: roster ? undefined : 'Roster ke bina biometric check-in'
  });

  await setDoctorAvailability(uid, true);

  log.attendanceId = att._id;
  await log.save();
  return { status: 'Processed', action: 'CHECK_IN', userId: uid, attendanceId: att._id };
};

/* =========================== 1) DEVICE ROUTES (bina login) =========================== */
// Headers: x-device-serial + x-api-key

const deviceAuth = async (req, res, next) => {
  try {
    const serial = req.headers['x-device-serial'] || req.body?.serialNumber;
    const key = req.headers['x-api-key'] || req.body?.apiKey;
    const device = await BiometricDevice.findOne({ serialNumber: serial, apiKey: key, isActive: true });
    if (!device) return res.status(401).json({ success: false, message: 'Invalid device ya apiKey' });
    req.device = device;
    next();
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Body: { biometricId, punchTime }
router.post('/api/device/punch', deviceAuth, h(async (req, res) => {
  const { biometricId, punchTime } = req.body;
  if (!biometricId) return res.status(400).json({ success: false, message: 'biometricId required' });
  const result = await processPunch({ device: req.device, biometricId, punchTime: punchTime || new Date() });
  await BiometricDevice.findByIdAndUpdate(req.device._id, { lastSyncAt: new Date() });
  res.json({ success: true, ...result });
}));

// Body: { logs: [{ biometricId, punchTime }, ...] }
router.post('/api/device/bulk', deviceAuth, h(async (req, res) => {
  const logs = (req.body.logs || []).slice().sort((a, b) => new Date(a.punchTime) - new Date(b.punchTime));
  const summary = { Processed: 0, Duplicate: 0, Unmapped: 0, Error: 0 };
  for (const l of logs) {
    const r = await processPunch({ device: req.device, biometricId: l.biometricId, punchTime: l.punchTime });
    summary[r.status] = (summary[r.status] || 0) + 1;
  }
  await BiometricDevice.findByIdAndUpdate(req.device._id, { lastSyncAt: new Date() });
  res.json({ success: true, total: logs.length, summary });
}));

/* =========================== 2) ZKTeco / eSSL ADMS PUSH =========================== */
// Device me Cloud Server / ADMS me server ka IP aur port 9002 daalo

router.use('/iclock', express.text({ type: '*/*' }));

router.get('/iclock/cdata', h(async (req, res) => {
  const device = await BiometricDevice.findOne({ serialNumber: req.query.SN, isActive: true });
  if (!device) return res.status(404).send('Device not registered');
  res.type('text/plain').send(
    `GET OPTION FROM: ${req.query.SN}\nStamp=9999\nOpStamp=9999\nErrorDelay=60\nDelay=30\nTransTimes=00:00;14:05\nTransInterval=1\nTransFlag=TransData AttLog\nRealtime=1\nEncrypt=0`
  );
}));

router.post('/iclock/cdata', h(async (req, res) => {
  const device = await BiometricDevice.findOne({ serialNumber: req.query.SN, isActive: true });
  if (!device) return res.status(404).send('Device not registered');

  if (req.query.table === 'ATTLOG' && typeof req.body === 'string') {
    const parsed = req.body
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const p = line.split('\t'); // PIN, "YYYY-MM-DD HH:mm:ss", status, verify...
        return { biometricId: p[0], punchTime: new Date((p[1] || '').replace(' ', 'T')) };
      })
      .filter((x) => x.biometricId && !isNaN(x.punchTime))
      .sort((a, b) => a.punchTime - b.punchTime);

    for (const l of parsed) await processPunch({ device, biometricId: l.biometricId, punchTime: l.punchTime });
    await BiometricDevice.findByIdAndUpdate(device._id, { lastSyncAt: new Date() });
  }
  res.type('text/plain').send('OK');
}));

router.get('/iclock/getrequest', (req, res) => res.type('text/plain').send('OK'));

/* =========================== 3) ADMIN ROUTES (login + ADMIN role) =========================== */

router.use('/api/biometric', restrictToLoggedInUserOnly, restrictTo(['ADMIN']));

// ---- Devices ----
router.post('/api/biometric/devices', h(async (req, res) => {
  const { name, serialNumber, location } = req.body;
  const data = await BiometricDevice.create({ name, serialNumber, location, apiKey: crypto.randomBytes(16).toString('hex') });
  res.status(201).json({ success: true, data });
}));

router.get('/api/biometric/devices', h(async (req, res) => {
  res.json({ success: true, data: await BiometricDevice.find().sort({ createdAt: -1 }) });
}));

// body: { name, location, isActive, regenerateKey: true }
router.put('/api/biometric/devices/:id', h(async (req, res) => {
  const { name, location, isActive } = req.body;
  const update = { name, location, isActive };
  if (req.body.regenerateKey) update.apiKey = crypto.randomBytes(16).toString('hex');
  const data = await BiometricDevice.findByIdAndUpdate(req.params.id, update, { new: true, omitUndefined: true });
  if (!data) return res.status(404).json({ success: false, message: 'Device not found' });
  res.json({ success: true, data });
}));

router.delete('/api/biometric/devices/:id', h(async (req, res) => {
  const data = await BiometricDevice.findByIdAndDelete(req.params.id);
  if (!data) return res.status(404).json({ success: false, message: 'Device not found' });
  res.json({ success: true, message: 'Device deleted' });
}));

// ---- Mapping (User <-> biometricId) ----
router.post('/api/biometric/mappings', h(async (req, res) => {
  const data = await BiometricMapping.create({ userId: req.body.userId, biometricId: String(req.body.biometricId).trim() });
  res.status(201).json({ success: true, data });
}));

router.get('/api/biometric/mappings', h(async (req, res) => {
  const data = await BiometricMapping.find().populate('userId', 'name email role').sort({ createdAt: -1 });
  res.json({ success: true, data });
}));

router.put('/api/biometric/mappings/:id', h(async (req, res) => {
  const data = await BiometricMapping.findByIdAndUpdate(
    req.params.id,
    { biometricId: String(req.body.biometricId).trim() },
    { new: true, runValidators: true }
  );
  if (!data) return res.status(404).json({ success: false, message: 'Mapping not found' });
  res.json({ success: true, data });
}));

router.delete('/api/biometric/mappings/:id', h(async (req, res) => {
  const data = await BiometricMapping.findByIdAndDelete(req.params.id);
  if (!data) return res.status(404).json({ success: false, message: 'Mapping not found' });
  res.json({ success: true, message: 'Mapping deleted' });
}));

// ---- Logs ----
// Query: from, to, status, userId
router.get('/api/biometric/logs', h(async (req, res) => {
  const { from, to, status, userId } = req.query;
  const filter = {};
  if (from || to) {
    filter.punchTime = {};
    if (from) filter.punchTime.$gte = startOfDay(from);
    if (to) filter.punchTime.$lte = endOfDay(to);
  }
  if (status) filter.status = status;
  if (userId) filter.userId = userId;

  const data = await BiometricLog.find(filter)
    .populate('userId', 'name role')
    .populate('deviceId', 'name serialNumber')
    .sort({ punchTime: -1 })
    .limit(1000);
  res.json({ success: true, data });
}));

// Mapping banane ke baad "Unmapped" logs dobara process karo
router.post('/api/biometric/logs/reprocess', h(async (req, res) => {
  const logs = await BiometricLog.find({ status: 'Unmapped' }).sort({ punchTime: 1 });
  let done = 0;
  for (const l of logs) {
    const mapped = await BiometricMapping.exists({ biometricId: l.biometricId });
    if (!mapped) continue;
    const device = await BiometricDevice.findById(l.deviceId);
    if (!device) continue;
    await BiometricLog.findByIdAndDelete(l._id);
    const r = await processPunch({ device, biometricId: l.biometricId, punchTime: l.punchTime });
    if (r.status === 'Processed') done++;
  }
  res.json({ success: true, message: `${done} logs reprocess hue`, totalUnmapped: logs.length });
}));

module.exports = router;