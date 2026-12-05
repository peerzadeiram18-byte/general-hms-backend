const express = require('express');
const router = express.Router();
const { restrictTo } = require('../middlewares/auth');
const c = require('../controllers/attendanceController');

const adminOnly = restrictTo(['ADMIN']);

/* ---------- SELF (DOCTOR / STAFF / ADMIN sab) ---------- */
router.post('/check-in', c.checkIn);
router.post('/check-out', c.checkOut);
router.get('/me/today', c.getMyToday);
router.get('/me/history', c.getMyAttendance);
router.get('/me/roster', c.getMyRoster);

/* ---------- SHIFTS ---------- */
router.get('/shifts', c.getShifts); // sab dekh sakte hain
router.post('/shifts', adminOnly, c.createShift);
router.put('/shifts/:id', adminOnly, c.updateShift);
router.delete('/shifts/:id', adminOnly, c.deleteShift);

/* ---------- ROSTER (ADMIN) ---------- */
router.get('/roster/users', adminOnly, c.getRosterUsers);
router.post('/roster', adminOnly, c.createRoster);
router.get('/roster', adminOnly, c.getRoster);
router.put('/roster/:id', adminOnly, c.updateRoster);
router.delete('/roster/:id', adminOnly, c.deleteRoster);

/* ---------- ATTENDANCE (ADMIN) ---------- */
router.post('/mark', adminOnly, c.markAttendance);
router.get('/summary/monthly', adminOnly, c.monthlySummary);
router.get('/', adminOnly, c.getAttendance);

module.exports = router;