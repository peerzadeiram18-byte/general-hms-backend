const mongoose = require('mongoose');

const AuditLogSchema = new mongoose.Schema({
  // kaun
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  userName: String,
  userRole: String,
  userEmail: String,

  // kya
  action: { type: String, required: true },   // CREATE, UPDATE, DELETE, LOGIN, LOGIN_FAILED, ACCESS_DENIED, REQUEST, VIEW, EXPORT
  source: { type: String, enum: ['Data', 'Request'], default: 'Data' },
  module: String,                             // Patient, Billing, IPD, Attendance...
  collectionName: String,                     // Mongoose model ka naam
  recordId: String,
  description: String,

  // purani / nayi value (update me sirf badle hue fields)
  oldValue: mongoose.Schema.Types.Mixed,
  newValue: mongoose.Schema.Types.Mixed,
  changedFields: [String],

  // kahan se
  method: String,
  endpoint: String,
  statusCode: Number,
  ip: String,
  userAgent: String
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ userId: 1, createdAt: -1 });
AuditLogSchema.index({ module: 1, action: 1, createdAt: -1 });
AuditLogSchema.index({ recordId: 1, createdAt: -1 });

// Audit log read-only hai: edit / delete nahi ho sakta (app level)
const block = function () {
  throw new Error('Audit logs read-only hain, inhe edit ya delete nahi kiya ja sakta');
};
['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'findOneAndDelete', 'deleteMany']
  .forEach((op) => AuditLogSchema.pre(op, block));
AuditLogSchema.pre('deleteOne', { document: false, query: true }, block);
AuditLogSchema.pre('deleteOne', { document: true, query: false }, block);
AuditLogSchema.pre('save', function () { if (!this.isNew) block(); });

module.exports = mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema);