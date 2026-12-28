// Member 3: Public authentication routes and protected current-user profile endpoint.
// Exposes POST /api/auth/register, POST /api/auth/login, and GET /api/auth/me.
const express = require('express');
const { registerUser, loginUser, getMe } = require('../controllers/authController');
const { verifyToken } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/register', registerUser);
router.post('/login', loginUser);
router.get('/me', verifyToken, getMe);

module.exports = router;
