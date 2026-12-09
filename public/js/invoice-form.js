(function () {
  const form = document.getElementById('invoice-form');
  if (!form) return;

  const mode = form.dataset.mode; // 'sale' or 'purchase'
  const catalogEl = document.getElementById('products-catalog');
  const productsList = catalogEl ? JSON.parse(catalogEl.textContent || '[]') : [];
  const productMap = new Map(productsList.map((p) => [String(p.id), p]));

  const linesBody = document.getElementById('lines-body');
  const template = document.getElementById('line-template');
  const addLineBtn = document.getElementById('add-line');
  const discountInput = form.querySelector('input[name="discount"]');

  const subtotalEl = document.getElementById('invoice-subtotal');
  const discountEl = document.getElementById('invoice-discount');
  const totalEl = document.getElementById('invoice-total');
  const remainingEl = document.getElementById('invoice-remaining');
  const stickyTotalEl = document.getElementById('sticky-total');
  const stickyRemainingEl = document.getElementById('sticky-remaining');

  const singlePayBox = document.getElementById('single-pay-box');
  const splitPayBox = document.getElementById('split-pay-box');
  const toggleSplitBtn = document.getElementById('toggle-split-pay');
  const paidSingleInput = document.getElementById('paid-single-input');
  const paidCashSplit = document.getElementById('paid-cash-split');
  const paidWalletSplit = document.getElementById('paid-wallet-split');
  const hiddenCash = document.getElementById('hidden-paid-cash');
  const hiddenWallet = document.getElementById('hidden-paid-wallet');
  const payFullBtn = document.getElementById('btn-pay-full');
  const payCreditBtn = document.getElementById('btn-pay-zero');

  let isSplitMode = form.dataset.splitInit === '1';
  let paidTouched = form.dataset.paidTouched === '1';
  let dirty = Boolean(document.getElementById('form-errors'));
  let submitting = false;

  function markDirty() {
    dirty = true;
  }

  function normalizeDigits(value) {
    return String(value ?? '')
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/٫/g, '.')
      .replace(/,/g, '')
      .trim();
  }

  function parsePiastres(value) {
    const text = normalizeDigits(value);
    if (!text) return 0;
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const p = Math.round(Number(text) * 100);
    return Number.isSafeInteger(p) ? p : null;
  }

  function parseWholeQty(value) {
    const text = normalizeDigits(value);
    if (!/^\d+$/.test(text)) return null;
    const q = Number(text);
    return Number.isSafeInteger(q) && q >= 1 ? q : null;
  }

  function formatMoney(piastres) {
    return `${(piastres / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} ج.م`;
  }

  function formatPiastresInput(piastres) {
    return (piastres / 100).toFixed(2);
  }

  function productOptionLabel(p) {
    const company = p.company ? ` (${p.company})` : '';
    const stock = mode === 'sale' ? ` — متاح ${p.stock_display}` : '';
    return `${p.name}${company}${stock}`;
  }

  function populateUnitSelect(row, product, preferredUnit) {
    const unitSel = row.querySelector('.line-unit');
    const prev = preferredUnit || unitSel.dataset.initialUnit || unitSel.value || 'minor';
    unitSel.dataset.initialUnit = '';
    unitSel.innerHTML = '';

    if (!product) {
      const opt = document.createElement('option');
      opt.value = 'minor';
      opt.textContent = '—';
      unitSel.appendChild(opt);
      return;
    }

    const minorOpt = document.createElement('option');
    minorOpt.value = 'minor';
    minorOpt.textContent = product.minor_unit_name;
    unitSel.appendChild(minorOpt);

    if (product.major_unit_id) {
      const majorOpt = document.createElement('option');
      majorOpt.value = 'major';
      majorOpt.textContent = `${product.major_unit_name} (${product.major_factor} ${product.minor_unit_name})`;
      unitSel.appendChild(majorOpt);
      unitSel.value = prev === 'major' ? 'major' : 'minor';
    } else {
      const addMajorOpt = document.createElement('option');
      addMajorOpt.value = '__add_major__';
      addMajorOpt.textContent = '+ تعريف وحدة كبرى...';
      unitSel.appendChild(addMajorOpt);
      unitSel.value = 'minor';
    }
  }

  function defaultUnitPriceFor(product, unitType) {
    if (!product) return 0;
    if (mode === 'sale') {
      return unitType === 'major' ? (product.major_sale_price || 0) : (product.minor_sale_price || 0);
    }
    return unitType === 'major' ? (product.major_purchase_price || 0) : (product.minor_purchase_price || 0);
  }

  function unitCostFor(product, unitType) {
    if (!product) return 0;
    return unitType === 'major' ? (product.major_purchase_price || 0) : (product.minor_purchase_price || 0);
  }

  function updateRow(row, { resetPrice = false } = {}) {
    const prodSel = row.querySelector('.line-product');
    const unitSel = row.querySelector('.line-unit');
    const qtyInput = row.querySelector('.line-qty');
    const priceInput = row.querySelector('.line-price');
    const totalElCell = row.querySelector('.line-total');
    const costWarnEl = row.querySelector('.line-cost-warning');

    const product = productMap.get(String(prodSel.value));
    if (resetPrice) {
      populateUnitSelect(row, product, unitSel.value);
    }

    const unitType = unitSel.value === 'major' && product && product.major_unit_id ? 'major' : 'minor';

    if (resetPrice && product) {
      const defPrice = defaultUnitPriceFor(product, unitType);
      priceInput.value = defPrice > 0 ? formatPiastresInput(defPrice) : '';
    }

    const qty = parseWholeQty(qtyInput.value);
    const price = parsePiastres(priceInput.value);
    const lineTotal = (product && qty !== null && price !== null && price > 0)
      ? qty * price
      : 0;

    totalElCell.dataset.total = String(lineTotal);
    totalElCell.textContent = formatMoney(lineTotal);

    if (costWarnEl) {
      const cost = unitCostFor(product, unitType);
      if (mode === 'sale' && product && price !== null && price > 0 && price < cost) {
        costWarnEl.textContent = `تنبيه: أقل من التكلفة (${formatMoney(cost)})`;
        costWarnEl.hidden = false;
      } else {
        costWarnEl.hidden = true;
      }
    }
  }

  function selectedSingleSafe() {
    const checked = form.querySelector('input[name="pay_safe"]:checked');
    return checked ? checked.value : 'cash';
  }

  function syncPayHiddenFields(netTotal) {
    if (isSplitMode) {
      const c = parsePiastres(paidCashSplit.value);
      const w = parsePiastres(paidWalletSplit.value);
      const cashVal = c === null ? 0 : c;
      const walletVal = w === null ? 0 : w;
      hiddenCash.value = formatPiastresInput(cashVal);
      hiddenWallet.value = formatPiastresInput(walletVal);
      return cashVal + walletVal;
    }

    if (!paidTouched) {
      paidSingleInput.value = netTotal > 0 ? formatPiastresInput(netTotal) : '';
    }

    const p = parsePiastres(paidSingleInput.value);
    const paidVal = p === null ? 0 : p;
    const safe = selectedSingleSafe();
    hiddenCash.value = safe === 'cash' ? formatPiastresInput(paidVal) : '0.00';
    hiddenWallet.value = safe === 'wallet' ? formatPiastresInput(paidVal) : '0.00';
    return paidVal;
  }

  function updateTotals() {
    let subtotal = 0;
    linesBody.querySelectorAll('.line-row').forEach((row) => {
      subtotal += Number(row.querySelector('.line-total').dataset.total || 0);
    });

    const parsedDiscount = discountInput ? parsePiastres(discountInput.value) : 0;
    const discount = parsedDiscount === null ? 0 : parsedDiscount;
    const net = Math.max(0, subtotal - discount);
    const paid = syncPayHiddenFields(net);
    const remaining = net - paid;

    if (subtotalEl) subtotalEl.textContent = formatMoney(subtotal);
    if (discountEl) discountEl.textContent = formatMoney(discount);
    if (totalEl) totalEl.textContent = formatMoney(net);
    if (remainingEl) remainingEl.textContent = formatMoney(remaining);
    if (stickyTotalEl) stickyTotalEl.textContent = formatMoney(net);
    if (stickyRemainingEl) stickyRemainingEl.textContent = formatMoney(remaining);
  }

  function renderPayMode() {
    singlePayBox.hidden = isSplitMode;
    splitPayBox.hidden = !isSplitMode;
    toggleSplitBtn.textContent = isSplitMode
      ? 'العودة للدفع من خزنة واحدة'
      : 'تقسيم الدفع (كاش + محفظة)';
    updateTotals();
  }

  function addProductToAllDropdowns(product) {
    productMap.set(String(product.id), product);
    const allSelects = [
      ...linesBody.querySelectorAll('.line-product'),
      ...template.content.querySelectorAll('.line-product')
    ];
    allSelects.forEach((sel) => {
      let opt = [...sel.options].find((o) => String(o.value) === String(product.id));
      if (!opt) {
        opt = document.createElement('option');
        opt.value = String(product.id);
        sel.appendChild(opt);
      }
      opt.textContent = productOptionLabel(product);
      sel.dispatchEvent(new CustomEvent('searchable:sync'));
    });
  }

  // Major-unit quick definition modal
  const majorModal = document.getElementById('define-major-modal');
  let majorTargetRow = null;

  function openDefineMajorModal(row, product) {
    if (!majorModal || !product) return;
    majorTargetRow = row;
    document.getElementById('dm-product-id').value = String(product.id);
    document.getElementById('dm-product-name').textContent = `${product.name} (الصغرى: ${product.minor_unit_name})`;
    document.getElementById('dm-factor').value = '';
    document.getElementById('dm-new-unit').value = '';
    document.getElementById('dm-buy').value = '';
    document.getElementById('dm-sell').value = '';
    document.getElementById('dm-error').textContent = '';
    majorModal.showModal();
  }

  if (majorModal) {
    const dmFactor = document.getElementById('dm-factor');
    const dmBuy = document.getElementById('dm-buy');
    const dmSell = document.getElementById('dm-sell');

    dmFactor.addEventListener('input', () => {
      const p = productMap.get(document.getElementById('dm-product-id').value);
      const factor = parseInt(dmFactor.value, 10);
      if (!p || !Number.isInteger(factor) || factor < 2) return;
      dmBuy.placeholder = formatPiastresInput(p.minor_purchase_price * factor);
      dmSell.placeholder = formatPiastresInput(p.minor_sale_price * factor);
    });

    document.getElementById('dm-save').addEventListener('click', async () => {
      const errEl = document.getElementById('dm-error');
      errEl.textContent = '';
      const productId = document.getElementById('dm-product-id').value;
      const body = new URLSearchParams({
        major_unit_id: document.getElementById('dm-unit-id').value,
        new_unit_name: document.getElementById('dm-new-unit').value.trim(),
        major_factor: dmFactor.value.trim(),
        major_purchase_price: dmBuy.value.trim(),
        major_sale_price: dmSell.value.trim()
      });

      const res = await fetch(`/products/${productId}/major-unit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || 'حصل خطأ.';
        return;
      }

      addProductToAllDropdowns(data.product);
      linesBody.querySelectorAll('.line-row').forEach((row) => {
        if (row.querySelector('.line-product').value === String(data.product.id)) {
          const prefer = row === majorTargetRow ? 'major' : row.querySelector('.line-unit').value;
          populateUnitSelect(row, data.product, prefer);
          updateRow(row, { resetPrice: row === majorTargetRow });
        }
      });
      updateTotals();
      markDirty();
      majorModal.close();
      if (window.ShopToast) window.ShopToast.show('تم تعريف الوحدة الكبرى');
    });
  }

  // Row events
  linesBody.addEventListener('change', (event) => {
    const row = event.target.closest('.line-row');
    if (!row) return;
    markDirty();

    if (event.target.matches('.line-product')) {
      const product = productMap.get(String(event.target.value));
      populateUnitSelect(row, product, 'minor');
      updateRow(row, { resetPrice: true });
      updateTotals();
      if (event.target.value) {
        const rows = Array.from(linesBody.querySelectorAll('.line-row'));
        if (rows[rows.length - 1] === row) {
          addLine({ focus: false });
        }
      }
      const qtyInput = row.querySelector('.line-qty');
      if (event.target.value && !qtyInput.value) qtyInput.focus();
      return;
    }

    if (event.target.matches('.line-unit')) {
      const product = productMap.get(String(row.querySelector('.line-product').value));
      if (event.target.value === '__add_major__') {
        event.target.value = 'minor';
        openDefineMajorModal(row, product);
        return;
      }
      updateRow(row, { resetPrice: true });
      updateTotals();
    }
  });

  form.addEventListener('input', (event) => {
    if (!event.target.matches('.combo-input')) {
      markDirty();
    }
    if (event.target.matches('.line-qty, .line-price')) {
      updateRow(event.target.closest('.line-row'), { resetPrice: false });
      updateTotals();
    } else if (event.target === discountInput) {
      updateTotals();
    } else if (event.target === paidSingleInput) {
      paidTouched = true;
      updateTotals();
    } else if (event.target === paidCashSplit || event.target === paidWalletSplit) {
      updateTotals();
    }
  });

  form.addEventListener('change', (event) => {
    markDirty();
    if (event.target.matches('input[name="pay_safe"]')) {
      updateTotals();
    }
  });

  form.addEventListener('focusin', (event) => {
    if (event.target.matches('.line-qty, .line-price, input[name="discount"], #paid-single-input, #paid-cash-split, #paid-wallet-split')) {
      const target = event.target;
      setTimeout(() => {
        if (document.activeElement === target) {
          try {
            target.select();
          } catch (e) {}
        }
      }, 0);
    }
  });

  linesBody.addEventListener('click', (event) => {
    if (!event.target.matches('.remove-line')) return;
    markDirty();
    const row = event.target.closest('.line-row');
    const rows = linesBody.querySelectorAll('.line-row');
    if (rows.length > 1) {
      row.remove();
    } else {
      const prodSel = row.querySelector('.line-product');
      prodSel.value = '';
      prodSel.dispatchEvent(new CustomEvent('searchable:sync'));
      populateUnitSelect(row, null, 'minor');
      row.querySelector('.line-qty').value = '';
      row.querySelector('.line-price').value = '';
      updateRow(row, { resetPrice: false });
    }
    updateTotals();
  });

  function addLine({ focus = true } = {}) {
    const row = template.content.firstElementChild.cloneNode(true);
    linesBody.appendChild(row);
    if (window.ShopSearchable) window.ShopSearchable.initAll(row);
    updateRow(row, { resetPrice: false });
    updateTotals();
    if (focus) {
      row.querySelector('.line-product').dispatchEvent(new CustomEvent('searchable:focus'));
    }
    return row;
  }

  addLineBtn.addEventListener('click', () => {
    markDirty();
    addLine();
  });

  linesBody.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const row = event.target.closest('.line-row');
    if (!row) return;
    if (event.target.matches('.line-qty')) {
      event.preventDefault();
      row.querySelector('.line-price').focus();
    } else if (event.target.matches('.line-price')) {
      event.preventDefault();
      const rows = Array.from(linesBody.querySelectorAll('.line-row'));
      const next = rows[rows.indexOf(row) + 1];
      if (next) {
        next.querySelector('.line-product').dispatchEvent(new CustomEvent('searchable:focus'));
      } else {
        addLine();
      }
    }
  });

  if (toggleSplitBtn) {
    toggleSplitBtn.addEventListener('click', () => {
      markDirty();
      if (!isSplitMode) {
        const current = parsePiastres(paidSingleInput.value) || 0;
        const safe = selectedSingleSafe();
        paidCashSplit.value = safe === 'cash' && current > 0 ? formatPiastresInput(current) : '';
        paidWalletSplit.value = safe === 'wallet' && current > 0 ? formatPiastresInput(current) : '';
        isSplitMode = true;
      } else {
        const sum = (parsePiastres(paidCashSplit.value) || 0) + (parsePiastres(paidWalletSplit.value) || 0);
        paidTouched = true;
        paidSingleInput.value = sum > 0 ? formatPiastresInput(sum) : '0';
        isSplitMode = false;
      }
      renderPayMode();
    });
  }

  if (payFullBtn) {
    payFullBtn.addEventListener('click', () => {
      markDirty();
      paidTouched = false;
      isSplitMode = false;
      renderPayMode();
    });
  }

  if (payCreditBtn) {
    payCreditBtn.addEventListener('click', () => {
      markDirty();
      paidTouched = true;
      if (isSplitMode) {
        paidCashSplit.value = '0';
        paidWalletSplit.value = '0';
      } else {
        paidSingleInput.value = '0';
      }
      updateTotals();
    });
  }

  // Generic modal close handlers
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => btn.closest('dialog').close());
  });

  // Quick party modal (customer on sale / supplier on purchase)
  const quickPartyBtn = document.getElementById('open-quick-party');
  const quickPartyModal = document.getElementById('quick-party-modal');
  if (quickPartyBtn && quickPartyModal) {
    quickPartyBtn.addEventListener('click', () => {
      document.getElementById('qp-error').textContent = '';
      quickPartyModal.showModal();
    });
    document.getElementById('qp-save').addEventListener('click', async () => {
      const errEl = document.getElementById('qp-error');
      errEl.textContent = '';
      const endpoint = quickPartyModal.dataset.endpoint;
      const selectName = quickPartyModal.dataset.select;
      const body = new URLSearchParams();
      quickPartyModal.querySelectorAll('[data-field]').forEach((input) => {
        body.append(input.dataset.field, input.value.trim());
      });

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || 'حصل خطأ.';
        return;
      }

      const sel = form.querySelector(`select[name="${selectName}"]`);
      let opt = [...sel.options].find((o) => String(o.value) === String(data.id));
      if (!opt) {
        opt = document.createElement('option');
        opt.value = String(data.id);
        sel.appendChild(opt);
      }
      opt.textContent = data.label || data.name;
      sel.value = String(data.id);
      sel.dispatchEvent(new CustomEvent('searchable:sync'));
      quickPartyModal.querySelectorAll('[data-field]').forEach((i) => { i.value = ''; });
      markDirty();
      quickPartyModal.close();
      if (window.ShopToast) window.ShopToast.show(mode === 'sale' ? 'تمت إضافة العميل' : 'تمت إضافة المورد');
    });
  }

  // Quick product modal (on purchase form)
  const quickProdBtn = document.getElementById('open-quick-product');
  const quickProdModal = document.getElementById('quick-product-modal');
  if (quickProdBtn && quickProdModal) {
    quickProdBtn.addEventListener('click', () => {
      document.getElementById('qprod-error').textContent = '';
      quickProdModal.showModal();
    });
    document.getElementById('qprod-save').addEventListener('click', async () => {
      const errEl = document.getElementById('qprod-error');
      errEl.textContent = '';
      const body = new URLSearchParams({
        name: document.getElementById('qprod-name').value.trim(),
        company: document.getElementById('qprod-company').value.trim(),
        minor_unit_id: document.getElementById('qprod-minor-unit').value,
        minor_purchase_price: document.getElementById('qprod-buy').value.trim(),
        minor_sale_price: document.getElementById('qprod-sell').value.trim(),
        low_stock_threshold: document.getElementById('qprod-threshold').value.trim() || '5'
      });
      const res = await fetch('/products/quick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || 'حصل خطأ.';
        return;
      }

      addProductToAllDropdowns(data.product);
      const rows = Array.from(linesBody.querySelectorAll('.line-row'));
      let target = rows.find((r) => !r.querySelector('.line-product').value);
      if (!target) target = addLine();
      const prodSel = target.querySelector('.line-product');
      prodSel.value = String(data.product.id);
      prodSel.dispatchEvent(new CustomEvent('searchable:sync'));
      populateUnitSelect(target, data.product, 'minor');
      updateRow(target, { resetPrice: true });
      updateTotals();
      quickProdModal.querySelectorAll('input').forEach((i) => {
        if (i.id !== 'qprod-threshold') i.value = '';
      });
      markDirty();
      quickProdModal.close();
      if (window.ShopToast) window.ShopToast.show('تمت إضافة الصنف الجديد');
      target.querySelector('.line-qty').focus();
    });
  }

  form.addEventListener('submit', (event) => {
    if (!event.defaultPrevented) {
      submitting = true;
      dirty = false;
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (dirty && !submitting) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || !dirty || submitting) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.target === '_blank' || link.hasAttribute('download')) return;

    const href = link.getAttribute('href') || '';
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin) return;

    if (!window.confirm('فيه بيانات في الفاتورة لم تُحفظ. تحب تسيب الصفحة؟')) {
      event.preventDefault();
      return;
    }
    dirty = false;
  });

  // Initialize existing rows on load
  linesBody.querySelectorAll('.line-row').forEach((row) => {
    const product = productMap.get(String(row.querySelector('.line-product').value));
    populateUnitSelect(row, product, null);
    const hasPrice = row.querySelector('.line-price').value.trim() !== '';
    updateRow(row, { resetPrice: !hasPrice && Boolean(product) });
  });
  renderPayMode();
})();
