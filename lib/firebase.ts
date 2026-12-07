import { getAnalytics, isSupported } from "firebase/analytics";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  clearIndexedDbPersistence,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
} from "firebase/firestore";
import { getPerformance } from "firebase/performance";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);

// Keep authenticated school data in memory so it cannot survive a browser reload or logout.
const dbInstance = (() => {
  if (typeof window !== "undefined") {
    try {
      return initializeFirestore(app, {
        localCache: memoryLocalCache(),
      });
    } catch (e) {
      console.warn("Firestore in-memory initialization failed, falling back:", e);
      return getFirestore(app);
    }
  }
  return getFirestore(app);
})();

export const db = dbInstance;

// Remove data left by older releases that enabled IndexedDB persistence.
// The root cache guard waits for this before mounting any data-reading UI.
export const firestoreCacheReady = typeof window === "undefined"
  ? Promise.resolve()
  : clearIndexedDbPersistence(db).catch((error: unknown) => {
      console.warn("Legacy Firestore cache cleanup could not complete:", error);
    });

// Analytics and Performance only run in the browser (not during SSR)
if (typeof window !== "undefined") {
  isSupported().then((supported) => {
    if (supported) {
      try {
        getAnalytics(app);
        getPerformance(app);
      } catch (e) {
        console.warn("Firebase Analytics/Performance failed to initialize:", e);
      }
    }
  });
}
