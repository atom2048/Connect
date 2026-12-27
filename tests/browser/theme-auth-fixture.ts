import { disableNetwork } from 'firebase/firestore';
import { db } from '../../src/firebase.ts';
import { setState } from '../../src/state.ts';

export const profile = { uid: 'theme-viewer', username: 'theme_viewer', displayName: 'Theme Viewer' };

export function initAuthListener(onUserChanged: (user: typeof profile) => void) {
  const ready = disableNetwork(db).then(() => {
    setState('user', profile);
    setState('userProfile', profile);
    onUserChanged(profile);
    return profile;
  });
  return Object.assign(ready, { unsubscribe: () => undefined });
}
