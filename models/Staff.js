// const mongoose = require('mongoose');

// const StaffSchema = new mongoose.Schema({
//     userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
// contactNumber: {
//     type: String,
//     default: null
//   },
//   designation: {
//     type: String,
//     enum: [
//       'Head Nurse',
//       'Receptionist',
//       'Inventory Manager',
//       'Other',
//       'Pathologist',
//       'Metron',
//       'X-Ray Technicians',
//       'Sonography Assist',
//       'O.T. Attendant',
//       'Pharmacists',
//       "Radiology"
//     ],
//     required: true
//   },

//    // department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
 

// //    designation: { 
// //   type: String, 
// //   required: true 
// // },
//    isActive: { type: Boolean, default: true }   

// });

// module.exports = mongoose.model('Staff', StaffSchema);


const mongoose = require('mongoose');

const StaffSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
contactNumber: {
    type: String,
    default: null
  },
  designation: {
    type: String,
    trim: true,   // ✅ NEW: "Sonography Assist " (extra space) ab bhi sahi maana jayega
    enum: [
      'Head Nurse',
      'Receptionist',
      'Inventory Manager',
      'Other',
      'Pathologist',
      'Metron',
      'X-Ray Technicians',
      'Sonography Assist',
      'O.T. Attendant',
      'Pharmacists',
      "Radiology"
    ],
    required: true
  },

   // department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
 

//    designation: { 
//   type: String, 
//   required: true 
// },
   isActive: { type: Boolean, default: true }   

});

module.exports = mongoose.model('Staff', StaffSchema);