import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = new URL(process.env.CONNECT_BASE_URL ?? 'https://sns-app-ashen.vercel.app');
const repetitions = Number(process.env.CONNECT_PERF_RUNS ?? 5);
if (!Number.isSafeInteger(repetitions) || repetitions < 3) throw new Error('CONNECT_PERF_RUNS must be an integer of at least 3.');
const diagnosticWindowMs = Number(process.env.CONNECT_LCP_DIAGNOSTIC_MS ?? 0);
if (!Number.isSafeInteger(diagnosticWindowMs) || diagnosticWindowMs < 0 || diagnosticWindowMs > 10000) {
  throw new Error('CONNECT_LCP_DIAGNOSTIC_MS must be an integer from 0 to 10000.');
}
if (base.search || base.hash || base.username || base.password) throw new Error('Supply a bare application origin.');
const output = process.env.PERFORMANCE_OUTPUT_PATH;
if (!output) throw new Error('PERFORMANCE_OUTPUT_PATH is required.');

const browser = await chromium.launch();
const profiles = [
  { name: 'desktop', viewport: { width: 1365, height: 900 }, cpu: 1 },
  { name: 'mobile-throttled', viewport: { width: 390, height: 844 }, cpu: 4, down: 1_500_000 / 8, up: 750_000 / 8, latency: 150 },
];

async function recordNavigation(page, label) {
  const response = await page.goto(base.origin + '/#/feed', { waitUntil: 'load', timeout: 45_000 });
  if (!response?.ok()) throw new Error(`Navigation returned ${response?.status()}.`);
  await page.locator('.feed-posts .post-card, .feed-posts .empty-state').first().waitFor({ state: 'visible', timeout: 30_000 });
  const data = await page.evaluate(() => {
    const now = performance.now();
    const navigation = performance.getEntriesByType('navigation')[0];
    const paint = performance.getEntriesByName('first-contentful-paint')[0];
    const resources = performance.getEntriesByType('resource');
    const apiTiming = resources.flatMap(entry => {
      const url = new URL(entry.name);
      if (url.origin !== location.origin) return [];
      const category = url.pathname === '/api/content' ? 'content'
        : /^\/api\/profiles(?:\/[^/]+)?$/.test(url.pathname) ? 'profile'
        : null;
      return category ? [{ category, start: entry.startTime, end: entry.responseEnd }] : [];
    });
    return {
      ttfb: navigation.responseStart - navigation.startTime,
      fcp: paint?.startTime ?? null,
      lcp: window.connectLab.lcp,
      lcpCandidate: window.connectLab.lcpCandidate,
      apiTiming,
      cls: window.connectLab.cls,
      longTasks: window.connectLab.longTasks.length,
      observedBlockingMs: paint ? window.connectLab.longTasks.filter(entry => entry.startTime >= paint.startTime)
        .reduce((sum, task) => sum + Math.max(0, task.duration - 50), 0) : null,
      javascriptTransferBytes: resources.filter(entry => entry.initiatorType === 'script' || /\.m?js(?:\?|$)/.test(entry.name))
        .reduce((sum, resource) => sum + resource.transferSize, 0),
      sameOriginApiCalls: resources.filter(entry => {
        const url = new URL(entry.name);
        return url.origin === location.origin && url.pathname.startsWith('/api/');
      }).length,
      profileProjectionApiCalls: resources.filter(entry => {
        const url = new URL(entry.name);
        return url.origin === location.origin && /^\/api\/profiles(?:\/[^/]+)?$/.test(url.pathname);
      }).length,
      renderedFeedPosts: document.querySelectorAll('#feed-posts > .post-card').length,
      authPopupBootstrapRequests: resources.filter(entry => {
        const url = new URL(entry.name);
        return url.hostname === 'apis.google.com' || url.pathname === '/__/auth/iframe';
      }).length,
      domNodes: document.querySelectorAll('*').length,
      heapBytes: performance.memory?.usedJSHeapSize ?? null,
      sampleEndMs: now,
    };
  });
  const diagnostic = diagnosticWindowMs
    ? await page.evaluate(async (windowMs) => {
        await new Promise(resolve => setTimeout(resolve, windowMs));
        const { lcp, lcpCandidate, firstFeedPostDomMs, firstFeedImagePaintMs, startupGateClearedMs, longTasks } = window.connectLab;
        const image = document.querySelector('#feed-posts > .post-card img[data-post-media-image]');
        const rect = image?.getBoundingClientRect();
        const imageRequest = image?.currentSrc
          ? performance.getEntriesByName(image.currentSrc, 'resource').at(-1)
          : null;
        const viewportArea = rect
          ? Math.max(0, Math.min(innerWidth, rect.right) - Math.max(0, rect.left))
            * Math.max(0, Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top))
          : 0;
        return {
          lcp,
          lcpCandidate,
          firstFeedPostDomMs,
          startupGateClearedMs,
          longTasks,
          firstFeedImage: image ? {
            loaded: image.complete && image.naturalWidth > 0,
            paintMs: firstFeedImagePaintMs,
            viewportArea,
            requestStartMs: imageRequest?.startTime ?? null,
            responseStartMs: imageRequest?.responseStart ?? null,
            responseEndMs: imageRequest?.responseEnd ?? null,
            transferBytes: imageRequest?.transferSize ?? null,
          } : null,
          sampleEndMs: performance.now(),
        };
      }, diagnosticWindowMs)
    : null;
  return { cache: label, ...data, diagnostic };
}

const samples = [];
try {
  for (const profile of profiles) {
    for (let run = 1; run <= repetitions; run += 1) {
      const context = await browser.newContext({ viewport: profile.viewport });
      try {
        await context.addInitScript((diagnostics) => {
          const metrics = {
            lcp: null, lcpCandidate: null, cls: 0, longTasks: [],
            firstFeedPostDomMs: null, firstFeedImagePaintMs: null, startupGateClearedMs: null,
          };
          window.connectLab = metrics;
          const observe = (type, onEntry) => {
            if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
            new PerformanceObserver(list => list.getEntries().forEach(onEntry)).observe({ type, buffered: true });
          };
          observe('largest-contentful-paint', entry => {
            metrics.lcp = entry.startTime;
            const element = entry.element;
            const region = element?.closest('#feed-posts') ? 'feed-post'
              : element?.closest('.guest-cta-card') ? 'guest-call-to-action'
              : 'other';
            metrics.lcpCandidate = { region, tag: element?.tagName ?? null, size: entry.size };
          });
          let windowStart = 0;
          let lastShift = 0;
          let sessionSum = 0;
          observe('layout-shift', entry => {
            if (entry.hadRecentInput) return;
            if (entry.startTime - lastShift >= 1000 || entry.startTime - windowStart >= 5000) {
              windowStart = entry.startTime;
              sessionSum = 0;
            }
            lastShift = entry.startTime;
            sessionSum += entry.value;
            metrics.cls = Math.max(metrics.cls, sessionSum);
          });
          observe('longtask', entry => metrics.longTasks.push({ startTime: entry.startTime, duration: entry.duration }));
          if (diagnostics) {
            let sawStartupGate = false;
            const gateObserver = new MutationObserver(() => {
              if (document.getElementById('initial-load-gate')) {
                sawStartupGate = true;
              } else if (sawStartupGate) {
                metrics.startupGateClearedMs = performance.now();
                gateObserver.disconnect();
              }
            });
            gateObserver.observe(document, { childList: true, subtree: true });
            const imageIdentifier = 'connect-lab-feed-image';
            observe('element', entry => {
              if (entry.identifier === imageIdentifier && entry.renderTime > 0) metrics.firstFeedImagePaintMs ??= entry.renderTime;
            });
            const feedObserver = new MutationObserver(() => {
              const feed = document.getElementById('feed-posts');
              if (!feed) return;
              if (feed.querySelector(':scope > .post-card')) metrics.firstFeedPostDomMs ??= performance.now();
              const image = feed.querySelector(':scope > .post-card img[data-post-media-image]');
              if (image) image.setAttribute('elementtiming', imageIdentifier);
              if (image || feed.querySelector(':scope > .empty-state')) feedObserver.disconnect();
            });
            feedObserver.observe(document, { childList: true, subtree: true });
          }
        }, diagnosticWindowMs > 0);
        const page = await context.newPage();
        const session = await context.newCDPSession(page);
        await session.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
        if (profile.down) {
          await session.send('Network.enable');
          await session.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: profile.latency,
            downloadThroughput: profile.down,
            uploadThroughput: profile.up,
          });
        }
        samples.push({ profile: profile.name, run, ...await recordNavigation(page, 'cold') });
        await page.goto('about:blank');
        samples.push({ profile: profile.name, run, ...await recordNavigation(page, 'warm') });
      } catch (error) {
        samples.push({ profile: profile.name, run, error: error.name });
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}

await writeFile(output, JSON.stringify({ origin: base.origin, capturedAt: new Date().toISOString(), diagnosticWindowMs, profiles, samples }, null, 2));
console.log(`Saved ${samples.filter(sample => !sample.error).length} successful navigations to ${output}.`);
if (samples.some(sample => sample.error)) process.exitCode = 1;
