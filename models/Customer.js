/**
 * CustVault — Order Request Portal
 * File: models/Customer.js
 * Owner: Member 2 — Database Schemas & Provisioning
 * Responsibility: Defines the order request schema bound to 'orders' with unique customerCode, non-unique email, and polymorphic owner refs.
 */
const mongoose = require('mongoose');

// Allowed order lifecycle statuses (Pending, Active = Confirmed, Suspended = On Hold)
const ACCOUNT_STATUSES = ['Pending', 'Active', 'Suspended'];

const customerSchema = new mongoose.Schema(
  {
    customerCode: {
      type: String,
      required: [true, 'Order ID is required.'],
      unique: true,
      uppercase: true,
      trim: true,
      minlength: [3, 'Order ID must be at least 3 characters long.'],
      maxlength: [24, 'Order ID cannot exceed 24 characters.'],
      match: [
        /^[A-Z0-9-]+$/,
        'Order ID can only contain letters, numbers, and hyphens (e.g., ORD-101).',
      ],
    },
    fullName: {
      type: String,
      required: [true, 'Buyer full name is required.'],
      trim: true,
      minlength: [2, 'Buyer full name must be at least 2 characters long.'],
      maxlength: [100, 'Buyer full name cannot exceed 100 characters.'],
    },
    email: {
      type: String,
      required: [true, 'Buyer email is required.'],
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid buyer email address.'],
    },
    phone: {
      type: String,
      required: [true, 'Buyer phone number is required.'],
      trim: true,
      match: [
        /^[0-9+\-\s]{10,15}$/,
        'Phone number must be 10 to 15 characters (digits, spaces, +, or -).',
      ],
    },
    company: {
      type: String,
      trim: true,
      maxlength: [100, 'Shop / business name cannot exceed 100 characters.'],
      default: 'Individual',
    },
    accountStatus: {
      type: String,
      enum: {
        values: ACCOUNT_STATUSES,
        message: 'Order status must be Pending, Active, or Suspended.',
      },
      default: 'Pending',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [500, 'Order details cannot exceed 500 characters.'],
      default: '',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      refPath: 'createdByModel',
      required: [true, 'Account owner reference is required.'],
    },
    createdByModel: {
      type: String,
      enum: {
        values: ['User', 'Admin'],
        message: 'Account owner model must be User or Admin.',
      },
      default: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'orders',
  }
);

// Indexes supporting role-scoped status filtering, non-unique email lookups, and newest-first sorting
customerSchema.index({ createdBy: 1, accountStatus: 1 });
customerSchema.index({ email: 1 });
customerSchema.index({ createdAt: -1 });

const Customer = mongoose.model('Customer', customerSchema);

// Log background index build warnings without crashing the process
Customer.on('index', (err) => {
  if (err) {
    console.warn(`[MongoDB Index Warning] Customer: ${err.message}`);
  }
});

module.exports = Customer;
module.exports.ACCOUNT_STATUSES = ACCOUNT_STATUSES;
