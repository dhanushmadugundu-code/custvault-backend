/**
 * CustVault — Order Request Portal
 * File: controllers/authController.js
 * Owner: Member 3 — Authentication & JWT Issuance
 * Responsibility: Handles customer registration, separated customer/admin bcrypt logins, HS256 JWT signing, and current-profile lookup.
 */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Admin = require('../models/Admin');

const emailRegex = /^\S+@\S+\.\S+$/;
let cachedDummyHashPromise = null;

// Cached dummy bcrypt hash used to equalize timing when an account is not found
function getDummyHash() {
  if (!cachedDummyHashPromise) {
    const saltRounds = parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12;
    cachedDummyHashPromise = bcrypt.hash('custvault-timing-placeholder', saltRounds);
  }
  return cachedDummyHashPromise;
}

// Sign HS256 JWT payload for customer accounts stored in 'users'
const generateCustomerToken = (user) => {
  return jwt.sign(
    { userId: user._id, role: 'customer' },
    process.env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: process.env.JWT_EXPIRES_IN || '1d',
    }
  );
};

// Sign HS256 JWT payload for the singleton admin account stored in 'admins'
const generateAdminToken = (admin) => {
  return jwt.sign(
    { userId: admin._id, role: 'admin', slot: admin.slot },
    process.env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: process.env.JWT_EXPIRES_IN || '1d',
    }
  );
};

// POST /api/auth/register — always creates a 'customer' document inside 'users'
const registerUser = async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { fullName, email, password } = body;

    if (
      typeof fullName !== 'string' ||
      !fullName.trim() ||
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string' ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Full name, email, and password are required.',
      });
    }

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      return res.status(400).json({
        success: false,
        message: 'Full name must be between 2 and 80 characters long.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (normalizedEmail.length > 254 || !emailRegex.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address.',
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters long.',
      });
    }

    const [existingUser, existingAdminEmail] = await Promise.all([
      User.findOne({ email: normalizedEmail }).select('_id'),
      Admin.findOne({ email: normalizedEmail }).select('_id'),
    ]);
    if (existingUser || existingAdminEmail) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.',
      });
    }

    const saltRounds = parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12;
    const salt = await bcrypt.genSalt(saltRounds);
    const passwordHash = await bcrypt.hash(password, salt);

    // Public registration strictly creates a customer account inside 'users'.
    const user = await User.create({
      fullName: trimmedName,
      email: normalizedEmail,
      passwordHash,
      role: 'customer',
    });

    const token = generateCustomerToken(user);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: 'customer',
      },
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/auth/admin/login — authenticates strictly against the 'admins' collection
const loginAdmin = async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { email, identifier, password } = body;
    const rawLogin =
      typeof identifier === 'string' && identifier.trim() ? identifier : email;

    if (
      typeof rawLogin !== 'string' ||
      !rawLogin.trim() ||
      typeof password !== 'string' ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Admin email or username and password are required.',
      });
    }

    let normalizedEmail = String(rawLogin).trim().toLowerCase();

    // Map 'admin' alias only when ADMIN_EMAIL (or DEFAULT_ADMIN_EMAIL) is explicitly set in env.
    const configuredAdminEmail = (process.env.ADMIN_EMAIL || process.env.DEFAULT_ADMIN_EMAIL || '')
      .trim()
      .toLowerCase();
    if (normalizedEmail === 'admin' && configuredAdminEmail) {
      normalizedEmail = configuredAdminEmail;
    }

    // Strictly query the dedicated 'admins' collection — never 'users'.
    const admin = await Admin.findOne({ email: normalizedEmail, slot: 'primary' }).select(
      '+passwordHash'
    );

    if (!admin) {
      await bcrypt.compare(password, await getDummyHash());
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials.',
      });
    }

    const isMatch = await bcrypt.compare(password, admin.passwordHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials.',
      });
    }

    const token = generateAdminToken(admin);

    return res.status(200).json({
      success: true,
      token,
      user: {
        id: admin._id,
        fullName: admin.fullName,
        email: admin.email,
        role: 'admin',
      },
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/auth/login — authenticates customers strictly against 'users' (delegates portal==='admin' to loginAdmin)
const loginUser = async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { email, identifier, password, portal } = body;

    if (portal !== undefined && portal !== 'customer' && portal !== 'admin') {
      return res.status(400).json({
        success: false,
        message: 'Invalid login portal.',
      });
    }

    // Route portal === 'admin' strictly to the dedicated 'admins' collection authenticator.
    if (portal === 'admin') {
      return loginAdmin(req, res, next);
    }

    const rawLogin =
      typeof identifier === 'string' && identifier.trim() ? identifier : email;

    if (
      typeof rawLogin !== 'string' ||
      !rawLogin.trim() ||
      typeof password !== 'string' ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.',
      });
    }

    const normalizedEmail = String(rawLogin).trim().toLowerCase();

    // Strictly query 'users' — never authenticate an admin through customer login.
    const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

    if (!user || user.role !== 'customer') {
      await bcrypt.compare(password, await getDummyHash());
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials.',
      });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials.',
      });
    }

    const token = generateCustomerToken(user);

    return res.status(200).json({
      success: true,
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: 'customer',
      },
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/auth/me — returns the verified identity hydrated by verifyToken
const getMe = async (req, res, next) => {
  try {
    return res.status(200).json({
      success: true,
      user: {
        id: req.user._id,
        fullName: req.user.fullName,
        email: req.user.email,
        role: req.user.role,
        createdAt: req.user.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { registerUser, loginUser, loginAdmin, getMe };
