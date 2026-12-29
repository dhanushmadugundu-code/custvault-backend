/**
 * CustVault — Order Request Portal
 * File: scripts/verifyDb.js
 * Owner: Member 2 — Database Schemas & Provisioning
 * Responsibility: Read-only verification script checking active DB name, collection presence, singleton admin count, unique slot index, and order integrity.
 */
const dotenv = require('dotenv');
dotenv.config();

const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const User = require('../models/User');
const Customer = require('../models/Customer');

// Connect to configured MONGO_URI and print live verification summary
async function verify() {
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

    const dbName = conn.connection.name;
    const cols = await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray();
    const names = new Set(cols.map((c) => c.name));

    const hasUsers = names.has('users');
    const hasOrders = names.has('orders');
    const hasLegacyCustomers = names.has('customers');
    const hasAdmins = names.has('admins');

    let adminCount = 0;
    let singletonIndexActive = false;
    if (hasAdmins) {
      adminCount = await Admin.countDocuments();
      const indexes = await Admin.collection.indexes();
      singletonIndexActive = indexes.some(
        (idx) =>
          idx.unique === true &&
          idx.key &&
          Object.keys(idx.key).length === 1 &&
          idx.key.slot === 1
      );
    }

    const userCount = hasUsers ? await User.collection.countDocuments({ role: { $ne: 'admin' } }) : 0;
    const legacyAdminCount = hasUsers ? await User.collection.countDocuments({ role: 'admin' }) : 0;
    const orderCount = hasOrders ? await Customer.countDocuments() : 0;
    const adminOrderCount = hasOrders ? await Customer.countDocuments({ createdByModel: 'Admin' }) : 0;
    const legacyCustomerDocs = hasLegacyCustomers
      ? await mongoose.connection.db.collection('customers').countDocuments()
      : 0;

    console.log('\n[CustVault Database Verification]');
    console.log(`Active database: ${dbName}`);
    console.log(`users collection: ${hasUsers ? 'PRESENT' : 'MISSING'} (${userCount} customer accounts, ${legacyAdminCount} legacy admin docs)`);
    console.log(`orders collection: ${hasOrders ? 'PRESENT' : 'MISSING'} (${orderCount} orders, ${adminOrderCount} linked to Admin)`);
    if (hasLegacyCustomers) {
      console.log(`legacy customers collection: PRESENT (${legacyCustomerDocs} leftover doc(s), left untouched)`);
    } else {
      console.log('legacy customers collection: NOT PRESENT');
    }
    console.log('');
    console.log(`Admins collection: ${hasAdmins ? 'PRESENT' : 'MISSING'}`);
    console.log(`Admin accounts: ${adminCount}`);
    console.log(`Single-admin index: ${singletonIndexActive ? 'ACTIVE' : 'MISSING'}`);
    console.log(`Multiple admin accounts: ${singletonIndexActive ? 'NOT ALLOWED' : 'CHECK REQUIRED'}`);

    if (!hasAdmins || adminCount !== 1 || !singletonIndexActive || !hasOrders) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(`[MongoDB Verification Error] ${err.message}`);
    process.exitCode = 1;
  } finally {
    if (connected) {
      await mongoose.disconnect();
    }
  }
}

verify();
