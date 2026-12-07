const path = require('path');
const dns = require('dns');
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const app = express();

const DEV_DEFAULT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

function normalizeOrigin(origin) {
  return String(origin || '').trim().replace(/\/+$/, '');
}

function getAllowedCorsOrigins() {
  const configured = [];
  const rawList = [process.env.CORS_ORIGIN, process.env.CORS_ALLOWED_ORIGINS, process.env.CLIENT_URL]
    .filter(Boolean)
    .join(',');
  for (const entry of rawList.split(',')) {
    const normalized = normalizeOrigin(entry);
    if (normalized && normalized !== '*') {
      configured.push(normalized);
    }
  }
  if (process.env.NODE_ENV === 'production') {
    return new Set(configured);
  }
  return new Set([...DEV_DEFAULT_ORIGINS, ...configured]);
}

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }
    const allowedOrigins = getAllowedCorsOrigins();
    const normalized = normalizeOrigin(origin);
    if (allowedOrigins.has(normalized)) {
      return callback(null, true);
    }
    const corsErr = new Error('Origin not allowed by CORS policy');
    corsErr.status = 403;
    corsErr.code = 'CORS_NOT_ALLOWED';
    return callback(corsErr);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204,
};

app.use(helmet({
  crossOriginResourcePolicy: false,
}));
app.use(cors(corsOptions));
app.use(express.json());
if(process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

const authRoutes = require('./routes/auth');
const projectRoutes = require('./routes/projects');
const paperRoutes = require('./routes/papers');
const healthRoutes = require('./routes/health');

app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/projects', projectRoutes);
app.use('/api/papers', paperRoutes);
app.use('/api', healthRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ error: `API route ${req.method} ${req.originalUrl} not found` });
});

app.use((err, req, res, next) => {
  if (err?.code === 'CORS_NOT_ALLOWED' || err?.status === 403) {
    return res.status(403).json({ error: 'CORS origin not allowed' });
  }
  console.error(err.stack);
  res.status(500).json({ error: 'Internal Server Error' });
});

module.exports = app;
