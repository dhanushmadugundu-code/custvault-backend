// Member 5: Protected order CRUD, auto Order ID generation, safe search, summary counts, and RBAC.
// Forces Pending defaults for customers, IDOR ownership checks, and admin-only deletes.
const Customer = require('../models/Customer');
const { ACCOUNT_STATUSES } = Customer;

const CUSTOMER_UPDATE_FIELDS = ['fullName', 'email', 'phone', 'company', 'notes'];
const ADMIN_UPDATE_FIELDS = ['fullName', 'email', 'phone', 'company', 'accountStatus', 'notes'];

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

const createCustomer = async (req, res, next) => {
  try {
    const {
      customerCode,
      fullName,
      email,
      phone,
      company,
      accountStatus,
      notes,
    } = req.body || {};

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

    let customer;
    if (manualCode) {
      customer = await Customer.create({
        customerCode: manualCode,
        fullName,
        email,
        phone,
        company: normalizedCompany,
        accountStatus: resolvedStatus,
        notes,
        createdBy: req.user._id,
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
            notes,
            createdBy: req.user._id,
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

    await customer.populate('createdBy', 'fullName email role');

    return res.status(201).json({
      success: true,
      data: customer,
    });
  } catch (error) {
    next(error);
  }
};

const getAllCustomers = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const scopeFilter = req.user.role === 'admin' ? {} : { createdBy: req.user._id };
    const filter = { ...scopeFilter };

    if (
      typeof req.query.status === 'string' &&
      ACCOUNT_STATUSES.includes(req.query.status)
    ) {
      filter.accountStatus = req.query.status;
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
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

    const [
      customers,
      filteredTotal,
      total,
      active,
      pending,
      suspended,
    ] = await Promise.all([
      Customer.find(filter)
        .populate('createdBy', 'fullName email role')
        .sort({ createdAt: -1 })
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
      data: customers,
    });
  } catch (error) {
    next(error);
  }
};

const getCustomerById = async (req, res, next) => {
  try {
    const customer = await Customer.findById(req.params.id).populate(
      'createdBy',
      'fullName email role'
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

    if (req.user.role !== 'admin' && ownerId !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this order.',
      });
    }

    return res.status(200).json({
      success: true,
      data: customer,
    });
  } catch (error) {
    next(error);
  }
};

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
      customer.createdBy.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to modify this order.',
      });
    }

    const allowedFields =
      req.user.role === 'admin' ? ADMIN_UPDATE_FIELDS : CUSTOMER_UPDATE_FIELDS;
    const body = req.body || {};

    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(body, field) && body[field] !== undefined) {
        if (field === 'company') {
          customer.company =
            typeof body.company === 'string' && body.company.trim()
              ? body.company.trim()
              : 'Individual';
        } else {
          customer[field] = body[field];
        }
      }
    }

    const updatedCustomer = await customer.save();
    await updatedCustomer.populate('createdBy', 'fullName email role');

    return res.status(200).json({
      success: true,
      data: updatedCustomer,
    });
  } catch (error) {
    next(error);
  }
};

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
