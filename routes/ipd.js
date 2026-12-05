// const express = require('express');
// const router = express.Router();
// const ipdController = require('../controllers/IPDAdmission');

// router.post('/admissions', ipdController.createIPDAdmission);
// router.get('/admissions/:patientId', ipdController.getIPDAdmissionsByPatient);
// router.put('/admissions/:id/discharge', ipdController.dischargeIPDAdmission);
// router.post('/reports', ipdController.createDailyProgressReport);
// router.get('/reports', ipdController.getDailyReportsByAdmission);
// router.get('/reports/:ipdAdmissionId', ipdController.getDailyReportsByAdmission);
// router.put("/reports/:id",ipdController.updateDailyReport);

// router.delete("/reports/:id", ipdController.deleteDailyReport);

// module.exports = router;


const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const ipdController = require('../controllers/IPDAdmission');

// ✅ NEW: Saare IPD admissions (default: jo abhi Admitted hain)
// GET /api/ipd/admissions?status=Admitted | Discharged | Transferred | all
router.get('/admissions', async (req, res) => {
  try {
    const Admission = mongoose.models.IPDAdmission;
    if (!Admission) {
      return res.status(500).json({ success: false, message: 'IPDAdmission model load nahi hua' });
    }

    const { status } = req.query;
    const filter = {};
    if (!status) filter.status = 'Admitted';
    else if (status !== 'all') filter.status = status;

    const admissions = await Admission.find(filter)
      .sort({ admissionDate: -1 })
      .limit(500)
      .populate('patientId', 'fullName patientId age gender contactNumber')
      .populate('wardId', 'name')
      .populate('roomCategoryId', 'name')
      .populate({ path: 'admittingDoctorId', select: 'userId', populate: { path: 'userId', select: 'name' } })
      .lean();

    res.json({ success: true, count: admissions.length, admissions });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ✅ Jin patients ke liye doctor ne IPD admission advice ki hai aur admission abhi nahi hui
// GET /api/ipd/pending-admissions?days=30
router.get('/pending-admissions', async (req, res) => {
  try {
    const OPD = mongoose.models.OPDConsultation;
    const Admission = mongoose.models.IPDAdmission;
    if (!OPD || !Admission) {
      return res.status(500).json({ success: false, message: 'OPDConsultation / IPDAdmission model load nahi hua' });
    }

    // default: pichle 30 din ki advice (purani advice list me hamesha na atki rahe)
    const days = Math.max(1, Number(req.query.days) || 30);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const advised = await OPD.find({ admissionAdvice: true, consultationDateTime: { $gte: since } })
      .sort({ consultationDateTime: -1 })
      .populate('patientId', 'fullName patientId age gender contactNumber')
      .populate({ path: 'doctorId', select: 'userId', populate: { path: 'userId', select: 'name' } })
      .lean();

    // ek visit ki sirf sabse nayi advice
    const seen = new Set();
    const unique = [];
    for (const c of advised) {
      const key = String(c.visitId);
      if (seen.has(key) || !c.patientId) continue;
      seen.add(key);
      unique.push(c);
    }

    // jin visits ki IPD admission ban chuki hai unhe hata do
    const admitted = await Admission.find({ visitId: { $in: unique.map((c) => c.visitId) } })
      .select('visitId')
      .lean();
    const done = new Set(admitted.map((a) => String(a.visitId)));

    const pending = unique
      .filter((c) => !done.has(String(c.visitId)))
      .map((c) => ({
        consultationId: String(c._id),
        visitId: String(c.visitId),
        patientDbId: String(c.patientId._id),
        patientName: c.patientId.fullName,
        patientCode: c.patientId.patientId,
        age: c.patientId.age,
        gender: c.patientId.gender,
        contactNumber: c.patientId.contactNumber,
        admittingDoctorId: c.doctorId?._id ? String(c.doctorId._id) : '',
        doctorName: c.doctorId?.userId?.name || '',
        diagnosis: c.diagnosis || '',
        chiefComplaint: c.chiefComplaint || '',
        adviceDate: c.consultationDateTime
      }));

    res.json({ success: true, count: pending.length, pending });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------- PURANE ROUTES (bilkul waise hi) ----------
router.post('/admissions', ipdController.createIPDAdmission);
router.get('/admissions/:patientId', ipdController.getIPDAdmissionsByPatient);
router.put('/admissions/:id/discharge', ipdController.dischargeIPDAdmission);
router.post('/reports', ipdController.createDailyProgressReport);
router.get('/reports', ipdController.getDailyReportsByAdmission);
router.get('/reports/:ipdAdmissionId', ipdController.getDailyReportsByAdmission);
router.put("/reports/:id",ipdController.updateDailyReport);

router.delete("/reports/:id", ipdController.deleteDailyReport);

module.exports = router;