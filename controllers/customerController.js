/**
 * CustVault — Order Request Portal
 * File: controllers/customerController.js
 * Owner: Member 5 — Order CRUD, Search, Pagination & RBAC
 * Responsibility: Implements auto ORD-XXX IDs, safe regex search, date/sort filters, KPI counts, IDOR guards, allowlisted updates, and admin deletes.
 */
const Customer = require('../models/Customer');
const { ACCOUNT_STATUSES } = Customer;

const CUSTOMER_UPDATE_FIELDS = ['fullName', 'email', 'phone', 'company', 'notes'];
const ADMIN_UPDATE_FIELDS = ['fullName', 'email', 'phone', 'company', 'accountStatus', 'notes'];
const ALLOWED_DATE_RANGES = new Set(['today', '7d', '30d']);
const STRING_FIELD_LABELS = {
  customerCode: 'Order ID',
  fullName: 'Customer full name',
  email: 'Email address',
  phone: 'Phone number',
  company: 'Company / business name',
  accountStatus: 'Order status',
  notes: 'Order details',
};

// Escape user input before building case-insensitive regex search queries
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Reject non-string payloads (prevents NoSQL operator injection)
function validateOptionalStrings(body, fields) {
  for (const field of fields) {
    if (
      Object.prototype.hasOwnProperty.call(body, field) &&
      body[field] !== undefined &&
      body[field] !== null &&
      typeof body[field] !== 'string'
    ) {
      return `${STRING_FIELD_LABELS[field] || field} must be a text value.`;
    }
  }
  return null;
}

// Generate next sequential ORD-XXX identifier starting from ORD-101
async function generateNextOrderCode() {
  const existing = await Customer.find(
    { customerCode: /^ORD-\d+$/ },
    { customerCode: 1, _id: 0 }
  ).lean();

  let maxNum = 100;
  for (const doc of existing) {
    const num = parseInt(doc.customerCode.slice(4), 10);
    if (Number.isFinite(num) && num > maxNum) {
      maxNum = num;
    }
  }
  return `ORD-${maxNum + 1}`;
}

// Map allowed sort query parameters to safe Mongoose sort objects
function buildSortSpec(sortParam) {
  switch (sortParam) {
    case 'oldest':
      return { createdAt: 1 };
    case 'code_asc':
      return { customerCode: 1 };
    case 'code_desc':
      return { customerCode: -1 };
    case 'name_asc':
      return { fullName: 1 };
    case 'name_desc':
      return { fullName: -1 };
    case 'updated':
      return { updatedAt: -1 };
    default:
      return { createdAt: -1 };
  }
}

// Normalize polymorphic createdBy population with derived role label
function serializeOrder(doc) {
  const obj = doc && typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  if (obj.createdBy && typeof obj.createdBy === 'object' && obj.createdBy._id) {
    obj.createdBy = {
      _id: obj.createdBy._id,
      fullName: obj.createdBy.fullName,
      email: obj.createdBy.email,
      role: obj.createdByModel === 'Admin' ? 'admin' : 'customer',
    };
  }
  return obj;
}

// POST /api/customers — create an order with auto/manual Order ID and role-enforced initial status
const createCustomer = async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const typeError = validateOptionalStrings(body, [
      'customerCode',
      'fullName',
      'email',
      'phone',
      'company',
      'accountStatus',
      'notes',
    ]);
    if (typeError) {
      return res.status(400).json({ success: false, message: typeError });
    }

    const {
      customerCode,
      fullName,
      email,
      phone,
      company,
      accountStatus,
      notes,
    } = body;

    const normalizedCompany =
      typeof company === 'string' && company.trim() ? company.trim() : 'Individual';

    const resolvedStatus =
      req.user.role === 'admin' && ACCOUNT_STATUSES.includes(accountStatus)
        ? accountStatus
        : 'Pending';

    const manualCode =
      typeof customerCode === 'string' && customerCode.trim()
        ? customerCode.trim().toUpperCase()
        : null;

    const ownerModel = req.user.role === 'admin' ? 'Admin' : 'User';

    let customer;
    if (manualCode) {
      customer = await Customer.create({
        customerCode: manualCode,
        fullName,
        email,
        phone,
        company: normalizedCompany,
        accountStatus: resolvedStatus,
        notes: typeof notes === 'string' ? notes : '',
        createdBy: req.user._id,
        createdByModel: ownerModel,
      });
    } else {
      let lastErr;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const generatedCode = await generateNextOrderCode();
          customer = await Customer.create({
            customerCode: generatedCode,
            fullName,
            email,
            phone,
            company: normalizedCompany,
            accountStatus: resolvedStatus,
            notes: typeof notes === 'string' ? notes : '',
            createdBy: req.user._id,
            createdByModel: ownerModel,
          });
          break;
        } catch (err) {
          const keyObj = err.keyPattern || err.keyValue || {};
          if (err.code === 11000 && Object.prototype.hasOwnProperty.call(keyObj, 'customerCode')) {
            lastErr = err;
            continue;
          }
          throw err;
        }
      }
      if (!customer) {
        throw lastErr || new Error('Could not generate a unique Order ID. Please try again.');
      }
    }

    await customer.populate('createdBy', 'fullName email');

    return res.status(201).json({
      success: true,
      data: serializeOrder(customer),
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/customers — role-scoped paginated list with search, status/date filters, sorting, and KPI counts
const getAllCustomers = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const scopeFilter =
      req.user.role === 'admin'
        ? {}
        : { createdBy: req.user._id, createdByModel: { $ne: 'Admin' } };
    const filter = { ...scopeFilter };

    if (req.query.status !== undefined && req.query.status !== '') {
      if (
        typeof req.query.status !== 'string' ||
        !ACCOUNT_STATUSES.includes(req.query.status)
      ) {
        return res.status(400).json({
          success: false,
          message: `Invalid status filter. Allowed values: ${ACCOUNT_STATUSES.join(', ')}.`,
        });
      }
      filter.accountStatus = req.query.status;
    }

    if (req.query.dateRange !== undefined && req.query.dateRange !== '') {
      if (
        typeof req.query.dateRange !== 'string' ||
        !ALLOWED_DATE_RANGES.has(req.query.dateRange)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date filter. Allowed values: today, 7d, 30d.',
        });
      }
      const now = new Date();
      let since;
      if (req.query.dateRange === 'today') {
        since = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      } else if (req.query.dateRange === '7d') {
        since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      } else {
        since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      }
      filter.createdAt = { $gte: since };
    }

    if (req.query.search !== undefined && req.query.search !== '') {
      if (typeof req.query.search !== 'string') {
        return res.status(400).json({
          success: false,
          message: 'Search query must be a text value.',
        });
      }
      if (req.query.search.trim()) {
        const safeTerm = escapeRegex(req.query.search.trim().slice(0, 80));
        const searchRegex = new RegExp(safeTerm, 'i');
        filter.$or = [
          { customerCode: searchRegex },
          { fullName: searchRegex },
          { email: searchRegex },
          { phone: searchRegex },
          { company: searchRegex },
          { notes: searchRegex },
        ];
      }
    }

    const sortSpec = buildSortSpec(typeof req.query.sort === 'string' ? req.query.sort : 'newest');

    const [
      customers,
      filteredTotal,
      total,
      active,
      pending,
      suspended,
    ] = await Promise.all([
      Customer.find(filter)
        .populate('createdBy', 'fullName email')
        .sort(sortSpec)
        .skip(skip)
        .limit(limit),
      Customer.countDocuments(filter),
      Customer.countDocuments(scopeFilter),
      Customer.countDocuments({ ...scopeFilter, accountStatus: 'Active' }),
      Customer.countDocuments({ ...scopeFilter, accountStatus: 'Pending' }),
      Customer.countDocuments({ ...scopeFilter, accountStatus: 'Suspended' }),
    ]);

    return res.status(200).json({
      success: true,
      count: customers.length,
      totalRecords: filteredTotal,
      currentPage: page,
      totalPages: Math.max(1, Math.ceil(filteredTotal / limit)),
      summary: { total, active, pending, suspended },
      data: customers.map(serializeOrder),
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/customers/:id — read a single order with ownership check for customers
const getCustomerById = async (req, res, next) => {
  try {
    const customer = await Customer.findById(req.params.id).populate(
      'createdBy',
      'fullName email'
    );

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: 'Order request not found.',
      });
    }

    const ownerId =
      customer.createdBy && customer.createdBy._id
        ? customer.createdBy._id.toString()
        : null;

    if (
      req.user.role !== 'admin' &&
      (customer.createdByModel === 'Admin' || ownerId !== req.user._id.toString())
    ) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this order.',
      });
    }

    return res.status(200).json({
      success: true,
      data: serializeOrder(customer),
    });
  } catch (error) {
    next(error);
  }
};

// PUT /api/customers/:id — update allowlisted fields (accountStatus writable by admin only)
const updateCustomer = async (req, res, next) => {
  try {
    const customer = await Customer.findById(req.params.id);

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: 'Order request not found.',
      });
    }

    if (
      req.user.role !== 'admin' &&
      (customer.createdByModel === 'Admin' ||
        customer.createdBy.toString() !== req.user._id.toString())
    ) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this order.',
      });
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const allowedFields =
      req.user.role === 'admin' ? ADMIN_UPDATE_FIELDS : CUSTOMER_UPDATE_FIELDS;

    const typeError = validateOptionalStrings(body, allowedFields);
    if (typeError) {
      return res.status(400).json({ success: false, message: typeError });
    }

    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(body, field) && body[field] !== undefined) {
        if (field === 'company') {
          customer.company =
            typeof body.company === 'string' && body.company.trim()
              ? body.company.trim()
              : 'Individual';
        } else if (field === 'notes') {
          customer.notes = typeof body.notes === 'string' ? body.notes : '';
        } else {
          customer[field] = body[field];
        }
      }
    }

    const updatedCustomer = await customer.save();
    await updatedCustomer.populate('createdBy', 'fullName email');

    return res.status(200).json({
      success: true,
      data: serializeOrder(updatedCustomer),
    });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/customers/:id — permanent deletion (guarded by authorizeRoles('admin') in routes)
const deleteCustomer = async (req, res, next) => {
  try {
    const customer = await Customer.findByIdAndDelete(req.params.id);

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: 'Order request not found.',
      });
    }

    return res.status(200).json({
      success: true,
      message: `Order '${customer.customerCode}' deleted permanently.`,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createCustomer,
  getAllCustomers,
  getCustomerById,
  updateCustomer,
  deleteCustomer,
};
