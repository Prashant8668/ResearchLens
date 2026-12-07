import React, { createContext, useState, useEffect, useCallback } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
  onAuthStateChanged,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured } from '../config/firebase';
import { getFirebaseErrorMessage } from '../utils/firebaseErrors';

export const AuthContext = createContext(null);

export function mapFirebaseUser(fbUser) {
  if (!fbUser) return null;
  return {
    uid: fbUser.uid,
    id: fbUser.uid,
    name: fbUser.displayName || (fbUser.email ? fbUser.email.split('@')[0] : 'Researcher'),
    email: fbUser.email || '',
    photoURL: fbUser.photoURL || null,
    emailVerified: Boolean(fbUser.emailVerified),
    providerId: fbUser.providerData?.[0]?.providerId || 'password',
  };
}

function assertFirebaseReady(clientAuth = auth) {
  if (!clientAuth) {
    throw new Error(
      'Firebase Authentication is not configured. Please set VITE_FIREBASE_* variables in client/.env.'
    );
  }
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(isFirebaseConfigured && auth));

  useEffect(() => {
    // Scrub any leftover pre-Firebase localStorage credentials
    localStorage.removeItem('user');
    localStorage.removeItem('token');

    if (!isFirebaseConfigured || !auth) {
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setUser(mapFirebaseUser(fbUser));
      setLoading(false);
    });

    const handleAuthExpired = () => {
      if (auth) {
        signOut(auth).catch(() => {});
      }
      localStorage.removeItem('user');
      localStorage.removeItem('token');
      setFirebaseUser(null);
      setUser(null);
    };

    window.addEventListener('auth:expired', handleAuthExpired);
    return () => {
      unsubscribe();
      window.removeEventListener('auth:expired', handleAuthExpired);
    };
  }, []);

  const register = useCallback(async (name, email, password) => {
    assertFirebaseReady();
    try {
      const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const trimmedName = (name || '').trim();
      if (trimmedName) {
        await updateProfile(credential.user, { displayName: trimmedName });
      }
      const mapped = mapFirebaseUser({
        ...credential.user,
        displayName: trimmedName || credential.user.displayName,
        email: credential.user.email,
        uid: credential.user.uid,
        emailVerified: credential.user.emailVerified,
        photoURL: credential.user.photoURL,
        providerData: credential.user.providerData,
      });
      setFirebaseUser(credential.user);
      setUser(mapped);
      return mapped;
    } catch (err) {
      throw new Error(getFirebaseErrorMessage(err, 'Failed to create account. Please try again.'));
    }
  }, []);

  const login = useCallback(async (email, password) => {
    assertFirebaseReady();
    try {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      const mapped = mapFirebaseUser(credential.user);
      setFirebaseUser(credential.user);
      setUser(mapped);
      return mapped;
    } catch (err) {
      throw new Error(getFirebaseErrorMessage(err, 'Invalid email or password. Please try again.'));
    }
  }, []);

  const loginWithGoogle = useCallback(async () => {
    assertFirebaseReady();
    if (!googleProvider) {
      throw new Error('Google Sign-In is not configured.');
    }
    try {
      const credential = await signInWithPopup(auth, googleProvider);
      const mapped = mapFirebaseUser(credential.user);
      setFirebaseUser(credential.user);
      setUser(mapped);
      return mapped;
    } catch (err) {
      throw new Error(getFirebaseErrorMessage(err, 'Google sign-in failed. Please try again.'));
    }
  }, []);

  const resetPassword = useCallback(async (email) => {
    assertFirebaseReady();
    const trimmedEmail = (email || '').trim();
    if (!trimmedEmail) {
      throw new Error('Please enter your email address.');
    }
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
    } catch (err) {
      throw new Error(getFirebaseErrorMessage(err, 'Could not send password reset email. Please try again.'));
    }
  }, []);

  const logout = useCallback(async () => {
    if (auth) {
      await signOut(auth);
    }
    localStorage.removeItem('user');
    localStorage.removeItem('token');
    setFirebaseUser(null);
    setUser(null);
  }, []);

  const getIdToken = useCallback(async (forceRefresh = false) => {
    if (auth?.currentUser) {
      return auth.currentUser.getIdToken(forceRefresh);
    }
    return null;
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        loading,
        isFirebaseConfigured,
        register,
        login,
        loginWithGoogle,
        resetPassword,
        logout,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
