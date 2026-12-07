const FIREBASE_ERROR_MESSAGES = {
  'auth/invalid-credential': 'Invalid email or password. Please check your credentials and try again.',
  'auth/wrong-password': 'Incorrect password. Please try again or reset your password.',
  'auth/user-not-found': 'No account found with this email address.',
  'auth/email-already-in-use': 'An account with this email already exists. Please log in instead.',
  'auth/weak-password': 'Password is too weak. Please use at least 6 characters.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/missing-email': 'Please enter your email address.',
  'auth/missing-password': 'Please enter your password.',
  'auth/user-disabled': 'This account has been disabled. Please contact support.',
  'auth/too-many-requests': 'Too many unsuccessful attempts. Please wait a moment and try again.',
  'auth/network-request-failed': 'Network error. Please check your internet connection and try again.',
  'auth/popup-closed-by-user': 'Google sign-in was cancelled before completing.',
  'auth/cancelled-popup-request': 'Sign-in popup was superseded by a newer request.',
  'auth/popup-blocked': 'Sign-in popup was blocked by your browser. Please allow popups and try again.',
  'auth/account-exists-with-different-credential': 'An account already exists with the same email using a different sign-in method.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase Authentication settings.',
  'auth/unauthorized-domain': 'This domain is not authorized for sign-in. Add it to Firebase Console Authorized Domains.',
  'auth/requires-recent-login': 'Please log in again to complete this action.',
  'auth/invalid-api-key': 'Firebase configuration is invalid. Check your Vite environment variables.',
};

/**
 * Maps Firebase Auth errors to safe, user-friendly messages.
 * Never exposes internal error codes, keys, or stack traces.
 */
export function getFirebaseErrorMessage(error, fallback = 'Authentication failed. Please try again.') {
  if (!error) return fallback;

  const code = typeof error === 'object' ? error.code : null;
  if (code && FIREBASE_ERROR_MESSAGES[code]) {
    return FIREBASE_ERROR_MESSAGES[code];
  }

  // Fallback for Firebase REST/SDK messages containing `(auth/...)`
  const msg = typeof error === 'string' ? error : error.message || '';
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i);
  if (match && FIREBASE_ERROR_MESSAGES[match[1]]) {
    return FIREBASE_ERROR_MESSAGES[match[1]];
  }

  if (msg && !msg.toLowerCase().includes('firebase:') && !msg.toLowerCase().includes('api-key')) {
    return msg;
  }

  return fallback;
}
