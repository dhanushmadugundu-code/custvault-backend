// Member 2: Mongoose User account schema enforcing a single-admin partial unique index.
// Stores salted bcrypt password hashes with select: false and unique lowercase email.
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
        values: ['customer', 'admin'],
        message: 'Role must be either customer or admin.',
      },
      default: 'customer',
    },
  },
  {
    timestamps: true,
  }
);

userSchema.index(
  { role: 1 },
  { unique: true, partialFilterExpression: { role: 'admin' } }
);

const User = mongoose.model('User', userSchema);

User.on('index', (err) => {
  if (err) {
    console.warn(`[MongoDB Index Warning] User: ${err.message}`);
  }
});

module.exports = User;
