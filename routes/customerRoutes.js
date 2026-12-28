/**
 * CustVault — Order Request Portal
 * File: routes/customerRoutes.js
 * Owner: Member 4 — Authorization Middleware & Error Handling
 * Responsibility: Mounts protected /api/customers order routes with verifyToken globally and admin-only RBAC on DELETE.
 */
const express = require('express');
const { verifyToken, authorizeRoles } = require('../middleware/authMiddleware');
const {
  createCustomer,
  getAllCustomers,
  getCustomerById,
  updateCustomer,
  deleteCustomer,
} = require('../controllers/customerController');

const router = express.Router();

// Require a valid JWT on every order endpoint
router.use(verifyToken);

router.post('/', createCustomer);
router.get('/', getAllCustomers);
router.get('/:id', getCustomerById);
router.put('/:id', updateCustomer);
// Permanent deletion restricted strictly to the verified singleton admin
router.delete('/:id', authorizeRoles('admin'), deleteCustomer);

module.exports = router;
