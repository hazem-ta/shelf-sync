(function () {
  let stack = null;

  function getStack() {
    if (stack && stack.isConnected) return stack;
    stack = document.createElement('div');
    stack.className = 'toast-stack';
    stack.setAttribute('aria-live', 'polite');
    stack.setAttribute('aria-atomic', 'false');
    document.body.appendChild(stack);
    return stack;
  }

  function show(message, { type = 'success', duration = 4000 } = {}) {
    if (!document.body) return null;

    const host = getStack();
    const toast = document.createElement('div');
    toast.className = `toast is-${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

    const text = document.createElement('span');
    text.className = 'toast-text';
    text.textContent = String(message ?? '');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'إغلاق');
    closeBtn.textContent = '×';

    let timer = null;
    function dismiss() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      toast.remove();
    }

    closeBtn.addEventListener('click', dismiss);

    toast.appendChild(text);
    toast.appendChild(closeBtn);
    host.appendChild(toast);

    if (duration > 0) {
      timer = setTimeout(dismiss, duration);
    }

    return toast;
  }

  window.ShopToast = { show };
})();
