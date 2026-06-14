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

app.use(
  cors({
    // origin: ["https://uudra.in", "http://localhost:3000"],
        origin: ["http://localhost:3000","http://localhost:3000"],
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

const reports = require('./routes/reports');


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

app.use("/api", restrictToLoggedInUserOnly,restrictTo(['ADMIN', 'DOCTOR', 'STAFF']),   restrictToDesignation(['Receptionist','Radiology','Head Nurse','Metron','O.T. Attendant']), radiologyRoutes);