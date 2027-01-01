import { getFirestore } from 'firebase/firestore';
import { app } from './firebaseAuth.ts';

export { app, auth, firebaseConfig } from './firebaseAuth.ts';
export const db = getFirestore(app);
