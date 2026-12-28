// Member 3: Separated authentication routes for customers ('users') and singleton admin ('admins').
// Exposes /register, /login (customer), /admin/login (admin), and protected GET /me.
const express = require('express');
const { registerUser, loginUser, loginAdmin, getMe } = require('../controllers/authController');
const { verifyToken } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/register', registerUser);
router.post('/login', loginUser);
router.post('/admin/login', loginAdmin);
router.get('/me', verifyToken, getMe);

module.exports = router;
