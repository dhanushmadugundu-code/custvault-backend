// Member 1: Express application bootstrap, Safari-safe Helmet CSP, and static portal serving.
// Uses Express 4 & 5 compatible fallback routing and centralized JSON error handling.
const dotenv = require('dotenv');
dotenv.config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const connectDB = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const customerRoutes = require('./routes/customerRoutes');
const errorHandler = require('./middleware/errorMiddleware');

connectDB();

const app = express();
app.disable('x-powered-by');

const rawAllowedOrigin = process.env.ALLOWED_ORIGIN;
const corsOrigin = rawAllowedOrigin
  ? rawAllowedOrigin.includes(',')
    ? rawAllowedOrigin.split(',').map((o) => o.trim()).filter(Boolean)
    : rawAllowedOrigin.trim()
  : '*';

if (!rawAllowedOrigin && process.env.NODE_ENV === 'production') {
  console.warn('[Security Warning] ALLOWED_ORIGIN is not set; defaulting CORS origin to "*".');
}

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

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'OK', service: 'CustVault Order Request Portal API' });
});

app.use('/api/auth', authRoutes);
app.use('/api/customers', customerRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found.',
  });
});

app.use((req, res) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  return res.status(404).json({
    success: false,
    message: 'Route not found.',
  });
});

app.use(errorHandler);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`[Server Running] CustVault listening on http://localhost:${PORT}`);
});
