/**
 * CustVault — Order Request Portal
 * File: models/Admin.js
 * Owner: Member 2 — Database Schemas & Provisioning
 * Responsibility: Defines the dedicated singleton administrator schema mapped to 'admins' with an immutable unique 'primary' slot.
 */
const mongoose = require('mongoose');

const adminSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'Admin full name is required.'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters long.'],
      maxlength: [80, 'Full name cannot exceed 80 characters.'],
    },
    email: {
      type: String,
      required: [true, 'Admin email is required.'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address.'],
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required.'],
      select: false,
    },
    slot: {
      type: String,
      required: true,
      default: 'primary',
      enum: {
        values: ['primary'],
        message: 'Admin slot must always be "primary".',
      },
      immutable: true,
    },
  },
  {
    timestamps: true,
    collection: 'admins',
  }
);

// Unique database index guaranteeing at most one 'primary' admin document.
adminSchema.index({ slot: 1 }, { unique: true, name: 'singleton_admin_slot' });

// Defense-in-depth: block creation of any second admin doc even with a different slot.
adminSchema.pre('save', async function enforceSingletonAdmin(next) {
  try {
    if (this.slot !== 'primary') {
      const slotErr = new Error('Admin slot must always be "primary".');
      slotErr.statusCode = 400;
      return next(slotErr);
    }

    if (this.isNew) {
      const existing = await this.constructor
        .findOne({ _id: { $ne: this._id } })
        .select('_id');
      if (existing) {
        const err = new Error('An admin account already exists. Only one admin account is permitted.');
        err.statusCode = 409;
        return next(err);
      }
    }
    return next();
  } catch (err) {
    return next(err);
  }
});

// Defense-in-depth: block bulk inserts that could create more than one admin document
adminSchema.pre('insertMany', async function blockMultiAdminInsert(next, docs) {
  try {
    if (!Array.isArray(docs) || docs.length > 1) {
      const err = new Error('Only one admin account is permitted.');
      err.statusCode = 409;
      return next(err);
    }
    const existingCount = await this.countDocuments();
    if (existingCount > 0 && docs.length > 0) {
      const err = new Error('An admin account already exists. Only one admin account is permitted.');
      err.statusCode = 409;
      return next(err);
    }
    for (const doc of docs) {
      if (doc && doc.slot !== undefined && doc.slot !== 'primary') {
        const err = new Error('Admin slot must always be "primary".');
        err.statusCode = 400;
        return next(err);
      }
    }
    return next();
  } catch (err) {
    return next(err);
  }
});

const Admin = mongoose.model('Admin', adminSchema);

// Log background index build warnings without crashing the process
Admin.on('index', (err) => {
  if (err) {
    console.warn(`[MongoDB Index Warning] Admin: ${err.message}`);
  }
});

module.exports = Admin;
