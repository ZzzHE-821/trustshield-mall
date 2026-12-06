import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { firebaseAuth, firestoreDb, INTEGRATION_FLAGS } from '../config/env.js';

const STATE_DOC_COLLECTION = 'trustshield_app';
const STATE_DOC_ID = 'main_state';

/**
 * Subscribe to real-time Firestore state changes when Firebase is configured.
 * Returns an unsubscribe function.
 */
export function subscribeCloudState(onState) {
  if (!INTEGRATION_FLAGS.hasFirebase || !firestoreDb) {
    return () => {};
  }
  const ref = doc(firestoreDb, STATE_DOC_COLLECTION, STATE_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (data && Array.isArray(data.users) && Array.isArray(data.sellers)) {
          onState(data);
        }
      }
    },
    (err) => {
      console.warn('Firestore snapshot listener error:', err);
    }
  );
}

/**
 * Persist app state to Firestore (requires authenticated Firebase user per firestore.rules).
 */
export async function saveCloudState(nextState) {
  if (!INTEGRATION_FLAGS.hasFirebase || !firestoreDb) return false;
  try {
    const ref = doc(firestoreDb, STATE_DOC_COLLECTION, STATE_DOC_ID);
    await setDoc(
      ref,
      {
        ...nextState,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.warn('Firestore saveCloudState failed:', err);
    return false;
  }
}

/**
 * Sync authentication with Firebase Auth when configured; falls back gracefully in offline mode.
 */
export async function cloudSignInOrRegister(mode, email, password) {
  if (!INTEGRATION_FLAGS.hasFirebase || !firebaseAuth) {
    return { synced: false };
  }
  try {
    if (mode === 'register') {
      const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password);
      return { synced: true, uid: cred.user.uid };
    }
    const cred = await signInWithEmailAndPassword(firebaseAuth, email, password);
    return { synced: true, uid: cred.user.uid };
  } catch (err) {
    // If demo user doesn't exist in Firebase Auth yet, auto-create on login
    if (mode === 'login' && err?.code === 'auth/user-not-found') {
      try {
        const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password);
        return { synced: true, uid: cred.user.uid };
      } catch {
        return { synced: false, error: err.message };
      }
    }
    return { synced: false, error: err.message };
  }
}

export async function cloudSignOut() {
  if (!INTEGRATION_FLAGS.hasFirebase || !firebaseAuth) return;
  try {
    await signOut(firebaseAuth);
  } catch {
    // ignore
  }
}
