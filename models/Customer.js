const mongoose = require('mongoose');

const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const phoneRegex = /^[0-9+\-\s]{10,15}$/;

const customerSchema = new mongoose.Schema(
  {
    customerCode: {
      type: String,
      required: [true, 'Customer code is required.'],
      unique: true,
      uppercase: true,
      trim: true,
    },
    fullName: {
      type: String,
      required: [true, 'Full name is required.'],
      trim: true,
      maxlength: [100, 'Full name cannot exceed 100 characters.'],
    },
    email: {
      type: String,
      required: [true, 'Email is required.'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [emailRegex, 'Please provide a valid email address.'],
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required.'],
      trim: true,
      match: [phoneRegex, 'Please provide a valid phone number (10 to 15 digits, spaces, +, or -).'],
    },
    company: {
      type: String,
      trim: true,
      default: 'Individual',
    },
    accountStatus: {
      type: String,
      enum: {
        values: ['Active', 'Pending', 'Suspended'],
        message: 'Account status must be Active, Pending, or Suspended.',
      },
      default: 'Active',
    },
    notes: {
      type: String,
      maxlength: [500, 'Notes cannot exceed 500 characters.'],
      default: '',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Creator reference is required.'],
    },
  },
  {
    timestamps: true,
  }
);

customerSchema.index({ createdBy: 1, accountStatus: 1 });

module.exports = mongoose.model('Customer', customerSchema);
