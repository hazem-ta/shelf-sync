const { escapeHtml } = require('./html');
const { formatMoney } = require('./money');
const { renderSafeSelector, renderSafeBadge } = require('./layout');

function productOptionLabel(p, mode) {
  const company = p.company ? ` (${p.company})` : '';
  const stock = mode === 'sale' ? ` — متاح ${p.stock_display}` : '';
  return `${p.name}${company}${stock}`;
}

function renderInvoiceLineRow(line, products, mode) {
  const selectedId = String(line.product_id || '');
  const errs = line.errors || null;
  const options = products.map((p) => (
    `<option value="${p.id}"${String(p.id) === selectedId ? ' selected' : ''}>${escapeHtml(productOptionLabel(p, mode))}</option>`
  )).join('');

  return `<tr class="line-row${errs ? ' has-row-error' : ''}">
    <td>
      <select name="product_id" class="line-product${errs && errs.product_id ? ' has-error' : ''}" data-searchable data-placeholder="ابحث عن الصنف..."${errs && errs.product_id ? ' aria-invalid="true"' : ''}>
        <option value="">اختار الصنف</option>
        ${options}
      </select>
    </td>
    <td>
      <select name="unit_type" class="line-unit" data-initial-unit="${escapeHtml(line.unit_type || 'minor')}">
        <option value="minor">—</option>
      </select>
    </td>
    <td>
      <input type="number" name="qty" class="line-qty${errs && errs.qty ? ' has-error' : ''}" min="1" step="1" placeholder="1" value="${escapeHtml(line.qty)}"${errs && errs.qty ? ' aria-invalid="true"' : ''}>
    </td>
    <td>
      <input type="text" name="unit_price" class="line-price${errs && errs.unit_price ? ' has-error' : ''}" inputmode="decimal" value="${escapeHtml(line.unit_price)}"${errs && errs.unit_price ? ' aria-invalid="true"' : ''}>
      ${mode === 'sale' ? '<div class="line-cost-warning" hidden></div>' : ''}
      ${errs && errs.message ? `<div class="line-error-msg" role="alert">${escapeHtml(errs.message)}</div>` : ''}
    </td>
    <td class="line-total money" data-total="0">0.00 ج.م</td>
    <td><button type="button" class="btn btn-small btn-danger-soft remove-line">حذف</button></td>
  </tr>`;
}

function renderPaymentSection({ safes, paidCash = '', paidWallet = '', paySafe = 'cash' }) {
  const cashVal = Number(paidCash || 0);
  const walletVal = Number(paidWallet || 0);
  const isSplit = cashVal > 0 && walletVal > 0;
  const singleVal = isSplit ? '' : (cashVal > 0 ? paidCash : (walletVal > 0 ? paidWallet : paidCash));
  const activeSafe = !isSplit && walletVal > 0 && cashVal === 0 ? 'wallet' : paySafe;

  return {
    isSplit,
    html: `
      <div class="pay-box">
        <input type="hidden" name="paid_cash" id="hidden-paid-cash" value="${escapeHtml(paidCash)}">
        <input type="hidden" name="paid_wallet" id="hidden-paid-wallet" value="${escapeHtml(paidWallet)}">

        <div class="pay-box-head">
          <span class="pay-box-title">الدفع والخزنة</span>
          <div class="pay-quick-row">
            <button type="button" id="btn-pay-full" class="btn btn-small btn-soft">دفع كامل</button>
            <button type="button" id="btn-pay-zero" class="btn btn-small btn-secondary">آجل بالكامل (0)</button>
            <button type="button" id="toggle-split-pay" class="btn btn-small btn-secondary">تقسيم الدفع (كاش + محفظة)</button>
          </div>
        </div>

        <div id="single-pay-box"${isSplit ? ' hidden' : ''}>
          <div class="pay-single-grid">
            <label>
              المبلغ المدفوع
              <input type="text" id="paid-single-input" inputmode="decimal" value="${escapeHtml(singleVal)}">
            </label>
            ${renderSafeSelector({
      name: 'pay_safe',
      selected: activeSafe,
      label: 'الخزنة',
      balances: { cashText: formatMoney(safes.cash), walletText: formatMoney(safes.wallet) }
    })}
          </div>
        </div>

        <div id="split-pay-box"${isSplit ? '' : ' hidden'}>
          <div class="pay-split-grid">
            <label class="split-safe-field">
              <span class="split-safe-head">
                ${renderSafeBadge('cash', { text: 'مدفوع من خزنة الكاش' })}
                <span class="split-safe-avail">المتاح ${formatMoney(safes.cash)}</span>
              </span>
              <input type="text" id="paid-cash-split" inputmode="decimal" placeholder="0.00" value="${escapeHtml(paidCash)}">
            </label>
            <label class="split-safe-field">
              <span class="split-safe-head">
                ${renderSafeBadge('wallet', { text: 'مدفوع من المحفظة' })}
                <span class="split-safe-avail">المتاح ${formatMoney(safes.wallet)}</span>
              </span>
              <input type="text" id="paid-wallet-split" inputmode="decimal" placeholder="0.00" value="${escapeHtml(paidWallet)}">
            </label>
          </div>
        </div>
      </div>`
  };
}

function renderDefineMajorModal(units) {
  const unitOpts = units.map((u) => `<option value="${u.id}">${escapeHtml(u.name)}</option>`).join('');

  return `
    <dialog id="define-major-modal" class="shop-modal" aria-labelledby="dm-title">
      <div class="modal-head">
        <h3 id="dm-title">تعريف وحدة كبرى للصنف</h3>
        <button type="button" class="btn btn-small btn-secondary" data-close-modal>إغلاق</button>
      </div>
      <div class="form">
        <input type="hidden" id="dm-product-id">
        <p class="muted" id="dm-product-name" style="margin:0"></p>
        <label>
          اختار الوحدة الكبرى
          <select id="dm-unit-id">
            <option value="">-- اختار وحدة --</option>
            ${unitOpts}
          </select>
        </label>
        <label>
          أو اكتب اسم وحدة جديدة (لو مش موجودة فوق)
          <input type="text" id="dm-new-unit" maxlength="40" placeholder="مثلاً: كرتونة / باكتة">
        </label>
        <label>
          العدد داخل الوحدة الكبرى (رقم صحيح 2 فأكثر) *
          <input type="number" id="dm-factor" min="2" step="1" placeholder="مثلاً: 12 أو 100">
        </label>
        <label>
          سعر شراء الكبرى (اختياري — يحسب تلقائي)
          <input type="text" id="dm-buy" inputmode="decimal">
        </label>
        <label>
          سعر بيع الكبرى (اختياري — يحسب تلقائي)
          <input type="text" id="dm-sell" inputmode="decimal">
        </label>
        <span class="quick-add-error" id="dm-error" role="alert"></span>
        <div class="form-actions">
          <button type="button" class="btn" id="dm-save">حفظ وتطبيق في الفاتورة</button>
        </div>
      </div>
    </dialog>`;
}

module.exports = {
  renderInvoiceLineRow,
  renderPaymentSection,
  renderDefineMajorModal
};
