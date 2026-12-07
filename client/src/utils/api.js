import { auth } from '../config/firebase';

export const API_BASE_URL = (import.meta.env.VITE_API_URL && import.meta.env.VITE_API_URL.trim() !== '')
  ? import.meta.env.VITE_API_URL.replace(/\/$/, '')
  : 'http://localhost:5000';

export const getAuthToken = async (forceRefresh = false) => {
  if (auth?.currentUser) {
    return auth.currentUser.getIdToken(forceRefresh);
  }
  return null;
};

export const getAuthHeaders = async (extraHeaders = {}, forceRefresh = false) => {
  const token = await getAuthToken(forceRefresh);
  return {
    ...(token && { Authorization: 'Bearer ' + token }),
    ...extraHeaders,
  };
};

export const fetchApi = async (endpoint, options = {}) => {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const authHeaders = await getAuthHeaders(
    isFormData ? {} : { 'Content-Type': 'application/json' }
  );
  const headers = {
    ...authHeaders,
    ...options.headers,
  };

  const url = endpoint.startsWith('http')
    ? endpoint
    : `${API_BASE_URL}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

  const executeFetch = async (reqHeaders) => {
    try {
      return await fetch(url, {
        ...options,
        headers: reqHeaders,
      });
    } catch (err) {
      if (err.name === 'TypeError' && err.message.toLowerCase().includes('fetch')) {
        throw new Error('Unable to reach server. Please ensure the backend server is running.');
      }
      throw err;
    }
  };

  let response = await executeFetch(headers);

  // If 401 with an active Firebase user, refresh the Firebase ID token once and retry
  if (response.status === 401 && auth?.currentUser && !endpoint.includes('/auth/')) {
    try {
      const refreshedHeaders = await getAuthHeaders(
        isFormData ? {} : { 'Content-Type': 'application/json' },
        true
      );
      response = await executeFetch({ ...refreshedHeaders, ...options.headers });
    } catch (_) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.dispatchEvent(new Event('auth:expired'));
    }
  }

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch (_) {
      data = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !auth?.currentUser) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.dispatchEvent(new Event('auth:expired'));
    }
    const errorMsg =
      (data && (data.error || (Array.isArray(data.errors) ? data.errors.map(e => e.msg).join(', ') : null))) ||
      `Request failed with status ${response.status}`;
    throw new Error(errorMsg);
  }

  return data;
};
