const mongoose = require('mongoose');

const InsuranceProviderSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  type: { type: String, enum: ['Insurance Company', 'TPA', 'Government Scheme'], default: 'Insurance Company' },
  code: { type: String, trim: true },
  contactPerson: String,
  phone: String,
  email: String,
  address: String,
  notes: String,
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.models.InsuranceProvider || mongoose.model('InsuranceProvider', InsuranceProviderSchema);