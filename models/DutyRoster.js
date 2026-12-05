const mongoose = require('mongoose');

const DutyRosterSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // doctor ya staff ka User id
  date: { type: Date, required: true },                                           // day ka start (00:00)
  shiftId: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift', required: true },
  dutyType: { type: String, enum: ['Regular', 'On-Call', 'Emergency'], default: 'Regular' },
  wardId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ward' },
  departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
  notes: { type: String },
  status: { type: String, enum: ['Scheduled', 'Completed', 'Absent', 'Cancelled'], default: 'Scheduled' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

// same user ko same din same shift 2 baar nahi mil sakti
DutyRosterSchema.index({ userId: 1, date: 1, shiftId: 1 }, { unique: true });
DutyRosterSchema.index({ date: 1 });

module.exports = mongoose.model('DutyRoster', DutyRosterSchema);