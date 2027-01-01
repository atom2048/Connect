import { auth } from './firebaseAuth.ts';
import { primeInitialFeed } from './contentRequest.ts';
import { getPath } from './router.ts';

export async function primeFeedWhenReady(): Promise<void> {
  await auth.authStateReady();
  if (getPath() === '/feed' && !window.__SEEDING_IN_PROGRESS) primeInitialFeed(auth.currentUser);
}
