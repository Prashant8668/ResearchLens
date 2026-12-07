let cachedModules = null;

function getFirebaseModules() {
  if (!cachedModules) {
    const appModule = require('firebase-admin/app');
    const authModule = require('firebase-admin/auth');
    cachedModules = { ...appModule, ...authModule };
  }
  return cachedModules;
}

const APP_NAME = 'researchlens-firebase-admin';

/**
 * Parse service account credentials from backend environment variables if provided.
 */
function parseServiceAccountFromEnv() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    try {
      const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      if (parsed && parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          projectId: parsed.project_id,
          clientEmail: parsed.client_email,
          privateKey: String(parsed.private_key).replace(/\\n/g, '\n'),
        };
      }
    } catch (_) {
      const err = new Error('Invalid FIREBASE_SERVICE_ACCOUNT_JSON configuration');
      err.code = 'FIREBASE_ADMIN_MISCONFIGURED';
      throw err;
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (clientEmail && privateKey) {
    return {
      projectId,
      clientEmail,
      privateKey: String(privateKey).replace(/\\n/g, '\n'),
    };
  }

  return null;
}

function getConfiguration() {
  const projectId = (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '').trim();
  const serviceAccount = parseServiceAccountFromEnv();
  const hasAppDefaultCreds = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
  const resolvedProjectId = (serviceAccount?.projectId || projectId || '').trim();

  return {
    projectId: resolvedProjectId,
    serviceAccount,
    hasAppDefaultCreds,
    configured: Boolean(serviceAccount || hasAppDefaultCreds || resolvedProjectId),
  };
}

function isFirebaseAdminConfigured() {
  return getConfiguration().configured;
}

/**
 * Lazily initialize and return the singleton Firebase Admin app.
 */
function getFirebaseApp() {
  const { initializeApp, getApps, cert, applicationDefault } = getFirebaseModules();
  const existing = getApps().find((app) => app.name === APP_NAME);
  if (existing) {
    return existing;
  }

  const { projectId, serviceAccount, hasAppDefaultCreds, configured } = getConfiguration();
  if (!configured) {
    const err = new Error('Firebase Admin SDK is not configured on the server');
    err.code = 'FIREBASE_ADMIN_NOT_CONFIGURED';
    throw err;
  }

  if (serviceAccount) {
    return initializeApp(
      {
        credential: cert(serviceAccount),
        ...(projectId ? { projectId } : {}),
      },
      APP_NAME
    );
  }

  if (hasAppDefaultCreds) {
    return initializeApp(
      {
        credential: applicationDefault(),
        ...(projectId ? { projectId } : {}),
      },
      APP_NAME
    );
  }

  // Initializes with projectId so verifyIdToken() validates RS256 signatures against Google public certs and aud/iss claims
  return initializeApp({ projectId }, APP_NAME);
}

function getFirebaseAuth() {
  const { getAuth } = getFirebaseModules();
  return getAuth(getFirebaseApp());
}

/**
 * Verify a Firebase ID token and return its decoded claims.
 */
async function verifyFirebaseIdToken(idToken, checkRevoked = false) {
  if (!idToken || typeof idToken !== 'string') {
    const err = new Error('Firebase ID token must be a non-empty string');
    err.code = 'auth/argument-error';
    throw err;
  }

  return getFirebaseAuth().verifyIdToken(idToken, checkRevoked);
}

module.exports = {
  getFirebaseApp,
  getFirebaseAuth,
  verifyFirebaseIdToken,
  isFirebaseAdminConfigured,
};
