(function () {
  const form = document.getElementById('return-form');
  if (!form) return;

  const grossEl = document.getElementById('return-gross');
  const totalEl = document.getElementById('return-total');
  const creditEl = document.getElementById('return-credit');
  const refundEl = document.getElementById('return-refund');
  const safeWrap = document.getElementById('refund-safe-wrap');

  const invoiceOpenDebt = Number(form.dataset.invoiceDebt || 0);
  const partyBalance = Number(form.dataset.partyBalance || 0);
  const hasParty = form.dataset.hasParty === '1';
  const invoiceTotal = Number(form.dataset.invoiceTotal || 0);
  const invoiceSubtotal = Number(form.dataset.invoiceSubtotal || 0);
  const remainingInvoiceTotal = Number(form.dataset.remainingTotal || 0);
  const hasDiscount = invoiceSubtotal > invoiceTotal && invoiceTotal > 0;

  function normalizeDigits(value) {
    return String(value ?? '')
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/,/g, '')
      .trim();
  }

  function parseWholeQty(value) {
    const text = normalizeDigits(value);
    if (!text) return 0;
    if (!/^\d+$/.test(text)) return null;
    const q = Number(text);
    return Number.isSafeInteger(q) && q >= 0 ? q : null;
  }

  function formatMoney(piastres) {
    return `${(piastres / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} ج.م`;
  }

  function getSettlementMode() {
    const checked = form.querySelector('input[name="settlement_mode"]:checked');
    return checked ? checked.value : 'invoice';
  }

  function update() {
    let gross = 0;
    let allRemainingReturned = true;

    form.querySelectorAll('.return-qty').forEach((input) => {
      const row = input.closest('tr');
      const totalCell = row.querySelector('.return-line-total');
      const price = Number(input.dataset.price || 0);
      const remainingQty = Number(input.dataset.remainingQty || 0);
      const remainingTotal = Number(input.dataset.remainingTotal || 0);
      const qty = parseWholeQty(input.value);

      let lineTotal = 0;
      if (qty !== null && qty > 0 && qty <= remainingQty) {
        lineTotal = qty === remainingQty ? remainingTotal : Math.min(qty * price, remainingTotal);
      }

      if (qty !== remainingQty) {
        allRemainingReturned = false;
      }

      totalCell.textContent = formatMoney(lineTotal);
      gross += lineTotal;
    });

    let netTotal = gross;
    if (hasDiscount) {
      netTotal = allRemainingReturned
        ? remainingInvoiceTotal
        : Math.min(Math.round((gross * invoiceTotal) / invoiceSubtotal), remainingInvoiceTotal);
    } else {
      netTotal = Math.min(gross, remainingInvoiceTotal);
    }

    let credit = 0;
    if (hasParty) {
      const mode = getSettlementMode();
      credit = mode === 'account'
        ? Math.min(netTotal, Math.max(0, partyBalance))
        : Math.min(netTotal, Math.max(0, invoiceOpenDebt));
    }
    const refund = Math.max(0, netTotal - credit);

    if (grossEl) grossEl.textContent = formatMoney(gross);
    if (totalEl) totalEl.textContent = formatMoney(netTotal);
    if (creditEl) creditEl.textContent = formatMoney(credit);
    if (refundEl) refundEl.textContent = formatMoney(refund);

    if (safeWrap) {
      safeWrap.hidden = refund <= 0;
    }
  }

  form.addEventListener('input', (e) => {
    if (e.target.matches('.return-qty')) update();
  });

  form.addEventListener('change', (e) => {
    if (e.target.matches('input[name="settlement_mode"]')) update();
  });

  update();
})();
