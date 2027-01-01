import './style.css';
import { getPath } from './router.ts';

void import('./main.ts');

if (import.meta.env.PROD && getPath() === '/feed') {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (!connection?.saveData) {
    void import('./primeFeed.ts').then(({ primeFeedWhenReady }) => primeFeedWhenReady()).catch(() => {});
  }
}
