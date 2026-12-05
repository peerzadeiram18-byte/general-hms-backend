
const RadiologyOrder = require("../models/RadiologyOrder");
const Visit = require("../models/Visit");
const { getIO } = require("../utils/sockets");



const submitRadiologyReport = async (req, res) => {
  try {
    console.log("Params:", req.params);
    console.log("Body:", req.body);

    const { orderId } = req.params;
    const { reportText } = req.body;

    const order = await RadiologyOrder.findById(orderId);

    console.log("Order:", order);

    if (!order) {
      return res.status(404).json({
        message: "Order not found"
      });
    }

    order.reportText = reportText;
    order.reportDate = new Date();
    order.status = "Completed";

    await order.save();

    const visit = await Visit.findById(order.visitId);

    console.log("Visit:", visit);

    if (visit) {
      visit.status = "Doctor Review Pending";

      await visit.save();
    }

    res.json({
      message: "Report Submitted"
    });

  } catch (err) {
    console.log("Radiology Error:", err);

    res.status(500).json({
      message: err.message
    });
  }
};



const getPendingRadiologyOrders = async (req, res) => {
  try {

    const orders = await RadiologyOrder.find({
      status: "Ordered"
    })
    .populate("patientId")
    .populate({
      path: "doctorId",
      populate: {
        path: "userId",
        select: "name"
      }
    })
    .populate("visitId");

    res.status(200).json(orders);

  } catch (err) {

    res.status(500).json({
      message: err.message
    });

  }
};
// const submitRadiologyReport =
// async(req,res)=>{

// try{

// const {orderId} = req.params;

// const {reportText} = req.body;

// const order =
// await RadiologyOrder.findById(orderId);

// if(!order)
// {
//  return res.status(404).json({
//   message:"Order not found"
//  });
// }

// order.reportText = reportText;

// order.reportDate = new Date();

// order.status = "Completed";

// await order.save();



// const visit =
// await Visit.findById(order.visitId);

// if(visit)
// {
//    visit.status = "Doctor Review Pending";

//    await visit.save();
// }


// res.json({
// message:"Report Submitted"
// });

// }
// catch(err)
// {
//  res.status(500).json({
//   message:err.message
//  });
// }

// };
module.exports ={submitRadiologyReport,getPendingRadiologyOrders}