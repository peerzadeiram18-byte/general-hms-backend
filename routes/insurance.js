const express = require('express');
const router = express.Router();
const { restrictTo } = require('../middlewares/auth');
const c = require('../controllers/insuranceController');

const adminOnly = restrictTo(['ADMIN']);

/* ---------- PROVIDERS (Insurance company / TPA / Govt scheme) ---------- */
router.get('/providers', c.getProviders);
router.post('/providers', adminOnly, c.createProvider);
router.put('/providers/:id', adminOnly, c.updateProvider);
router.delete('/providers/:id', adminOnly, c.deleteProvider);

/* ---------- PATIENT POLICIES ---------- */
router.post('/policies', c.createPolicy);
router.get('/policies', c.getPolicies);
router.get('/policies/:id', c.getPolicy);
router.put('/policies/:id', c.updatePolicy);
router.delete('/policies/:id', adminOnly, c.deletePolicy);

/* ---------- CLAIMS ---------- */
router.get('/summary', c.getSummary);                 // ⚠️ /claims/:id se pehle
router.post('/claims', c.createClaim);
router.get('/claims', c.getClaims);
router.get('/claims/:id', c.getClaim);
router.put('/claims/:id', c.updateClaim);
router.delete('/claims/:id', c.deleteClaim);
router.patch('/claims/:id/preauth', c.updatePreAuth);
router.patch('/claims/:id/status', c.updateStatus);
router.post('/claims/:id/settle', c.settleClaim);
router.post('/claims/:id/documents', c.addDocument);
router.delete('/claims/:id/documents/:docId', c.deleteDocument);

module.exports = router;