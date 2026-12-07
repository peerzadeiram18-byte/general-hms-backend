 const OPDConsultation = require('../models/OPDConsultation');
 const Visit = require('../models/Visit');
 const Patient = require('../models/Patient');
 const Doctor = require('../models/Doctor')
 const Specialty = require('../models/Specialty')
 const RadiologyOrder =require("../models/RadiologyOrder");
 
 const {  getIO } = require('../utils/sockets');
const mongoose = require('mongoose');


const createOPDConsultationHandler = async (req, res) => {
     try {
         const {
             visitId,
             patientId,
             doctorId,
             
             chiefComplaint,
             diagnosis,
             doctorNotes,
             admissionAdvice,
             labInvestigationsSuggested,
              radiologyInvestigationsSuggested,
             medicinesPrescribedText,
             transcribedFromPaperNotes,
             transcribedByUserId
         } = req.body;

         if (!visitId || !patientId || !doctorId || !chiefComplaint) {
             return res.status(400).json({ message: 'visitId, patientId, doctorId, and chiefComplaint are required.' });
         }

         const visit = await Visit.findOne({_id:visitId});
         if (!visit) return res.status(404).json({ message: 'Visit not found.' });

         const patient = await Patient.findById({_id:patientId});
         if (!patient) return res.status(404).json({ message: 'Patient not found.' });

         const doctorUser = await Doctor.findById(doctorId).populate('userId', 'name');        
         if (!doctorUser) return res.status(404).json({ message: 'Doctor not found.' });

         // console.log(patient);
         // console.log(doctorUser);
    

         const consultation = new OPDConsultation({
             visitId,
            patientId,
             doctorId,
             chiefComplaint,
             diagnosis,
             doctorNotes,
             admissionAdvice: admissionAdvice || false,

             labInvestigationsSuggested: labInvestigationsSuggested || [],
              radiologyInvestigationsSuggested:radiologyInvestigationsSuggested || [],
             medicinesPrescribedText,
             transcribedFromPaperNotes: transcribedFromPaperNotes || false,
             transcribedByUserId: transcribedFromPaperNotes ? transcribedByUserId : undefined
         });
if (
  labInvestigationsSuggested?.length > 0 ||
  radiologyInvestigationsSuggested?.length > 0
) {
  visit.status = "Investigation Pending";
}
else {
  visit.status = "Completed";
}
         await consultation.save();

if(
 radiologyInvestigationsSuggested &&
 radiologyInvestigationsSuggested.length
)
{
   for(const test of radiologyInvestigationsSuggested)
   {
      await RadiologyOrder.create({
          visitId,
          patientId,
          doctorId,
          testType:test.testType,
          clinicalNotes:doctorNotes
      });
   }
}

         if (consultation.admissionAdvice === true) {

         visit.billingType = "IPD";

          visit.isIPDConverted = true;

        } else {

   visit.billingType = "OPD";

   visit.isIPDConverted = false;
}
         await visit.save();
         const emitData = {
              patientId: patient.patientId,
  patientDbId: patientId,        // ✅ Mongo ObjectId
              patientDisplayId: patient.patientId,
             patientName: patient.fullName,
             visitId: consultation.visitId,
                admittingDoctorId: consultation.doctorId,
             doctorId: consultation.doctorId,
             doctorName: doctorUser.userId.name,
             chiefComplaint: consultation.chiefComplaint
        };
         console.log(emitData);
         if (consultation.admissionAdvice === true) {
             console.log("socket is working");
                  console.log("✅ Socket should emit now");
         getIO().to('receptionist_room').emit('newIPDAdmissionAdvice', {
           patientId:patientId,
                 patientName: patient.fullName,
                 patientDbId: patientId,
                 visitId: consultation.visitId,
                 doctorId: consultation.doctorId,
                    admittingDoctorId: consultation.doctorId,
                 doctorName: doctorUser.userId.name,
                 chiefComplaint: consultation.chiefComplaint
             });
             // console.log("socket is send");
         }

         res.status(201).json({
             message: 'OPD Consultation saved and visit marked as completed.',
             consultation
         });

     } catch (error) {
         console.error('OPD Consultation Creation Error:', error);
         res.status(500).json({ message: 'Server error.' });
     }
 };
const getVisitOPDConsultationsHandler = async (req, res) => {
  try {

    const { visitId } = req.params;

    const consultations = await OPDConsultation.find({ visitId })
      .sort({ consultationDateTime: -1 })
      .populate({
        path: 'doctorId',
        populate: {
          path: 'userId',
          select: 'name email'
        }
      });

    res.status(200).json({
      consultations
    });

  } catch (error) {

    console.error('Fetch Visit Consultation Error:', error);

    res.status(500).json({
      message: 'Server error.'
    });
  }
};

 const getPatientOPDConsultationsHandler = async (req, res) => {
     try {
         const { patientId } = req.params;

         const consultations = await OPDConsultation.find({ patientId })
             .sort({ consultationDateTime: -1 })
             .populate({
                 path: 'doctorId',
                 populate: { path: 'userId', select: 'name email' }
             })
             .populate({
                 path: 'transcribedByUserId',
                 select: 'name email'
             });
            

            
        res.status(200).json({ consultations });
    } catch (error) {
        console.error('Fetch OPD Consultations Error:', error);
        res.status(500).json({ message: 'Server error.' });
    }
};

const getAssignedVisitsForDoctorHandler = async (req, res) => {
   
    try {

        const { doctorId } = req.params;
        console.log('Doctor ID:', doctorId);
        // const visits = await Visit.find
        
        // ({ assignedDoctorId: doctorId})

        const visits = await Visit.find({

 assignedDoctorId: doctorId,

 status:{
   $in:[
     "Waiting",
     "Doctor Review Pending"
   ]
 }

})  

        .populate('patientDbId')
        .populate({
            path: 'referredBy',
            select: 'name contact_person contact_number'
        })
        .sort({ visitDate: -1 });
        // console.log(visits);
        res.status(200).json({ visits });
    } catch (error) {
        console.error('Fetch Doctor Visits Error:', error);
        res.status(500).json({ message: 'Server error.' });
    }
};
// const getDoctorsBySpecialty = async (req, res) => {
//   try {
//     const { specialtyId } = req.params;

//     const doctors = await Doctor.find({
//       specialty: specialtyId,
//       isActive: true,
//       isAvailable: true
//     })
//     .populate("userId", "name");

//     res.status(200).json({ doctors });

//   } catch (err) {
//     res.status(500).json({
//       message: "Server error"
//     });
//   }
// };


const getDoctorsBySpecialty = async (req, res) => {
  try {
    const { specialtyId } = req.params;

    if (!specialtyId) {
      return res.status(400).json({
        success: false,
        message: "Specialty ID is required"
      });
    }

    const doctors = await Doctor.find({
      specialty: specialtyId,
      isActive: true
    })
      .populate("userId", "name email")
      .populate("specialty", "name")
      .populate("department", "name");

    return res.status(200).json({
      success: true,
      count: doctors.length,
      doctors
    });

  } catch (error) {
    console.error("Get Doctors Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

module.exports = {
  getDoctorsBySpecialty
};
const getCompletedRadiologyReports = async (req, res) => {
  try {

    const { doctorId } = req.params;

    const reports = await RadiologyOrder.find({
      doctorId,
      status: "Completed"
    })
      .populate("patientId")
      .populate("visitId");

    return res.status(200).json(reports);

  } catch (err) {

    console.error(err);

    return res.status(500).json({
      message: err.message
    });

  }
};

const markRadiologyReviewed =
async(req,res)=>{

try{

 const {orderId} = req.params;

 const order =
 await RadiologyOrder.findById(orderId);

 order.reviewedByDoctor = true;

 order.status = "Reviewed";

 await order.save();

 const visit =
 await Visit.findById(order.visitId);

 visit.status = "Completed";

 await visit.save();

 res.json({
   message:"Radiology Reviewed"
 });

}
catch(err){

 res.status(500).json({
  message:err.message
 });

}

};

const admitAfterReview =
async(req,res)=>{

try{

const {orderId} = req.params;

const order =
await RadiologyOrder.findById(orderId);

const visit =
await Visit.findById(order.visitId);

visit.billingType = "IPD";

visit.isIPDConverted = true;

await visit.save();

getIO()
.to("receptionist_room")
.emit(
"newIPDAdmissionAdvice",
{
 patientId:order.patientId,
 visitId:order.visitId,
 doctorId:order.doctorId
}
);

res.json({
message:"Patient admitted"
});

}
catch(err){

res.status(500).json({
message:err.message
});

}

};





// const getCompletedRadiologyOrdersForDoctor =
// async (req, res) => {

//   try {

//     const orders =
//       await RadiologyOrder.find({
//         doctorId: req.params.doctorId,
//         status: "Completed"
//       })
//       .populate("patientId")
//       .populate("visitId");

//     res.json(orders);

//   } catch (err) {

//     res.status(500).json({
//       message: err.message
//     });

//   }

// };

module.exports = {createOPDConsultationHandler,admitAfterReview,getCompletedRadiologyReports,getDoctorsBySpecialty, getVisitOPDConsultationsHandler,getPatientOPDConsultationsHandler,getAssignedVisitsForDoctorHandler,
 markRadiologyReviewed};
