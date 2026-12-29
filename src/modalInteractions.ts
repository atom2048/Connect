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

type DialogChoice<T extends string> = { value: T; label: string; primary?: boolean };

export function chooseAppAction<T extends string>(
  title: string, options: DialogChoice<T>[], fallback: T,
): Promise<T> {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'draft-decision';
    dialog.setAttribute('aria-label', title);

    const form = document.createElement('form');
    form.method = 'dialog';
    const heading = document.createElement('h3');
    heading.textContent = title;
    const actions = document.createElement('div');
    actions.className = 'draft-decision-actions';
    for (const [index, option] of options.entries()) {
      const button = document.createElement('button');
      button.className = 'btn ' + (option.primary ? 'btn-primary' : 'btn-secondary');
      button.value = option.value;
      button.textContent = option.label;
      button.autofocus = index === 0;
      actions.append(button);
    }
    form.append(heading, actions);
    dialog.append(form);

    dialog.addEventListener('close', () => {
      const selection = options.find(option => option.value === dialog.returnValue)?.value;
      dialog.remove();
      resolve(selection ?? fallback);
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function confirmAppAction(title: string, confirmLabel = t('確認')): Promise<boolean> {
  return await chooseAppAction(title, [
    { value: 'cancel', label: t('キャンセル') },
    { value: 'confirm', label: confirmLabel, primary: true },
  ], 'cancel') === 'confirm';
}

export function chooseDraftAction(discardOnly = false): Promise<'save' | 'discard' | 'continue'> {
  const title = discardOnly ? 'この下書きを破棄しますか？' : t('下書き保存しますか？');
  const options: DialogChoice<'save' | 'discard' | 'continue'>[] = [
    { value: 'continue', label: discardOnly ? t('キャンセル') : '編集を続ける' },
    { value: 'discard', label: t('破棄') },
  ];
  if (!discardOnly) options.push({ value: 'save', label: t('下書き保存'), primary: true });
  return chooseAppAction(title, options, 'continue');
}
