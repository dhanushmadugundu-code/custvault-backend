/**
 * CustVault — Order Request Portal
 * File: models/User.js
 * Owner: Member 2 — Database Schemas & Provisioning
 * Responsibility: Defines the customer login schema mapped strictly to the 'users' collection with an immutable 'customer' role.
 */
const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required.'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters long.'],
      maxlength: [80, 'Full name cannot exceed 80 characters.'],
    },
    email: {
      type: String,
      required: [true, 'Email is required.'],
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
    role: {
      type: String,
      enum: {
        values: ['customer'],
        message: 'Customer accounts must use role "customer".',
      },
      default: 'customer',
      immutable: true,
    },
  },
  {
    timestamps: true,
    collection: 'users',
  }
);

const User = mongoose.model('User', userSchema);

// Log background index build warnings without crashing the process
User.on('index', (err) => {
  if (err) {
    console.warn(`[MongoDB Index Warning] User: ${err.message}`);
  }
});

module.exports = User;
