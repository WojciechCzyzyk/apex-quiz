// firebase-config.js — Konfiguracja Firebase Auth & Cloud Firestore (APEX Quiz)
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyA__H9ke4ueth-wABd51fFEJCaxk2V3RKQ",
  authDomain: "apex-quiz-app.firebaseapp.com",
  projectId: "apex-quiz-app",
  storageBucket: "apex-quiz-app.firebasestorage.app",
  messagingSenderId: "966414504715",
  appId: "1:966414504715:web:6de22619b4c6fe38ee880e"
};

export const IS_FIREBASE_CONFIGURED = true;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();

export { app, auth, db, googleProvider };
