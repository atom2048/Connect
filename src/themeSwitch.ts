import './themeSwitch.css';
import { t } from './i18n.ts';
import { getState, onStateChange, toggleTheme } from './state.ts';

const duration = 944;

export function themeSwitchMarkup(): string {
  const label = t('ダークモード');
  return `
    <button type="button" id="theme-toggle-btn" class="theme-switch" role="switch"
      aria-checked="${getState('theme') === 'dark'}" aria-label="${label}" title="${label}">
      <span class="theme-switch-dome" aria-hidden="true">
        <svg class="theme-switch-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="theme-celestial-fill" x1="0" y1="1" x2=".8" y2="0">
              <stop class="theme-celestial-shadow"/>
              <stop class="theme-celestial-light" offset="1"/>
            </linearGradient>
            <clipPath id="theme-celestial-disc-clip"><circle cx="12" cy="12" r="6.4"/></clipPath>
            <mask id="theme-celestial-mask" maskUnits="userSpaceOnUse" x="4" y="4" width="16" height="16" style="mask-type:luminance">
              <path d="M4 4h16v16H4z" fill="white"/>
              <circle data-theme-occluder cx="22" cy="2" r="5.25" fill="black"/>
            </mask>
            <line id="theme-celestial-ray" x1="12" x2="12" y1="1.5" y2="4"/>
          </defs>
          <g class="theme-celestial-rays">
            ${Array.from({ length: 8 }, (_, i) => `<use href="#theme-celestial-ray" transform="rotate(${i * 45} 12 12)"/>`).join('')}
          </g>
          <g mask="url(#theme-celestial-mask)">
            <circle class="theme-celestial-disc" cx="12" cy="12" r="6.4" fill="url(#theme-celestial-fill)"/>
            <circle class="theme-celestial-rim" data-theme-occluder cx="22" cy="2" r="5.25" fill="none"
              clip-path="url(#theme-celestial-disc-clip)"/>
          </g>
        </svg>
      </span>
    </button>`;
}

function ease(progress: number, start: number, end: number): number {
  const portion = Math.min(1, Math.max(0, (progress - start) / (end - start)));
  return portion * portion * (3 - 2 * portion);
}

export function bindThemeSwitch(button: HTMLButtonElement): () => void {
  const rays = button.querySelector<SVGGElement>('.theme-celestial-rays')!;
  const ray = button.querySelector<SVGLineElement>('#theme-celestial-ray')!;
  const occluders = button.querySelectorAll<SVGCircleElement>('[data-theme-occluder]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let target = getState('theme') === 'dark' ? 1 : 0;
  let progress = target;
  let frame = 0;
  let lastTime = 0;

  function paint(): void {
    const retract = ease(progress, 0, .22);
    const eclipse = ease(progress, .20, .46);
    const crescent = ease(progress, .59, .91);
    const rim = ease(progress, .38, .48) * (1 - ease(progress, .59, .78));
    const travel = ease(progress, 0, .18) * (1 - ease(progress, .83, 1));
    const settle = ease(progress, .9, 1);
    const rebound = Math.sin(settle * Math.PI * 2) * (1 - settle);
    const x = 12 + 10 * (1 - eclipse) + 3.6 * crescent;
    const y = 12 - 10 * (1 - eclipse) - 2.8 * crescent;
    const radius = 5.25 + .12 * rim + 1.45 * crescent;

    ray.setAttribute('y1', String(1.5 + 2.5 * retract));
    rays.style.strokeWidth = String(1.4 * (1 - retract));
    rays.setAttribute('transform', `translate(12 12) rotate(${16 * retract}) scale(${1 - .28 * retract}) translate(-12 -12)`);
    for (const circle of occluders) {
      circle.setAttribute('cx', String(x));
      circle.setAttribute('cy', String(y));
      circle.setAttribute('r', String(radius));
    }
    button.style.setProperty('--theme-dark', `${progress * 100}%`);
    button.style.setProperty('--theme-silver', `${ease(progress, .59, .86) * 100}%`);
    button.style.setProperty('--theme-eclipse', `${rim * 100}%`);
    button.style.setProperty('--theme-reflection', `${5 * (progress - .5) + 2 * rim}px`);
    button.style.setProperty('--theme-icon-x', String(1 + .045 * travel + .01 * rebound));
    button.style.setProperty('--theme-icon-y', String(1 - .055 * travel + .01 * rebound));
  }

  function stop(): void {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function tick(time: number): void {
    const step = Math.max(0, time - lastTime) / duration;
    lastTime = time;
    progress = target > progress ? Math.min(target, progress + step) : Math.max(target, progress - step);
    paint();
    frame = progress === target ? 0 : requestAnimationFrame(tick);
  }

  function finish(): void {
    stop();
    progress = target;
    paint();
  }

  function onMotionPreferenceChange(): void {
    if (reducedMotion.matches && frame) finish();
  }

  function onVisibilityChange(): void {
    if (document.hidden && frame) finish();
  }

  const unsubscribe = onStateChange('theme', theme => {
    target = theme === 'dark' ? 1 : 0;
    button.setAttribute('aria-checked', String(target === 1));
    document.getElementById('settings-theme')?.setAttribute('aria-checked', String(target === 1));
    if (reducedMotion.matches || document.hidden) {
      finish();
    } else if (progress === target) {
      stop();
    } else {
      lastTime = performance.now();
      if (!frame) frame = requestAnimationFrame(tick);
    }
  });

  paint();
  button.addEventListener('click', toggleTheme);
  reducedMotion.addEventListener('change', onMotionPreferenceChange);
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    stop();
    unsubscribe();
    button.removeEventListener('click', toggleTheme);
    reducedMotion.removeEventListener('change', onMotionPreferenceChange);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
