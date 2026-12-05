const express = require('express');
const router = express.Router();
const c = require('../controllers/auditController');

// Sirf padhne ke routes. Audit log ko edit/delete karne ka koi route hai hi nahi (jaan-bujhkar)
router.get('/meta', c.getMeta);
router.get('/stats', c.getStats);
router.get('/export', c.exportCsv);
router.get('/record/:recordId', c.getRecordHistory);
router.get('/', c.getLogs);
router.get('/:id', c.getLog);   // ⚠️ sabse end me

module.exports = router;