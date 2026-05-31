const mongoose = require("mongoose");

const AppointmentSchema =
new mongoose.Schema({

  patientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Patient",
    required: true
  },

  doctorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Doctor",
    required: true
  },

  specialtyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Specialty",
    required: true
  },

  appointmentDate: {
    type: Date,
    required: true
  },

  slotTime: {
    type: String,
    required: true
  },

  tokenNumber: {
    type: Number
  },

  bookingType: {
    type: String,

    enum: [
      "Reception",
      "Online"
    ],

    default: "Reception"
  },

  status: {
    type: String,

    enum: [
      "Pending",
      "Confirmed",
      "Completed",
      "Rejected",
      "Cancelled"
    ],

    default: "Pending"
  },

  queueStatus: {
    type: String,

    enum: [
      "Waiting",
      "In Consultation",
      "Done"
    ],

    default: "Waiting"
  },

  // ✅ VERY IMPORTANT
  visitCreated: {

    type: Boolean,

    default: false
  }

}, {
  timestamps: true
});

module.exports =
mongoose.model(
  "Appointment",
  AppointmentSchema
);