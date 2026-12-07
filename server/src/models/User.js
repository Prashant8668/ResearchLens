const mongoose = require('mongoose');
const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true, trim: true },
  firebaseUid: { type: String, unique: true, sparse: true, index: true },
  authProvider: { type: String, enum: ['local', 'firebase'], default: 'firebase' }
}, { timestamps: true });
module.exports = mongoose.model('User', userSchema);
