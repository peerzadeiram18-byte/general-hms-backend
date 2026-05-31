const express = require("express");

const router = express.Router();

const {
  loginHandler,
  logoutHandler,
  registerPatientHandler
} = require("../controllers/auth");
const {
  restrictToLoggedInUserOnly
} = require("../middlewares/auth");

router.post("/login", loginHandler);

router.post(
  "/logout",
  restrictToLoggedInUserOnly,
  logoutHandler
);
router.post(
  "/register-patient",
  registerPatientHandler
);

module.exports = router;