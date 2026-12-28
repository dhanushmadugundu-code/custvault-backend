// Member 4: JWT verification (HS256) and role-based access control middleware guards.
// Hydrates req.user without passwordHash and enforces 401/403 authorization boundaries.
const jwt = require('jsonwebtoken');
const User = require('../models/User');

const verifyToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Access denied. Please sign in to continue.',
      });
    }

    const token = authHeader.slice(7).trim();
    if (!token || token.includes(' ')) {
      return res.status(401).json({
        success: false,
        message: 'Access denied. Please sign in to continue.',
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET, {
        algorithms: ['HS256'],
      });
    } catch (jwtError) {
      const message =
        jwtError.name === 'TokenExpiredError'
          ? 'Session expired. Please sign in again.'
          : 'Invalid authentication token.';
      return res.status(401).json({ success: false, message });
    }

    if (!decoded || !decoded.userId) {
      return res.status(401).json({
        success: false,
        message: 'Invalid authentication token.',
      });
    }

    const activeUser = await User.findById(decoded.userId).select('-passwordHash');
    if (!activeUser) {
      return res.status(401).json({
        success: false,
        message: 'Invalid authentication token.',
      });
    }

    req.user = activeUser;
    next();
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(401).json({
        success: false,
        message: 'Invalid authentication token.',
      });
    }
    next(error);
  }
};

const authorizeRoles = (...allowedRoles) => (req, res, next) => {
  if (!req.user || !allowedRoles.includes(req.user.role)) {
    const role = req.user && req.user.role ? req.user.role : 'unknown';
    return res.status(403).json({
      success: false,
      message: `Forbidden: Role '${role}' does not have permission for this action.`,
    });
  }
  next();
};

module.exports = { verifyToken, authorizeRoles };
