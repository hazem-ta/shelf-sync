(function () {
  document.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;

    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;

    if (form.dataset.submitting === '1') {
      event.preventDefault();
      return;
    }

    form.dataset.submitting = '1';

    form.querySelectorAll('button[type="submit"], input[type="submit"]').forEach((button) => {
      button.disabled = true;
      if (button.tagName === 'INPUT') {
        button.value = 'جارٍ الحفظ...';
      } else {
        button.textContent = 'جارٍ الحفظ...';
      }
    });
  });

  document.addEventListener('DOMContentLoaded', () => {
    const errorSummary = document.getElementById('form-errors');
    if (!errorSummary) return;

    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    errorSummary.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
    errorSummary.focus({ preventScroll: true });
  });
})();
