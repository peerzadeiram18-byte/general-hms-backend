

const express = require("express");
const router = express.Router();

const {
  getPendingRadiologyOrders,
  submitRadiologyReport
} = require("../controllers/Radiology");
router.get(
"/radiology/orders",
getPendingRadiologyOrders
);

router.put(
"/radiology/report/:orderId",
submitRadiologyReport
);
module.exports = router;