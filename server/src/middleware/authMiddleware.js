const User = require('../models/User');
const firebaseAdmin = require('../config/firebaseAdmin');

const EXPIRED_TOKEN_CODES = new Set([
  'auth/id-token-expired',
  'auth/session-cookie-expired',
]);

const REVOKED_TOKEN_CODES = new Set([
  'auth/id-token-revoked',
  'auth/session-cookie-revoked',
  'auth/user-disabled',
]);

/**
 * Resolve or provision the local MongoDB User record for a verified Firebase UID
 * so existing ObjectId foreign keys (Project.userId, PlagiarismScan.userId) remain intact.
 */
async function resolveUserFromFirebaseClaims(decoded) {
  const uid = decoded.uid;
  const normalizedEmail = decoded.email ? String(decoded.email).trim().toLowerCase() : null;
  const emailVerified = Boolean(decoded.email_verified);
  const displayName =
    (decoded.name && String(decoded.name).trim()) ||
    (normalizedEmail ? normalizedEmail.split('@')[0] : 'ResearchLens User');

  let user = await User.findOne({ firebaseUid: uid });
  if (user) {
    return { user, conflict: false };
  }

  // Only link an existing email-based account when Firebase marks the email as verified
  if (normalizedEmail && emailVerified) {
    const existingByEmail = await User.findOne({ email: normalizedEmail });
    if (existingByEmail) {
      if (existingByEmail.firebaseUid && existingByEmail.firebaseUid !== uid) {
        return { user: null, conflict: true };
      }
      existingByEmail.firebaseUid = uid;
      if (!existingByEmail.name) {
        existingByEmail.name = displayName;
      }
      await existingByEmail.save();
      return { user: existingByEmail, conflict: false };
    }
  }

  try {
    user = await User.create({
      firebaseUid: uid,
      email: normalizedEmail || `${uid}@firebase.local`,
      name: displayName,
      authProvider: 'firebase',
    });
    return { user, conflict: false };
  } catch (err) {
    if (err.code === 11000) {
      const racedUser = await User.findOne({ firebaseUid: uid });
      if (racedUser) {
        return { user: racedUser, conflict: false };
      }
      if (normalizedEmail) {
        const existingByEmail = await User.findOne({ email: normalizedEmail });
        if (existingByEmail && emailVerified && (!existingByEmail.firebaseUid || existingByEmail.firebaseUid === uid)) {
          existingByEmail.firebaseUid = uid;
          await existingByEmail.save();
          return { user: existingByEmail, conflict: false };
        }
        if (existingByEmail) {
          return { user: null, unverifiedLinkConflict: !emailVerified, conflict: emailVerified };
        }
      }
    }
    throw err;
  }
}

exports.requireAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  let decoded;
  try {
    decoded = await firebaseAdmin.verifyFirebaseIdToken(token);
  } catch (err) {
    if (err?.code === 'FIREBASE_ADMIN_NOT_CONFIGURED' || err?.code === 'FIREBASE_ADMIN_MISCONFIGURED') {
      return res.status(500).json({ error: 'Authentication service is not configured' });
    }
    if (EXPIRED_TOKEN_CODES.has(err?.code)) {
      return res.status(401).json({ error: 'Firebase ID token has expired', code: 'TOKEN_EXPIRED' });
    }
    if (REVOKED_TOKEN_CODES.has(err?.code)) {
      return res.status(401).json({ error: 'Token has been revoked or user is disabled', code: 'TOKEN_REVOKED' });
    }
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  if (!decoded || !decoded.uid) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  try {
    const { user, conflict, unverifiedLinkConflict } = await resolveUserFromFirebaseClaims(decoded);
    if (unverifiedLinkConflict) {
      return res.status(403).json({ error: 'Verify your email address before accessing this existing account' });
    }
    if (conflict || !user) {
      return res.status(403).json({ error: 'Account identity conflict' });
    }

    req.user = {
      id: user._id.toString(),
      _id: user._id.toString(),
      uid: decoded.uid,
      firebaseUid: decoded.uid,
      email: user.email,
      name: user.name,
      emailVerified: Boolean(decoded.email_verified),
      authProvider: decoded.firebase?.sign_in_provider || 'firebase',
      authType: 'firebase',
    };
    return next();
  } catch (err) {
    console.error('[AuthMiddleware] Failed to resolve verified Firebase user:', err.message);
    return res.status(500).json({ error: 'Authentication processing failed' });
  }
};
