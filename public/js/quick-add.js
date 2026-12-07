(function () {
  const panel = document.querySelector('[data-quick-add]');
  if (!panel) return;

  const select = document.querySelector(`select[name="${panel.dataset.select}"]`);
  const nameInput = panel.querySelector('[data-quick-name]');
  const phoneInput = panel.querySelector('[data-quick-phone]');
  const saveButton = panel.querySelector('[data-quick-save]');
  const errorBox = panel.querySelector('[data-quick-error]');

  if (!select || !nameInput || !saveButton || !errorBox) return;

  function showError(message) {
    errorBox.classList.remove('is-ok');
    errorBox.textContent = message;
  }

  async function save() {
    const name = nameInput.value.trim();
    const phone = phoneInput.value.trim();

    if (!name) {
      showError('اكتب الاسم.');
      nameInput.focus();
      return;
    }

    showError('');
    saveButton.disabled = true;

    try {
      const response = await fetch(panel.dataset.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ name, phone })
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || 'حصل خطأ. جرّب تاني.');
      }

      const value = String(data.id);
      let option = [...select.options].find((item) => item.value === value);

      if (!option) {
        option = document.createElement('option');
        option.value = value;
        select.appendChild(option);
      }

      option.textContent = data.name;
      select.value = value;

      nameInput.value = '';
      phoneInput.value = '';

      if (data.existing) {
        errorBox.classList.add('is-ok');
        errorBox.textContent = 'الاسم موجود بالفعل، واتختار.';
      } else {
        errorBox.classList.remove('is-ok');
        errorBox.textContent = '';
        panel.open = false;
      }

      select.focus();
    } catch (error) {
      showError(error.message || 'حصل خطأ. جرّب تاني.');
    } finally {
      saveButton.disabled = false;
    }
  }

  saveButton.addEventListener('click', save);

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('input')) {
      event.preventDefault();
      save();
    }
  });

  panel.addEventListener('input', () => showError(''));
})();
