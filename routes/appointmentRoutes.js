const express = require("express");

const router = express.Router();

const {
  createAppointment,
  getAppointments,
  updateAppointmentStatus,
  getDoctorTodayAppointments,
   getPatientAppointments 
} = require("../controllers/AppointMent");

const {
  restrictToLoggedInUserOnly,
  restrictTo,
  restrictToDesignation
} = require("../middlewares/auth");


// ✅ DOCTOR TODAY APPOINTMENTS
router.get(
  "/doctor/:doctorId",

  restrictToLoggedInUserOnly,

  restrictTo([
    "ADMIN",
    "DOCTOR",
    "STAFF",
    "PATIENT"
  ]),

  getDoctorTodayAppointments
);
// PATIENT APPOINTMENTS

router.get(
  "/patient/:patientId",

  restrictToLoggedInUserOnly,

  restrictTo([
    "PATIENT",
    "ADMIN"
  ]),

  getPatientAppointments
);

// ✅ CREATE APPOINTMENT
router.post(
  "/create",

  restrictToLoggedInUserOnly,

  restrictTo([
    "ADMIN",
    "STAFF",
     "PATIENT"
  ]),

  restrictToDesignation([
    "Receptionist"
  ]),

  createAppointment
);


// ✅ GET ALL APPOINTMENTS
router.get(
  "/all",

  restrictToLoggedInUserOnly,

  restrictTo([
    "ADMIN",
    "STAFF",
    "DOCTOR"
  ]),

  getAppointments
);
// router.post(
//   "/generate-visit/:id",

//   restrictToLoggedInUserOnly,

//   restrictTo([
//     "ADMIN",
//     "STAFF"
//   ]),

//   generateVisitFromAppointment
// );

// ✅ UPDATE STATUS
router.put(
  "/status/:id",

  restrictToLoggedInUserOnly,

  restrictTo([
    "ADMIN",
    "STAFF"
  ]),

  restrictToDesignation([
    "Receptionist"
  ]),

  updateAppointmentStatus
);


module.exports = router;