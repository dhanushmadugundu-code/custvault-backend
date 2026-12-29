/**
 * CustVault — Order Request Portal
 * File: server.js
 * Owner: Madugundu Dhanush (Member 1) — Server Bootstrap & Security Configuration
 * Responsibility: Initializes env config, MongoDB Atlas, Helmet CSP, CORS, JSON limits, API routes, and SPA fallback serving.
 */
const dotenv = require('dotenv');
dotenv.config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const connectDB = require('./config/db');
const Customer = require('./models/Customer');
const authRoutes = require('./routes/authRoutes');
const customerRoutes = require('./routes/customerRoutes');
const errorHandler = require('./middleware/errorMiddleware');

const app = express();
app.disable('x-powered-by');

// Parse single or comma-separated allowed CORS origins (falls back to '*' if unset)
const rawAllowedOrigin = process.env.ALLOWED_ORIGIN;
const corsOrigin = rawAllowedOrigin
  ? rawAllowedOrigin.includes(',')
    ? rawAllowedOrigin.split(',').map((o) => o.trim()).filter(Boolean)
    : rawAllowedOrigin.trim()
  : '*';

if (!rawAllowedOrigin && process.env.NODE_ENV === 'production') {
  console.warn('[Security Warning] ALLOWED_ORIGIN is not set; defaulting CORS origin to "*".');
}

// Strict same-origin CSP; upgradeInsecureRequests disabled so local HTTP works in Safari
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        scriptSrcAttr: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
  })
);
app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Prevent browser caching of authenticated API responses
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Public health endpoint used by Settings and uptime checks
app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'OK', service: 'CustVault Order Request Portal API' });
});

app.use('/api/auth', authRoutes);
app.use('/api/customers', customerRoutes);

// Express 4/5-safe catch-all for unmatched /api routes
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found.',
  });
});

// Serve SPA shell for non-API GET routes (including / and /admin)
app.use((req, res) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  return res.status(404).json({
    success: false,
    message: 'Route not found.',
  });
});

// Centralized error formatter (registered last)
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

// Connect to MongoDB Atlas, ensure the 'orders' collection and indexes exist, then listen
async function startServer() {
  await connectDB();

  try {
    await Customer.createCollection();
  } catch (err) {
    if (err.code !== 48 && err.codeName !== 'NamespaceExists') {
      console.warn(`[MongoDB Warning] Could not ensure "orders" collection: ${err.message}`);
    }
  }

  try {
    await Customer.createIndexes();
  } catch (err) {
    console.warn(`[MongoDB Warning] Could not ensure "orders" indexes: ${err.message}`);
  }

  app.listen(PORT, () => {
    console.log(`[Server Running] CustVault listening on http://localhost:${PORT}`);
  });
}

startServer();
