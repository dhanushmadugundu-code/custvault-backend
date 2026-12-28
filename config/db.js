/**
 * CustVault — Order Request Portal
 * File: config/db.js
 * Owner: Madugundu Dhanush (Member 1) — Database Connection & Initialization
 * Responsibility: Connects to MongoDB Atlas with pooling, cleans stale customer email indexes, and ensures the singleton 'admins' collection exists.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Customer = require('../models/Customer');
const User = require('../models/User');
const Admin = require('../models/Admin');

mongoose.connection.on('disconnected', () => {
  console.warn('[MongoDB Warning] Connection lost (disconnected).');
});

// Drop any legacy single-field unique index on customers.email so repeat orders work
async function migrateCustomerEmailIndex() {
  try {
    const indexes = await Customer.collection.indexes();
    for (const idx of indexes) {
      const keys = Object.keys(idx.key || {});
      if (idx.unique && keys.length === 1 && idx.key.email === 1) {
        await Customer.collection.dropIndex(idx.name);
        console.log(`[MongoDB Migration] Dropped stale unique index '${idx.name}' on customers.email.`);
      }
    }
  } catch (err) {
    // 26 = NamespaceNotFound, 27 = IndexNotFound (expected on fresh databases)
    if (err.code !== 26 && err.code !== 27) {
      console.warn(`[MongoDB Warning] Could not inspect customers indexes: ${err.message}`);
    }
  }
}

// Ensure 'admins' collection and unique indexes exist; seed only if env vars are set and no legacy admin exists
async function ensureAdminsCollectionAndSeed() {
  try {
    const existingCols = await mongoose.connection.db
      .listCollections({ name: 'admins' }, { nameOnly: true })
      .toArray();
    if (!existingCols.length) {
      try {
        await Admin.createCollection();
        console.log('[MongoDB Init] Created dedicated "admins" collection.');
      } catch (err) {
        if (err.code !== 48 && err.codeName !== 'NamespaceExists') {
          throw err;
        }
      }
    }

    await Admin.createIndexes();

    const adminCount = await Admin.countDocuments();
    if (adminCount === 1) {
      return;
    }
    if (adminCount > 1) {
      console.warn(`[Seed Warning] Found ${adminCount} documents in "admins" (expected exactly 1).`);
      return;
    }

    // Check legacy admin records inside 'users' without deleting anything on startup.
    const legacyAdmins = await User.collection.find({ role: 'admin' }).toArray();
    if (legacyAdmins.length > 1) {
      console.warn(
        `[Seed Warning] Found ${legacyAdmins.length} legacy admin records in "users". Run "npm run seed:admin -- --status" to inspect; no records were deleted.`
      );
      return;
    }
    if (legacyAdmins.length === 1) {
      console.warn(
        `[Migration Notice] Found 1 legacy admin in "users" (${legacyAdmins[0].email}). Run "npm run seed:admin" to migrate it safely into "admins".`
      );
      return;
    }

    const adminEmail = process.env.ADMIN_EMAIL && process.env.ADMIN_EMAIL.trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminEmail || !adminPassword) {
      return;
    }

    if (adminPassword.length < 8) {
      console.warn('[Seed Warning] ADMIN_PASSWORD must be at least 8 characters. Skipping admin seed.');
      return;
    }

    const existingCustomer = await User.collection.findOne({ email: adminEmail });
    if (existingCustomer) {
      console.warn('[Seed Warning] ADMIN_EMAIL already belongs to a customer in "users". Skipping admin seed.');
      return;
    }

    const saltRounds = parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12;
    const salt = await bcrypt.genSalt(saltRounds);
    const passwordHash = await bcrypt.hash(adminPassword, salt);
    const fullName =
      (process.env.ADMIN_FULL_NAME && process.env.ADMIN_FULL_NAME.trim()) ||
      (process.env.ADMIN_NAME && process.env.ADMIN_NAME.trim()) ||
      'Store Admin';

    await Admin.create({
      fullName,
      email: adminEmail,
      passwordHash,
      slot: 'primary',
    });
    console.log(`[Admin Seed] Provisioned single admin in "admins": ${adminEmail}`);
  } catch (err) {
    if (err.code === 11000) {
      console.warn('[Seed Warning] Single admin account already exists.');
    } else {
      console.warn(`[Seed Warning] Admin setup warning: ${err.message}`);
    }
  }
}

// Fail-fast MongoDB Atlas connection preserving the DB name in MONGO_URI
const connectDB = async () => {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error('MONGO_URI environment variable is not defined.');
    }

    const conn = await mongoose.connect(process.env.MONGO_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    console.log(`[MongoDB Connected] Host: ${conn.connection.host} | DB: ${conn.connection.name}`);

    await migrateCustomerEmailIndex();
    await ensureAdminsCollectionAndSeed();
  } catch (error) {
    console.error(`[MongoDB Error] ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
