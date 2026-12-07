(function () {
  const STORAGE_KEY = 'shop_sidebar_collapsed';
  const root = document.documentElement;
  const toggleBtn = document.querySelector('[data-sidebar-toggle]');
  if (!toggleBtn) return;

  function syncState() {
    const collapsed = root.classList.contains('is-sidebar-collapsed');
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggleBtn.setAttribute('title', collapsed ? 'توسيع القائمة' : 'طي القائمة');
    toggleBtn.setAttribute('aria-label', collapsed ? 'توسيع القائمة' : 'طي القائمة');
  }

  syncState();

  toggleBtn.addEventListener('click', () => {
    const collapsed = root.classList.toggle('is-sidebar-collapsed');
    try {
      localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0');
    } catch (error) {
      // Ignore storage errors in restricted environments.
    }
    syncState();
  });
})();
