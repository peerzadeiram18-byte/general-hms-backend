const mongoose = require('mongoose');

const PatientInsuranceSchema = new mongoose.Schema({
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'InsuranceProvider', required: true }, // insurance company
  tpaId: { type: mongoose.Schema.Types.ObjectId, ref: 'InsuranceProvider' },                       // TPA (optional)

  policyNumber: { type: String, required: true, trim: true },
  memberId: { type: String, trim: true },            // TPA / health card number
  policyHolderName: String,
  relationToPatient: { type: String, enum: ['Self', 'Spouse', 'Child', 'Parent', 'Other'], default: 'Self' },
  planName: String,

  validFrom: Date,
  validTo: { type: Date, required: true },

  sumInsured: { type: Number, default: 0, min: 0 },
  coPayPercent: { type: Number, default: 0, min: 0, max: 100 },
  roomRentLimitPerDay: { type: Number, default: 0, min: 0 },

  isPrimary: { type: Boolean, default: false },
  status: { type: String, enum: ['Active', 'Expired', 'Inactive'], default: 'Active' },
  notes: String
}, { timestamps: true });

// ek hi policy family ke alag-alag patients ke liye ho sakti hai, isliye patientId bhi key me hai
PatientInsuranceSchema.index({ providerId: 1, policyNumber: 1, patientId: 1 }, { unique: true });
PatientInsuranceSchema.index({ patientId: 1, status: 1 });

module.exports = mongoose.models.PatientInsurance || mongoose.model('PatientInsurance', PatientInsuranceSchema);