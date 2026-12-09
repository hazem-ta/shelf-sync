(function () {
  const shortcutsModal = document.getElementById('shortcuts-modal');
  const paletteModal = document.getElementById('command-palette');
  let previousShortcutsFocus = null;

  function isTypingTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
  }

  function openShortcutsModal() {
    if (!shortcutsModal) return;
    if (!shortcutsModal.open) {
      previousShortcutsFocus = document.activeElement;
      shortcutsModal.showModal();
    }
  }

  function closeShortcutsModal() {
    if (shortcutsModal && shortcutsModal.open) {
      shortcutsModal.close();
    }
    if (previousShortcutsFocus && previousShortcutsFocus.isConnected && typeof previousShortcutsFocus.focus === 'function') {
      previousShortcutsFocus.focus();
    }
    previousShortcutsFocus = null;
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-open-shortcuts]')) {
      event.preventDefault();
      openShortcutsModal();
      return;
    }
    if (event.target.closest('[data-close-shortcuts]')) {
      event.preventDefault();
      closeShortcutsModal();
    }
  });

  if (shortcutsModal) {
    shortcutsModal.addEventListener('click', (event) => {
      if (event.target === shortcutsModal) {
        closeShortcutsModal();
      }
    });

    shortcutsModal.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeShortcutsModal();
    });
  }

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (shortcutsModal && shortcutsModal.open) {
        closeShortcutsModal();
      }
      if (window.ShopPalette && typeof window.ShopPalette.open === 'function') {
        window.ShopPalette.open();
      }
      return;
    }

    if (event.key === 'Escape') {
      if (shortcutsModal && shortcutsModal.open) {
        event.preventDefault();
        closeShortcutsModal();
        return;
      }
      if (paletteModal && paletteModal.open) {
        event.preventDefault();
        if (window.ShopPalette && typeof window.ShopPalette.close === 'function') {
          window.ShopPalette.close();
        }
      }
      return;
    }

    if (isTypingTarget(event.target)) return;
    if (document.querySelector('dialog[open]')) return;

    if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      window.location.href = event.shiftKey ? '/purchases/new' : '/sales/new';
      return;
    }

    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const searchInput = document.querySelector('.search-form input[type="search"]');
      if (searchInput) {
        searchInput.focus();
        searchInput.select();
      } else if (window.ShopPalette && typeof window.ShopPalette.open === 'function') {
        window.ShopPalette.open();
      }
      return;
    }

    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      openShortcutsModal();
    }
  });
})();
