(function () {
  const form = document.getElementById('sale-form');
  if (!form) return;

  const linesBody = document.getElementById('lines-body');
  const template = document.getElementById('line-template');
  const addButton = document.getElementById('add-line');
  const discountInput = form.querySelector('input[name="discount"]');
  const paidInput = form.querySelector('input[name="paid"]');
  const subtotalCell = document.getElementById('invoice-subtotal');
  const discountCell = document.getElementById('invoice-discount');
  const totalCell = document.getElementById('invoice-total');
  const remainingCell = document.getElementById('invoice-remaining');
  let paidTouched = paidInput.value.trim() !== '';

  function normalize(value) {
    return String(value ?? '')
      .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
      .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
      .replace(/٫/g, '.')
      .replace(/,/g, '')
      .trim();
  }

  function parsePiastres(value) {
    const text = normalize(value);
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const piastres = Math.round(Number(text) * 100);
    return Number.isSafeInteger(piastres) ? piastres : null;
  }

  function parseQuantity(unit, value) {
    const text = normalize(value);

    if (unit === 'meter') {
      if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
      const centimeters = Math.round(Number(text) * 100);
      return Number.isSafeInteger(centimeters) ? centimeters : null;
    }

    if (!/^\d+$/.test(text)) return null;
    const quantity = Number(text);
    return Number.isSafeInteger(quantity) ? quantity : null;
  }

  function formatMoney(piastres) {
    return `${(piastres / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} ج.م`;
  }

  function updateRow(row) {
    const select = row.querySelector('.line-product');
    const option = select.selectedOptions[0];
    const unit = option ? option.dataset.unit || '' : '';
    const price = option ? Number(option.dataset.price || 0) : 0;
    const qtyInput = row.querySelector('.line-qty');
    const total = row.querySelector('.line-total');

    qtyInput.step = unit === 'meter' ? '0.01' : '1';
    row.querySelector('.line-price').textContent = formatMoney(price);

    const quantity = unit ? parseQuantity(unit, qtyInput.value) : null;
    let lineTotal = 0;

    if (quantity !== null && quantity > 0 && price > 0) {
      lineTotal = unit === 'meter'
        ? Math.round((quantity * price) / 100)
        : quantity * price;
    }

    total.dataset.total = String(lineTotal);
    total.textContent = formatMoney(lineTotal);
  }

  function updateTotals() {
    let subtotal = 0;

    linesBody.querySelectorAll('.line-row').forEach((row) => {
      subtotal += Number(row.querySelector('.line-total').dataset.total || 0);
    });

    const parsedDiscount = discountInput ? parsePiastres(discountInput.value) : 0;
    const discount = parsedDiscount === null ? 0 : parsedDiscount;
    const net = Math.max(0, subtotal - discount);

    if (!paidTouched) {
      paidInput.value = net > 0 ? (net / 100).toFixed(2) : '';
    }

    const paid = parsePiastres(paidInput.value);
    const remaining = net - (paid === null ? 0 : paid);

    if (subtotalCell) subtotalCell.textContent = formatMoney(subtotal);
    if (discountCell) discountCell.textContent = formatMoney(discount);
    totalCell.textContent = formatMoney(net);
    remainingCell.textContent = formatMoney(remaining);
  }

  function refresh() {
    linesBody.querySelectorAll('.line-row').forEach(updateRow);
    updateTotals();
  }

  form.addEventListener('input', (event) => {
    if (event.target.matches('.line-qty')) {
      updateRow(event.target.closest('tr'));
      updateTotals();
    } else if (event.target === discountInput) {
      updateTotals();
    } else if (event.target === paidInput) {
      paidTouched = true;
      updateTotals();
    }
  });

  linesBody.addEventListener('change', (event) => {
    if (!event.target.matches('.line-product')) return;

    const row = event.target.closest('tr');
    updateRow(row);
    updateTotals();

    const qtyInput = row.querySelector('.line-qty');
    if (event.target.value && qtyInput.value.trim() === '') {
      qtyInput.focus();
    }
  });

  linesBody.addEventListener('click', (event) => {
    if (!event.target.matches('.remove-line')) return;

    const row = event.target.closest('tr');
    const rows = linesBody.querySelectorAll('.line-row');

    if (rows.length > 1) {
      row.remove();
    } else {
      row.querySelector('.line-product').value = '';
      row.querySelector('.line-qty').value = '';
      updateRow(row);
    }

    updateTotals();
  });

  addButton.addEventListener('click', () => {
    addLine();
  });

  function addLine() {
    const row = template.content.firstElementChild.cloneNode(true);
    linesBody.appendChild(row);
    row.querySelector('.line-product').focus();
    updateTotals();
    return row;
  }

  // Enter moves through the line instead of submitting the invoice.
  linesBody.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;

    const row = event.target.closest('.line-row');
    if (!row) return;

    if (event.target.matches('.line-qty')) {
      event.preventDefault();
      const rows = Array.from(linesBody.querySelectorAll('.line-row'));
      const next = rows[rows.indexOf(row) + 1];
      (next || addLine()).querySelector('.line-product').focus();
    }
  });

  refresh();
})();
