const mongoose = require('mongoose');

const RelativeSchema = new mongoose.Schema({

  name: {
    type: String,
    required: true
  },

  contactNumber: {
    type: String,
    required: true
  },

  relationship: {
    type: String,
    required: true
  }

}, { _id: false });

function relativesLimit(val) {

  return val.length <= 3;
}

const PatientSchema = new mongoose.Schema({

  // LOGIN USER LINK
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },

  patientId: {
    type: String,
    unique: true,
    required: true
  },

  fullName: {
    type: String,
    required: true
  },

  age: {
    type: String,
    required: true
  },

  dob: {
    type: Date,
    required: false
  },

  gender: {
    type: String,
    enum: [
      'Male',
      'Female',
      'Other'
    ],
    required: true
  },

  contactNumber: {
    type: String,
    required: false
  },

  email: {
    type: String,
    required: false
  },

  address: {
    type: String,
    required: true
  },

  abhaNumber: {
    type: String,
    unique: true,
    sparse: true
  },

  aadhaarNumber: {
    type: String,
    unique: true,
    sparse: true
  },

  relatives: {
    type: [RelativeSchema],

    validate: [
      relativesLimit,
      'Maximum 3 relatives allowed'
    ],

    required: false
  },

  status: {
    type: String,
    enum: [
      'Inactive',
      'Active'
    ],
    default: 'Inactive'
  }

}, { timestamps: true });

module.exports =
mongoose.model(
  'Patient',
  PatientSchema
);