import { initializeApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

export function getEnvVar(key, fallback = '') {
  if (typeof window !== 'undefined' && window.__ENV__ && window.__ENV__[key]) {
    return String(window.__ENV__[key]).trim();
  }
  try {
    if (import.meta && import.meta.env && import.meta.env[key]) {
      return String(import.meta.env[key]).trim();
    }
  } catch {
    // ignore
  }
  return fallback;
}

export const ENV = {
  PYTHON_API_URL: getEnvVar('VITE_PYTHON_API_URL', ''),
  GEMINI_API_KEY: getEnvVar('VITE_GEMINI_API_KEY', ''),
  CLOUDINARY_CLOUD_NAME: getEnvVar('VITE_CLOUDINARY_CLOUD_NAME', ''),
  CLOUDINARY_UPLOAD_PRESET: getEnvVar('VITE_CLOUDINARY_UPLOAD_PRESET', ''),
  FIREBASE_API_KEY: getEnvVar('VITE_FIREBASE_API_KEY', ''),
  FIREBASE_AUTH_DOMAIN: getEnvVar('VITE_FIREBASE_AUTH_DOMAIN', ''),
  FIREBASE_PROJECT_ID: getEnvVar('VITE_FIREBASE_PROJECT_ID', ''),
  FIREBASE_STORAGE_BUCKET: getEnvVar('VITE_FIREBASE_STORAGE_BUCKET', ''),
  FIREBASE_MESSAGING_SENDER_ID: getEnvVar('VITE_FIREBASE_MESSAGING_SENDER_ID', ''),
  FIREBASE_APP_ID: getEnvVar('VITE_FIREBASE_APP_ID', ''),
};

export const INTEGRATION_FLAGS = {
  hasPythonApi: Boolean(ENV.PYTHON_API_URL),
  hasGeminiKey: Boolean(ENV.GEMINI_API_KEY),
  hasCloudinary: Boolean(ENV.CLOUDINARY_CLOUD_NAME && ENV.CLOUDINARY_UPLOAD_PRESET),
  hasFirebase: Boolean(ENV.FIREBASE_API_KEY && ENV.FIREBASE_PROJECT_ID),
};

let firebaseAuthInstance = null;
let firestoreInstance = null;

if (INTEGRATION_FLAGS.hasFirebase) {
  try {
    const firebaseConfig = {
      apiKey: ENV.FIREBASE_API_KEY,
      authDomain: ENV.FIREBASE_AUTH_DOMAIN,
      projectId: ENV.FIREBASE_PROJECT_ID,
      storageBucket: ENV.FIREBASE_STORAGE_BUCKET,
      messagingSenderId: ENV.FIREBASE_MESSAGING_SENDER_ID,
      appId: ENV.FIREBASE_APP_ID,
    };
    const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
    firebaseAuthInstance = getAuth(app);
    firestoreInstance = getFirestore(app);
  } catch (err) {
    console.warn('Firebase initialization skipped:', err);
  }
}

export const firebaseAuth = firebaseAuthInstance;
export const firestoreDb = firestoreInstance;
