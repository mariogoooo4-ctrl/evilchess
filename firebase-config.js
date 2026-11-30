// Paste the config of YOUR Firebase web app here (Firebase console → Project settings → Your apps → SDK setup and configuration → Config).
// These values are not secret: access is protected by the rules in firestore.rules.
//
// Firebase setup required:
//   1. Authentication → Sign-in method → Email/Password → Enable
//   2. Firestore Database → Create database (production mode)
//   3. Firestore Database → Rules → paste contents of firestore.rules
//   4. Authentication → Settings → Authorized domains → add your domain
//
export const firebaseConfig = {
  apiKey: 'PASTE_YOUR_API_KEY',
  authDomain: 'your-project.firebaseapp.com',
  projectId: 'your-project',
  storageBucket: 'your-project.appspot.com',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:0000000000000000',
};
