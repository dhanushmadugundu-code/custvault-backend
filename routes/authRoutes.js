/**
 * CustVault — Order Request Portal
 * File: routes/authRoutes.js
 * Owner: Member 3 — Authentication & JWT Issuance
 * Responsibility: Mounts public signup/login routes for customers and admin plus the protected /me profile route.
 */
const express = require('express');
const { registerUser, loginUser, loginAdmin, getMe } = require('../controllers/authController');
const { verifyToken } = require('../middleware/authMiddleware');

const router = express.Router();

// Public customer/admin authentication routes and protected session verification endpoint
router.post('/register', registerUser);
router.post('/login', loginUser);
router.post('/admin/login', loginAdmin);
router.get('/me', verifyToken, getMe);

module.exports = router;
