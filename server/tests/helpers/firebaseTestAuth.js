const firebaseAdmin = require('../../src/config/firebaseAdmin');

/**
 * Installs a Jest spy on firebaseAdmin.verifyFirebaseIdToken keyed by token string.
 * Returns { setUserToken, mockClaims } without needing legacy bcrypt or jsonwebtoken.
 */
function setupFirebaseTokenMock(initialUsers = {}) {
  const tokenMap = new Map(Object.entries(initialUsers));

  const spy = jest
    .spyOn(firebaseAdmin, 'verifyFirebaseIdToken')
    .mockImplementation(async (token) => {
      if (!tokenMap.has(token)) {
        const err = new Error('Invalid Firebase ID token');
        err.code = 'auth/argument-error';
        throw err;
      }
      return tokenMap.get(token);
    });

  return {
    spy,
    registerToken(token, claims) {
      tokenMap.set(token, {
        email_verified: true,
        firebase: { sign_in_provider: 'password' },
        ...claims,
      });
      return token;
    },
  };
}

/**
 * Builds an unsigned HS256-formatted JWT string for negative-testing without jsonwebtoken.
 */
function buildFakeHs256Jwt(payload = { id: 'spoofed-id' }) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fake_hs256_signature`;
}

module.exports = {
  setupFirebaseTokenMock,
  buildFakeHs256Jwt,
};
