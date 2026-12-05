const mongoose = require('mongoose');

const money = { type: Number, default: 0, min: 0 };
const percent = { type: Number, default: 0, min: 0, max: 100 };

const SalaryStructureSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },

  // Monthly = fixed salary | Daily = per din rate | ShareOnly = sirf consultant share
  salaryType: { type: String, enum: ['Monthly', 'Daily', 'ShareOnly'], default: 'Monthly' },

  basic: money,            // Monthly me mahine ki basic, Daily me per din ka rate
  hra: money,
  da: money,
  otherAllowance: money,

  overtimeRatePerHour: money,                    // 0 = overtime nahi milega
  paidLeave: { type: Boolean, default: true },   // On Leave din ki salary katni hai ya nahi
  lateMarksPerHalfDay: { type: Number, default: 0, min: 0 }, // 0 = off, 3 = har 3 late par aadha din kategaa

  // Deductions
  pfPercent: percent,          // basic ka %
  professionalTax: money,      // fixed
  tdsPercent: percent,         // gross ka %
  otherDeduction: money,       // fixed

  // Consultant / Doctor share
  opdSharePercent: percent,        // OPD ki paid visits ka %
  procedureSharePercent: percent,  // surgeon ke Completed procedures ka %

  bank: {
    accountHolder: String,
    bankName: String,
    accountNumber: String,
    ifsc: String
  },

  effectiveFrom: { type: Date },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.models.SalaryStructure || mongoose.model('SalaryStructure', SalaryStructureSchema);