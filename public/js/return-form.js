(function () {
  const form = document.getElementById('return-form');
  if (!form) return;

  const balance = Math.max(Number(form.dataset.balance || 0), 0);
  const saleTotal = Number(form.dataset.saleTotal || 0);
  const saleSubtotal = Number(form.dataset.saleSubtotal || 0);
  const remainingSaleTotal = Number(form.dataset.remainingSaleTotal || 0);
  const grossCell = document.getElementById('return-gross');
  const totalCell = document.getElementById('return-total');
  const creditCell = document.getElementById('return-credit');
  const refundCell = document.getElementById('return-refund');

  function normalize(value) {
    return String(value ?? '')
      .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
      .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
      .replace(/٫/g, '.')
      .replace(/,/g, '')
      .trim();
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

  function updateRow(input) {
    const unit = input.dataset.unit;
    const price = Number(input.dataset.price || 0);
    const remainingQty = Number(input.dataset.remainingQty || 0);
    const remainingTotal = Number(input.dataset.remainingTotal || 0);
    const quantity = parseQuantity(unit, input.value);
    const cell = input.closest('tr').querySelector('.return-line-total');
    let lineTotal = 0;

    if (quantity !== null && quantity > 0 && price > 0) {
      if (remainingQty > 0 && quantity === remainingQty) {
        lineTotal = remainingTotal;
      } else {
        lineTotal = unit === 'meter'
          ? Math.round((quantity * price) / 100)
          : quantity * price;
        if (remainingQty > 0 && quantity < remainingQty && lineTotal > remainingTotal) {
          lineTotal = remainingTotal;
        }
      }
    }

    cell.dataset.total = String(lineTotal);
    cell.textContent = formatMoney(lineTotal);
  }

  function updateTotals() {
    let grossTotal = 0;

    form.querySelectorAll('.return-qty').forEach((input) => {
      grossTotal += Number(input.closest('tr').querySelector('.return-line-total').dataset.total || 0);
    });

    let total = grossTotal;
    if (saleSubtotal > saleTotal && saleSubtotal > 0) {
      const proportional = Math.round((grossTotal * saleTotal) / saleSubtotal);
      total = Math.min(proportional, remainingSaleTotal);
    }

    const credit = Math.min(total, balance);
    const refund = total - credit;

    if (grossCell) grossCell.textContent = formatMoney(grossTotal);
    totalCell.textContent = formatMoney(total);
    creditCell.textContent = formatMoney(credit);
    refundCell.textContent = formatMoney(refund);
  }

  form.addEventListener('input', (event) => {
    if (!event.target.matches('.return-qty')) return;
    updateRow(event.target);
    updateTotals();
  });

  form.querySelectorAll('.return-qty').forEach(updateRow);
  updateTotals();
})();
