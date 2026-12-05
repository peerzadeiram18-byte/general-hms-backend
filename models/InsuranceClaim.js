const mongoose = require('mongoose');

const HistorySchema = new mongoose.Schema({
  status: String,
  note: String,
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  changedAt: { type: Date, default: Date.now }
}, { _id: false });

const DocumentSchema = new mongoose.Schema({
  name: { type: String, required: true },      // jaise "Discharge Summary", "Aadhaar", "Final Bill"
  fileUrl: { type: String, required: true },   // tumhari existing upload API se mila URL/path
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  uploadedAt: { type: Date, default: Date.now }
});

const InsuranceClaimSchema = new mongoose.Schema({
  claimNumber: { type: String, required: true, unique: true },   // CLM-202612-0001

  patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true },
  patientInsuranceId: { type: mongoose.Schema.Types.ObjectId, ref: 'PatientInsurance', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'InsuranceProvider', required: true },
  tpaId: { type: mongoose.Schema.Types.ObjectId, ref: 'InsuranceProvider' },

  ipdAdmissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'IPDAdmission' },
  visitId: { type: mongoose.Schema.Types.ObjectId, ref: 'Visit' },
  billId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bill' },

  claimType: { type: String, enum: ['Cashless', 'Reimbursement'], required: true },
  diagnosis: String,
  admissionDate: Date,
  dischargeDate: Date,

  preAuth: {
    status: { type: String, enum: ['Not Required', 'Requested', 'Approved', 'Rejected'], default: 'Not Required' },
    referenceNumber: String,
    requestedAmount: { type: Number, default: 0 },
    approvedAmount: { type: Number, default: 0 },
    requestedOn: Date,
    respondedOn: Date
  },

  claimedAmount: { type: Number, required: true, min: 0 },
  approvedAmount: { type: Number, default: 0 },
  settledAmount: { type: Number, default: 0 },
  shortfallAmount: { type: Number, default: 0 },   // approved - settled
  patientPayable: { type: Number, default: 0 },    // bill me se jo patient ko dena hai

  status: {
    type: String,
    enum: [
      'Draft', 'Pre-Auth Requested', 'Pre-Auth Approved', 'Pre-Auth Rejected',
      'Submitted', 'Under Review', 'Query Raised',
      'Approved', 'Partially Approved', 'Rejected', 'Settled', 'Cancelled'
    ],
    default: 'Draft'
  },
  rejectionReason: String,

  settlement: {
    date: Date,
    reference: String,                                              // UTR / cheque no.
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' }
  },

  documents: [DocumentSchema],
  history: [HistorySchema],
  notes: String,
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

InsuranceClaimSchema.index({ status: 1, createdAt: -1 });
InsuranceClaimSchema.index({ patientId: 1 });
InsuranceClaimSchema.index({ billId: 1 });

module.exports = mongoose.models.InsuranceClaim || mongoose.model('InsuranceClaim', InsuranceClaimSchema);