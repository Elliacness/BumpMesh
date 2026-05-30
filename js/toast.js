// ── Toast notifications ─────────────────────────────────────────────────────
// Lightweight, dependency-free, non-blocking notifications. Replaces blocking
// alert() calls and surfaces previously-silent soft failures.
//
//   showToast('Saved!', 'success');
//   showToast('Could not load file', 'error');
//   showToast('3 invalid triangles ignored');            // defaults to 'info'
//
// A single #toast-region container is created lazily and reused. Each toast
// auto-dismisses after a duration (longer for errors) and can be closed early.

let _region = null;

function _ensureRegion() {
  if (_region && document.body.contains(_region)) return _region;
  _region = document.createElement('div');
  _region.id = 'toast-region';
  _region.className = 'toast-region';
  // Polite live region so screen readers announce toasts without stealing focus.
  _region.setAttribute('role', 'status');
  _region.setAttribute('aria-live', 'polite');
  _region.setAttribute('aria-atomic', 'false');
  document.body.appendChild(_region);
  return _region;
}

const _ICONS = {
  info:    'ⓘ',
  success: '✓',
  error:   '⚠',
};

const _DEFAULT_DURATION = {
  info:    4500,
  success: 4000,
  error:   7000,
};

/**
 * Show a non-blocking toast notification.
 * @param {string} message  Text to display (plain text, not HTML).
 * @param {'info'|'success'|'error'} [type='info']
 * @param {{ duration?: number }} [opts]  duration in ms; 0 = sticky (no auto-dismiss).
 * @returns {() => void} a dismiss function.
 */
export function showToast(message, type = 'info', opts = {}) {
  const region = _ensureRegion();
  const kind = _ICONS[type] ? type : 'info';
  const duration = opts.duration != null ? opts.duration : _DEFAULT_DURATION[kind];

  const toast = document.createElement('div');
  toast.className = `toast toast--${kind}`;
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = _ICONS[kind];

  const text = document.createElement('span');
  text.className = 'toast-msg';
  text.textContent = message;

  const close = document.createElement('button');
  close.className = 'toast-close';
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss');
  close.textContent = '×'; // ×

  toast.append(icon, text, close);
  region.appendChild(toast);

  let dismissed = false;
  let hideTimer = null;

  const remove = () => {
    if (dismissed) return;
    dismissed = true;
    if (hideTimer) clearTimeout(hideTimer);
    toast.classList.add('toast--leaving');
    // Remove after the leave transition; fallback timeout in case transitionend
    // never fires (e.g. reduced-motion where transition is disabled).
    const done = () => {
      toast.removeEventListener('transitionend', done);
      if (toast.parentNode) toast.parentNode.removeChild(toast);
      if (_region && _region.childElementCount === 0 && _region.parentNode) {
        _region.parentNode.removeChild(_region);
        _region = null;
      }
    };
    toast.addEventListener('transitionend', done);
    setTimeout(done, 350);
  };

  close.addEventListener('click', remove);

  // Trigger the enter transition on the next frame.
  requestAnimationFrame(() => toast.classList.add('toast--shown'));

  if (duration > 0) {
    hideTimer = setTimeout(remove, duration);
  }

  return remove;
}
