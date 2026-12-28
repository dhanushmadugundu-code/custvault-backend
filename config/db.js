// Member 1: Direct MongoDB Atlas connection pool, lifecycle listeners, and safe startup setup.
// Drops stale unique email index on orders and optionally seeds the single admin account.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Customer = require('../models/Customer');
const User = require('../models/User');

mongoose.connection.on('disconnected', () => {
  console.warn('[MongoDB Warning] Connection lost (disconnected).');
});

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

async function seedSingleAdminIfConfigured() {
  const adminEmail = process.env.ADMIN_EMAIL && process.env.ADMIN_EMAIL.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) {
    return;
  }

  try {
    const existingAdmin = await User.findOne({ role: 'admin' }).select('_id email');
    if (existingAdmin) {
      return;
    }

    if (adminPassword.length < 8) {
      console.warn('[Seed Warning] ADMIN_PASSWORD must be at least 8 characters. Skipping admin seed.');
      return;
    }

    const existingEmail = await User.findOne({ email: adminEmail }).select('_id');
    if (existingEmail) {
      console.warn('[Seed Warning] ADMIN_EMAIL already belongs to an existing account. Skipping admin seed.');
      return;
    }

    const saltRounds = parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12;
    const salt = await bcrypt.genSalt(saltRounds);
    const passwordHash = await bcrypt.hash(adminPassword, salt);
    const fullName =
      process.env.ADMIN_FULL_NAME && process.env.ADMIN_FULL_NAME.trim()
        ? process.env.ADMIN_FULL_NAME.trim()
        : 'Portal Admin';

    await User.create({
      fullName,
      email: adminEmail,
      passwordHash,
      role: 'admin',
    });
    console.log(`[Admin Seed] Initialized single admin account: ${adminEmail}`);
  } catch (err) {
    if (err.code === 11000) {
      console.warn('[Seed Warning] Single admin account already exists.');
    } else {
      console.warn(`[Seed Warning] Admin seed failed: ${err.message}`);
    }
  }
}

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
    await seedSingleAdminIfConfigured();
  } catch (error) {
    console.error(`[MongoDB Error] ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
