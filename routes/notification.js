const express = require('express');
const mongoose = require('mongoose');
const { restrictTo } = require('../middlewares/auth');

const router = express.Router();

/* =========================== MODELS (isi file me) =========================== */

const slot = {
  status: { type: String, enum: ['NotRequested', 'Sent', 'Failed', 'Skipped'], default: 'NotRequested' },
  error: String,
  sentAt: Date
};

const NotificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },       // in-app ke liye
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient' },
    phone: String,                                                        // SMS / WhatsApp ke liye (+91XXXXXXXXXX)
    type: { type: String, enum: ['Appointment', 'Report', 'Inventory', 'Roster', 'General'], default: 'General' },
    title: { type: String, required: true },
    message: { type: String, required: true },
    refModel: String,
    refId: mongoose.Schema.Types.ObjectId,
    dedupeKey: { type: String, unique: true, sparse: true },              // same notification 2 baar nahi jayegi
    channels: {
      inApp: { type: Boolean, default: true },
      sms: { type: Boolean, default: false },
      whatsapp: { type: Boolean, default: false }
    },
    delivery: { sms: slot, whatsapp: slot },
    isRead: { type: Boolean, default: false },
    readAt: Date
  },
  { timestamps: true }
);
NotificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 }); // 90 din baad auto delete

const Notification = mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);

// chhota helper model: ek event ko sirf ek baar process karne ke liye
const Claim =
  mongoose.models.NotifyClaim ||
  mongoose.model(
    'NotifyClaim',
    new mongoose.Schema({
      key: { type: String, required: true, unique: true },
      createdAt: { type: Date, default: Date.now, expires: 7 * 24 * 3600 }
    })
  );
const claim = async (key) => {
  try { await Claim.create({ key }); return true; } catch (e) { if (e.code === 11000) return false; throw e; }
};

/* =========================== HELPERS =========================== */

// Purane models ko naam se lete hain (file path guess nahi karni padti)
const M = (name) => mongoose.models[name];

const uidOf = (req) => req.user?._id || req.user?.id || req.user?.userId;
const hospital = () => process.env.HOSPITAL_NAME || 'Hospital';
const lookbackMs = () => (Number(process.env.NOTIFY_LOOKBACK_HOURS) || 24) * 3600000;
const patientCh = () => (process.env.NOTIFY_PATIENT_CHANNELS || 'sms').toLowerCase().split(',').map((s) => s.trim());

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

// "10:30", "10:30 AM", "10:30-11:00" sab chalega
const parseSlot = (s) => {
  const m = /(\d{1,2})[:.](\d{2})\s*(AM|PM)?/i.exec(s || '');
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = m[3] && m[3].toUpperCase();
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  return { h, min };
};

// 10 digit => +91 laga deta hai
const normalizePhone = (p) => {
  if (!p) return null;
  let d = String(p).replace(/\D/g, '');
  if (d.length === 10) d = '91' + d;
  else if (d.length === 11 && d.startsWith('0')) d = '91' + d.slice(1);
  if (d.length < 11 || d.length > 15) return null;
  return '+' + d;
};

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

/* =========================== SMS / WHATSAPP SENDERS =========================== */
// .env me provider set nahi hai to "Skipped" hoga (console me dry-run dikhega), in-app phir bhi chalega

const twilioSend = async (to, from, body) => {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ From: from, To: to, Body: body })
  });
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${(await r.text()).slice(0, 200)}`);
};

const sendSMS = async (phone, text) => {
  const p = (process.env.NOTIFY_SMS_PROVIDER || 'none').toLowerCase();
  if (p === 'twilio') return twilioSend(phone, process.env.TWILIO_SMS_FROM, text);
  if (p === 'fast2sms') {
    const r = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: { authorization: process.env.FAST2SMS_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ route: process.env.FAST2SMS_ROUTE || 'q', message: text, numbers: phone.replace(/^\+91/, ''), flash: 0 })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.return === false) throw new Error(`Fast2SMS: ${JSON.stringify(j).slice(0, 200)}`);
    return;
  }
  console.log(`[notify] SMS dry-run -> ${phone}: ${text}`);
  return 'skipped';
};

const sendWhatsApp = async (phone, text) => {
  const p = (process.env.NOTIFY_WHATSAPP_PROVIDER || 'none').toLowerCase();
  if (p === 'twilio') return twilioSend(`whatsapp:${phone}`, `whatsapp:${process.env.TWILIO_WHATSAPP_FROM}`, text);
  if (p === 'meta') {
    const r = await fetch(`https://graph.facebook.com/v20.0/${process.env.WA_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.WA_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: phone.replace('+', ''), type: 'text', text: { body: text } })
    });
    if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return;
  }
  console.log(`[notify] WhatsApp dry-run -> ${phone}: ${text}`);
  return 'skipped';
};

const SENDERS = { sms: sendSMS, whatsapp: sendWhatsApp };

const setSlot = (n, ch, status, error) => {
  n.set(`delivery.${ch}.status`, status);
  n.set(`delivery.${ch}.error`, error);
  n.set(`delivery.${ch}.sentAt`, new Date());
};

const deliver = async (n, want) => {
  const text = `${hospital()}: ${n.message}`;
  for (const ch of ['sms', 'whatsapp']) {
    if (!want[ch]) continue;
    if (!n.phone) { setSlot(n, ch, 'Skipped', 'Phone number nahi hai ya invalid hai'); continue; }
    try {
      const r = await SENDERS[ch](n.phone, text);
      if (r === 'skipped') setSlot(n, ch, 'Skipped', 'Provider configure nahi hai (.env)');
      else setSlot(n, ch, 'Sent', undefined);
    } catch (e) {
      setSlot(n, ch, 'Failed', String(e.message).slice(0, 300));
    }
  }
};

/* =========================== CORE: notify() =========================== */
// Kahin se bhi use kar sakte ho: require('../routes/notification').notify({...})

const notify = async (o) => {
  const channels = { inApp: o.channels?.inApp !== false, sms: !!o.channels?.sms, whatsapp: !!o.channels?.whatsapp };
  const phone = normalizePhone(o.phone);
  if (!o.userId && !phone) return null;
  if (!o.userId) channels.inApp = false;

  let n;
  try {
    n = await Notification.create({
      userId: o.userId, patientId: o.patientId, phone,
      type: o.type || 'General', title: o.title, message: o.message,
      refModel: o.refModel, refId: o.refId, dedupeKey: o.dedupeKey, channels
    });
  } catch (e) {
    if (e.code === 11000) return null; // pehle hi ja chuki hai
    throw e;
  }

  await deliver(n, channels);
  await n.save();

  // optional realtime (neeche "Socket" wala note dekho)
  if (global.io && n.userId && channels.inApp) {
    global.io.to(String(n.userId)).emit('notification', {
      _id: n._id, title: n.title, message: n.message, type: n.type, createdAt: n.createdAt
    });
  }
  return n;
};

const getPatient = (id) => (M('Patient') ? M('Patient').findById(id).select('fullName contactNumber userId').lean() : null);

const notifyPatient = (patient, o) =>
  notify({
    ...o,
    userId: patient.userId,
    patientId: patient._id,
    phone: patient.contactNumber,
    channels: { inApp: true, sms: patientCh().includes('sms'), whatsapp: patientCh().includes('whatsapp') }
  });

const notifyUser = (userId, o) => (userId ? notify({ ...o, userId, channels: { inApp: true } }) : null);

const doctorUserId = async (doctorId) => {
  if (!doctorId || !M('Doctor')) return null;
  const d = await M('Doctor').findById(doctorId).select('userId').lean();
  return d?.userId || null;
};

/* =========================== BACKGROUND JOBS =========================== */

const STATUS_TEXT = {
  Pending: ['Appointment booked', (n, d, w, t) => `Hi ${n}, your appointment with ${d} on ${w} is booked.${t} It will be confirmed shortly.`],
  Confirmed: ['Appointment confirmed', (n, d, w, t) => `Hi ${n}, your appointment with ${d} on ${w} is confirmed.${t}`],
  Rejected: ['Appointment rejected', (n, d, w) => `Hi ${n}, your appointment request with ${d} on ${w} could not be accepted. Please book another slot.`],
  Cancelled: ['Appointment cancelled', (n, d, w) => `Hi ${n}, your appointment with ${d} on ${w} has been cancelled.`]
};

const appointmentJob = async () => {
  const Appointment = M('Appointment');
  if (!Appointment || !M('Patient')) return;
  const now = new Date();
  const since = new Date(now - lookbackMs());
  const pop = { path: 'doctorId', select: 'userId', populate: { path: 'userId', select: 'name' } };

  // 1) Booking / status change
  const recent = await Appointment.find({ updatedAt: { $gte: since } }).populate(pop).lean();
  for (const a of recent) {
    const cfg = STATUS_TEXT[a.status];
    if (!cfg) continue; // Arrived / Completed pe notification nahi
    const patient = await getPatient(a.patientId);
    if (!patient) continue;

    const doc = a.doctorId?.userId?.name ? `Dr. ${a.doctorId.userId.name}` : 'the doctor';
    const when = `${fmtDate(a.appointmentDate)} ${a.slotTime || ''}`.trim();
    const token = a.tokenNumber ? ` Token no: ${a.tokenNumber}.` : '';

    await notifyPatient(patient, {
      dedupeKey: `appt:${a._id}:p-${a.status}`, type: 'Appointment', title: cfg[0],
      message: cfg[1](patient.fullName, doc, when, token), refModel: 'Appointment', refId: a._id
    });

    const docUid = a.doctorId?.userId?._id;
    if (docUid && ['Pending', 'Confirmed'].includes(a.status)) {
      await notifyUser(docUid, {
        dedupeKey: `appt:${a._id}:d-new`, type: 'Appointment', title: 'New appointment',
        message: `New appointment: ${patient.fullName} on ${when}.${token}`, refModel: 'Appointment', refId: a._id
      });
    }
    if (docUid && a.status === 'Cancelled') {
      await notifyUser(docUid, {
        dedupeKey: `appt:${a._id}:d-cancel`, type: 'Appointment', title: 'Appointment cancelled',
        message: `Appointment of ${patient.fullName} on ${when} has been cancelled.`, refModel: 'Appointment', refId: a._id
      });
    }
  }

  // 2) Reminders (24 ghante aur 1 ghante pehle)
  const today = startOfDay(now);
  const horizon = new Date(today);
  horizon.setDate(horizon.getDate() + 2);
  const upcoming = await Appointment.find({
    status: { $in: ['Pending', 'Confirmed'] },
    appointmentDate: { $gte: today, $lt: horizon }
  }).populate(pop).lean();

  for (const a of upcoming) {
    const t = parseSlot(a.slotTime);
    if (!t) continue;
    const at = startOfDay(a.appointmentDate);
    at.setHours(t.h, t.min, 0, 0);
    const hrs = (at - now) / 3600000;

    let tag = null;
    if (hrs > 0 && hrs <= 1) tag = 'r1';
    else if (hrs > 2 && hrs <= 24) tag = 'r24';
    if (!tag) continue;

    const patient = await getPatient(a.patientId);
    if (!patient) continue;
    const doc = a.doctorId?.userId?.name ? `Dr. ${a.doctorId.userId.name}` : 'the doctor';
    const when = `${fmtDate(a.appointmentDate)} ${a.slotTime || ''}`.trim();

    await notifyPatient(patient, {
      dedupeKey: `appt:${a._id}:${tag}`, type: 'Appointment', title: 'Appointment reminder',
      message: tag === 'r1'
        ? `Reminder: your appointment with ${doc} is in about 1 hour (${when}). Please reach on time.`
        : `Reminder: you have an appointment with ${doc} on ${when}.`,
      refModel: 'Appointment', refId: a._id
    });
  }
};

const reportJob = async () => {
  const since = new Date(Date.now() - lookbackMs());

  // ---- Lab ----
  if (M('LabTest')) {
    const rows = await M('LabTest').find({ status: 'Completed', updatedAt: { $gte: since } }).lean();
    for (const r of rows) {
      const p = await getPatient(r.patientId);
      if (!p) continue;
      await notifyPatient(p, {
        dedupeKey: `lab:${r._id}:ready`, type: 'Report', title: 'Lab report ready',
        message: `Hi ${p.fullName}, your lab report (${r.testType}) is ready. Please collect it from the hospital.`,
        refModel: 'LabTest', refId: r._id
      });
    }
  }

  // ---- Radiology: Completed = doctor ko, Reviewed = patient ko ----
  if (M('RadiologyOrder')) {
    const rows = await M('RadiologyOrder').find({ status: { $in: ['Completed', 'Reviewed'] }, updatedAt: { $gte: since } }).lean();
    for (const r of rows) {
      const p = await getPatient(r.patientId);
      if (!p) continue;
      await notifyUser(await doctorUserId(r.doctorId), {
        dedupeKey: `rad:${r._id}:d-ready`, type: 'Report', title: 'Radiology report ready for review',
        message: `${r.testType} report of ${p.fullName} is ready for your review.`, refModel: 'RadiologyOrder', refId: r._id
      });
      if (r.status === 'Reviewed') {
        await notifyPatient(p, {
          dedupeKey: `rad:${r._id}:p-ready`, type: 'Report', title: 'Radiology report ready',
          message: `Hi ${p.fullName}, your ${r.testType} report is ready. Please collect it from the hospital.`,
          refModel: 'RadiologyOrder', refId: r._id
        });
      }
    }
  }

  // ---- Sonography ----
  if (M('Sonography')) {
    const rows = await M('Sonography').find({ status: 'Completed', updatedAt: { $gte: since } }).lean();
    for (const r of rows) {
      const p = await getPatient(r.patientId);
      if (!p) continue;
      await notifyPatient(p, {
        dedupeKey: `sono:${r._id}:p-ready`, type: 'Report', title: 'Sonography report ready',
        message: `Hi ${p.fullName}, your sonography report (${r.scanType}) is ready. Please collect it from the hospital.`,
        refModel: 'Sonography', refId: r._id
      });
      await notifyUser(await doctorUserId(r.doctorId), {
        dedupeKey: `sono:${r._id}:d-ready`, type: 'Report', title: 'Sonography report ready',
        message: `Sonography report (${r.scanType}) of ${p.fullName} is ready.`, refModel: 'Sonography', refId: r._id
      });
    }
  }
};

const inventoryJob = async () => {
  const Item = M('InventoryItem');
  const User = M('User');
  if (!Item || !User) return;

  const items = await Item.find({ $expr: { $lte: ['$currentStock', '$minStockLevel'] } })
    .select('itemName currentStock minStockLevel unitOfMeasurement').limit(200).lean();
  if (!items.length) return;

  const ids = new Set((await User.find({ role: 'ADMIN', isActive: true }).select('_id').lean()).map((u) => String(u._id)));
  if (M('Staff')) {
    (await M('Staff').find({ designation: 'Inventory Manager', isActive: true }).select('userId').lean())
      .forEach((s) => ids.add(String(s.userId)));
  }

  const day = startOfDay(new Date()).toISOString().slice(0, 10);
  for (const it of items) {
    for (const uid of ids) {
      await notifyUser(uid, {
        dedupeKey: `stock:${it._id}:${day}:${uid}`, type: 'Inventory', title: 'Low stock alert',
        message: `${it.itemName}: only ${it.currentStock} ${it.unitOfMeasurement || ''} left (minimum ${it.minStockLevel}).`,
        refModel: 'InventoryItem', refId: it._id
      });
    }
  }
};

const rosterJob = async () => {
  const Roster = M('DutyRoster');
  if (!Roster) return;
  const since = new Date(Date.now() - lookbackMs());
  const rows = await Roster.find({ createdAt: { $gte: since }, status: 'Scheduled' })
    .populate('shiftId', 'name startTime endTime').sort({ date: 1 }).lean();

  const byUser = {};
  for (const r of rows) {
    if (!(await claim(`roster:${r._id}`))) continue; // pehle notify ho chuka
    (byUser[r.userId] = byUser[r.userId] || []).push(r);
  }

  for (const [uid, list] of Object.entries(byUser)) {
    const first = list[0];
    const last = list[list.length - 1];
    const message = list.length === 1
      ? `Duty assigned: ${fmtDate(first.date)}, ${first.shiftId?.name || 'shift'} (${first.shiftId?.startTime}-${first.shiftId?.endTime}).`
      : `${list.length} duties assigned from ${fmtDate(first.date)} to ${fmtDate(last.date)}. Please check your roster.`;
    await notifyUser(uid, { type: 'Roster', title: 'Duty roster updated', message, refModel: 'DutyRoster', refId: first._id });
  }
};

const safe = (name, fn) => async () => {
  try { await fn(); } catch (e) { console.error(`[notify:${name}]`, e.message); }
};

const startJobs = () => {
  if (process.env.NOTIFY_JOBS === 'off' || global.__notifyJobsStarted) return;
  global.__notifyJobsStarted = true;

  let tick = 0;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      tick++;
      await safe('appointments', appointmentJob)();
      await safe('reports', reportJob)();
      await safe('roster', rosterJob)();
      if (tick % 30 === 1) await safe('inventory', inventoryJob)(); // ~30 min me ek baar
    } finally {
      running = false;
    }
  };

  setTimeout(run, 20000);       // server start ke 20 sec baad pehli baar
  setInterval(run, 60000);      // phir har 1 minute
  console.log('[notify] background jobs started');
};

if (mongoose.connection.readyState === 1) startJobs();
else mongoose.connection.once('open', startJobs);

/* =========================== ROUTES: USER (sab logged-in) =========================== */

const adminOnly = restrictTo(['ADMIN']);

// GET /api/notifications?unread=true&type=Report&page=1&limit=20
router.get('/', wrap(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Number(req.query.limit) || 20);
  const uid = uidOf(req);

  const filter = { userId: uid, 'channels.inApp': { $ne: false } };
  if (req.query.unread === 'true') filter.isRead = false;
  if (req.query.type) filter.type = req.query.type;

  const [data, total, unread] = await Promise.all([
    Notification.find(filter).select('-delivery -channels').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: uid, 'channels.inApp': { $ne: false }, isRead: false })
  ]);
  res.json({ success: true, data, total, unread, page, limit });
}));

// GET /api/notifications/unread-count  (bell icon ke liye)
router.get('/unread-count', wrap(async (req, res) => {
  const unread = await Notification.countDocuments({ userId: uidOf(req), 'channels.inApp': { $ne: false }, isRead: false });
  res.json({ success: true, unread });
}));

// PATCH /api/notifications/read-all
router.patch('/read-all', wrap(async (req, res) => {
  const r = await Notification.updateMany({ userId: uidOf(req), isRead: false }, { isRead: true, readAt: new Date() });
  res.json({ success: true, updated: r.modifiedCount });
}));

// PATCH /api/notifications/:id/read
router.patch('/:id/read', wrap(async (req, res) => {
  const data = await Notification.findOneAndUpdate(
    { _id: req.params.id, userId: uidOf(req) }, { isRead: true, readAt: new Date() }, { new: true }
  ).select('-delivery -channels');
  if (!data) return res.status(404).json({ success: false, message: 'Notification not found' });
  res.json({ success: true, data });
}));

// DELETE /api/notifications/:id
router.delete('/:id', wrap(async (req, res) => {
  const r = await Notification.deleteOne({ _id: req.params.id, userId: uidOf(req) });
  if (!r.deletedCount) return res.status(404).json({ success: false, message: 'Notification not found' });
  res.json({ success: true, message: 'Deleted' });
}));

/* =========================== ROUTES: ADMIN =========================== */

// POST /api/notifications/admin/send
// { title, message, type?, channels:{inApp,sms,whatsapp},
//   target:{ role:'DOCTOR' | userIds:[..] | patientId | phone } }
router.post('/admin/send', adminOnly, wrap(async (req, res) => {
  const { title, message, type, target = {}, channels = {} } = req.body;
  if (!title || !message) return res.status(400).json({ success: false, message: 'title aur message required hain' });

  const ch = { inApp: channels.inApp !== false, sms: !!channels.sms, whatsapp: !!channels.whatsapp };
  const safeType = ['Appointment', 'Report', 'Inventory', 'Roster', 'General'].includes(type) ? type : 'General';
  const recipients = [];

  if (target.phone) recipients.push({ phone: target.phone });

  if (target.patientId) {
    const p = await getPatient(target.patientId);
    if (p) recipients.push({ userId: p.userId, patientId: p._id, phone: p.contactNumber });
  }

  let userIds = [...(target.userIds || [])];
  if (target.role && M('User')) {
    const users = await M('User').find({ role: target.role, isActive: true }).select('_id').lean();
    userIds = userIds.concat(users.map((u) => u._id));
  }
  if (userIds.length) {
    const phoneMap = {};
    if (ch.sms || ch.whatsapp) {
      for (const name of ['Patient', 'Staff']) {
        if (!M(name)) continue;
        const rows = await M(name).find({ userId: { $in: userIds } }).select('userId contactNumber').lean();
        rows.forEach((x) => { if (x.contactNumber) phoneMap[String(x.userId)] = x.contactNumber; });
      }
    }
    userIds.forEach((id) => recipients.push({ userId: id, phone: phoneMap[String(id)] }));
  }

  if (!recipients.length) return res.status(400).json({ success: false, message: 'Koi recipient nahi mila' });
  if (recipients.length > 1000) return res.status(400).json({ success: false, message: 'Ek baar me max 1000 recipients' });

  let created = 0;
  for (const r of recipients) {
    const n = await notify({ ...r, title, message, type: safeType, channels: ch });
    if (n) created++;
  }
  res.json({ success: true, recipients: recipients.length, created });
}));

// GET /api/notifications/admin/logs?type=Report&failed=true&from=2026-11-01&to=2026-11-30&page=1
router.get('/admin/logs', adminOnly, wrap(async (req, res) => {
  const { type, failed, from, to } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Number(req.query.limit) || 50);

  const filter = {};
  if (type) filter.type = type;
  if (failed === 'true') filter.$or = [{ 'delivery.sms.status': 'Failed' }, { 'delivery.whatsapp.status': 'Failed' }];
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = startOfDay(from);
    if (to) filter.createdAt.$lte = endOfDay(to);
  }

  const [data, total] = await Promise.all([
    Notification.find(filter).populate('userId', 'name role').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(filter)
  ]);
  res.json({ success: true, data, total, page, limit });
}));

// POST /api/notifications/admin/retry/:id  (jo SMS/WhatsApp fail hue unhe dobara bhejo)
router.post('/admin/retry/:id', adminOnly, wrap(async (req, res) => {
  const n = await Notification.findById(req.params.id);
  if (!n) return res.status(404).json({ success: false, message: 'Notification not found' });
  await deliver(n, {
    sms: n.get('delivery.sms.status') === 'Failed',
    whatsapp: n.get('delivery.whatsapp.status') === 'Failed'
  });
  await n.save();
  res.json({ success: true, delivery: n.delivery });
}));

router.notify = notify; // doosre controllers se use karne ke liye
module.exports = router;