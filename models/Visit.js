// const mongoose = require('mongoose');

// const VisitSchema = new mongoose.Schema({
//   // existing fields...
//   patientId: { type: String, required: true },
//   patientDbId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true },
//   visitType: { type: String, enum: ['OPD', 'IPD_Referral', 'IPD_Admission'], required: true },
//   assignedDoctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor' },
//   receiptNumber: { type: String, unique: true },
//   visitDate: { type: Date, default: Date.now },
//   status: { type: String, enum: ['Registered', 'Waiting', 'Declined', 'Completed'], default: 'Registered' },
//   declineReason: { type: String },
//   referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'ReferralPartner' },
//   payment: {
//     amount: { type: Number },
//     isPaid: { type: Boolean, default: false },
//   },

//   // 🩺 add this:
//   consultationNotes: { type: String },
//   prescription: [
//     {
//       medicineName: String,
//       dosage: String,
//       frequency: String,
//       duration: String,
//       remarks: String,
//     },
//   ],
//   prescriptionFile: { type: String }, // optional scanned file
// }, { timestamps: true });


// module.exports = mongoose.model('Visit', VisitSchema);
const mongoose = require("mongoose");
const visitSchema = new mongoose.Schema({

   patientId:{
      type:String
   },

   patientDbId:{
      type:mongoose.Schema.Types.ObjectId,
      ref:"Patient"
   },

   visitType:{
      type:String
   },

   assignedDoctorId:{
      type:mongoose.Schema.Types.ObjectId,
      ref:"Doctor"
   },

   referredBy:String,

   payment:Object,
status:{
 type:String,
 enum:[
   "Registered",
   "Waiting",
   "Investigation Pending",
   "Doctor Review Pending",
   "Completed"
 ]
},

   // ✅ NEW
   billingType: {
      type: String,
      enum: ["OPD", "IPD"],
      default: "OPD"
   },

   // ✅ NEW
   isIPDConverted: {
      type: Boolean,
      default: false
   },
   visitDate:{
   type:Date,
   default:Date.now
},



},{
   timestamps:true
});

module.exports = mongoose.model("Visit", visitSchema);
