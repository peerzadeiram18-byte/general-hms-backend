const Appointment =
require("../models/Appointment");

const Patient =
require("../models/Patient");

const Doctor =
require("../models/Doctor");

const Specialty =
require("../models/Specialty");

const Visit = require("../models/Visit");
 const {  getIO } = require('../utils/sockets');// CREATE APPOINTMENT




// ✅ YE NICHE ADD KARO
const generatePatientId = () => {

  const now = new Date();

  const year =
    now.getFullYear();

  const month =
    String(
      now.getMonth() + 1
    ).padStart(2, "0");

  const day =
    String(
      now.getDate()
    ).padStart(2, "0");

  const hours =
    String(
      now.getHours()
    ).padStart(2, "0");

  const minutes =
    String(
      now.getMinutes()
    ).padStart(2, "0");

  const seconds =
    String(
      now.getSeconds()
    ).padStart(2, "0");

  return `HSP${year}${month}${day}${hours}${minutes}${seconds}`;
};
 




exports.createAppointment =
async (req, res) => {

  try {

    const {
      existingPatientId,

      fullName,
      age,
      gender,
      contactNumber,
      address,

      specialtyId,
      doctorId,

      appointmentDate,
      slotTime
    } = req.body;

    let patient;

    // EXISTING PATIENT
    if (existingPatientId) {

      patient =
      await Patient.findById(
        existingPatientId
      );

      if (!patient) {

        return res.status(404)
        .json({
          message:
          "Patient not found"
        });
      }

    } else {

      // NEW PATIENT
      // patient =
      // new Patient({

      //   fullName,
      //   age,
      //   gender,
      //   contactNumber,
      //   address

      // });


      const patientId =
  generatePatientId();

patient =
new Patient({

  patientId,

  fullName,
  age,
  gender,
  contactNumber,
  address

});
      await patient.save();
    }

    // TOKEN GENERATE
    const start =
      new Date(appointmentDate);

    start.setHours(0,0,0,0);

    const end =
      new Date(appointmentDate);

    end.setHours(23,59,59,999);
    // CHECK DUPLICATE APPOINTMENT
const alreadyBooked =
  await Appointment.findOne({

    patientId: patient._id,

    doctorId,

    appointmentDate,

    slotTime

  });

if (alreadyBooked) {

  return res.status(400).json({
    message: "Appointment already booked"
  });

}

    const totalAppointments =
      await Appointment.countDocuments({

        doctorId,

        appointmentDate: {
          $gte: start,
          $lte: end
        }

      });

    // CREATE APPOINTMENT
    const appointment =
      new Appointment({

        patientId: patient._id,

        doctorId,

        specialtyId,

        appointmentDate,

        slotTime,

        tokenNumber:
          totalAppointments + 1

      });

    await appointment.save();

    res.status(201).json({

      message:
      "Appointment booked",

      appointment

    });

  } catch (err) {

    console.log(err);

    res.status(500).json({
      message:
      "Server error"
    });
  }
};



// GET APPOINTMENTS
exports.getAppointments =
async (req, res) => {

  try {

    const appointments =
      await Appointment.find()

      .populate(
        "patientId"
      )

      .populate({
        path: "doctorId",
        populate: {
          path: "userId",
          select: "name"
        }
      })

      .populate(
        "specialtyId"
      )

      .sort({
        createdAt: -1
      });

    res.json({
      appointments
    });

  } catch (err) {

    console.log(err);

    res.status(500).json({
      message:
      "Server error"
    });
  }
};




// UPDATE STATUS
exports.updateAppointmentStatus =
async (req, res) => {

  try {

    const { status } = req.body;

    const appointment =
      await Appointment.findById(
        req.params.id
      )

      .populate("patientId")

      .populate("doctorId");

    if (!appointment) {

      return res.status(404).json({
        message: "Appointment not found"
      });
    }

    appointment.status = status;

    // ✅ CONFIRM APPOINTMENT
    // if (
    //   status === "Confirmed" &&
    //   !appointment.visitCreated
    // ) {

    //   const visit =
    //     new Visit({

    //       patientId:
    //         appointment.patientId.patientId,

    //       patientDbId:
    //         appointment.patientId._id,

    //       visitType: "OPD",

    //       assignedDoctorId:
    //         appointment.doctorId._id,

    //       status: "Waiting",

    //       billingType: "OPD"

    //     });

    //   await visit.save();

    //   // SOCKET
    //   getIO()
    //   .to(
    //     `doctor_${appointment.doctorId._id}`
    //   )
    //   .emit(
    //     "newAssignedPatient",
    //     {

    //       doctorId:
    //         appointment.doctorId._id,

    //       visitId: visit._id,

    //       patientName:
    //         appointment.patientId.fullName

    //     }
    //   );

    //   appointment.visitCreated = true;
    // }

    // await appointment.save();

    res.json({

      message:
        "Appointment updated",

      appointment

    });

  } catch (err) {

    console.log(err);

    res.status(500).json({
      message: "Server error"
    });
  }
};
// DOCTOR TODAY APPOINTMENTS
exports.getDoctorTodayAppointments =
async (req, res) => {

  try {

    const { doctorId } =
      req.params;

    const start =
      new Date();

    start.setHours(0,0,0,0);

    const end =
      new Date();

    end.setHours(23,59,59,999);

    const appointments =
      await Appointment.find({

        doctorId,

        appointmentDate: {
          $gte: start,
          $lte: end
        }

      })

      .populate("patientId")

      .sort({
        tokenNumber: 1
      });

    res.json({
      appointments
    });

  } catch (err) {

    console.log(err);

    res.status(500).json({
      message: "Server error"
    });
  }
};
// ========================================
// PATIENT APPOINTMENTS
// ========================================

exports.getPatientAppointments =
async (req, res) => {

  try {

    const { patientId } =
      req.params;

    const appointments =
      await Appointment.find({

        patientId

      })

      .populate({
        path: "doctorId",

        populate: {
          path: "userId",
          select: "name"
        }
      })

      .populate("specialtyId")

      .sort({
        createdAt: -1
      });

    res.json({
      appointments
    });

  } catch (err) {

    console.log(err);

    res.status(500).json({
      message: "Server error"
    });
  }
};
// exports.generateVisitFromAppointment =
// async (req, res) => {

//   try {

//     const appointment =
//       await Appointment.findById(
//         req.params.id
//       )
//       .populate("patientId")
//       .populate("doctorId");

//     if (!appointment) {

//       return res.status(404).json({
//         message: "Appointment not found"
//       });

//     }

//     if (appointment.status !== "Confirmed") {

//       return res.status(400).json({
//         message:
//           "Appointment not confirmed"
//       });

//     }

//     if (appointment.visitCreated) {

//       return res.status(400).json({
//         message:
//           "Visit already created"
//       });

//     }

//     const visit =
//       new Visit({

//         patientId:
//           appointment.patientId.patientId,

//         patientDbId:
//           appointment.patientId._id,

//         visitType: "OPD",

//         assignedDoctorId:
//           appointment.doctorId._id,

//         status: "Registered",

//         billingType: "OPD"

//       });

//     await visit.save();

//     appointment.visitCreated = true;

//     await appointment.save();

//     res.status(201).json({

//       message:
//         "Visit generated successfully",

//       visit

//     });

//   } catch (err) {

//     console.log(err);

//     res.status(500).json({
//       message: "Server error"
//     });

//   }
// };