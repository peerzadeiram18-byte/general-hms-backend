const mongoose = require('mongoose');

const AttendanceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: Date, required: true },
  rosterId: { type: mongoose.Schema.Types.ObjectId, ref: 'DutyRoster' },
  shiftId: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift' },
  checkIn: { type: Date },
  checkOut: { type: Date },
  status: {
    type: String,
    enum: ['Present', 'Late', 'Half Day', 'Absent', 'On Leave'],
    default: 'Present'
  },
  lateByMinutes: { type: Number, default: 0 },
  workedMinutes: { type: Number, default: 0 },
  source: { type: String, enum: ['Self', 'Admin', 'Biometric'], default: 'Self' },
  punches: [{ type: Date }],                       // biometric ke saare punch
  biometricDeviceId: { type: mongoose.Schema.Types.ObjectId, ref: 'BiometricDevice' },
  remarks: { type: String },
  markedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

  // edit audit
  editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  editedAt: { type: Date },
  editReason: { type: String }
}, { timestamps: true });

AttendanceSchema.index({ userId: 1, date: 1 });
AttendanceSchema.index({ date: 1 });

module.exports = mongoose.model('Attendance', AttendanceSchema);