import { bindThemeSwitch, themeSwitchMarkup } from './themeSwitch.ts';

document.addEventListener('DOMContentLoaded', () => {
  const actions = document.querySelector('.header-actions')!;
  actions.innerHTML = themeSwitchMarkup();
  bindThemeSwitch(actions.querySelector('button')!);

  // Keep the user on this screen until they explicitly retry the current route.
  document.getElementById('retry-connection')?.addEventListener('click', () => location.reload());
});
