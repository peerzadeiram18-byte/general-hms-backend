const mongoose = require('mongoose');

const LabTestSchema = new mongoose.Schema(
  {
    patientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Patient',
      required: true
    },

    testType: {
      type: String,
      required: true
    },

    category: String,

    priority: {
      type: String,
      enum: ['Normal', 'Urgent'],
      default: 'Normal'
    },

    notes: String,

    results: {
      type: [String],
      default: []
    },

    // ✅ UPDATED STATUS
    status: {
      type: String,
      enum: [
        'Pending',
        'Sample Collected',
        'Processing',
        'Completed'
      ],
      default: 'Pending'
    },

    // ✅ SAMPLE COLLECTION
    sampleCollected: {
      type: Boolean,
      default: false
    },

    sampleCollectedAt: Date,

    sampleCollectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Staff'
    },

    // ✅ REPORT
    reportFile: String,

    // ✅ LAB TECHNICIAN
    labTechnician: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Staff'
    },

    date: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model(
  'LabTest',
  LabTestSchema
);