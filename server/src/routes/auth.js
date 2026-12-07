const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { requireAuth } = require('../middleware/authMiddleware');

// Firebase-authenticated user identity endpoint
router.get('/me', requireAuth, authController.me);

module.exports = router;
