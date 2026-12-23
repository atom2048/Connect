import { t } from './i18n.ts';

let clickShieldUntil = 0;
let shieldInstalled = false;

export function isBackdropDismiss(target: EventTarget | null, currentTarget: EventTarget | null): boolean {
  return target !== null && target === currentTarget;
}

export function armModalClickShield(durationMs = 700): void {
  clickShieldUntil = Math.max(clickShieldUntil, performance.now() + durationMs);
  if (shieldInstalled) return;
  shieldInstalled = true;
  document.addEventListener('click', event => {
    if (performance.now() > clickShieldUntil) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

export function chooseDraftAction(discardOnly = false): Promise<'save' | 'discard' | 'continue'> {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'draft-decision';
    const title = discardOnly ? 'この下書きを破棄しますか？' : t('下書き保存しますか？');
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<form method="dialog">
      <h3>${title}</h3>
      <div class="draft-decision-actions">
        <button class="btn btn-secondary" value="continue" autofocus>${discardOnly ? t('キャンセル') : '編集を続ける'}</button>
        <button class="btn btn-secondary" value="discard">${t('破棄')}</button>
        ${discardOnly ? '' : `<button class="btn btn-primary" value="save">${t('下書き保存')}</button>`}
      </div>
    </form>`;
    dialog.addEventListener('close', () => {
      const value = dialog.returnValue;
      dialog.remove();
      resolve(value === 'save' || value === 'discard' ? value : 'continue');
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
