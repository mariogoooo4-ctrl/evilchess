// Paste the config of YOUR Firebase web app here (Firebase console → Project settings → Your apps → SDK setup and configuration → Config).
// These values are not secret: access is protected by the rules in firestore.rules.
//
// Firebase setup required:
//   1. Authentication → Sign-in method → Email/Password → Enable
//      and Authentication → Sign-in method → Anonymous → Enable (for "Continue as guest")
//   2. Firestore Database → Create database (production mode)
//   3. Firestore Database → Rules → paste contents of firestore.rules
//   4. Authentication → Settings → Authorized domains → add your domain
//
export const firebaseConfig = {
  apiKey: 'AIzaSyDeuatDb3Gh8Rypn7pBZDn9o4nYw9mnb_s',
  authDomain: 'evil-chess.firebaseapp.com',
  projectId: 'evil-chess',
  storageBucket: 'evil-chess.firebasestorage.app',
  messagingSenderId: '637881218397',
  appId: '1:637881218397:web:71ba217a13e5d00312e4b4',
};
