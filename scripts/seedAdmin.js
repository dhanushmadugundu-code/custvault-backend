/**
 * CustVault — Order Request Portal
 * File: scripts/seedAdmin.js
 * Owner: Member 2 — Database Schemas & Provisioning (also owns package.json 'seed:admin' script)
 * Responsibility: Idempotent CLI tool to inspect collections, verify indexes, safely migrate one legacy admin, or provision the singleton admin without printing passwords.
 */
const dotenv = require('dotenv');
dotenv.config();

const readline = require('readline');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Admin = require('../models/Admin');
const Customer = require('../models/Customer');

const emailRegex = /^\S+@\S+\.\S+$/;
const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_SALT_ROUNDS, 10) || 12;

// Prompt helper for interactive terminal input
function ask(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

// Masked prompt helper so passwords are not echoed in the terminal
function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const origWrite = rl._writeToOutput.bind(rl);
    let muted = false;

    rl._writeToOutput = (str) => {
      if (muted && str !== '\r\n' && str !== '\n' && str !== '\r') {
        return;
      }
      origWrite(str);
    };

    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function listCollectionNames() {
  const cols = await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray();
  return new Set(cols.map((c) => c.name));
}

// Inspect whether 'admins' has a unique single-field index on slot
async function getAdminSingletonIndexInfo() {
  try {
    const indexes = await Admin.collection.indexes();
    const hasSingletonSlotIndex = indexes.some(
      (idx) =>
        idx.unique === true &&
        idx.key &&
        Object.keys(idx.key).length === 1 &&
        idx.key.slot === 1
    );
    return { exists: true, indexes, hasSingletonSlotIndex };
  } catch (err) {
    if (err.code === 26 || err.code === 27) {
      return { exists: false, indexes: [], hasSingletonSlotIndex: false };
    }
    throw err;
  }
}

// Remove any stale single-field unique index on orders.email
async function dropStaleCustomerEmailIndexes() {
  try {
    const indexes = await Customer.collection.indexes();
    const stale = indexes.filter((idx) => {
      const keys = Object.keys(idx.key || {});
      return idx.unique && keys.length === 1 && idx.key.email === 1;
    });
    for (const idx of stale) {
      await Customer.collection.dropIndex(idx.name);
      console.log(`  - Dropped stale unique index '${idx.name}' on orders.email.`);
    }
    if (!stale.length) {
      console.log('  - No stale unique email index on orders.');
    }
  } catch (err) {
    if (err.code === 26 || err.code === 27) {
      console.log('  - Orders collection not initialized yet.');
      return;
    }
    throw err;
  }
}

// Drop legacy users.role index only after zero legacy admin documents remain in 'users'
async function dropLegacyUserRoleIndexIfSafe(legacyCount) {
  if (legacyCount > 0) return;
  try {
    const indexes = await User.collection.indexes();
    for (const idx of indexes) {
      if (idx.key && Object.keys(idx.key).length === 1 && idx.key.role === 1) {
        await User.collection.dropIndex(idx.name);
        console.log(`  - Dropped obsolete index '${idx.name}' from users.role.`);
      }
    }
  } catch (err) {
    if (err.code !== 26 && err.code !== 27) {
      console.warn(`  - Could not inspect legacy users.role index: ${err.message}`);
    }
  }
}

// Read-only report used with the --status flag
async function printStatus() {
  const names = await listCollectionNames();
  const hasUsers = names.has('users');
  const hasOrders = names.has('orders');
  const hasLegacyCustomers = names.has('customers');
  const hasAdmins = names.has('admins');

  const [customerAccounts, legacyAdmins, adminDocs, totalOrders, adminOwnedOrders, legacyCustomersCount] =
    await Promise.all([
      hasUsers ? User.collection.countDocuments({ role: { $ne: 'admin' } }) : 0,
      hasUsers ? User.collection.find({ role: 'admin' }, { projection: { email: 1, fullName: 1 } }).toArray() : [],
      hasAdmins ? Admin.find().select('_id fullName email slot createdAt') : [],
      hasOrders ? Customer.countDocuments() : 0,
      hasOrders ? Customer.countDocuments({ createdByModel: 'Admin' }) : 0,
      hasLegacyCustomers ? mongoose.connection.db.collection('customers').countDocuments() : 0,
    ]);

  const idxInfo = hasAdmins ? await getAdminSingletonIndexInfo() : { hasSingletonSlotIndex: false };

  console.log('\n[CustVault Database Status]');
  console.log(`  Active DB:                 ${mongoose.connection.name}`);
  console.log(`  users collection:          ${hasUsers ? 'PRESENT' : 'MISSING'}`);
  console.log(`  orders collection:         ${hasOrders ? 'PRESENT' : 'MISSING'}`);
  console.log(`  Admins collection:         ${hasAdmins ? 'PRESENT' : 'MISSING'}`);
  console.log(`  Customer login accounts:   ${customerAccounts}`);
  console.log(`  Admin accounts:            ${adminDocs.length}`);
  console.log(`  Legacy admins in users:    ${legacyAdmins.length}`);
  console.log(`  Orders (orders):           ${totalOrders} (${adminOwnedOrders} linked to Admin model)`);
  if (hasLegacyCustomers) {
    console.log(`  Legacy customers docs:     ${legacyCustomersCount} (left untouched)`);
  }
  console.log(`  Single-admin index:        ${idxInfo.hasSingletonSlotIndex ? 'ACTIVE' : 'MISSING'}`);
  console.log(`  Multiple admin accounts:   ${idxInfo.hasSingletonSlotIndex ? 'NOT ALLOWED' : 'CHECK REQUIRED'}`);

  if (adminDocs.length) {
    console.log('\n  Administrator document(s) in "admins":');
    for (const a of adminDocs) {
      console.log(`    - ${a.email} (${a.fullName}, slot: ${a.slot}, id: ${a._id})`);
    }
  }
  if (legacyAdmins.length) {
    console.log('\n  Legacy admin record(s) still in "users":');
    for (const la of legacyAdmins) {
      console.log(`    - ${la.email} (${la.fullName}, id: ${la._id})`);
    }
  }
}

// Main provisioning and safe single-admin migration flow
async function run() {
  const args = new Set(process.argv.slice(2));
  const statusOnly = args.has('--status');

  if (!process.env.MONGO_URI) {
    console.error('[Error] MONGO_URI is not defined in .env.');
    process.exit(1);
  }

  let connected = false;
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });
    connected = true;
    console.log(`[MongoDB Connected] Host: ${conn.connection.host} | DB: ${conn.connection.name}`);

    if (statusOnly) {
      await printStatus();
      return;
    }

    console.log('\n[1/3] Ensuring collections and unique indexes...');
    const existingCols = await listCollectionNames();
    if (existingCols.has('admins')) {
      console.log('  - "admins" collection already exists.');
    } else {
      try {
        await Admin.createCollection();
        console.log('  - Created "admins" collection.');
      } catch (err) {
        if (err.code !== 48 && err.codeName !== 'NamespaceExists') {
          throw err;
        }
        console.log('  - "admins" collection already exists.');
      }
    }

    await Admin.createIndexes();
    console.log('  - Verified "admins" indexes (unique email, singleton unique slot).');

    if (existingCols.has('orders')) {
      console.log('  - "orders" collection already exists.');
    } else {
      try {
        await Customer.createCollection();
        console.log('  - Created "orders" collection.');
      } catch (err) {
        if (err.code !== 48 && err.codeName !== 'NamespaceExists') {
          throw err;
        }
        console.log('  - "orders" collection already exists.');
      }
    }

    await dropStaleCustomerEmailIndexes();
    await Customer.createIndexes();
    console.log('  - Verified "orders" indexes (unique customerCode, createdBy+accountStatus, email, createdAt).');

    if (existingCols.has('customers')) {
      const legacyCustomersCount = await mongoose.connection.db.collection('customers').countDocuments();
      console.log(`  - Legacy "customers" collection detected (${legacyCustomersCount} doc(s), left untouched).`);
    }

    await User.createIndexes();
    console.log('  - Verified "users" indexes (unique email).');

    console.log('\n[2/3] Checking existing and legacy administrator records...');
    const admins = await Admin.find().select('_id fullName email slot createdAt');
    const legacyAdmins = await User.collection.find({ role: 'admin' }).toArray();

    if (admins.length > 1) {
      console.error(`\n[Conflict] Found ${admins.length} documents in "admins" (strictly 1 allowed):`);
      for (const a of admins) {
        console.error(`  - ${a.email} (${a.fullName}, slot: ${a.slot}, id: ${a._id})`);
      }
      console.error('No records were deleted. Inspect manually in MongoDB Atlas.');
      process.exitCode = 1;
      return;
    }

    if (admins.length === 1) {
      console.log(`  - Existing singleton admin preserved: ${admins[0].email} (${admins[0].fullName}, id: ${admins[0]._id}).`);
      if (legacyAdmins.length > 0) {
        console.warn(`  - [Warning] ${legacyAdmins.length} legacy admin record(s) still exist in "users" (not deleted automatically):`);
        for (const la of legacyAdmins) {
          console.warn(`      * ${la.email} (id: ${la._id})`);
        }
      } else {
        await dropLegacyUserRoleIndexIfSafe(0);
      }
      console.log('\n[3/3] Idempotent check complete — no duplicate admin created.');
      return;
    }

    // admins.length === 0
    if (legacyAdmins.length > 1) {
      console.error(`\n[Conflict] Found ${legacyAdmins.length} legacy admin records in "users" (expected at most 1):`);
      for (const la of legacyAdmins) {
        console.error(`  - ${la.email} (${la.fullName}, id: ${la._id})`);
      }
      console.error('Migration stopped. No accounts were deleted. Remove extra legacy admin(s) manually, then re-run: npm run seed:admin');
      process.exitCode = 1;
      return;
    }

    if (legacyAdmins.length === 1) {
      const legacy = legacyAdmins[0];
      console.log(`  - Migrating single legacy admin from "users" to "admins" (preserving _id: ${legacy._id})...`);

      const docToInsert = {
        _id: legacy._id,
        fullName: (legacy.fullName || 'Store Admin').trim(),
        email: String(legacy.email).trim().toLowerCase(),
        passwordHash: legacy.passwordHash,
        slot: 'primary',
        createdAt: legacy.createdAt || new Date(),
        updatedAt: new Date(),
      };

      await Admin.collection.insertOne(docToInsert);

      const orderUpdate = await Customer.collection.updateMany(
        { createdBy: legacy._id },
        { $set: { createdByModel: 'Admin' } }
      );
      console.log(`  - Linked ${orderUpdate.modifiedCount} existing order(s) to createdByModel: "Admin".`);

      // Verify insertion in 'admins' succeeded before deleting legacy record from 'users'.
      const verified = await Admin.findById(legacy._id).select('_id email slot');
      if (!verified || verified.slot !== 'primary') {
        throw new Error('Migration verification failed: migrated admin not found in "admins". Legacy record preserved.');
      }

      await User.collection.deleteOne({ _id: legacy._id, role: 'admin' });
      console.log(`  - Removed verified legacy admin record from "users" (${legacy.email}). Customer accounts untouched.`);

      await dropLegacyUserRoleIndexIfSafe(0);
      console.log('\n[3/3] Migration complete — single admin now resides exclusively in "admins".');
      return;
    }

    // No existing admin and no legacy admin — provision using env vars (or hidden TTY prompt).
    let fullName = (process.env.ADMIN_FULL_NAME || process.env.ADMIN_NAME || '').trim();
    let email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    let password = process.env.ADMIN_PASSWORD || '';

    if ((!email || !password) && process.stdin.isTTY) {
      console.log('  - No admin exists yet. Enter credentials to provision the single admin:');
      if (!fullName) {
        fullName = (await ask('  Admin Full Name (default: Store Admin): ')) || 'Store Admin';
      }
      if (!email) {
        email = (await ask('  Admin Email: ')).toLowerCase();
      }
      if (!password) {
        password = await askHidden('  Admin Password (min 8 chars, hidden): ');
      }
    }

    if (!email || !password) {
      console.error(
        '  - Missing credentials. Set ADMIN_FULL_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD in .env, or run "npm run seed:admin" in an interactive terminal.'
      );
      process.exitCode = 1;
      return;
    }

    if (!fullName) fullName = 'Store Admin';
    if (!emailRegex.test(email)) {
      console.error('  - Invalid administrator email format.');
      process.exitCode = 1;
      return;
    }
    if (password.length < 8) {
      console.error('  - Administrator password must be at least 8 characters long.');
      process.exitCode = 1;
      return;
    }

    const existingCustomer = await User.collection.findOne({ email });
    if (existingCustomer) {
      console.error(
        `  - Email '${email}' already belongs to a customer account in "users". Choose a dedicated ADMIN_EMAIL.`
      );
      process.exitCode = 1;
      return;
    }

    const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
    const passwordHash = await bcrypt.hash(password, salt);

    const created = await Admin.create({
      fullName,
      email,
      passwordHash,
      slot: 'primary',
    });

    await dropLegacyUserRoleIndexIfSafe(0);

    console.log(`\n[3/3] Provisioned single admin in "admins": ${created.email} (${created.fullName}, slot: ${created.slot}).`);
  } catch (err) {
    console.error(`[Seed Error] ${err.message}`);
    process.exitCode = 1;
  } finally {
    if (connected) {
      await mongoose.disconnect();
    }
  }
}

run();
