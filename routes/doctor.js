const express = require('express');
const router = express.Router();

const { 
    createOPDConsultationHandler, getCompletedRadiologyReports,admitAfterReview, getVisitOPDConsultationsHandler,getPatientOPDConsultationsHandler,getAssignedVisitsForDoctorHandler,getDoctorsBySpecialty} = require('../controllers/doctor');

router.get('/visits/doctor/:doctorId', getAssignedVisitsForDoctorHandler);

router.post('/opd-consultations', createOPDConsultationHandler);
router.get('/opd-consultations/:patientId', getPatientOPDConsultationsHandler);
router.get(
  '/opd-consultations/visit/:visitId',
  getVisitOPDConsultationsHandler
);
router.get(
  "/by-specialty/:specialtyId",
  getDoctorsBySpecialty
);
router.get(
"/doctor/radiology-review/:doctorId",
getCompletedRadiologyReports
);
router.put(
"/radiology/admit-after-review/:orderId",
admitAfterReview
);
// router.get(
//   "/radiology/doctor/:doctorId",
//   getCompletedRadiologyOrdersForDoctor
// );

module.exports = router;
