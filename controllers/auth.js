const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Staff = require('../models/Staff');
const Patient = require('../models/Patient');

const bcrypt = require('bcrypt');

const { setUser } = require("../utils/auth");


// ======================================================
// LOGIN
// ======================================================

const loginHandler = async (req, res) => {

  try {

    const {
      email,
      password
    } = req.body;


    // ========================================
    // FIND USERS
    // ========================================

    const users =
      await User.find({ email });

    if (!users.length) {

      return res.status(401).json({

        message:
          'Invalid email or password'

      });
    }


    // ========================================
    // PASSWORD MATCH
    // ========================================

    let matchedUser = null;

    for (const u of users) {

      const isMatch =
        await bcrypt.compare(
          password,
          u.password
        );

      if (isMatch) {

        matchedUser = u;

        break;
      }
    }

    if (!matchedUser) {

      return res.status(401).json({

        message:
          'Invalid email or password'

      });
    }


    // ========================================
    // TOKEN PAYLOAD
    // ========================================

    let extraInfo = {};

    let tokenPayload = {

      userId:
        matchedUser._id,

      email:
        matchedUser.email,

      role:
        matchedUser.role,
    };


    // ========================================
    // ROLE VARIABLES
    // ========================================

    let staff = null;

    let doctor = null;

    let patient = null;


    // ========================================
    // STAFF LOGIN
    // ========================================

    if (
      matchedUser.role === 'STAFF'
    ) {

      staff =
        await Staff.findOne({

          userId:
            matchedUser._id

        });

      if (!staff) {

        return res.status(404).json({

          message:
            'Staff profile not found.'

        });
      }

      extraInfo = {

        designation:
          staff.designation,

        contactNumber:
          staff.contactNumber,
      };

      tokenPayload._id =
        staff._id;

      tokenPayload.designation =
        staff.designation;
    }


    // ========================================
    // DOCTOR LOGIN
    // ========================================

    else if (
      matchedUser.role === 'DOCTOR'
    ) {

      doctor =
        await Doctor.findOne({

          userId:
            matchedUser._id

        });

      if (!doctor) {

        return res.status(404).json({

          message:
            'Doctor profile not found.'

        });
      }

      // LOGIN = AVAILABLE

      await Doctor.findOneAndUpdate(

        {
          userId:
            matchedUser._id
        },

        {
          isAvailable: true
        },

        {
          new: true
        }
      );

      tokenPayload._id =
        doctor._id;
    }


    // ========================================
    // PATIENT LOGIN
    // ========================================

    else if (
      matchedUser.role === 'PATIENT'
    ) {

      patient =
        await Patient.findOne({

          userId:
            matchedUser._id

        });

      if (!patient) {

        return res.status(404).json({

          message:
            'Patient profile not found.'

        });
      }

      tokenPayload._id =
        patient._id;
    }


    // ========================================
    // CREATE TOKEN
    // ========================================

    const token =
      setUser(tokenPayload);


    // ========================================
    // FINAL ID
    // ========================================

    let finalId =
      matchedUser._id;

    if (
      matchedUser.role === 'STAFF' &&
      staff
    ) {

      finalId =
        staff._id;
    }

    else if (
      matchedUser.role === 'DOCTOR' &&
      doctor
    ) {

      finalId =
        doctor._id;
    }

    else if (
      matchedUser.role === 'PATIENT' &&
      patient
    ) {

      finalId =
        patient._id;
    }


    // ========================================
    // RESPONSE
    // ========================================

    res.status(200).json({

      message:
        'Login successful',

      token,

      user: {

        id:
          finalId,

        userId:
          matchedUser._id,

        name:
          matchedUser.name,

        email:
          matchedUser.email,

        role:
          matchedUser.role,

        ...extraInfo
      }
    });

  } catch (error) {

    console.error(
      'Login error:',
      error
    );

    res.status(500).json({

      message:
        'Server error'

    });
  }
};



// ======================================================
// LOGOUT
// ======================================================

const logoutHandler = async (req, res) => {

  try {

    // DOCTOR OFFLINE

    await Doctor.findOneAndUpdate(

      {
        userId:
          req.user.userId ||
          req.user._id
      },

      {
        isAvailable: false
      }
    );

    return res.status(200).json({

      message:
        "Logout successful"

    });

  } catch (err) {

    console.log(err);

    res.status(500).json({

      message:
        "Server error"

    });
  }
};



// ======================================================
// PATIENT REGISTER
// ======================================================

const registerPatientHandler =
async (req, res) => {

  try {

    const {

      name,
      email,
      password,

      age,
      gender,
      contactNumber,
      address

    } = req.body;


    // ========================================
    // EMAIL CHECK
    // ========================================

    const existingUser =
      await User.findOne({ email });

    if (existingUser) {

      return res.status(400).json({

        message:
          "Email already exists"

      });
    }


    // ========================================
    // HASH PASSWORD
    // ========================================

    const hashedPassword =
      await bcrypt.hash(
        password,
        10
      );


    // ========================================
    // CREATE USER
    // ========================================

    const patientUser =
      await User.create({

        name,

        email,

        password:
          hashedPassword,

        role:
          "PATIENT"
      });


    // ========================================
    // GENERATE PATIENT ID
    // ========================================

    const patientCount =
      await Patient.countDocuments();

    const patientId =
      `PAT${String(
        patientCount + 1
      ).padStart(4, "0")}`;


    // ========================================
    // CREATE PATIENT
    // ========================================

    const patient =
      await Patient.create({

        userId:
          patientUser._id,

        patientId,

        fullName:
          name,

        age,

        gender,

        contactNumber,

        address,

        status:
          "Active"
      });


    // ========================================
    // RESPONSE
    // ========================================

    res.status(201).json({

      message:
        "Patient registered successfully",

      patient
    });

  } catch (err) {

    console.log(err);

    res.status(500).json({

      message:
        "Server error"

    });
  }
};



module.exports = {

  loginHandler,

  registerPatientHandler,

  logoutHandler
};