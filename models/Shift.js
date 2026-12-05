const mongoose = require('mongoose');

const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/; // HH:mm (24 hr)

const ShiftSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true }, // Morning, Evening, Night
  startTime: { type: String, required: true, match: timeRegex },    // "08:00"
  endTime: { type: String, required: true, match: timeRegex },      // "16:00"
  graceMinutes: { type: Number, default: 10 },                      // late mark hone se pehle ka time
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('Shift', ShiftSchema);