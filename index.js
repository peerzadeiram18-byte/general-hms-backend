const dns = require("node:dns");

dns.setServers(["8.8.8.8", "1.1.1.1"]);

const { auditContext, auditRequestLogger } = require('./middlewares/audit'); // ⚠️ SABSE PEHLI LINE
const express = require('express');
const http = require('http');
const cookieParser = require('cookie-parser');
const { connectDB } = require('./utils/config');
const cors = require('cors');
const dotenv = require('dotenv');
const { setupSocket } = require('./utils/sockets');

const { restrictToLoggedInUserOnly, restrictTo, restrictToDesignation } = require('./middlewares/auth');
dotenv.config();

const PORT = process.env.PORT || 9002;
const app = express();
const server = http.createServer(app); 

 setupSocket(server); 

app.use(express.json());
app.use(cookieParser());
app.use(auditContext);
app.use(auditRequestLogger);

app.use(
  cors({
    // origin: ["https://uudra.in", "http://localhost:3000"],
        origin: ["http://localhost:3000","http://localhost:3001"],
          // origin: ["https://kloudcrm.site", "http://kloudcrm.site", "https://www.kloudcrm.site"],
      //     origin: [ "https://kashichem.com",  // ✅ Add this line
      // "http://kashichem.com"],

        credentials: true,
  })
);



const AuthHandler = require('./routes/auth');
const AdminHandler = require('./routes/admin');
const ReceptionistHandler = require('./routes/receptionist');
 const doctorHandler = require('./routes/doctor');
const ipdHandler = require('./routes/ipd');
const procedure = require('./routes/procedure');
const inventoryManager = require('./routes/inventoryManager');

const bulkUpload = require('./routes/bulkUpload');
const radiologyRoutes = require("./routes/radiology");

const labRoutes = require('./routes/Lab');

const billingHandler = require('./routes/billing');
const bloodBankHandler = require('./routes/bloodBank');
const ambulanceHandler = require('./routes/ambulance');
const reports = require('./routes/reports');
const attendanceHandler = require('./routes/attendance');
const biometricHandler = require('./routes/biometric'); // single file: device + ADMS + admin routes
const notificationHandler = require('./routes/notification');
const payrollHandler = require('./routes/payroll');
const insuranceHandler = require('./routes/insurance');
const auditHandler = require('./routes/audit');
const sonographyRoutes = require("./routes/sonography");
const appointmentRoutes =
require("./routes/appointmentRoutes");
// const visitRoutes = require("./routes/visit");

connectDB(process.env.DATABASE_URL);


server.listen(PORT, () => {
    console.log(`Server is listening at PORT: ${PORT}`);
});


app.use('/api/auth', AuthHandler);
app.use('/api/lab', labRoutes);

app.use("/api/sonography", sonographyRoutes);

// app.use('/api/visits', visitRoutes);

app.use('/api/billing', restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'RECEPTIONIST', 'STAFF']), billingHandler);
app.use('/api/admin', restrictToLoggedInUserOnly, restrictTo(['ADMIN',"STAFF"]), bulkUpload);
app.use('/api/admin',restrictToLoggedInUserOnly,restrictTo(['ADMIN']),AdminHandler);
app.use('/api/receptionist',restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'STAFF',"PATIENT"]),restrictToDesignation(['Receptionist',"Head Nurse","Metron","O.T. Attendant" , 'Pathologist', "Sonography Assist" ]),ReceptionistHandler);
app.use("/api/appointments",restrictToLoggedInUserOnly,restrictTo(['ADMIN', 'DOCTOR','STAFF',"PATIENT"]),restrictToDesignation(["Receptionist"]),appointmentRoutes);
app.use('/api/doctor', restrictToLoggedInUserOnly,restrictTo(['ADMIN', 'DOCTOR','STAFF',"PATIENT"]),restrictToDesignation(["Receptionist"]),doctorHandler);
app.use('/api/ipd', restrictToLoggedInUserOnly,restrictTo(['ADMIN', 'DOCTOR', 'STAFF']),   restrictToDesignation(['Receptionist','Head Nurse','Metron','O.T. Attendant']),ipdHandler);
app.use('/api/procedures',restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'DOCTOR', 'STAFF']),   restrictToDesignation(['Receptionist','Head Nurse','Metron','O.T. Attendant']),procedure);
app.use('/api/inventory',restrictToLoggedInUserOnly,restrictTo(['ADMIN', 'STAFF']),restrictToDesignation(['Inventory Manager']),inventoryManager);
app.use('/api/reports',restrictToLoggedInUserOnly, restrictTo(['ADMIN']),reports);
app.use('/api/attendance', restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'DOCTOR', 'STAFF']), attendanceHandler);

// Biometric: /api/device/*, /iclock/*, /api/biometric/* sab isi file ke andar hain
// ⚠️ koi prefix nahi lagana, aur ye sabse last wali "/api" line ke UPAR hi rahe
app.use(biometricHandler);
app.use('/api/notifications', restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'DOCTOR', 'STAFF', 'PATIENT']), notificationHandler);
app.use('/api/insurance', restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'STAFF']), restrictToDesignation(['Receptionist']), insuranceHandler);
app.use('/api/bloodbank', restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'DOCTOR', 'STAFF']), restrictToDesignation(['Pathologist', 'Head Nurse', 'Metron', 'O.T. Attendant']), bloodBankHandler);
app.use('/api/ambulance', restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'DOCTOR', 'STAFF']), restrictToDesignation(['Receptionist', 'Head Nurse', 'Metron', 'Other']), ambulanceHandler);
app.use('/api/audit', restrictToLoggedInUserOnly, restrictTo(['ADMIN']), auditHandler);
app.use('/api/payroll', restrictToLoggedInUserOnly, restrictTo(['ADMIN', 'DOCTOR', 'STAFF']), payrollHandler);

app.use("/api", restrictToLoggedInUserOnly,restrictTo(['ADMIN', 'DOCTOR', 'STAFF']),   restrictToDesignation(['Receptionist','Radiology','Head Nurse','Metron','O.T. Attendant']), radiologyRoutes);