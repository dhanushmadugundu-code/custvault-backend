/**
 * CustVault — Order Request Portal
 * File: middleware/authMiddleware.js
 * Owner: Member 4 — Authorization Middleware & Error Handling
 * Responsibility: Verifies HS256 Bearer JWTs against 'admins' or 'users' and enforces strict role-based access control.
 */
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Admin = require('../models/Admin');

// Verify HS256 Bearer token and hydrate req.user strictly from 'admins' or 'users'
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

    if (
      !decoded ||
      !decoded.userId ||
      (decoded.role !== 'admin' && decoded.role !== 'customer')
    ) {
      return res.status(401).json({
        success: false,
        message: 'Invalid authentication token.',
      });
    }

    if (decoded.role === 'admin') {
      const activeAdmin = await Admin.findOne({
        _id: decoded.userId,
        slot: 'primary',
      }).select('-passwordHash');

      if (!activeAdmin) {
        return res.status(401).json({
          success: false,
          message: 'Invalid authentication token.',
        });
      }

      req.admin = activeAdmin;
      req.authCollection = 'admins';
      req.user = {
        _id: activeAdmin._id,
        id: activeAdmin._id,
        fullName: activeAdmin.fullName,
        email: activeAdmin.email,
        role: 'admin',
        slot: activeAdmin.slot,
        createdAt: activeAdmin.createdAt,
        updatedAt: activeAdmin.updatedAt,
      };
      return next();
    }

    const activeUser = await User.findById(decoded.userId).select('-passwordHash');
    if (!activeUser || activeUser.role !== 'customer') {
      return res.status(401).json({
        success: false,
        message: 'Invalid authentication token.',
      });
    }

    req.authCollection = 'users';
    req.user = {
      _id: activeUser._id,
      id: activeUser._id,
      fullName: activeUser.fullName,
      email: activeUser.email,
      role: 'customer',
      createdAt: activeUser.createdAt,
      updatedAt: activeUser.updatedAt,
    };
    return next();
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(401).json({
        success: false,
        message: 'Invalid authentication token.',
      });
    }
    return next(error);
  }
};

// Restrict route access to allowed roles and verify admin collection membership
const authorizeRoles = (...allowedRoles) => (req, res, next) => {
  if (!req.user || !allowedRoles.includes(req.user.role)) {
    const role = req.user && req.user.role ? req.user.role : 'unknown';
    return res.status(403).json({
      success: false,
      message: `Forbidden: Role '${role}' does not have permission for this action.`,
    });
  }

  // Require verified presence in the dedicated 'admins' collection for admin-only guards.
  if (
    req.user.role === 'admin' &&
    (req.authCollection !== 'admins' || !req.admin || req.admin.slot !== 'primary')
  ) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: Authorized administrator identity required.',
    });
  }

  return next();
};

module.exports = { verifyToken, authorizeRoles };
