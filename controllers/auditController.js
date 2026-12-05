const mongoose = require('mongoose');
const AuditLog = require('../models/AuditLog');
const { logAudit } = require('../middlewares/audit');

const isId = (v) => mongoose.isValidObjectId(v);
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const endOfDay = (d) => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

const buildFilter = (q) => {
  const f = {};
  if (q.userId && isId(q.userId)) f.userId = q.userId;
  if (q.module) f.module = q.module;
  if (q.action) f.action = String(q.action).toUpperCase();
  if (q.collection) f.collectionName = q.collection;
  if (q.recordId) f.recordId = String(q.recordId);
  if (q.role) f.userRole = q.role;
  if (q.from || q.to) {
    f.createdAt = {};
    if (q.from) f.createdAt.$gte = startOfDay(q.from);
    if (q.to) f.createdAt.$lte = endOfDay(q.to);
  }
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    f.$or = [{ description: rx }, { userName: rx }, { userEmail: rx }, { endpoint: rx }, { recordId: rx }];
  }
  return f;
};

// GET /api/audit?module=Patient&action=UPDATE&userId=&recordId=&from=&to=&q=&page=1&limit=25
exports.getLogs = wrap(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Number(req.query.limit) || 25);
  const filter = buildFilter(req.query);

  const [data, total] = await Promise.all([
    AuditLog.find(filter).select('-oldValue -newValue').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    AuditLog.countDocuments(filter)
  ]);
  res.json({ success: true, data, total, page, limit, pages: Math.ceil(total / limit) });
});

// GET /api/audit/meta  (filter dropdown ke liye)
exports.getMeta = wrap(async (req, res) => {
  const [modules, actions, collections, roles] = await Promise.all([
    AuditLog.distinct('module'), AuditLog.distinct('action'),
    AuditLog.distinct('collectionName'), AuditLog.distinct('userRole')
  ]);
  const clean = (arr) => arr.filter(Boolean).sort();
  res.json({ success: true, modules: clean(modules), actions: clean(actions), collections: clean(collections), roles: clean(roles) });
});

// GET /api/audit/stats?from=&to=
exports.getStats = wrap(async (req, res) => {
  const match = buildFilter({ from: req.query.from, to: req.query.to });

  const [r] = await AuditLog.aggregate([
    { $match: match },
    {
      $facet: {
        totals: [{
          $group: {
            _id: null,
            total: { $sum: 1 },
            creates: { $sum: { $cond: [{ $eq: ['$action', 'CREATE'] }, 1, 0] } },
            updates: { $sum: { $cond: [{ $eq: ['$action', 'UPDATE'] }, 1, 0] } },
            deletes: { $sum: { $cond: [{ $eq: ['$action', 'DELETE'] }, 1, 0] } },
            failedLogins: { $sum: { $cond: [{ $eq: ['$action', 'LOGIN_FAILED'] }, 1, 0] } },
            accessDenied: { $sum: { $cond: [{ $eq: ['$action', 'ACCESS_DENIED'] }, 1, 0] } }
          }
        }],
        byModule: [{ $group: { _id: '$module', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 15 }],
        byAction: [{ $group: { _id: '$action', count: { $sum: 1 } } }, { $sort: { count: -1 } }],
        topUsers: [
          { $match: { userName: { $nin: [null, 'System'] } } },
          { $group: { _id: { id: '$userId', name: '$userName', role: '$userRole' }, count: { $sum: 1 } } },
          { $sort: { count: -1 } }, { $limit: 10 }
        ],
        daily: [
          { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } }, count: { $sum: 1 } } },
          { $sort: { _id: -1 } }, { $limit: 30 }
        ]
      }
    }
  ]);

  res.json({
    success: true,
    totals: r.totals[0] || { total: 0, creates: 0, updates: 0, deletes: 0, failedLogins: 0, accessDenied: 0 },
    byModule: r.byModule, byAction: r.byAction,
    topUsers: r.topUsers.map((u) => ({ userId: u._id.id, name: u._id.name, role: u._id.role, count: u.count })),
    daily: r.daily.reverse()
  });
});

// GET /api/audit/record/:recordId  (ek record ki poori history, purane se naya)
exports.getRecordHistory = wrap(async (req, res) => {
  const data = await AuditLog.find({ recordId: String(req.params.recordId) }).sort({ createdAt: 1 }).lean();
  res.json({ success: true, data });
});

// GET /api/audit/export?...same filters  => CSV (max 20000 rows)
exports.exportCsv = wrap(async (req, res) => {
  const rows = await AuditLog.find(buildFilter(req.query)).select('-oldValue -newValue').sort({ createdAt: -1 }).limit(20000).lean();

  // Excel me formula injection se bachne ke liye
  const cell = (v) => {
    let s = v === undefined || v === null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };

  const header = ['Time', 'User', 'Role', 'Action', 'Module', 'Collection', 'RecordId', 'ChangedFields', 'Method', 'Endpoint', 'Status', 'IP', 'Description'];
  const lines = [header.map(cell).join(',')];
  for (const r of rows) {
    lines.push([
      new Date(r.createdAt).toLocaleString('en-IN'), r.userName, r.userRole, r.action, r.module, r.collectionName,
      r.recordId, (r.changedFields || []).join('; '), r.method, r.endpoint, r.statusCode, r.ip, r.description
    ].map(cell).join(','));
  }

  // export karna bhi audit hota hai
  await logAudit({ source: 'Request', action: 'EXPORT', module: 'Audit', description: `Exported ${rows.length} audit logs to CSV` });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('\uFEFF' + lines.join('\n'));
});

// GET /api/audit/:id  (poori detail, old/new value ke saath)
exports.getLog = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid id' });
  const data = await AuditLog.findById(req.params.id).lean();
  if (!data) return res.status(404).json({ success: false, message: 'Log not found' });
  res.json({ success: true, data });
});