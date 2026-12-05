const mongoose = require("mongoose");

const RadiologyOrderSchema = new mongoose.Schema(
{
    visitId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Visit",
        required:true
    },

    patientId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Patient",
        required:true
    },

    doctorId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Doctor",
        required:true
    },

    testType:{
        type:String,
        enum:[
            "X-Ray",
            "CT Scan",
            "MRI",
            "Ultrasound"
        ],
        required:true
    },

    clinicalNotes:String,



    status:{
        type:String,
        enum:[
            "Ordered",
            "Completed",
            "Reviewed"
        ],
        default:"Ordered"
    },

    
    
    reportText:String,

    reportDate:Date,

    reviewedByDoctor:{
        type:Boolean,
        default:false
    }

},
{
    timestamps:true
});

module.exports =
mongoose.model(
    "RadiologyOrder",
    RadiologyOrderSchema
);