const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3001;

// CORS
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
  : ['http://localhost:3000', 'http://127.0.0.1:5500'];

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error('Not allowed by CORS'));
  }
}));
app.use(express.json());

// DB
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'psk.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.exec(`
  CREATE TABLE IF NOT EXISTS responses (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    personality TEXT NOT NULL,
    shade       TEXT NOT NULL,
    answers     TEXT DEFAULT '[]',
    ip          TEXT,
    ua          TEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Auth
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'psk-admin-dev';
function auth(req, res, next) {
  if (req.headers['x-admin-token'] !== ADMIN_TOKEN)
    return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// PUBLIC: submit result
app.post('/api/responses', (req, res) => {
  const { personality, shade, answers = [] } = req.body || {};
  const VALID_P = ['G', 'R', 'C', 'E'];
  const VALID_S = ['bright', 'natural', 'healthy', 'white'];
  if (!VALID_P.includes(personality) || !VALID_S.includes(shade))
    return res.status(400).json({ error: 'Invalid values' });
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const ua = req.headers['user-agent'] || '';
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO responses (personality, shade, answers, ip, ua) VALUES (?,?,?,?,?)'
  ).run(personality, shade, JSON.stringify(answers), ip, ua);
  res.json({ ok: true, id: lastInsertRowid });
});

// ADMIN: stats
app.get('/api/admin/stats', auth, (req, res) => {
  const total = db.prepare('SELECT COUNT(*) as c FROM responses').get().c;
  const today = db.prepare("SELECT COUNT(*) as c FROM responses WHERE date(created_at)=date('now')").get().c;
  const byPersonality = db.prepare('SELECT personality, COUNT(*) as count FROM responses GROUP BY personality').all();
  const byShade = db.prepare('SELECT shade, COUNT(*) as count FROM responses GROUP BY shade').all();
  const recent = db.prepare('SELECT id, personality, shade, created_at FROM responses ORDER BY id DESC LIMIT 15').all();
  const trend = db.prepare("SELECT date(created_at) as day, COUNT(*) as count FROM responses WHERE created_at >= date('now', '-13 days') GROUP BY day ORDER BY day").all();
  res.json({ total, today, byPersonality, byShade, recent, trend });
});

// ADMIN: list responses
app.get('/api/admin/responses', auth, (req, res) => {
  const { personality, shade, page = 1, limit = 30 } = req.query;
  const offset = (Number(page) - 1) * Number(limit);
  const conditions = [];
  const params = [];
  if (personality && personality !== 'all') { conditions.push('personality=?'); params.push(personality); }
  if (shade && shade !== 'all') { conditions.push('shade=?'); params.push(shade); }
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const rows = db.prepare(`SELECT * FROM responses${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, Number(limit), offset);
  const total = db.prepare(`SELECT COUNT(*) as c FROM responses${where}`).get(...params).c;
  res.json({ data: rows.map(r => ({ ...r, answers: JSON.parse(r.answers) })), total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
});

// ADMIN: delete one
app.delete('/api/admin/responses/:id', auth, (req, res) => {
  db.prepare('DELETE FROM responses WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ADMIN: delete all
app.delete('/api/admin/responses', auth, (req, res) => {
  db.prepare('DELETE FROM responses').run();
  res.json({ ok: true });
});

// ADMIN: export CSV
app.get('/api/admin/export', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM responses ORDER BY id').all();
  const lines = ['id,personality,shade,answers,ip,created_at'];
  rows.forEach(r => lines.push([r.id, r.personality, r.shade, `"${r.answers}"`, r.ip, r.created_at].join(',')));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="psk_responses.csv"');
  res.send('\uFEFF' + lines.join('\n'));
});

app.get('/health', (_, res) => res.json({ ok: true, ts: new Date().toISOString() }));
app.listen(PORT, () => console.log('PSK Backend on port ' + PORT));
