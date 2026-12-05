const Shift = require('../models/Shift');
const DutyRoster = require('../models/DutyRoster');
const Attendance = require('../models/Attendance');
const User = require('../models/User');
const Staff = require('../models/Staff');
const Doctor = require('../models/Doctor');

/* ------------------------- HELPERS ------------------------- */

// ⚠️ agar tumhare auth middleware me user id alag key me aati hai to yaha change karo
const getUid = (req) => req.user?._id || req.user?.id || req.user?.userId;

const startOfDay = (d = new Date()) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};

const endOfDay = (d = new Date()) => {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
};

const timeOn = (date, hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  const x = new Date(date);
  x.setHours(h, m, 0, 0);
  return x;
};

// night shift (22:00 - 06:00) ke liye end next day me jata hai
const shiftWindow = (date, shift) => {
  const start = timeOn(date, shift.startTime);
  const end = timeOn(date, shift.endTime);
  if (end <= start) end.setDate(end.getDate() + 1);
  return { start, end };
};

const buildDateFilter = (from, to) => {
  const f = {};
  if (from) f.$gte = startOfDay(from);
  if (to) f.$lte = endOfDay(to);
  return Object.keys(f).length ? f : undefined;
};

/* ------------------------- SHIFT (ADMIN) ------------------------- */

exports.createShift = async (req, res) => {
  try {
    const shift = await Shift.create(req.body);
    res.status(201).json({ success: true, data: shift });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.getShifts = async (req, res) => {
  try {
    const filter = req.query.all === 'true' ? {} : { isActive: true };
    const shifts = await Shift.find(filter).sort({ startTime: 1 });
    res.json({ success: true, data: shifts });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.updateShift = async (req, res) => {
  try {
    const shift = await Shift.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });
    res.json({ success: true, data: shift });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.deleteShift = async (req, res) => {
  try {
    const used = await DutyRoster.exists({ shiftId: req.params.id });
    if (used) {
      // roster me use ho chuka hai to delete nahi, sirf inactive
      await Shift.findByIdAndUpdate(req.params.id, { isActive: false });
      return res.json({ success: true, message: 'Shift roster me use hui hai, isliye inactive kar di gayi' });
    }
    await Shift.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Shift deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/* ------------------------- STAFF LIST (dropdown ke liye) ------------------------- */

exports.getRosterUsers = async (req, res) => {
  try {
    const users = await User.find({ role: { $in: ['DOCTOR', 'STAFF'] }, isActive: true })
      .select('name email role')
      .lean();

    const staff = await Staff.find({ userId: { $in: users.map((u) => u._id) } })
      .select('userId designation')
      .lean();
    const desigMap = {};
    staff.forEach((s) => (desigMap[String(s.userId)] = s.designation));

    const data = users.map((u) => ({ ...u, designation: desigMap[String(u._id)] || null }));
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/* ------------------------- DUTY ROSTER (ADMIN) ------------------------- */

// Body: { userIds: [..], fromDate, toDate, shiftId, dutyType?, wardId?, departmentId?, notes? }
// Ek ya multiple users ko date range ke liye assign karta hai
exports.createRoster = async (req, res) => {
  try {
    const { userIds, userId, fromDate, toDate, shiftId, dutyType, wardId, departmentId, notes } = req.body;
    const users = userIds && userIds.length ? userIds : userId ? [userId] : [];

    if (!users.length || !fromDate || !shiftId) {
      return res.status(400).json({ success: false, message: 'userIds, fromDate aur shiftId required hain' });
    }

    const shift = await Shift.findById(shiftId);
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });

    const start = startOfDay(fromDate);
    const end = startOfDay(toDate || fromDate);
    if (end < start) return res.status(400).json({ success: false, message: 'toDate, fromDate se pehle nahi ho sakti' });

    const ops = [];
    for (const uid of users) {
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const day = new Date(d);
        ops.push({
          updateOne: {
            filter: { userId: uid, date: day, shiftId },
            update: {
              $setOnInsert: {
                userId: uid,
                date: day,
                shiftId,
                dutyType: dutyType || 'Regular',
                wardId,
                departmentId,
                notes,
                createdBy: getUid(req)
              }
            },
            upsert: true
          }
        });
      }
    }

    const result = await DutyRoster.bulkWrite(ops);
    res.status(201).json({
      success: true,
      message: `${result.upsertedCount} duty assign hui, ${ops.length - result.upsertedCount} pehle se maujood thi`
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// Query: from, to, userId, shiftId, status
exports.getRoster = async (req, res) => {
  try {
    const { from, to, userId, shiftId, status } = req.query;
    const filter = {};
    const dateFilter = buildDateFilter(from, to);
    if (dateFilter) filter.date = dateFilter;
    if (userId) filter.userId = userId;
    if (shiftId) filter.shiftId = shiftId;
    if (status) filter.status = status;

    const data = await DutyRoster.find(filter)
      .populate('userId', 'name email role')
      .populate('shiftId', 'name startTime endTime')
      .populate('wardId', 'name')
      .populate('departmentId', 'name')
      .sort({ date: 1 });

    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.updateRoster = async (req, res) => {
  try {
    const { shiftId, dutyType, wardId, departmentId, notes, status } = req.body;
    const roster = await DutyRoster.findByIdAndUpdate(
      req.params.id,
      { shiftId, dutyType, wardId, departmentId, notes, status },
      { new: true, runValidators: true, omitUndefined: true }
    );
    if (!roster) return res.status(404).json({ success: false, message: 'Roster not found' });
    res.json({ success: true, data: roster });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

exports.deleteRoster = async (req, res) => {
  try {
    const roster = await DutyRoster.findByIdAndDelete(req.params.id);
    if (!roster) return res.status(404).json({ success: false, message: 'Roster not found' });
    res.json({ success: true, message: 'Roster deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Logged-in doctor/staff ki apni duty (default: aaj se agle 7 din)
exports.getMyRoster = async (req, res) => {
  try {
    const from = req.query.from || new Date();
    const toDefault = new Date();
    toDefault.setDate(toDefault.getDate() + 7);
    const to = req.query.to || toDefault;

    const data = await DutyRoster.find({
      userId: getUid(req),
      date: buildDateFilter(from, to)
    })
      .populate('shiftId', 'name startTime endTime')
      .populate('wardId', 'name')
      .sort({ date: 1 });

    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/* ------------------------- ATTENDANCE (SELF) ------------------------- */

exports.checkIn = async (req, res) => {
  try {
    const uid = getUid(req);
    const now = new Date();

    // pehle se check-in hai aur check-out nahi hua?
    const open = await Attendance.findOne({ userId: uid, checkOut: { $exists: false } });
    const openNull = open || (await Attendance.findOne({ userId: uid, checkOut: null }));
    if (openNull) {
      return res.status(400).json({ success: false, message: 'Aap pehle se checked-in ho, pehle check-out karo' });
    }

    const today = startOfDay(now);
    const rosters = await DutyRoster.find({
      userId: uid,
      date: today,
      status: { $ne: 'Cancelled' }
    }).populate('shiftId');

    // jo shift abhi ke sabse nazdeek ho wo pick karo
    let roster = null;
    let minDiff = Infinity;
    for (const r of rosters) {
      if (!r.shiftId) continue;
      const { start } = shiftWindow(today, r.shiftId);
      const diff = Math.abs(now - start);
      if (diff < minDiff) {
        minDiff = diff;
        roster = r;
      }
    }

    if (roster) {
      const already = await Attendance.exists({ userId: uid, rosterId: roster._id });
      if (already) {
        return res.status(400).json({ success: false, message: 'Is shift ki attendance pehle se lag chuki hai' });
      }
    }

    let status = 'Present';
    let lateByMinutes = 0;
    if (roster) {
      const { start } = shiftWindow(today, roster.shiftId);
      const lateMin = Math.floor((now - start) / 60000) - (roster.shiftId.graceMinutes || 0);
      if (lateMin > 0) {
        status = 'Late';
        lateByMinutes = lateMin;
      }
    }

    const attendance = await Attendance.create({
      userId: uid,
      date: today,
      rosterId: roster?._id,
      shiftId: roster?.shiftId?._id,
      checkIn: now,
      status,
      lateByMinutes,
      source: 'Self',
      remarks: roster ? undefined : 'Roster ke bina check-in',
      markedBy: uid
    });

    // Doctor ho to availability ON kar do
    try {
      await Doctor.updateOne({ userId: uid }, { isAvailable: true });
    } catch (e) {
      /* ignore */
    }

    res.status(201).json({ success: true, message: 'Check-in ho gaya', data: attendance });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.checkOut = async (req, res) => {
  try {
    const uid = getUid(req);
    const now = new Date();

    const attendance = await Attendance.findOne({ userId: uid, checkOut: null })
      .sort({ checkIn: -1 })
      .populate('shiftId');

    if (!attendance) {
      return res.status(400).json({ success: false, message: 'Koi active check-in nahi mila' });
    }

    attendance.checkOut = now;
    attendance.workedMinutes = Math.floor((now - attendance.checkIn) / 60000);

    // shift ke 50% se kam kaam kiya to Half Day
    if (attendance.shiftId) {
      const { start, end } = shiftWindow(attendance.date, attendance.shiftId);
      const shiftMinutes = Math.floor((end - start) / 60000);
      if (attendance.workedMinutes < shiftMinutes / 2) attendance.status = 'Half Day';
    }

    await attendance.save();

    if (attendance.rosterId) {
      await DutyRoster.findByIdAndUpdate(attendance.rosterId, { status: 'Completed' });
    }

    try {
      await Doctor.updateOne({ userId: uid }, { isAvailable: false });
    } catch (e) {
      /* ignore */
    }

    res.json({ success: true, message: 'Check-out ho gaya', data: attendance });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Aaj ka status (button ke liye: Check-In dikhana hai ya Check-Out)
exports.getMyToday = async (req, res) => {
  try {
    const uid = getUid(req);
    const today = startOfDay();

    const [open, attendance, rosters] = await Promise.all([
      Attendance.findOne({ userId: uid, checkOut: null }).sort({ checkIn: -1 }),
      Attendance.find({ userId: uid, date: today }),
      DutyRoster.find({ userId: uid, date: today }).populate('shiftId', 'name startTime endTime')
    ]);

    res.json({
      success: true,
      data: { isCheckedIn: !!open, openAttendance: open, todayAttendance: attendance, todayRoster: rosters }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getMyAttendance = async (req, res) => {
  try {
    const { from, to } = req.query;
    const filter = { userId: getUid(req) };
    const dateFilter = buildDateFilter(from, to);
    if (dateFilter) filter.date = dateFilter;

    const data = await Attendance.find(filter).populate('shiftId', 'name startTime endTime').sort({ date: -1 });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/* ------------------------- ATTENDANCE (ADMIN) ------------------------- */

// Body: { userId, date, status, shiftId?, checkIn?, checkOut?, remarks? }
// Admin manually Present/Absent/On Leave mark kar sakta hai
exports.markAttendance = async (req, res) => {
  try {
    const { userId, date, status, shiftId, checkIn, checkOut, remarks } = req.body;
    if (!userId || !date || !status) {
      return res.status(400).json({ success: false, message: 'userId, date aur status required hain' });
    }

    const day = startOfDay(date);
    const filter = { userId, date: day };
    if (shiftId) filter.shiftId = shiftId;

    const update = {
      status,
      remarks,
      source: 'Admin',
      markedBy: getUid(req)
    };
    if (shiftId) update.shiftId = shiftId;
    if (checkIn) update.checkIn = new Date(checkIn);
    if (checkOut) update.checkOut = new Date(checkOut);
    if (checkIn && checkOut) {
      update.workedMinutes = Math.floor((new Date(checkOut) - new Date(checkIn)) / 60000);
    }

    const roster = await DutyRoster.findOne(filter.shiftId ? filter : { userId, date: day });
    if (roster) {
      update.rosterId = roster._id;
      if (status === 'Absent') await DutyRoster.findByIdAndUpdate(roster._id, { status: 'Absent' });
    }

    const data = await Attendance.findOneAndUpdate(filter, { $set: update }, { new: true, upsert: true });
    res.json({ success: true, data });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// Query: from, to, userId, status
exports.getAttendance = async (req, res) => {
  try {
    const { from, to, userId, status } = req.query;
    const filter = {};
    const dateFilter = buildDateFilter(from, to);
    if (dateFilter) filter.date = dateFilter;
    if (userId) filter.userId = userId;
    if (status) filter.status = status;

    const data = await Attendance.find(filter)
      .populate('userId', 'name email role')
      .populate('shiftId', 'name startTime endTime')
      .sort({ date: -1, checkIn: -1 });

    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Query: month=2026-11  (optional userId)
exports.monthlySummary = async (req, res) => {
  try {
    const { month, userId } = req.query;
    const base = month ? new Date(`${month}-01`) : new Date();
    const from = new Date(base.getFullYear(), base.getMonth(), 1);
    const to = new Date(base.getFullYear(), base.getMonth() + 1, 0, 23, 59, 59, 999);

    const match = { date: { $gte: from, $lte: to } };
    if (userId) match.userId = new (require('mongoose').Types.ObjectId)(userId);

    const data = await Attendance.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$userId',
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          late: { $sum: { $cond: [{ $eq: ['$status', 'Late'] }, 1, 0] } },
          halfDay: { $sum: { $cond: [{ $eq: ['$status', 'Half Day'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          onLeave: { $sum: { $cond: [{ $eq: ['$status', 'On Leave'] }, 1, 0] } },
          totalWorkedMinutes: { $sum: '$workedMinutes' }
        }
      },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      {
        $project: {
          _id: 0,
          userId: '$_id',
          name: '$user.name',
          role: '$user.role',
          present: 1,
          late: 1,
          halfDay: 1,
          absent: 1,
          onLeave: 1,
          totalWorkedHours: { $round: [{ $divide: ['$totalWorkedMinutes', 60] }, 1] }
        }
      },
      { $sort: { name: 1 } }
    ]);

    res.json({ success: true, month: `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}`, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
/* ======================= MANUAL ATTENDANCE: ADD / VIEW / EDIT / DELETE ======================= */

// checkIn/checkOut/shift ke hisaab se status, late aur worked minutes auto nikalta hai
const applyAuto = async (att) => {
  att.lateByMinutes = 0;
  att.status = 'Present';
  att.workedMinutes = att.checkIn && att.checkOut ? Math.max(0, Math.floor((att.checkOut - att.checkIn) / 60000)) : 0;

  if (att.shiftId && att.checkIn) {
    const shift = await Shift.findById(att.shiftId);
    if (shift) {
      const { start, end } = shiftWindow(att.date, shift);
      const lateMin = Math.floor((att.checkIn - start) / 60000) - (shift.graceMinutes || 0);
      if (lateMin > 0) {
        att.status = 'Late';
        att.lateByMinutes = lateMin;
      }
      if (att.checkOut) {
        const shiftMinutes = Math.floor((end - start) / 60000);
        if (att.workedMinutes < shiftMinutes / 2) att.status = 'Half Day';
      }
    }
  }
};

// POST /api/attendance/manual
// Body: { userId, date, shiftId?, checkIn?, checkOut?, status?, remarks? }
// status nahi diya aur checkIn diya to Present/Late/Half Day auto set hoga
exports.addManualAttendance = async (req, res) => {
  try {
    const { userId, date, shiftId, checkIn, checkOut, status, remarks } = req.body;
    if (!userId || !date) {
      return res.status(400).json({ success: false, message: 'userId aur date required hain' });
    }

    const day = startOfDay(date);
    const exists = await Attendance.findOne({ userId, date: day, shiftId: shiftId || null });
    if (exists) {
      return res.status(409).json({ success: false, message: 'Is din/shift ki attendance pehle se hai, usko edit karo', existingId: exists._id });
    }

    const roster = await DutyRoster.findOne(shiftId ? { userId, date: day, shiftId } : { userId, date: day });

    const att = new Attendance({
      userId,
      date: day,
      shiftId: shiftId || roster?.shiftId,
      rosterId: roster?._id,
      checkIn: checkIn ? new Date(checkIn) : undefined,
      checkOut: checkOut ? new Date(checkOut) : undefined,
      source: 'Admin',
      remarks,
      markedBy: getUid(req)
    });

    if (status) {
      att.status = status;
      att.workedMinutes = att.checkIn && att.checkOut ? Math.max(0, Math.floor((att.checkOut - att.checkIn) / 60000)) : 0;
    } else {
      await applyAuto(att);
    }

    await att.save();

    if (roster) {
      if (att.status === 'Absent') await DutyRoster.findByIdAndUpdate(roster._id, { status: 'Absent' });
      else if (att.checkOut) await DutyRoster.findByIdAndUpdate(roster._id, { status: 'Completed' });
    }

    res.status(201).json({ success: true, data: att });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// GET /api/attendance/:id
exports.getAttendanceById = async (req, res) => {
  try {
    const data = await Attendance.findById(req.params.id)
      .populate('userId', 'name email role')
      .populate('shiftId', 'name startTime endTime')
      .populate('editedBy', 'name');
    if (!data) return res.status(404).json({ success: false, message: 'Attendance not found' });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// PUT /api/attendance/:id   (biometric wali ho ya manual, dono edit ho sakti hain)
// Body: { checkIn?, checkOut?, status?, shiftId?, remarks?, reason? }
// status nahi bheja aur time/shift badla to status auto recalculate hoga
exports.updateAttendance = async (req, res) => {
  try {
    const att = await Attendance.findById(req.params.id);
    if (!att) return res.status(404).json({ success: false, message: 'Attendance not found' });

    const { checkIn, checkOut, status, shiftId, remarks, reason } = req.body;

    if (checkIn !== undefined) att.checkIn = checkIn ? new Date(checkIn) : undefined;
    if (checkOut !== undefined) att.checkOut = checkOut ? new Date(checkOut) : undefined;
    if (shiftId !== undefined) att.shiftId = shiftId || undefined;
    if (remarks !== undefined) att.remarks = remarks;

    if (att.checkIn && att.checkOut && att.checkOut <= att.checkIn) {
      return res.status(400).json({ success: false, message: 'checkOut, checkIn ke baad hona chahiye' });
    }

    if (status) {
      att.status = status;
      att.workedMinutes = att.checkIn && att.checkOut ? Math.max(0, Math.floor((att.checkOut - att.checkIn) / 60000)) : 0;
      if (status !== 'Late') att.lateByMinutes = 0;
    } else if (checkIn !== undefined || checkOut !== undefined || shiftId !== undefined) {
      await applyAuto(att);
    }

    att.editedBy = getUid(req);
    att.editedAt = new Date();
    att.editReason = reason;
    await att.save();

    res.json({ success: true, data: att });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
};

// DELETE /api/attendance/:id
exports.deleteAttendance = async (req, res) => {
  try {
    const att = await Attendance.findByIdAndDelete(req.params.id);
    if (!att) return res.status(404).json({ success: false, message: 'Attendance not found' });

    // roster dobara "Scheduled" kar do
    if (att.rosterId) {
      await DutyRoster.updateOne({ _id: att.rosterId, status: { $in: ['Completed', 'Absent'] } }, { status: 'Scheduled' });
    }
    res.json({ success: true, message: 'Attendance deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};