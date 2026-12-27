const Customer = require('../models/Customer');

const ALLOWED_UPDATE_FIELDS = [
  'fullName',
  'email',
  'phone',
  'company',
  'accountStatus',
  'notes',
];

const ALLOWED_CREATE_FIELDS = [
  'customerCode',
  ...ALLOWED_UPDATE_FIELDS,
];

const ALLOWED_STATUSES = ['Active', 'Pending', 'Suspended'];

const createCustomer = async (req, res, next) => {
  try {
    const body = req.body || {};
    const customerData = { createdBy: req.user._id };

    for (const field of ALLOWED_CREATE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        customerData[field] = body[field];
      }
    }

    const customer = await Customer.create(customerData);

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
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const requestedLimit = parseInt(req.query.limit, 10) || 10;
    const limit = Math.min(Math.max(requestedLimit, 1), 50);
    const skip = (page - 1) * limit;

    const filter = {};
    if (req.user.role !== 'admin') {
      filter.createdBy = req.user._id;
    }

    if (req.query.status !== undefined && req.query.status !== '') {
      if (
        typeof req.query.status !== 'string' ||
        !ALLOWED_STATUSES.includes(req.query.status)
      ) {
        return res.status(400).json({
          success: false,
          message: `Invalid status filter. Allowed values: ${ALLOWED_STATUSES.join(', ')}.`,
        });
      }
      filter.accountStatus = req.query.status;
    }

    const [customers, total] = await Promise.all([
      Customer.find(filter)
        .populate('createdBy', 'fullName email role')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Customer.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      count: customers.length,
      total,
      page,
      totalPages: Math.ceil(total / limit),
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
        message: 'Customer not found.',
      });
    }

    const ownerId =
      customer.createdBy && customer.createdBy._id
        ? customer.createdBy._id.toString()
        : null;

    if (req.user.role !== 'admin' && ownerId !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to view this customer.',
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
        message: 'Customer not found.',
      });
    }

    if (
      req.user.role !== 'admin' &&
      customer.createdBy.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not have permission to update this customer.',
      });
    }

    const body = req.body || {};
    for (const field of ALLOWED_UPDATE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        customer[field] = body[field];
      }
    }

    await customer.save();

    return res.status(200).json({
      success: true,
      data: customer,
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
        message: 'Customer not found.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Customer deleted successfully.',
      data: customer,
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
