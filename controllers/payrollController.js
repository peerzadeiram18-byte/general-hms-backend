const mongoose = require('mongoose');
const SalaryStructure = require('../models/SalaryStructure');
const Payroll = require('../models/Payroll');

/* ------------------------- HELPERS ------------------------- */

// Purane models naam se lete hain (tumhari file ke naam guess nahi karne padte)
const M = (name) => mongoose.models[name];

// ⚠️ agar tumhare auth middleware me user id alag key me hai to yaha badlo
const getUid = (req) => req.user?._id || req.user?.id || req.user?.userId;

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const validMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || '');
const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayKey = (d) => new Date(d).toDateString();

const monthRange = (month) => {
  const [y, m] = month.split('-').map(Number);
  return { from: new Date(y, m - 1, 1), to: new Date(y, m, 0, 23, 59, 59, 999), daysInMonth: new Date(y, m, 0).getDate() };
};

const timeOn = (date, hhmm) => { const [h, m] = hhmm.split(':').map(Number); const x = new Date(date); x.setHours(h, m, 0, 0); return x; };
const shiftMinutesOf = (date, shift) => {
  const start = timeOn(date, shift.startTime);
  const end = timeOn(date, shift.endTime);
  if (end <= start) end.setDate(end.getDate() + 1);
  return Math.floor((end - start) / 60000);
};

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    const code = err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500;
    res.status(code).json({ success: false, message: err.message });
  }
};

const MIN_OT_MINUTES = 30; // shift se itna zyada ruke tabhi overtime gina jayega

/* ------------------------- CALCULATIONS ------------------------- */

// Attendance + roster se din ginta hai
const computeAttendance = async (userId, from, to, st, daysInMonth, countUnattended) => {
  const Attendance = M('Attendance');
  const DutyRoster = M('DutyRoster');
  if (!Attendance) throw new Error('Attendance model load nahi hua (models/Attendance.js check karo)');

  const recs = await Attendance.find({ userId, date: { $gte: from, $lte: to } })
    .populate('shiftId', 'startTime endTime').lean();

  const a = { daysInMonth, present: 0, late: 0, halfDay: 0, absent: 0, onLeave: 0, absentFromRoster: 0, lateHalfDays: 0, deductDays: 0, paidDays: 0, overtimeMinutes: 0 };

  for (const r of recs) {
    if (r.status === 'Present') a.present++;
    else if (r.status === 'Late') a.late++;
    else if (r.status === 'Half Day') a.halfDay++;
    else if (r.status === 'Absent') a.absent++;
    else if (r.status === 'On Leave') a.onLeave++;

    if (r.checkOut && r.shiftId && r.workedMinutes) {
      const ot = r.workedMinutes - shiftMinutesOf(r.date, r.shiftId);
      if (ot >= MIN_OT_MINUTES) a.overtimeMinutes += ot;
    }
  }

  // Roster me duty thi par attendance nahi lagi (aaj se pehle ki) = Absent
  if (countUnattended && DutyRoster) {
    const rosters = await DutyRoster.find({ userId, date: { $gte: from, $lte: to }, status: { $ne: 'Cancelled' } }).select('date').lean();
    const attDates = new Set(recs.map((r) => dayKey(r.date)));
    const today = startOfDay();
    const missing = new Set();
    for (const r of rosters) {
      if (r.date < today && !attDates.has(dayKey(r.date))) missing.add(dayKey(r.date));
    }
    a.absentFromRoster = missing.size;
  }

  const absentDays = a.absent + a.absentFromRoster;
  a.lateHalfDays = st.lateMarksPerHalfDay > 0 ? Math.floor(a.late / st.lateMarksPerHalfDay) * 0.5 : 0;
  a.deductDays = absentDays + a.halfDay * 0.5 + a.lateHalfDays + (st.paidLeave ? 0 : a.onLeave);
  a.paidDays = a.present + a.late + a.halfDay * 0.5 + (st.paidLeave ? a.onLeave : 0);
  return a;
};

// Consultant / doctor share: OPD visits + surgeon ke procedures
const computeShare = async (userId, from, to, st) => {
  const out = {
    opdBase: 0, opdCount: 0, opdPercent: st.opdSharePercent || 0,
    procBase: 0, procCount: 0, procPercent: st.procedureSharePercent || 0
  };
  if (!out.opdPercent && !out.procPercent) return out;

  const Doctor = M('Doctor');
  if (!Doctor) return out;
  const doc = await Doctor.findOne({ userId }).select('_id').lean();
  if (!doc) return out;

  const Visit = M('Visit');
  if (out.opdPercent && Visit) {
    const rows = await Visit.find({
      assignedDoctorId: doc._id,
      visitDate: { $gte: from, $lte: to },
      'payment.amount': { $gt: 0 },
      'payment.isPaid': { $ne: false }
    }).select('payment').lean();
    out.opdCount = rows.length;
    out.opdBase = round2(rows.reduce((s, v) => s + (Number(v.payment?.amount) || 0), 0));
  }

  const ProcedureSchedule = M('ProcedureSchedule');
  if (out.procPercent && ProcedureSchedule) {
    const rows = await ProcedureSchedule.find({
      surgeonId: doc._id,
      status: 'Completed',
      scheduledDateTime: { $gte: from, $lte: to }
    }).populate('procedureId', 'cost').lean();
    out.procCount = rows.length;
    out.procBase = round2(rows.reduce((s, p) => s + (Number(p.procedureId?.cost) || 0), 0));
  }
  return out;
};

// gross, tds, total deduction aur net nikalta hai
const recalc = (p) => {
  const e = p.earnings;
  const d = p.deductions;
  const a = p.adjustments || {};
  const gross = round2(
    e.basic + e.hra + e.da + e.otherAllowance + e.overtime + e.opdShare + e.procedureShare +
    (a.bonus || 0) + (a.otherEarning || 0)
  );
  const tds = round2((gross * (p.tdsPercent || 0)) / 100);
  const totalDeductions = round2(
    d.lop + d.pf + d.professionalTax + tds + d.otherFixed + (a.advance || 0) + (a.otherDeduction || 0)
  );
  return { gross, tds, totalDeductions, netPay: round2(gross - totalDeductions) };
};

const buildPayslip = async (st, info, month, prevAdjustments, countUnattended) => {
  const { from, to, daysInMonth } = monthRange(month);
  const att = await computeAttendance(st.userId, from, to, st, daysInMonth, countUnattended);
  const share = await computeShare(st.userId, from, to, st);

  const isMonthly = st.salaryType === 'Monthly';
  const isDaily = st.salaryType === 'Daily';
  const fixedOn = isMonthly || isDaily;

  const basicEarned = isMonthly ? st.basic : isDaily ? round2(st.basic * att.paidDays) : 0;
  const hra = fixedOn ? st.hra : 0;
  const da = fixedOn ? st.da : 0;
  const otherAllowance = fixedOn ? st.otherAllowance : 0;

  // Monthly: fixed salary ko din se baant ke katauti (Daily me paidDays se hi ho chuka)
  const fixedMonthly = isMonthly ? st.basic + st.hra + st.da + st.otherAllowance : 0;
  const lop = isMonthly ? round2(Math.min(fixedMonthly, (fixedMonthly / daysInMonth) * att.deductDays)) : 0;

  const p = {
    userId: st.userId,
    month,
    employeeName: info.name,
    role: info.role,
    designation: info.designation,
    structureSnapshot: {
      salaryType: st.salaryType, basic: st.basic, hra: st.hra, da: st.da, otherAllowance: st.otherAllowance,
      overtimeRatePerHour: st.overtimeRatePerHour, paidLeave: st.paidLeave, lateMarksPerHalfDay: st.lateMarksPerHalfDay,
      pfPercent: st.pfPercent, professionalTax: st.professionalTax, tdsPercent: st.tdsPercent,
      otherDeduction: st.otherDeduction, opdSharePercent: st.opdSharePercent,
      procedureSharePercent: st.procedureSharePercent, bank: st.bank
    },
    attendance: att,
    share,
    earnings: {
      basic: basicEarned, hra, da, otherAllowance,
      overtime: st.overtimeRatePerHour > 0 ? round2((att.overtimeMinutes / 60) * st.overtimeRatePerHour) : 0,
      opdShare: round2((share.opdBase * share.opdPercent) / 100),
      procedureShare: round2((share.procBase * share.procPercent) / 100)
    },
    deductions: {
      lop,
      pf: round2((basicEarned * (st.pfPercent || 0)) / 100),
      professionalTax: st.professionalTax || 0,
      tds: 0,
      otherFixed: st.otherDeduction || 0
    },
    adjustments: prevAdjustments || { bonus: 0, otherEarning: 0, advance: 0, otherDeduction: 0, note: '' },
    tdsPercent: st.tdsPercent || 0
  };

  const r = recalc(p);
  p.deductions.tds = r.tds;
  p.gross = r.gross;
  p.totalDeductions = r.totalDeductions;
  p.netPay = r.netPay;
  return p;
};

/* ------------------------- SALARY STRUCTURE (ADMIN) ------------------------- */

const STRUCT_FIELDS = [
  'salaryType', 'basic', 'hra', 'da', 'otherAllowance', 'overtimeRatePerHour', 'paidLeave', 'lateMarksPerHalfDay',
  'pfPercent', 'professionalTax', 'tdsPercent', 'otherDeduction', 'opdSharePercent', 'procedureSharePercent',
  'bank', 'effectiveFrom', 'isActive'
];

// Dropdown ke liye: sab doctor/staff users aur unka structure hai ya nahi
exports.getPayableUsers = wrap(async (req, res) => {
  const User = M('User');
  const users = await User.find({ role: { $in: ['DOCTOR', 'STAFF'] }, isActive: true }).select('name email role').lean();
  const ids = users.map((u) => u._id);

  const [structs, doctors, staff] = await Promise.all([
    SalaryStructure.find({ userId: { $in: ids } }).select('userId salaryType').lean(),
    M('Doctor') ? M('Doctor').find({ userId: { $in: ids } }).select('userId doctorType').lean() : [],
    M('Staff') ? M('Staff').find({ userId: { $in: ids } }).select('userId designation').lean() : []
  ]);

  const sMap = {}; structs.forEach((s) => (sMap[String(s.userId)] = s.salaryType));
  const dMap = {}; doctors.forEach((d) => (dMap[String(d.userId)] = d.doctorType));
  const tMap = {}; staff.forEach((s) => (tMap[String(s.userId)] = s.designation));

  const data = users.map((u) => ({
    ...u,
    designation: dMap[String(u._id)] || tMap[String(u._id)] || null,
    hasStructure: !!sMap[String(u._id)],
    salaryType: sMap[String(u._id)] || null
  }));
  res.json({ success: true, data });
});

// POST /structures  (naya banao ya same userId se dobara bhejo to update ho jayega)
exports.upsertStructure = wrap(async (req, res) => {
  const { userId } = req.body;
  if (!userId) return res.status(400).json({ success: false, message: 'userId required hai' });

  const user = await M('User').findById(userId).select('_id');
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  const set = {};
  STRUCT_FIELDS.forEach((f) => { if (req.body[f] !== undefined) set[f] = req.body[f]; });

  const data = await SalaryStructure.findOneAndUpdate(
    { userId },
    { $set: set, $setOnInsert: { userId } },
    { new: true, upsert: true, runValidators: true }
  );
  res.json({ success: true, data });
});

exports.getStructures = wrap(async (req, res) => {
  const data = await SalaryStructure.find().populate('userId', 'name email role').sort({ updatedAt: -1 });
  res.json({ success: true, data });
});

exports.getStructureByUser = wrap(async (req, res) => {
  const data = await SalaryStructure.findOne({ userId: req.params.userId }).populate('userId', 'name email role');
  if (!data) return res.status(404).json({ success: false, message: 'Is user ka salary structure nahi mila' });
  res.json({ success: true, data });
});

exports.deleteStructure = wrap(async (req, res) => {
  const data = await SalaryStructure.findByIdAndDelete(req.params.id);
  if (!data) return res.status(404).json({ success: false, message: 'Structure not found' });
  res.json({ success: true, message: 'Salary structure deleted (purani payslips safe hain)' });
});

// GET /share-preview?userId=...&month=2026-11  (generate se pehle share dekhne ke liye)
exports.sharePreview = wrap(async (req, res) => {
  const { userId, month } = req.query;
  if (!userId || !validMonth(month)) return res.status(400).json({ success: false, message: 'userId aur month (YYYY-MM) required hain' });
  const st = await SalaryStructure.findOne({ userId }).lean();
  if (!st) return res.status(404).json({ success: false, message: 'Salary structure nahi mila' });

  const { from, to } = monthRange(month);
  const share = await computeShare(userId, from, to, st);
  res.json({
    success: true,
    data: {
      ...share,
      opdShare: round2((share.opdBase * share.opdPercent) / 100),
      procedureShare: round2((share.procBase * share.procPercent) / 100)
    }
  });
});

/* ------------------------- PAYROLL (ADMIN) ------------------------- */

// POST /generate  { month:"2026-11", userIds?:[...], countUnattendedRosterAsAbsent?: true }
exports.generatePayroll = wrap(async (req, res) => {
  const { month, userIds, countUnattendedRosterAsAbsent = true } = req.body;
  if (!validMonth(month)) return res.status(400).json({ success: false, message: 'month YYYY-MM format me do (jaise 2026-11)' });

  const filter = { isActive: true };
  if (userIds && userIds.length) filter.userId = { $in: userIds };
  const structures = await SalaryStructure.find(filter).lean();
  if (!structures.length) return res.status(400).json({ success: false, message: 'Pehle salary structure banao' });

  const ids = structures.map((s) => s.userId);
  const [users, doctors, staff] = await Promise.all([
    M('User').find({ _id: { $in: ids } }).select('name role').lean(),
    M('Doctor') ? M('Doctor').find({ userId: { $in: ids } }).select('userId doctorType').lean() : [],
    M('Staff') ? M('Staff').find({ userId: { $in: ids } }).select('userId designation').lean() : []
  ]);
  const uMap = {}; users.forEach((u) => (uMap[String(u._id)] = u));
  const dMap = {}; doctors.forEach((d) => (dMap[String(d.userId)] = d.doctorType));
  const tMap = {}; staff.forEach((s) => (tMap[String(s.userId)] = s.designation));

  const result = { created: 0, updated: 0, skipped: [] };

  for (const st of structures) {
    const key = String(st.userId);
    const u = uMap[key];
    if (!u) { result.skipped.push({ userId: st.userId, reason: 'User nahi mila' }); continue; }

    try {
      const existing = await Payroll.findOne({ userId: st.userId, month }).lean();
      if (existing && existing.status !== 'Draft') {
        result.skipped.push({ userId: st.userId, name: u.name, reason: `Payslip ${existing.status} hai, dobara generate nahi hogi` });
        continue;
      }

      const slip = await buildPayslip(
        st,
        { name: u.name, role: u.role, designation: dMap[key] || tMap[key] || null },
        month,
        existing?.adjustments,
        countUnattendedRosterAsAbsent
      );

      await Payroll.findOneAndUpdate(
        { userId: st.userId, month },
        { $set: slip, $setOnInsert: { status: 'Draft', generatedBy: getUid(req) } },
        { upsert: true, new: true }
      );
      existing ? result.updated++ : result.created++;
    } catch (e) {
      result.skipped.push({ userId: st.userId, name: u.name, reason: e.message });
    }
  }

  res.status(201).json({ success: true, month, ...result });
});

// GET /?month=2026-11&status=Draft&userId=...&role=DOCTOR
exports.getPayrolls = wrap(async (req, res) => {
  const { month, status, userId, role } = req.query;
  const filter = {};
  if (month) filter.month = month;
  if (status) filter.status = status;
  if (userId) filter.userId = userId;
  if (role) filter.role = role;

  const data = await Payroll.find(filter)
    .select('-structureSnapshot')
    .populate('userId', 'name email role')
    .sort({ month: -1, employeeName: 1 })
    .limit(500);
  res.json({ success: true, data });
});

exports.getPayrollById = wrap(async (req, res) => {
  const data = await Payroll.findById(req.params.id)
    .populate('userId', 'name email role')
    .populate('approvedBy', 'name')
    .populate('payment.paidBy', 'name');
  if (!data) return res.status(404).json({ success: false, message: 'Payslip not found' });
  res.json({ success: true, data });
});

// PUT /:id  (sirf Draft)  { bonus, otherEarning, advance, otherDeduction, note, remarks }
exports.updatePayroll = wrap(async (req, res) => {
  const p = await Payroll.findById(req.params.id);
  if (!p) return res.status(404).json({ success: false, message: 'Payslip not found' });
  if (p.status !== 'Draft') return res.status(400).json({ success: false, message: 'Sirf Draft payslip edit hoti hai. Approved ho to pehle reopen karo' });

  for (const f of ['bonus', 'otherEarning', 'advance', 'otherDeduction']) {
    if (req.body[f] !== undefined) {
      const v = Number(req.body[f]);
      if (isNaN(v) || v < 0) return res.status(400).json({ success: false, message: `${f} 0 ya usse zyada hona chahiye` });
      p.set(`adjustments.${f}`, v);
    }
  }
  if (req.body.note !== undefined) p.set('adjustments.note', req.body.note);
  if (req.body.remarks !== undefined) p.remarks = req.body.remarks;

  const r = recalc(p.toObject());
  p.set('deductions.tds', r.tds);
  p.gross = r.gross;
  p.totalDeductions = r.totalDeductions;
  p.netPay = r.netPay;
  await p.save();

  res.json({ success: true, data: p });
});

exports.deletePayroll = wrap(async (req, res) => {
  const p = await Payroll.findById(req.params.id);
  if (!p) return res.status(404).json({ success: false, message: 'Payslip not found' });
  if (p.status !== 'Draft') return res.status(400).json({ success: false, message: 'Approved/Paid payslip delete nahi hoti' });
  await p.deleteOne();
  res.json({ success: true, message: 'Draft payslip deleted' });
});

// PATCH /:id/approve
exports.approvePayroll = wrap(async (req, res) => {
  const p = await Payroll.findById(req.params.id);
  if (!p) return res.status(404).json({ success: false, message: 'Payslip not found' });
  if (p.status !== 'Draft') return res.status(400).json({ success: false, message: `Payslip pehle se ${p.status} hai` });
  if (p.netPay < 0) return res.status(400).json({ success: false, message: 'Net pay negative hai, advance/deduction check karo' });

  p.status = 'Approved';
  p.approvedBy = getUid(req);
  p.approvedAt = new Date();
  await p.save();
  res.json({ success: true, data: p });
});

// POST /bulk-approve  { month, ids?: [...] }
exports.bulkApprove = wrap(async (req, res) => {
  const { month, ids } = req.body;
  if (!validMonth(month)) return res.status(400).json({ success: false, message: 'month required (YYYY-MM)' });

  const filter = { month, status: 'Draft', netPay: { $gte: 0 } };
  if (ids && ids.length) filter._id = { $in: ids };

  const r = await Payroll.updateMany(filter, { status: 'Approved', approvedBy: getUid(req), approvedAt: new Date() });
  res.json({ success: true, approved: r.modifiedCount });
});

// PATCH /:id/reopen  (Approved -> Draft, Paid wali nahi)
exports.reopenPayroll = wrap(async (req, res) => {
  const p = await Payroll.findById(req.params.id);
  if (!p) return res.status(404).json({ success: false, message: 'Payslip not found' });
  if (p.status !== 'Approved') return res.status(400).json({ success: false, message: 'Sirf Approved payslip reopen hoti hai' });

  p.status = 'Draft';
  p.approvedBy = undefined;
  p.approvedAt = undefined;
  await p.save();
  res.json({ success: true, data: p });
});

// PATCH /:id/pay  { method, reference?, paidOn? }
exports.payPayroll = wrap(async (req, res) => {
  const { method, reference, paidOn } = req.body;
  if (!['Cash', 'Bank Transfer', 'UPI', 'Cheque'].includes(method)) {
    return res.status(400).json({ success: false, message: 'method: Cash, Bank Transfer, UPI ya Cheque' });
  }

  const p = await Payroll.findById(req.params.id);
  if (!p) return res.status(404).json({ success: false, message: 'Payslip not found' });
  if (p.status !== 'Approved') return res.status(400).json({ success: false, message: 'Pehle payslip Approve karo' });

  p.status = 'Paid';
  p.payment = { method, reference, paidOn: paidOn ? new Date(paidOn) : new Date(), paidBy: getUid(req) };
  await p.save();

  // salary paid hone par user ko in-app notification (notification module ho to)
  try {
    const { notify } = require('../routes/notification');
    await notify({
      userId: p.userId, type: 'General', title: 'Salary paid',
      message: `Your salary for ${p.month} (net Rs. ${p.netPay}) has been paid via ${method}.`,
      channels: { inApp: true }
    });
  } catch (e) { /* notification module na ho to ignore */ }

  res.json({ success: true, data: p });
});

// GET /summary?month=2026-11
exports.monthlySummary = wrap(async (req, res) => {
  const { month } = req.query;
  if (!validMonth(month)) return res.status(400).json({ success: false, message: 'month required (YYYY-MM)' });

  const [r] = await Payroll.aggregate([
    { $match: { month } },
    {
      $facet: {
        totals: [{
          $group: {
            _id: null,
            payslips: { $sum: 1 },
            gross: { $sum: '$gross' },
            deductions: { $sum: '$totalDeductions' },
            net: { $sum: '$netPay' },
            paidAmount: { $sum: { $cond: [{ $eq: ['$status', 'Paid'] }, '$netPay', 0] } },
            pendingAmount: { $sum: { $cond: [{ $ne: ['$status', 'Paid'] }, '$netPay', 0] } },
            consultantShare: { $sum: { $add: ['$earnings.opdShare', '$earnings.procedureShare'] } }
          }
        }],
        byStatus: [{ $group: { _id: '$status', count: { $sum: 1 }, net: { $sum: '$netPay' } } }],
        byRole: [{ $group: { _id: '$role', count: { $sum: 1 }, net: { $sum: '$netPay' } } }]
      }
    }
  ]);

  res.json({ success: true, month, totals: r.totals[0] || {}, byStatus: r.byStatus, byRole: r.byRole });
});

/* ------------------------- SELF (DOCTOR / STAFF) ------------------------- */

exports.getMyPayslips = wrap(async (req, res) => {
  const data = await Payroll.find({ userId: getUid(req), status: { $in: ['Approved', 'Paid'] } })
    .select('-structureSnapshot').sort({ month: -1 });
  res.json({ success: true, data });
});

exports.getMyPayslip = wrap(async (req, res) => {
  const data = await Payroll.findOne({ _id: req.params.id, userId: getUid(req), status: { $in: ['Approved', 'Paid'] } });
  if (!data) return res.status(404).json({ success: false, message: 'Payslip not found' });
  res.json({ success: true, data });
});