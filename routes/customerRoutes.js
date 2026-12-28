// Member 4: Protected order request routes enforcing JWT auth globally and RBAC on DELETE.
// Mounts POST /, GET /, GET /:id, PUT /:id, and admin-only DELETE /:id under /api/customers.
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

router.use(verifyToken);

router.post('/', createCustomer);
router.get('/', getAllCustomers);
router.get('/:id', getCustomerById);
router.put('/:id', updateCustomer);
router.delete('/:id', authorizeRoles('admin'), deleteCustomer);

module.exports = router;
