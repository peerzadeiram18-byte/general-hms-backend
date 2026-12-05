const express = require('express');
const router = express.Router();
const { restrictTo } = require('../middlewares/auth');
const c = require('../controllers/payrollController');

const adminOnly = restrictTo(['ADMIN']);

/* ---------- SELF (Doctor / Staff apni payslip dekhe) ---------- */
router.get('/me', c.getMyPayslips);
router.get('/me/:id', c.getMyPayslip);

/* ---------- SALARY STRUCTURE (ADMIN) ---------- */
router.get('/users', adminOnly, c.getPayableUsers);
router.get('/structures', adminOnly, c.getStructures);
router.get('/structures/user/:userId', adminOnly, c.getStructureByUser);
router.post('/structures', adminOnly, c.upsertStructure);        // naya + edit dono
router.delete('/structures/:id', adminOnly, c.deleteStructure);
router.get('/share-preview', adminOnly, c.sharePreview);

/* ---------- PAYROLL (ADMIN) ---------- */
router.post('/generate', adminOnly, c.generatePayroll);
router.post('/bulk-approve', adminOnly, c.bulkApprove);
router.get('/summary', adminOnly, c.monthlySummary);
router.get('/', adminOnly, c.getPayrolls);

// ⚠️ /:id wale routes hamesha end me rakho
router.get('/:id', adminOnly, c.getPayrollById);
router.put('/:id', adminOnly, c.updatePayroll);
router.delete('/:id', adminOnly, c.deletePayroll);
router.patch('/:id/approve', adminOnly, c.approvePayroll);
router.patch('/:id/reopen', adminOnly, c.reopenPayroll);
router.patch('/:id/pay', adminOnly, c.payPayroll);

module.exports = router;