// Member 1: CLI script for MongoDB status, index repair, and single-admin seeding/reset.
// Supports --status, --reset-default (with optional --yes), and safe interactive defaults.
const dotenv = require('dotenv');
dotenv.config();

const readline = require('readline');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Customer = require('../models/Customer');

const emailRegex = /^\S+@\S+\.\S+$/;
const BCRYPT_ROUNDS = 12;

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

async function getCustomerEmailUniqueIndexes() {
  try {
    const indexes = await Customer.collection.indexes();
    const stale = indexes.filter((idx) => {
      const keys = Object.keys(idx.key || {});
      return idx.unique && keys.length === 1 && idx.key.email === 1;
    });
    return { exists: true, indexes, stale };
  } catch (err) {
    if (err.code === 26 || err.code === 27) {
      return { exists: false, indexes: [], stale: [] };
    }
    throw err;
  }
}

async function getUserIndexesInfo() {
  try {
    const indexes = await User.collection.indexes();
    const hasSingleAdminIndex = indexes.some(
      (idx) =>
        idx.unique &&
        idx.key &&
        idx.key.role === 1 &&
        idx.partialFilterExpression &&
        idx.partialFilterExpression.role === 'admin'
    );
    return { exists: true, indexes, hasSingleAdminIndex };
  } catch (err) {
    if (err.code === 26 || err.code === 27) {
      return { exists: false, indexes: [], hasSingleAdminIndex: false };
    }
    throw err;
  }
}

async function dropStaleCustomerEmailIndexes() {
  const { exists, stale } = await getCustomerEmailUniqueIndexes();
  if (!exists) {
    console.log('  - Customers collection not initialized yet (no stale indexes to drop).');
    return;
  }
  if (!stale.length) {
    console.log('  - No stale unique email index found on customers.');
    return;
  }
  for (const idx of stale) {
    await Customer.collection.dropIndex(idx.name);
    console.log(`  - Dropped stale unique index '${idx.name}' on customers.email.`);
  }
}

async function printStatus() {
  const [totalUsers, customerUsers, legacyStaffUsers, admins, totalOrders] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ role: 'customer' }),
    User.countDocuments({ role: 'staff' }),
    User.find({ role: 'admin' }).select('_id fullName email createdAt'),
    Customer.countDocuments(),
  ]);

  const custIdx = await getCustomerEmailUniqueIndexes();
  const userIdx = await getUserIndexesInfo();

  console.log('\n[CustVault Database Status]');
  console.log(`  Users total:         ${totalUsers}`);
  console.log(`  Customers:           ${customerUsers}`);
  console.log(`  Admins:              ${admins.length}`);
  console.log(`  Legacy 'staff' docs: ${legacyStaffUsers}`);
  console.log(`  Orders (customers):  ${totalOrders}`);

  if (admins.length) {
    console.log('\n  Admin account(s):');
    for (const a of admins) {
      console.log(`    - ${a.email} (${a.fullName}, id: ${a._id})`);
    }
  } else {
    console.log('\n  Admin account(s):    none');
  }

  console.log('\n  Index status:');
  console.log(
    `    - users single-admin partial unique index: ${userIdx.hasSingleAdminIndex ? 'PRESENT' : 'MISSING'}`
  );
  console.log(
    `    - customers stale unique email index:      ${custIdx.stale.length ? `STALE (${custIdx.stale.map((i) => i.name).join(', ')})` : 'CLEAN'}`
  );
}

async function createAdminRecord({ fullName, email, password, isDefaultPassword }) {
  const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
  const passwordHash = await bcrypt.hash(password, salt);

  await User.create({
    fullName,
    email,
    passwordHash,
    role: 'admin',
  });

  const pwLabel = isDefaultPassword
    ? '(default: admin123)'
    : '(from custom env/prompt)';
  console.log(`\n[Created] Single Admin ready — Login ID: admin (or ${email}) | Password: ${pwLabel}`);
}

async function handleResetDefault(skipPrompt) {
  const targetName = (process.env.ADMIN_NAME || process.env.ADMIN_FULL_NAME || 'Store Admin').trim();
  const targetEmail = (process.env.ADMIN_EMAIL || 'admin@custvault.com').trim().toLowerCase();
  const usingDefaultPassword = !process.env.ADMIN_PASSWORD;
  const targetPassword = process.env.ADMIN_PASSWORD || 'admin123';

  if (!emailRegex.test(targetEmail)) {
    console.error(`[Error] Invalid target admin email: ${targetEmail}`);
    process.exitCode = 1;
    return;
  }

  if (targetPassword.length < 8) {
    console.error('[Error] ADMIN_PASSWORD must be at least 8 characters long.');
    process.exitCode = 1;
    return;
  }

  const existingNonAdmin = await User.findOne({
    email: targetEmail,
    role: { $ne: 'admin' },
  }).select('_id fullName role');

  if (existingNonAdmin) {
    console.error(
      `[Error] Email '${targetEmail}' already belongs to a non-admin account (role: '${existingNonAdmin.role}', id: ${existingNonAdmin._id}). Aborting without modifying any account.`
    );
    process.exitCode = 1;
    return;
  }

  const existingAdmins = await User.find({ role: 'admin' }).select('_id fullName email');
  console.log('\n[Reset Default Admin]');
  if (existingAdmins.length) {
    console.log(`  Existing admin account(s) to be removed (${existingAdmins.length}):`);
    for (const a of existingAdmins) {
      console.log(`    - ${a.email} (${a.fullName}, id: ${a._id})`);
    }
  } else {
    console.log('  No existing admin accounts found.');
  }
  console.log('  Customer accounts and order records will NOT be touched.');

  if (!skipPrompt) {
    if (!process.stdin.isTTY) {
      console.error(
        '\n[Aborted] Non-interactive shell detected. Re-run in an interactive terminal or pass --yes to confirm reset.'
      );
      process.exitCode = 1;
      return;
    }
    const confirmation = await ask('\nType RESET to replace existing admin account(s) with the single default admin: ');
    if (confirmation !== 'RESET') {
      console.log('[Cancelled] No changes made.');
      return;
    }
  }

  const deleteResult = await User.deleteMany({ role: 'admin' });
  console.log(`\n  - Deleted ${deleteResult.deletedCount} existing admin account(s).`);

  await dropStaleCustomerEmailIndexes();
  await User.createIndexes();
  console.log('  - Rebuilt users indexes (single-admin partial unique index active).');
  await Customer.createIndexes();
  console.log('  - Rebuilt customers indexes (non-unique email, unique customerCode).');

  if (usingDefaultPassword) {
    console.warn('  - [Demo Warning] Using default demo password for local evaluation only. Change before public deployment.');
  }

  await createAdminRecord({
    fullName: targetName,
    email: targetEmail,
    password: targetPassword,
    isDefaultPassword: usingDefaultPassword,
  });
}

async function handleDefaultSeed() {
  console.log('\n[1/2] Checking MongoDB indexes...');
  await dropStaleCustomerEmailIndexes();
  await Customer.createIndexes();
  console.log('  - Verified customers indexes (unique customerCode, non-unique email, createdBy+accountStatus).');

  const admins = await User.find({ role: 'admin' }).select('_id fullName email createdAt');
  if (admins.length > 1) {
    console.warn(`\n[Warning] Found ${admins.length} existing admin accounts (only 1 is permitted):`);
    for (const a of admins) {
      console.warn(`  - ${a.email} (${a.fullName}, id: ${a._id})`);
    }
    console.warn('\nTo replace them safely with the single default admin without touching customers/orders, run:');
    console.warn('  npm run seed:admin -- --reset-default');
    process.exitCode = 1;
    return;
  }

  await User.createIndexes();
  console.log('  - Verified users indexes (unique email, single-admin partial unique index).');

  console.log('\n[2/2] Checking single admin account...');
  if (admins.length === 1) {
    console.log(`  - Single admin account already exists: ${admins[0].email} (${admins[0].fullName}).`);
    console.log('\n[Done] Database indexes and single-admin constraint are healthy.');
    return;
  }

  let fullName = (process.env.ADMIN_NAME || process.env.ADMIN_FULL_NAME || '').trim();
  let email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  let password = process.env.ADMIN_PASSWORD || '';
  let isDefaultPassword = false;

  if ((!email || !password) && process.stdin.isTTY) {
    console.log('  - No admin found yet. Press Enter to accept local demo defaults (admin@custvault.com / admin123).');
    if (!fullName) {
      fullName = (await ask('  Admin Full Name (default: Store Admin): ')) || 'Store Admin';
    }
    if (!email) {
      email = ((await ask('  Admin Email (default: admin@custvault.com): ')) || 'admin@custvault.com').toLowerCase();
    }
    if (!password) {
      const pwInput = await askHidden('  Admin Password (min 8 chars, blank = admin123): ');
      if (!pwInput) {
        password = 'admin123';
        isDefaultPassword = true;
      } else {
        password = pwInput;
      }
    }
  } else if (!email && !password) {
    fullName = fullName || 'Store Admin';
    email = 'admin@custvault.com';
    password = 'admin123';
    isDefaultPassword = true;
  }

  if (!fullName) fullName = 'Store Admin';
  if (!emailRegex.test(email)) {
    console.error('  - Invalid admin email format.');
    process.exitCode = 1;
    return;
  }
  if (password.length < 8) {
    console.error('  - Admin password must be at least 8 characters long.');
    process.exitCode = 1;
    return;
  }

  const existingByEmail = await User.findOne({ email }).select('_id fullName role');
  if (existingByEmail) {
    console.error(
      `  - Account '${email}' already exists with role '${existingByEmail.role}'. Choose another email or run --reset-default with a different ADMIN_EMAIL.`
    );
    process.exitCode = 1;
    return;
  }

  if (isDefaultPassword) {
    console.warn('  - [Demo Warning] Using default demo password for local evaluation only. Change before public deployment.');
  }

  await createAdminRecord({ fullName, email, password, isDefaultPassword });
}

async function run() {
  const args = new Set(process.argv.slice(2));
  const statusOnly = args.has('--status');
  const resetDefault = args.has('--reset-default');
  const skipPrompt = args.has('--yes');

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
    } else if (resetDefault) {
      await handleResetDefault(skipPrompt);
    } else {
      await handleDefaultSeed();
    }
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
