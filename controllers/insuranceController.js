const mongoose = require('mongoose');
const InsuranceProvider = require('../models/InsuranceProvider');
const PatientInsurance = require('../models/PatientInsurance');
const InsuranceClaim = require('../models/InsuranceClaim');

/* ------------------------- HELPERS ------------------------- */

// Purane models (Patient, Bill, Payment, IPDAdmission) naam se lete hain
const M = (name) => mongoose.models[name];

// ⚠️ agar tumhare auth middleware me user id alag key me hai to yaha badlo
const getUid = (req) => req.user?._id || req.user?.id || req.user?.userId;

const isId = (v) => mongoose.isValidObjectId(v);
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Ye record pehle se maujood hai (duplicate)' });
    const code = err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500;
    res.status(code).json({ success: false, message: err.message });
  }
};

const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });

// Patient ko claim ka update bhejna (notification module ho to, warna ignore)
const tryNotify = async (claim, title, message) => {
  try {
    const { notify } = require('../routes/notification');
    const p = await M('Patient').findById(claim.patientId).select('userId contactNumber').lean();
    if (!p) return;
    const ch = (process.env.NOTIFY_PATIENT_CHANNELS || 'sms').toLowerCase().split(',').map((s) => s.trim());
    await notify({
      userId: p.userId, patientId: p._id, phone: p.contactNumber, type: 'General', title, message,
      refModel: 'InsuranceClaim', refId: claim._id,
      channels: { inApp: true, sms: ch.includes('sms'), whatsapp: ch.includes('whatsapp') }
    });
  } catch (e) { /* ignore */ }
};

// Policy me ab tak kitna use ho chuka (Settled = settledAmount, Approved = approvedAmount)
const policyUsage = async (policyId) => {
  const [r] = await InsuranceClaim.aggregate([
    { $match: { patientInsuranceId: new mongoose.Types.ObjectId(policyId), status: { $in: ['Approved', 'Partially Approved', 'Settled'] } } },
    { $group: { _id: null, used: { $sum: { $cond: [{ $eq: ['$status', 'Settled'] }, '$settledAmount', '$approvedAmount'] } } } }
  ]);
  return round2(r?.used || 0);
};

const expirePolicies = () =>
  PatientInsurance.updateMany({ status: 'Active', validTo: { $lt: startOfDay() } }, { status: 'Expired' });

const nextClaimNumber = async () => {
  const d = new Date();
  const prefix = `CLM-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}-`;
  const last = await InsuranceClaim.findOne({ claimNumber: new RegExp('^' + prefix) }).sort({ claimNumber: -1 }).select('claimNumber').lean();
  const seq = last ? Number(last.claimNumber.split('-')[2]) + 1 : 1;
  return prefix + String(seq).padStart(4, '0');
};

/* ------------------------- PROVIDERS ------------------------- */

exports.createProvider = wrap(async (req, res) => {
  const { name, type, code, contactPerson, phone, email, address, notes } = req.body;
  if (!name) return bad(res, 'name required hai');
  const data = await InsuranceProvider.create({ name, type, code, contactPerson, phone, email, address, notes });
  res.status(201).json({ success: true, data });
});

// GET /providers?type=TPA&active=true&q=star
exports.getProviders = wrap(async (req, res) => {
  const { type, active, q } = req.query;
  const filter = {};
  if (type) filter.type = type;
  if (active === 'true') filter.isActive = true;
  if (q) filter.name = new RegExp(escapeRegex(q), 'i');
  const data = await InsuranceProvider.find(filter).sort({ name: 1 });
  res.json({ success: true, data });
});

exports.updateProvider = wrap(async (req, res) => {
  const { name, type, code, contactPerson, phone, email, address, notes, isActive } = req.body;
  const data = await InsuranceProvider.findByIdAndUpdate(
    req.params.id,
    { name, type, code, contactPerson, phone, email, address, notes, isActive },
    { new: true, runValidators: true, omitUndefined: true }
  );
  if (!data) return bad(res, 'Provider not found', 404);
  res.json({ success: true, data });
});

exports.deleteProvider = wrap(async (req, res) => {
  const id = req.params.id;
  const used =
    (await PatientInsurance.exists({ $or: [{ providerId: id }, { tpaId: id }] })) ||
    (await InsuranceClaim.exists({ $or: [{ providerId: id }, { tpaId: id }] }));
  if (used) {
    await InsuranceProvider.findByIdAndUpdate(id, { isActive: false });
    return res.json({ success: true, message: 'Provider policy/claim me use hua hai, isliye delete ki jagah inactive kar diya' });
  }
  const data = await InsuranceProvider.findByIdAndDelete(id);
  if (!data) return bad(res, 'Provider not found', 404);
  res.json({ success: true, message: 'Provider deleted' });
});

/* ------------------------- PATIENT POLICIES ------------------------- */

const POLICY_FIELDS = [
  'providerId', 'tpaId', 'policyNumber', 'memberId', 'policyHolderName', 'relationToPatient', 'planName',
  'validFrom', 'validTo', 'sumInsured', 'coPayPercent', 'roomRentLimitPerDay', 'isPrimary', 'status', 'notes'
];

exports.createPolicy = wrap(async (req, res) => {
  const { patientId, providerId, tpaId, policyNumber, validFrom, validTo } = req.body;
  if (!isId(patientId) || !isId(providerId) || !policyNumber || !validTo) {
    return bad(res, 'patientId, providerId, policyNumber aur validTo required hain');
  }
  if (validFrom && new Date(validFrom) > new Date(validTo)) return bad(res, 'validFrom, validTo se pehle hona chahiye');

  const [patient, provider] = await Promise.all([
    M('Patient').findById(patientId).select('_id'),
    InsuranceProvider.findById(providerId)
  ]);
  if (!patient) return bad(res, 'Patient not found', 404);
  if (!provider || !provider.isActive) return bad(res, 'Insurance provider nahi mila ya inactive hai');
  if (tpaId) {
    if (!isId(tpaId) || !(await InsuranceProvider.exists({ _id: tpaId }))) return bad(res, 'TPA nahi mila');
  }

  const doc = { patientId };
  POLICY_FIELDS.forEach((f) => { if (req.body[f] !== undefined && req.body[f] !== '') doc[f] = req.body[f]; });
  const data = await PatientInsurance.create(doc);

  if (data.isPrimary) {
    await PatientInsurance.updateMany({ patientId, _id: { $ne: data._id } }, { isPrimary: false });
  }
  res.status(201).json({ success: true, data });
});

// GET /policies?patientId=&providerId=&status=&q=policyNo
exports.getPolicies = wrap(async (req, res) => {
  await expirePolicies();
  const { patientId, providerId, status, q } = req.query;
  const filter = {};
  if (patientId) filter.patientId = patientId;
  if (providerId) filter.providerId = providerId;
  if (status) filter.status = status;
  if (q) filter.policyNumber = new RegExp(escapeRegex(q), 'i');

  const data = await PatientInsurance.find(filter)
    .populate('patientId', 'fullName patientId contactNumber')
    .populate('providerId', 'name type')
    .populate('tpaId', 'name')
    .sort({ isPrimary: -1, createdAt: -1 })
    .limit(500);
  res.json({ success: true, data });
});

exports.getPolicy = wrap(async (req, res) => {
  await expirePolicies();
  const data = await PatientInsurance.findById(req.params.id)
    .populate('patientId', 'fullName patientId contactNumber')
    .populate('providerId', 'name type')
    .populate('tpaId', 'name');
  if (!data) return bad(res, 'Policy not found', 404);

  const used = await policyUsage(data._id);
  res.json({
    success: true,
    data,
    usage: { sumInsured: data.sumInsured, used, remaining: Math.max(0, round2(data.sumInsured - used)) }
  });
});

exports.updatePolicy = wrap(async (req, res) => {
  const p = await PatientInsurance.findById(req.params.id);
  if (!p) return bad(res, 'Policy not found', 404);

  POLICY_FIELDS.forEach((f) => { if (req.body[f] !== undefined) p.set(f, req.body[f] === '' ? undefined : req.body[f]); });
  if (p.validFrom && p.validTo && p.validFrom > p.validTo) return bad(res, 'validFrom, validTo se pehle hona chahiye');
  await p.save();

  if (p.isPrimary) {
    await PatientInsurance.updateMany({ patientId: p.patientId, _id: { $ne: p._id } }, { isPrimary: false });
  }
  res.json({ success: true, data: p });
});

exports.deletePolicy = wrap(async (req, res) => {
  const id = req.params.id;
  if (await InsuranceClaim.exists({ patientInsuranceId: id })) {
    await PatientInsurance.findByIdAndUpdate(id, { status: 'Inactive' });
    return res.json({ success: true, message: 'Is policy pe claims hain, isliye delete ki jagah Inactive kar di' });
  }
  const data = await PatientInsurance.findByIdAndDelete(id);
  if (!data) return bad(res, 'Policy not found', 404);
  res.json({ success: true, message: 'Policy deleted' });
});

/* ------------------------- CLAIMS ------------------------- */

const EDITABLE_STATUS = ['Draft', 'Pre-Auth Requested', 'Pre-Auth Approved', 'Pre-Auth Rejected', 'Submitted', 'Under Review', 'Query Raised'];
const PREAUTH_STATUS = ['Draft', 'Pre-Auth Requested', 'Pre-Auth Approved', 'Pre-Auth Rejected'];

const pushHistory = (claim, status, note, req) => {
  claim.history.push({ status, note, changedBy: getUid(req), changedAt: new Date() });
};

// POST /claims
// { patientInsuranceId, claimType:'Cashless'|'Reimbursement', ipdAdmissionId?, visitId?, billId?,
//   diagnosis?, claimedAmount?, admissionDate?, dischargeDate?, notes? }
exports.createClaim = wrap(async (req, res) => {
  const { patientInsuranceId, ipdAdmissionId, billId, claimType, diagnosis, admissionDate, dischargeDate, notes } = req.body;
  let { visitId, claimedAmount } = req.body;

  if (!isId(patientInsuranceId)) return bad(res, 'patientInsuranceId required hai');
  if (!['Cashless', 'Reimbursement'].includes(claimType)) return bad(res, 'claimType: Cashless ya Reimbursement');

  await expirePolicies();
  const policy = await PatientInsurance.findById(patientInsuranceId);
  if (!policy) return bad(res, 'Policy not found', 404);
  if (policy.status !== 'Active' || policy.validTo < startOfDay()) return bad(res, 'Policy Active/valid nahi hai');

  // IPD admission (agar diya ho)
  let admission = null;
  if (ipdAdmissionId) {
    if (!M('IPDAdmission')) return bad(res, 'IPDAdmission model load nahi hua', 500);
    admission = await M('IPDAdmission').findById(ipdAdmissionId).lean();
    if (!admission || String(admission.patientId) !== String(policy.patientId)) {
      return bad(res, 'IPD admission is patient ka nahi hai ya mila nahi');
    }
    visitId = visitId || admission.visitId;
  }

  // Bill (agar diya ho)
  let bill = null;
  if (billId) {
    if (!M('Bill')) return bad(res, 'Bill model load nahi hua', 500);
    bill = await M('Bill').findById(billId).lean();
    if (!bill || String(bill.patient_id_ref) !== String(policy.patientId)) return bad(res, 'Bill is patient ka nahi hai ya mila nahi');

    const dup = await InsuranceClaim.findOne({ billId, status: { $nin: ['Rejected', 'Cancelled'] } }).select('claimNumber');
    if (dup) return bad(res, `Is bill par claim ${dup.claimNumber} pehle se chal rahi hai`, 409);
  }

  claimedAmount = Number(claimedAmount ?? bill?.total_amount);
  if (!(claimedAmount > 0)) return bad(res, 'claimedAmount required hai (ya billId do)');

  // sum insured warning
  let warning;
  if (policy.sumInsured > 0) {
    const remaining = policy.sumInsured - (await policyUsage(policy._id));
    if (claimedAmount > remaining) warning = `Claimed amount policy ke bache hue sum insured (${round2(remaining)}) se zyada hai`;
  }

  let claim;
  for (let i = 0; i < 5; i++) {
    try {
      claim = await InsuranceClaim.create({
        claimNumber: await nextClaimNumber(),
        patientId: policy.patientId,
        patientInsuranceId: policy._id,
        providerId: policy.providerId,
        tpaId: policy.tpaId,
        ipdAdmissionId, visitId, billId,
        claimType, diagnosis,
        admissionDate: admissionDate || admission?.admissionDate,
        dischargeDate: dischargeDate || admission?.actualDischargeDate,
        claimedAmount: round2(claimedAmount),
        notes,
        createdBy: getUid(req),
        history: [{ status: 'Draft', note: 'Claim created', changedBy: getUid(req) }]
      });
      break;
    } catch (e) {
      if (e.code !== 11000 || i === 4) throw e; // claimNumber clash => dobara try
    }
  }

  res.status(201).json({ success: true, data: claim, warning });
});

// GET /claims?status=&patientId=&providerId=&claimType=&from=&to=&q=CLM-&page=1&limit=20
exports.getClaims = wrap(async (req, res) => {
  const { status, patientId, providerId, claimType, from, to, q } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Number(req.query.limit) || 20);

  const filter = {};
  if (status) filter.status = status;
  if (patientId) filter.patientId = patientId;
  if (providerId) filter.providerId = providerId;
  if (claimType) filter.claimType = claimType;
  if (q) filter.claimNumber = new RegExp(escapeRegex(q), 'i');
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = startOfDay(from);
    if (to) filter.createdAt.$lte = endOfDay(to);
  }

  const [data, total] = await Promise.all([
    InsuranceClaim.find(filter)
      .select('-history -documents')
      .populate('patientId', 'fullName patientId')
      .populate('providerId', 'name')
      .populate('tpaId', 'name')
      .populate('patientInsuranceId', 'policyNumber memberId')
      .populate('billId', 'billId total_amount balance_due payment_status')
      .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    InsuranceClaim.countDocuments(filter)
  ]);
  res.json({ success: true, data, total, page, limit });
});

exports.getClaim = wrap(async (req, res) => {
  const data = await InsuranceClaim.findById(req.params.id)
    .populate('patientId', 'fullName patientId contactNumber')
    .populate('providerId', 'name type phone email')
    .populate('tpaId', 'name phone email')
    .populate('patientInsuranceId', 'policyNumber memberId sumInsured coPayPercent roomRentLimitPerDay validTo')
    .populate('billId', 'billId total_amount amount_paid balance_due payment_status')
    .populate('history.changedBy', 'name')
    .populate('documents.uploadedBy', 'name');
  if (!data) return bad(res, 'Claim not found', 404);
  res.json({ success: true, data });
});

// PUT /claims/:id  (details edit; Approved/Settled ke baad nahi)
exports.updateClaim = wrap(async (req, res) => {
  const c = await InsuranceClaim.findById(req.params.id);
  if (!c) return bad(res, 'Claim not found', 404);
  if (!EDITABLE_STATUS.includes(c.status)) return bad(res, `${c.status} claim edit nahi hoti`);

  const { diagnosis, admissionDate, dischargeDate, notes, claimedAmount, claimType } = req.body;
  if (diagnosis !== undefined) c.diagnosis = diagnosis;
  if (admissionDate !== undefined) c.admissionDate = admissionDate || undefined;
  if (dischargeDate !== undefined) c.dischargeDate = dischargeDate || undefined;
  if (notes !== undefined) c.notes = notes;
  if (claimType !== undefined) {
    if (!['Cashless', 'Reimbursement'].includes(claimType)) return bad(res, 'claimType galat hai');
    c.claimType = claimType;
  }
  if (claimedAmount !== undefined) {
    if (!(Number(claimedAmount) > 0)) return bad(res, 'claimedAmount 0 se zyada hona chahiye');
    c.claimedAmount = round2(claimedAmount);
  }
  await c.save();
  res.json({ success: true, data: c });
});

// DELETE /claims/:id  (sirf Draft / Cancelled)
exports.deleteClaim = wrap(async (req, res) => {
  const c = await InsuranceClaim.findById(req.params.id);
  if (!c) return bad(res, 'Claim not found', 404);
  if (!['Draft', 'Cancelled'].includes(c.status)) return bad(res, 'Sirf Draft ya Cancelled claim delete hoti hai. Baaki ko Cancel karo');
  await c.deleteOne();
  res.json({ success: true, message: 'Claim deleted' });
});

// PATCH /claims/:id/preauth  (sirf Cashless)
// { status:'Requested'|'Approved'|'Rejected', requestedAmount?, approvedAmount?, referenceNumber?, note? }
exports.updatePreAuth = wrap(async (req, res) => {
  const c = await InsuranceClaim.findById(req.params.id);
  if (!c) return bad(res, 'Claim not found', 404);
  if (c.claimType !== 'Cashless') return bad(res, 'Pre-authorization sirf Cashless claim me hota hai');
  if (!PREAUTH_STATUS.includes(c.status)) return bad(res, `${c.status} claim me pre-auth change nahi ho sakta`);

  const { status, requestedAmount, approvedAmount, referenceNumber, note } = req.body;
  if (!['Requested', 'Approved', 'Rejected'].includes(status)) return bad(res, 'status: Requested, Approved ya Rejected');

  if (referenceNumber !== undefined) c.set('preAuth.referenceNumber', referenceNumber);

  if (status === 'Requested') {
    c.set('preAuth.status', 'Requested');
    c.set('preAuth.requestedAmount', round2(requestedAmount ?? c.claimedAmount));
    c.set('preAuth.requestedOn', new Date());
    c.status = 'Pre-Auth Requested';
  } else if (status === 'Approved') {
    if (!(Number(approvedAmount) > 0)) return bad(res, 'Approved ke liye approvedAmount required hai');
    c.set('preAuth.status', 'Approved');
    c.set('preAuth.approvedAmount', round2(approvedAmount));
    c.set('preAuth.respondedOn', new Date());
    c.status = 'Pre-Auth Approved';
  } else {
    c.set('preAuth.status', 'Rejected');
    c.set('preAuth.respondedOn', new Date());
    c.status = 'Pre-Auth Rejected';
  }

  pushHistory(c, c.status, note, req);
  await c.save();
  res.json({ success: true, data: c });
});

// PATCH /claims/:id/status
// { status:'Submitted'|'Under Review'|'Query Raised'|'Approved'|'Partially Approved'|'Rejected'|'Cancelled',
//   approvedAmount?, rejectionReason?, note? }
exports.updateStatus = wrap(async (req, res) => {
  const c = await InsuranceClaim.findById(req.params.id);
  if (!c) return bad(res, 'Claim not found', 404);
  if (['Settled', 'Cancelled'].includes(c.status)) return bad(res, `${c.status} claim ka status change nahi hota`);

  const { status, approvedAmount, rejectionReason, note } = req.body;
  const allowed = ['Submitted', 'Under Review', 'Query Raised', 'Approved', 'Partially Approved', 'Rejected', 'Cancelled'];
  if (!allowed.includes(status)) {
    return bad(res, `status in me se ek ho: ${allowed.join(', ')} (Settled ke liye /settle, pre-auth ke liye /preauth use karo)`);
  }
  if (c.status === 'Rejected' && status !== 'Cancelled' && status !== 'Under Review') {
    return bad(res, 'Rejected claim ko sirf Under Review (appeal) ya Cancelled kar sakte ho');
  }

  if (status === 'Approved' || status === 'Partially Approved') {
    const amt = round2(approvedAmount ?? (status === 'Approved' ? c.claimedAmount : NaN));
    if (!(amt > 0)) return bad(res, 'approvedAmount required hai');
    if (amt > c.claimedAmount) return bad(res, 'approvedAmount, claimedAmount se zyada nahi ho sakta');
    if (status === 'Partially Approved' && amt >= c.claimedAmount) return bad(res, 'Partially Approved me approvedAmount, claimedAmount se kam hona chahiye');

    c.approvedAmount = amt;
    c.rejectionReason = undefined;
    // bill me se patient ko kitna dena hai
    let billTotal = c.claimedAmount;
    if (c.billId && M('Bill')) {
      const b = await M('Bill').findById(c.billId).select('total_amount').lean();
      if (b) billTotal = b.total_amount;
    }
    c.patientPayable = Math.max(0, round2(billTotal - amt));
  }

  if (status === 'Rejected') {
    if (!rejectionReason) return bad(res, 'Rejected ke liye rejectionReason required hai');
    c.rejectionReason = rejectionReason;
    c.approvedAmount = 0;
    c.patientPayable = 0;
  }

  c.status = status;
  pushHistory(c, status, note || rejectionReason, req);
  await c.save();

  if (status === 'Approved' || status === 'Partially Approved') {
    await tryNotify(c, 'Insurance claim approved', `Your insurance claim ${c.claimNumber} has been ${status.toLowerCase()} for Rs. ${c.approvedAmount}.`);
  } else if (status === 'Rejected') {
    await tryNotify(c, 'Insurance claim rejected', `Your insurance claim ${c.claimNumber} was rejected. Reason: ${rejectionReason}. Please contact the hospital desk.`);
  }

  res.json({ success: true, data: c });
});

// POST /claims/:id/settle  { settledAmount, settlementDate?, settlementReference?, note? }
// Bill ka payment (External_Reference) aur balance apne aap update hota hai
exports.settleClaim = wrap(async (req, res) => {
  const c = await InsuranceClaim.findById(req.params.id);
  if (!c) return bad(res, 'Claim not found', 404);
  if (!['Approved', 'Partially Approved'].includes(c.status)) return bad(res, 'Settle sirf Approved / Partially Approved claim hoti hai');

  const { settlementDate, settlementReference, note } = req.body;
  const settled = round2(req.body.settledAmount);
  if (!(settled > 0)) return bad(res, 'settledAmount required hai');
  if (settled > c.approvedAmount) return bad(res, 'settledAmount, approvedAmount se zyada nahi ho sakta');

  // Bill update
  let paymentId;
  if (c.billId) {
    const Bill = M('Bill');
    const Payment = M('Payment');
    if (!Bill || !Payment) return bad(res, 'Bill/Payment model load nahi hua', 500);

    const bill = await Bill.findById(c.billId);
    if (!bill) return bad(res, 'Linked bill nahi mila', 404);
    if (settled > bill.balance_due) {
      return bad(res, `Settled amount bill ke balance (${bill.balance_due}) se zyada hai. Pehle bill ka balance check karo`);
    }

    const payment = await Payment.create({
      bill_id_ref: bill._id,
      payment_date: settlementDate ? new Date(settlementDate) : new Date(),
      amount_paid: settled,
      payment_method: 'External_Reference',
      received_by_user_id_ref: getUid(req)
    });
    paymentId = payment._id;

    bill.amount_paid = round2((bill.amount_paid || 0) + settled);
    bill.balance_due = Math.max(0, round2(bill.total_amount - bill.amount_paid));
    bill.payment_status = bill.balance_due <= 0 ? 'Paid' : bill.amount_paid > 0 ? 'Partial' : 'Pending';
    await bill.save();
  }

  c.settledAmount = settled;
  c.shortfallAmount = Math.max(0, round2(c.approvedAmount - settled));
  c.settlement = {
    date: settlementDate ? new Date(settlementDate) : new Date(),
    reference: settlementReference,
    paymentId
  };
  c.status = 'Settled';
  pushHistory(c, 'Settled', note || `Settled Rs. ${settled}${settlementReference ? ` (Ref: ${settlementReference})` : ''}`, req);
  await c.save();

  await tryNotify(c, 'Insurance claim settled', `Your insurance claim ${c.claimNumber} has been settled (Rs. ${settled}).`);
  res.json({ success: true, data: c, billUpdated: !!c.billId });
});

// POST /claims/:id/documents  { name, fileUrl }
exports.addDocument = wrap(async (req, res) => {
  const { name, fileUrl } = req.body;
  if (!name || !fileUrl) return bad(res, 'name aur fileUrl required hain');
  const c = await InsuranceClaim.findById(req.params.id);
  if (!c) return bad(res, 'Claim not found', 404);

  c.documents.push({ name, fileUrl, uploadedBy: getUid(req) });
  await c.save();
  res.status(201).json({ success: true, data: c.documents });
});

// DELETE /claims/:id/documents/:docId
exports.deleteDocument = wrap(async (req, res) => {
  const c = await InsuranceClaim.findById(req.params.id);
  if (!c) return bad(res, 'Claim not found', 404);
  const doc = c.documents.id(req.params.docId);
  if (!doc) return bad(res, 'Document not found', 404);
  doc.deleteOne();
  await c.save();
  res.json({ success: true, data: c.documents });
});

// GET /summary?from=2026-11-01&to=2026-11-30
exports.getSummary = wrap(async (req, res) => {
  const { from, to } = req.query;
  const match = {};
  if (from || to) {
    match.createdAt = {};
    if (from) match.createdAt.$gte = startOfDay(from);
    if (to) match.createdAt.$lte = endOfDay(to);
  }

  const [r] = await InsuranceClaim.aggregate([
    { $match: match },
    {
      $facet: {
        totals: [{
          $group: {
            _id: null,
            claims: { $sum: 1 },
            claimed: { $sum: '$claimedAmount' },
            approved: { $sum: '$approvedAmount' },
            settled: { $sum: '$settledAmount' },
            outstanding: { $sum: { $cond: [{ $in: ['$status', ['Approved', 'Partially Approved']] }, '$approvedAmount', 0] } }
          }
        }],
        byStatus: [{
          $group: {
            _id: '$status', count: { $sum: 1 },
            claimed: { $sum: '$claimedAmount' }, approved: { $sum: '$approvedAmount' }, settled: { $sum: '$settledAmount' }
          }
        }],
        byProvider: [
          { $group: { _id: '$providerId', claims: { $sum: 1 }, claimed: { $sum: '$claimedAmount' }, settled: { $sum: '$settledAmount' } } },
          { $lookup: { from: 'insuranceproviders', localField: '_id', foreignField: '_id', as: 'p' } },
          { $project: { _id: 0, providerId: '$_id', name: { $arrayElemAt: ['$p.name', 0] }, claims: 1, claimed: 1, settled: 1 } },
          { $sort: { claimed: -1 } }
        ]
      }
    }
  ]);

  res.json({ success: true, totals: r.totals[0] || {}, byStatus: r.byStatus, byProvider: r.byProvider });
});