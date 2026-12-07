/**
 * Authenticated Firebase user profile controller.
 * Legacy password registration, password comparison, and JWT minting have been removed.
 */
exports.me = async (req, res) => {
  res.status(200).json({ user: req.user });
};
