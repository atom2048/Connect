type ToastType = 'info' | 'success' | 'error' | 'warning';
type ToastAction = { label: string; onClick?: () => void } | null;

export function showAppToast(message: string, type: ToastType = 'info', action: ToastAction = null): void {
  const toast = document.createElement('div');
  toast.className = 'app-toast app-toast-' + type;
  toast.setAttribute('role', 'status');

  const label = document.createElement('span');
  label.textContent = message;
  toast.append(label);

  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'app-toast-action';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      action.onClick?.();
      toast.remove();
    });
    toast.append(button);
  }
  document.body.append(toast);
  setTimeout(() => toast.remove(), action ? 9000 : 3500);
}
