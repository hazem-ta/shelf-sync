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

    const button = form.querySelector('button[type="submit"], input[type="submit"]');
    if (button) button.disabled = true;
  });
})();
