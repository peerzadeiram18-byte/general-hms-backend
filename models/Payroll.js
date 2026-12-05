const mongoose = require('mongoose');

const n = { type: Number, default: 0 };

const PayrollSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ }, // "2026-11"

  // payslip ke liye snapshot
  employeeName: String,
  role: String,
  designation: String,                 // Doctor: Consultant / On-roll, Staff: designation
  structureSnapshot: mongoose.Schema.Types.Mixed,

  attendance: {
    daysInMonth: n, present: n, late: n, halfDay: n, absent: n, onLeave: n,
    absentFromRoster: n, lateHalfDays: n, deductDays: n, paidDays: n, overtimeMinutes: n
  },

  share: {
    opdBase: n, opdCount: n, opdPercent: n,
    procBase: n, procCount: n, procPercent: n
  },

  earnings: {
    basic: n, hra: n, da: n, otherAllowance: n, overtime: n, opdShare: n, procedureShare: n
  },

  deductions: {
    lop: n,                // absent / half day / late ki katauti
    pf: n, professionalTax: n, tds: n, otherFixed: n
  },

  // Admin Draft me manually badal sakta hai (regenerate karne par bhi bache rehte hain)
  adjustments: {
    bonus: n, otherEarning: n, advance: n, otherDeduction: n, note: String
  },

  tdsPercent: n,
  gross: n,
  totalDeductions: n,
  netPay: n,

  status: { type: String, enum: ['Draft', 'Approved', 'Paid'], default: 'Draft' },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,

  payment: {
    method: { type: String, enum: ['Cash', 'Bank Transfer', 'UPI', 'Cheque'] },
    reference: String,
    paidOn: Date,
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },

  remarks: String,
  generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

// ek user ki ek mahine me ek hi payslip
PayrollSchema.index({ userId: 1, month: 1 }, { unique: true });
PayrollSchema.index({ month: 1, status: 1 });

module.exports = mongoose.models.Payroll || mongoose.model('Payroll', PayrollSchema);