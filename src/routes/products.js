const express = require('express');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, moneyInput, parseMoney } = require('../lib/money');
const { parseWholeQty } = require('../lib/quantity');
const { displayDate } = require('../lib/date');
const unitsService = require('../services/unitsService');
const productsService = require('../services/productsService');
const suppliersService = require('../services/suppliersService');

const router = express.Router();

function unitOptions(units, selectedId = '') {
  return units.map((u) => (
    `<option value="${u.id}"${String(u.id) === String(selectedId) ? ' selected' : ''}>${escapeHtml(u.name)}</option>`
  )).join('');
}

function supplierOptions(suppliers, selectedId = '') {
  return suppliers.map((s) => (
    `<option value="${s.id}"${String(s.id) === String(selectedId) ? ' selected' : ''}>${escapeHtml(s.name)} — ${escapeHtml(s.company)}</option>`
  )).join('');
}

function renderProductsPage(req, res, { form = {}, errors = [], notice = '', search = '', filter = 'all' } = {}) {
  const products = productsService.listProducts({ search, filter });
  const lowCount = productsService.listLowStockProducts().length;
  const units = unitsService.listUnits();
  const suppliers = suppliersService.listSuppliers();
  const openingDone = Boolean(res.locals.settings.opening_stock_done);

  const rows = products.map((p) => {
    const unitText = p.major_unit_id
      ? `${escapeHtml(p.major_unit_name)} (${p.major_factor} ${escapeHtml(p.minor_unit_name)})`
      : escapeHtml(p.minor_unit_name);

    const stockBadge = p.is_low_stock
      ? `<span class="badge-warn">ناقص (حد ${p.low_stock_threshold})</span>`
      : '';

    const priceText = p.major_unit_id
      ? `${formatMoney(p.minor_sale_price)} / ${escapeHtml(p.minor_unit_name)}<br><span class="muted-small">${formatMoney(p.major_sale_price)} / ${escapeHtml(p.major_unit_name)}</span>`
      : `${formatMoney(p.minor_sale_price)} / ${escapeHtml(p.minor_unit_name)}`;

    const costText = p.major_unit_id
      ? `${formatMoney(p.minor_purchase_price)}<br><span class="muted-small">${formatMoney(p.major_purchase_price)}</span>`
      : formatMoney(p.minor_purchase_price);

    return `
      <tr>
        <td>
          <strong>${escapeHtml(p.name)}</strong>
          ${p.company ? `<div class="muted-small">${escapeHtml(p.company)}</div>` : ''}
        </td>
        <td>${unitText}</td>
        <td class="money" data-sort-value="${p.minor_purchase_price}">${costText}</td>
        <td class="money" data-sort-value="${p.minor_sale_price}">${priceText}</td>
        <td data-sort-value="${p.stock_qty}">
          <div><strong>${escapeHtml(p.stock_display)}</strong></div>
          ${stockBadge}
        </td>
        <td>${p.main_supplier_name ? `${escapeHtml(p.main_supplier_name)}<div class="muted-small">${escapeHtml(p.main_supplier_phone)}</div>` : '—'}</td>
        <td class="row-actions"><a class="link" href="/products/${p.id}/edit">تعديل</a></td>
      </tr>`;
  }).join('');

  const hasMajorDraft = Boolean(form.major_unit_id || form.major_factor || form.major_purchase_price || form.major_sale_price);
  const isUnfilteredEmpty = !search && filter !== 'low' && products.length === 0;
  const hasFormInput = Boolean(form.name || form.company || form.main_supplier_id || form.minor_unit_id || form.minor_purchase_price || form.minor_sale_price || form.major_unit_id || form.major_factor || form.major_purchase_price || form.major_sale_price || (form.low_stock_threshold !== undefined && form.low_stock_threshold !== '' && String(form.low_stock_threshold) !== '5'));
  const openAddPanel = isUnfilteredEmpty || errors.length > 0 || hasFormInput;

  res.send(renderPage({
    title: 'المنتجات',
    active: '/products',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المنتجات والمخزون</h1>
          <p class="muted">أي منتج جديد يبدأ بكمية 0، والزيادة بتكون من الأرصدة الافتتاحية أو فواتير التوريد.</p>
        </div>
        <div class="page-actions">
          ${openingDone
        ? '<span class="badge-ok">الأرصدة الافتتاحية اتسجلت</span>'
        : '<a class="btn" href="/products/opening-stock">شاشة الأرصدة الافتتاحية (مرة واحدة)</a>'}
        </div>
      </header>

      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card add-panel-card">
        <details class="add-panel"${openAddPanel ? ' open' : ''}>
          <summary class="add-panel-summary">
            <span>+ إضافة منتج جديد</span>
            <span class="add-panel-hint">الكمية المبدئية: 0 تلقائيًا</span>
          </summary>
          <div class="add-panel-body">
            <form method="post" action="/products" id="product-create-form" class="form">
          <div class="form-row-3">
            <label>
              اسم المنتج *
              <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
            </label>
            <label>
              اسم الشركة / الماركة
              <input type="text" name="company" maxlength="120" value="${escapeHtml(form.company)}">
            </label>
            <label>
              المورد الرئيسي (اختياري)
              <div class="inline-add-row">
                <select name="main_supplier_id" id="product-supplier-select" data-searchable data-placeholder="اختار المورد الرئيسي...">
                  <option value="">بدون مورد محدد</option>
                  ${supplierOptions(suppliers, form.main_supplier_id)}
                </select>
                <button type="button" class="btn btn-small btn-secondary" id="open-quick-supplier">+ مورد</button>
              </div>
            </label>
          </div>

          <div class="form-row-4 product-pricing-row">
            <label>
              وحدة القياس الصغرى *
              <div class="inline-add-row">
                <select name="minor_unit_id" id="minor-unit-select" required>
                  <option value="">اختار الوحدة الصغرى</option>
                  ${unitOptions(units, form.minor_unit_id)}
                </select>
                <button type="button" class="btn btn-small btn-secondary" id="open-quick-unit">+ وحدة</button>
              </div>
            </label>
            <label>
              سعر الشراء (للصغرى) *
              <input type="text" name="minor_purchase_price" id="minor-buy-input" inputmode="decimal" value="${escapeHtml(form.minor_purchase_price)}" required>
            </label>
            <label>
              سعر البيع (للصغرى) *
              <input type="text" name="minor_sale_price" id="minor-sell-input" inputmode="decimal" value="${escapeHtml(form.minor_sale_price)}" required>
            </label>
            <label>
              حد تنبيه النقص (للصغرى)
              <input type="number" name="low_stock_threshold" min="0" step="1" value="${escapeHtml(form.low_stock_threshold ?? '5')}" required>
            </label>
          </div>

          <details class="major-unit-box"${hasMajorDraft ? ' open' : ''}>
            <summary>+ إضافة وحدة قياس كبرى اختيارية (مثل لفة = 100 متر، أو علبة = 12 قطعة)</summary>
            <div class="form-row-4">
              <label>
                الوحدة الكبرى
                <select name="major_unit_id" id="major-unit-select">
                  <option value="">بدون وحدة كبرى</option>
                  ${unitOptions(units, form.major_unit_id)}
                </select>
              </label>
              <label>
                العدد داخل الوحدة الكبرى
                <input type="number" name="major_factor" id="major-factor-input" min="2" step="1" placeholder="مثال: 100" value="${escapeHtml(form.major_factor)}">
              </label>
              <label>
                سعر شراء الكبرى (تلقائي)
                <input type="text" name="major_purchase_price" id="major-buy-input" inputmode="decimal" value="${escapeHtml(form.major_purchase_price)}">
              </label>
              <label>
                سعر بيع الكبرى (تلقائي)
                <input type="text" name="major_sale_price" id="major-sell-input" inputmode="decimal" value="${escapeHtml(form.major_sale_price)}">
              </label>
            </div>
          </details>

              <div class="form-actions">
                <button type="submit" class="btn">حفظ المنتج الجديد</button>
              </div>
            </form>
          </div>
        </details>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <div class="filter-pills">
            <h2>كل المنتجات (${products.length})</h2>
            <a class="btn btn-small ${filter !== 'low' ? '' : 'btn-secondary'}" href="/products${search ? `?q=${encodeURIComponent(search)}` : ''}">الكل</a>
            <a class="btn btn-small ${filter === 'low' ? '' : 'btn-secondary'}" href="/products?filter=low${search ? `&q=${encodeURIComponent(search)}` : ''}">نواقص المخزون (${lowCount})</a>
          </div>
          <form method="get" action="/products" class="search-form">
            ${filter === 'low' ? '<input type="hidden" name="filter" value="low">' : ''}
            <input type="search" name="q" value="${escapeHtml(search)}" placeholder="ابحث باسم الصنف أو الشركة أو المورد...">
            <button type="submit" class="btn btn-small btn-secondary">بحث</button>
            ${search ? `<a class="btn btn-small btn-secondary" href="/products${filter === 'low' ? '?filter=low' : ''}">الكل</a>` : ''}
          </form>
        </div>
        ${products.length ? `
          <div class="table-wrap">
            <table data-sortable>
              <thead>
                <tr>
                  <th data-sort="text">المنتج والشركة</th>
                  <th>الوحدات</th>
                  <th data-sort="number">سعر الشراء</th>
                  <th data-sort="number">سعر البيع</th>
                  <th data-sort="number">المخزون الحالي</th>
                  <th data-sort="text">المورد الرئيسي</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : (search
            ? '<div class="empty-state"><p>مفيش منتجات مطابقة للبحث حاليًا.</p><a class="btn btn-secondary" href="/products">امسح البحث</a></div>'
            : '<div class="empty-state"><p>مفيش منتجات مطابقة للبحث حاليًا.</p></div>')}
      </section>

      <dialog id="quick-unit-modal" class="shop-modal" aria-labelledby="quick-unit-title">
        <div class="modal-head">
          <h3 id="quick-unit-title">إضافة وحدة قياس جديدة</h3>
          <button type="button" class="btn btn-small btn-secondary" data-close-modal>إغلاق</button>
        </div>
        <div class="form">
          <label>
            اسم الوحدة (مثلاً: باكتة / شكارة / ربطة)
            <input type="text" id="quick-unit-name" maxlength="40">
          </label>
          <span class="quick-add-error" id="quick-unit-error" role="alert"></span>
          <div class="form-actions">
            <button type="button" class="btn" id="quick-unit-save">حفظ الوحدة</button>
          </div>
        </div>
      </dialog>

      <dialog id="quick-supplier-modal" class="shop-modal" aria-labelledby="qs-title">
        <div class="modal-head">
          <h3 id="qs-title">إضافة مورد سريع</h3>
          <button type="button" class="btn btn-small btn-secondary" data-close-modal>إغلاق</button>
        </div>
        <div class="form">
          <label>اسم المورد * <input type="text" id="qs-name" maxlength="120"></label>
          <label>رقم الموبايل * <input type="tel" id="qs-phone" maxlength="40"></label>
          <label>اسم الشركة * <input type="text" id="qs-company" maxlength="120"></label>
          <span class="quick-add-error" id="qs-error" role="alert"></span>
          <div class="form-actions">
            <button type="button" class="btn" id="qs-save">حفظ المورد</button>
          </div>
        </div>
      </dialog>

      <script>
      (function () {
        const minorBuy = document.getElementById('minor-buy-input');
        const minorSell = document.getElementById('minor-sell-input');
        const majorFactor = document.getElementById('major-factor-input');
        const majorBuy = document.getElementById('major-buy-input');
        const majorSell = document.getElementById('major-sell-input');
        let buyTouched = majorBuy && majorBuy.value.trim() !== '';
        let sellTouched = majorSell && majorSell.value.trim() !== '';

        function autoFillMajor() {
          const factor = parseInt(majorFactor.value, 10);
          if (!Number.isInteger(factor) || factor < 2) return;
          const mb = parseFloat(minorBuy.value);
          const ms = parseFloat(minorSell.value);
          if (!buyTouched && Number.isFinite(mb) && mb > 0) majorBuy.value = (mb * factor).toFixed(2);
          if (!sellTouched && Number.isFinite(ms) && ms > 0) majorSell.value = (ms * factor).toFixed(2);
        }

        if (majorBuy) majorBuy.addEventListener('input', () => { buyTouched = majorBuy.value.trim() !== ''; });
        if (majorSell) majorSell.addEventListener('input', () => { sellTouched = majorSell.value.trim() !== ''; });
        [minorBuy, minorSell, majorFactor].forEach((el) => el && el.addEventListener('input', autoFillMajor));

        document.querySelectorAll('[data-close-modal]').forEach((btn) => {
          btn.addEventListener('click', () => btn.closest('dialog').close());
        });

        const unitModal = document.getElementById('quick-unit-modal');
        document.getElementById('open-quick-unit').addEventListener('click', () => {
          document.getElementById('quick-unit-error').textContent = '';
          document.getElementById('quick-unit-name').value = '';
          unitModal.showModal();
        });
        document.getElementById('quick-unit-save').addEventListener('click', async () => {
          const name = document.getElementById('quick-unit-name').value.trim();
          const errEl = document.getElementById('quick-unit-error');
          errEl.textContent = '';
          const res = await fetch('/products/units/quick', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ name })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) { errEl.textContent = data.error || 'حصل خطأ'; return; }
          const minorSel = document.getElementById('minor-unit-select');
          const majorSel = document.getElementById('major-unit-select');
          [minorSel, majorSel].forEach((sel) => {
            if (![...sel.options].some((o) => String(o.value) === String(data.id))) {
              const opt = document.createElement('option');
              opt.value = String(data.id);
              opt.textContent = data.name;
              sel.appendChild(opt);
            }
          });
          minorSel.value = String(data.id);
          unitModal.close();
          if (window.ShopToast) window.ShopToast.show('تمت إضافة الوحدة الجديدة');
        });

        const supModal = document.getElementById('quick-supplier-modal');
        document.getElementById('open-quick-supplier').addEventListener('click', () => {
          document.getElementById('qs-error').textContent = '';
          supModal.showModal();
        });
        document.getElementById('qs-save').addEventListener('click', async () => {
          const errEl = document.getElementById('qs-error');
          errEl.textContent = '';
          const res = await fetch('/suppliers/quick', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              name: document.getElementById('qs-name').value.trim(),
              phone: document.getElementById('qs-phone').value.trim(),
              company: document.getElementById('qs-company').value.trim()
            })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) { errEl.textContent = data.error || 'حصل خطأ'; return; }
          const supSel = document.getElementById('product-supplier-select');
          let opt = [...supSel.options].find((o) => String(o.value) === String(data.id));
          if (!opt) {
            opt = document.createElement('option');
            opt.value = String(data.id);
            opt.textContent = data.label;
            supSel.appendChild(opt);
          }
          supSel.value = String(data.id);
          supSel.dispatchEvent(new CustomEvent('searchable:sync'));
          supModal.close();
          if (window.ShopToast) window.ShopToast.show('تمت إضافة المورد');
        });
      })();
      </script>
    `
  }));
}

function renderEditPage(req, res, product, { form, errors = [] } = {}) {
  const units = unitsService.listUnits();
  const suppliers = suppliersService.listSuppliers();

  res.send(renderPage({
    title: 'تعديل منتج',
    active: '/products',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>تعديل منتج</h1>
          <p class="muted">${escapeHtml(product.name)}${product.company ? ` — ${escapeHtml(product.company)}` : ''}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/products">رجوع للمنتجات</a>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card form-card">
        <div class="info-grid" style="margin-bottom:18px">
          <div><span class="muted-small">المخزون الحالي (مقفول)</span><strong>${escapeHtml(product.stock_display)}</strong></div>
          <div><span class="muted-small">الوحدة الصغرى</span><strong>${escapeHtml(product.minor_unit_name)}</strong></div>
          <div><span class="muted-small">الوحدة الكبرى</span><strong>${product.major_unit_id ? `${escapeHtml(product.major_unit_name)} (${product.major_factor} ${escapeHtml(product.minor_unit_name)})` : 'لا توجد'}</strong></div>
        </div>
        <p class="muted-small" style="margin-bottom:16px">الكمية بتتغير بس من الأرصدة الافتتاحية أو فواتير البيع والتوريد والمرتجعات، وتعديل الأسعار مبيأثرش على الفواتير القديمة.</p>

        <form method="post" action="/products/${product.id}/edit" class="form">
          <label>
            اسم المنتج *
            <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
          </label>
          <label>
            اسم الشركة / الماركة
            <input type="text" name="company" maxlength="120" value="${escapeHtml(form.company)}">
          </label>
          <label>
            المورد الرئيسي (اختياري)
            <select name="main_supplier_id" data-searchable>
              <option value="">بدون مورد محدد</option>
              ${supplierOptions(suppliers, form.main_supplier_id)}
            </select>
          </label>
          <label>
            حد تنبيه نقص المخزون (بالوحدة الصغرى)
            <input type="number" name="low_stock_threshold" min="0" step="1" value="${escapeHtml(form.low_stock_threshold)}" required>
          </label>
          <label>
            سعر الشراء (${escapeHtml(product.minor_unit_name)}) *
            <input type="text" name="minor_purchase_price" inputmode="decimal" value="${escapeHtml(form.minor_purchase_price)}" required>
          </label>
          <label>
            سعر البيع (${escapeHtml(product.minor_unit_name)}) *
            <input type="text" name="minor_sale_price" inputmode="decimal" value="${escapeHtml(form.minor_sale_price)}" required>
          </label>

          ${product.major_unit_id ? `
            <label>
              سعر الشراء (${escapeHtml(product.major_unit_name)}) *
              <input type="text" name="major_purchase_price" inputmode="decimal" value="${escapeHtml(form.major_purchase_price)}" required>
            </label>
            <label>
              سعر البيع (${escapeHtml(product.major_unit_name)}) *
              <input type="text" name="major_sale_price" inputmode="decimal" value="${escapeHtml(form.major_sale_price)}" required>
            </label>
          ` : `
            <details class="major-unit-box">
              <summary>+ تعريف وحدة كبرى للمنتج ده (مرة واحدة)</summary>
              <div class="form-grid" style="margin-top:12px">
                <label>
                  الوحدة الكبرى
                  <select name="new_major_unit_id">
                    <option value="">بدون وحدة كبرى</option>
                    ${unitOptions(units.filter((u) => u.id !== product.minor_unit_id), form.new_major_unit_id)}
                  </select>
                </label>
                <label>
                  العدد داخل الوحدة الكبرى
                  <input type="number" name="new_major_factor" min="2" step="1" value="${escapeHtml(form.new_major_factor)}">
                </label>
                <label>
                  سعر شراء الكبرى (اختياري — يحسب تلقائي)
                  <input type="text" name="new_major_purchase_price" inputmode="decimal" value="${escapeHtml(form.new_major_purchase_price)}">
                </label>
                <label>
                  سعر بيع الكبرى (اختياري — يحسب تلقائي)
                  <input type="text" name="new_major_sale_price" inputmode="decimal" value="${escapeHtml(form.new_major_sale_price)}">
                </label>
              </div>
            </details>
          `}

          <div class="form-actions">
            <button type="submit" class="btn">حفظ التعديلات</button>
            <a class="btn btn-secondary" href="/products">رجوع</a>
          </div>
        </form>
      </section>
    `
  }));
}

function renderOpeningPage(req, res, { form = { major: {}, minor: {} }, errors = [], notice = '' } = {}) {
  const settings = res.locals.settings;
  const products = productsService.listProducts();
  const done = Boolean(settings.opening_stock_done);

  if (done) {
    return res.send(renderPage({
      title: 'الأرصدة الافتتاحية',
      active: '/products',
      settings,
      content: `
        <header class="page-head"><div><h1>الأرصدة الافتتاحية للمخزون</h1></div></header>
        ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
        <div class="card empty-state">
          <p>تم تسجيل الأرصدة الافتتاحية بنجاح بتاريخ ${escapeHtml(displayDate(settings.opening_stock_at))}، والشاشة اتقفلت نهائيًا للحفاظ على دقة المخزون.</p>
          <a class="btn" href="/products">رجوع للمنتجات</a>
        </div>
      `
    }));
  }

  if (!products.length) {
    return res.send(renderPage({
      title: 'الأرصدة الافتتاحية',
      active: '/products',
      settings,
      content: `
        <header class="page-head"><div><h1>الأرصدة الافتتاحية للمخزون</h1></div></header>
        <div class="card empty-state">
          <p>مفيش منتجات متسجلة لسه. ضيف كل الأصناف الأول من صفحة المنتجات وبعدين ادخل هنا سجّل كميات الجرد الافتتاحي مرة واحدة.</p>
          <a class="btn" href="/products">رجوع للمنتجات</a>
        </div>
      `
    }));
  }

  const rows = products.map((p) => {
    const unitDisplay = p.major_unit_id
      ? `${escapeHtml(p.major_unit_name)} (${p.major_factor} ${escapeHtml(p.minor_unit_name)})`
      : escapeHtml(p.minor_unit_name);

    const qtyControls = p.major_unit_id
      ? `<div class="dual-qty-inputs">
          <label>${escapeHtml(p.major_unit_name)} <input type="number" name="major_${p.id}" min="0" step="1" value="${escapeHtml(form.major[p.id] ?? '')}" placeholder="0"></label>
          <label>${escapeHtml(p.minor_unit_name)} <input type="number" name="minor_${p.id}" min="0" step="1" value="${escapeHtml(form.minor[p.id] ?? '')}" placeholder="0"></label>
        </div>`
      : `<div class="dual-qty-inputs">
          <label>${escapeHtml(p.minor_unit_name)} <input type="number" name="minor_${p.id}" min="0" step="1" value="${escapeHtml(form.minor[p.id] ?? '')}" placeholder="0"></label>
        </div>`;

    return `
      <tr>
        <td><strong>${escapeHtml(p.name)}</strong></td>
        <td>${p.company ? escapeHtml(p.company) : '—'}</td>
        <td>${unitDisplay}</td>
        <td class="money">${formatMoney(p.minor_purchase_price)}</td>
        <td class="money">${formatMoney(p.minor_sale_price)}</td>
        <td>${qtyControls}</td>
      </tr>`;
  }).join('');

  res.send(renderPage({
    title: 'الأرصدة الافتتاحية',
    active: '/products',
    settings,
    content: `
      <header class="page-head">
        <div>
          <h1>الأرصدة الافتتاحية للمخزون</h1>
          <p class="muted">شاشة جرد أول المدة — تظهر مرة واحدة فقط عند بداية التشغيل</p>
        </div>
      </header>

      ${renderErrors(errors)}

      <div class="alert-warning">
        تنبيه مهم: كل خانات الأسماء والوحدات والأسعار مقفولة للمراجعة فقط، ومفتوح إدخال الكميات (أعداد صحيحة فقط). بمجرد الحفظ الشاشة دي بتتقفل ومش هتفتح تاني.
      </div>

      <section class="card table-card">
        <form method="post" action="/products/opening-stock" onsubmit="return confirm('متأكد إن كل الكميات الافتتاحية صح؟ الشاشة دي بتتحفظ مرة واحدة بس!')">
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th>الشركة</th>
                  <th>الوحدة</th>
                  <th>سعر الشراء (للصغرى)</th>
                  <th>سعر البيع (للصغرى)</th>
                  <th>الكمية الافتتاحية</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
          <div class="form-actions" style="margin-top:16px">
            <button type="submit" class="btn">اعتماد الأرصدة الافتتاحية نهائيًا</button>
            <a class="btn btn-secondary" href="/products">رجوع</a>
          </div>
        </form>
      </section>
    `
  }));
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1'
    ? 'تمت إضافة المنتج بكمية 0.'
    : (req.query.updated === '1' ? 'اتحفظت تعديلات المنتج.' : '');
  renderProductsPage(req, res, {
    notice,
    search: String(req.query.q || '').trim(),
    filter: req.query.filter === 'low' ? 'low' : 'all'
  });
});

router.post('/', (req, res) => {
  const form = {
    name: String(req.body.name || '').trim(),
    company: String(req.body.company || '').trim(),
    main_supplier_id: String(req.body.main_supplier_id || '').trim(),
    low_stock_threshold: String(req.body.low_stock_threshold ?? '5').trim(),
    minor_unit_id: String(req.body.minor_unit_id || '').trim(),
    minor_purchase_price: String(req.body.minor_purchase_price || '').trim(),
    minor_sale_price: String(req.body.minor_sale_price || '').trim(),
    major_unit_id: String(req.body.major_unit_id || '').trim(),
    major_factor: String(req.body.major_factor || '').trim(),
    major_purchase_price: String(req.body.major_purchase_price || '').trim(),
    major_sale_price: String(req.body.major_sale_price || '').trim()
  };

  const errors = [];
  const threshold = parseWholeQty(form.low_stock_threshold, { min: 0 });
  if (threshold === null) errors.push('حد تنبيه نقص المخزون لازم يكون رقم صحيح 0 أو أكبر.');

  const minorPurchasePrice = parseMoney(form.minor_purchase_price);
  if (minorPurchasePrice === null || minorPurchasePrice <= 0) errors.push('اكتب سعر شراء صحيح للوحدة الصغرى أكبر من صفر.');

  const minorSalePrice = parseMoney(form.minor_sale_price);
  if (minorSalePrice === null || minorSalePrice <= 0) errors.push('اكتب سعر بيع صحيح للوحدة الصغرى أكبر من صفر.');

  let majorFactor = null;
  let majorPurchasePrice = null;
  let majorSalePrice = null;

  if (form.major_unit_id) {
    majorFactor = parseWholeQty(form.major_factor, { min: 2 });
    if (majorFactor === null) errors.push('العدد داخل الوحدة الكبرى لازم يكون رقم صحيح 2 على الأقل.');
    if (form.major_purchase_price) {
      majorPurchasePrice = parseMoney(form.major_purchase_price);
      if (majorPurchasePrice === null || majorPurchasePrice <= 0) errors.push('سعر شراء الوحدة الكبرى غير صحيح.');
    }
    if (form.major_sale_price) {
      majorSalePrice = parseMoney(form.major_sale_price);
      if (majorSalePrice === null || majorSalePrice <= 0) errors.push('سعر بيع الوحدة الكبرى غير صحيح.');
    }
  }

  if (errors.length) {
    return renderProductsPage(req, res, { form, errors });
  }

  try {
    productsService.createProduct({
      name: form.name,
      company: form.company,
      mainSupplierId: form.main_supplier_id || null,
      minorUnitId: form.minor_unit_id,
      minorPurchasePrice,
      minorSalePrice,
      majorUnitId: form.major_unit_id || null,
      majorFactor,
      majorPurchasePrice,
      majorSalePrice,
      lowStockThreshold: threshold
    });
    res.redirect('/products?saved=1');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderProductsPage(req, res, { form, errors: [error.userMessage] });
  }
});

router.post('/units/quick', (req, res) => {
  try {
    const unit = unitsService.createUnit(req.body.name);
    res.json({ id: unit.id, name: unit.name, existing: Boolean(unit.existing) });
  } catch (error) {
    if (!error.userMessage) throw error;
    res.status(400).json({ error: error.userMessage });
  }
});

router.post('/quick', (req, res) => {
  try {
    const minorPurchasePrice = parseMoney(req.body.minor_purchase_price);
    const minorSalePrice = parseMoney(req.body.minor_sale_price);
    const threshold = req.body.low_stock_threshold === '' || req.body.low_stock_threshold === undefined
      ? 5
      : parseWholeQty(req.body.low_stock_threshold, { min: 0 });
    const majorUnitId = String(req.body.major_unit_id || '').trim() || null;
    const majorFactor = majorUnitId ? parseWholeQty(req.body.major_factor, { min: 2 }) : null;
    const majorPurchasePrice = majorUnitId && req.body.major_purchase_price
      ? parseMoney(req.body.major_purchase_price)
      : null;
    const majorSalePrice = majorUnitId && req.body.major_sale_price
      ? parseMoney(req.body.major_sale_price)
      : null;

    const product = productsService.createProduct({
      name: req.body.name,
      company: req.body.company || '',
      mainSupplierId: req.body.main_supplier_id || null,
      minorUnitId: req.body.minor_unit_id,
      minorPurchasePrice,
      minorSalePrice,
      majorUnitId,
      majorFactor,
      majorPurchasePrice,
      majorSalePrice,
      lowStockThreshold: threshold === null ? -1 : threshold
    });

    res.json({ product });
  } catch (error) {
    if (!error.userMessage) throw error;
    res.status(400).json({ error: error.userMessage });
  }
});

router.post('/:id/major-unit', (req, res) => {
  try {
    let majorUnitId = String(req.body.major_unit_id || '').trim();
    const newUnitName = String(req.body.new_unit_name || '').trim();
    if (!majorUnitId && newUnitName) {
      const created = unitsService.createUnit(newUnitName);
      majorUnitId = String(created.id);
    }

    const majorFactor = parseWholeQty(req.body.major_factor, { min: 2 });
    const majorPurchasePrice = req.body.major_purchase_price
      ? parseMoney(req.body.major_purchase_price)
      : null;
    const majorSalePrice = req.body.major_sale_price
      ? parseMoney(req.body.major_sale_price)
      : null;

    const product = productsService.defineMajorUnit(req.params.id, {
      majorUnitId,
      majorFactor,
      majorPurchasePrice,
      majorSalePrice
    });

    res.json({ product });
  } catch (error) {
    if (!error.userMessage) throw error;
    res.status(400).json({ error: error.userMessage });
  }
});

router.get('/:id/edit', (req, res, next) => {
  const product = productsService.getProduct(req.params.id);
  if (!product) return next();

  renderEditPage(req, res, product, {
    form: {
      name: product.name,
      company: product.company,
      main_supplier_id: product.main_supplier_id || '',
      low_stock_threshold: String(product.low_stock_threshold),
      minor_purchase_price: moneyInput(product.minor_purchase_price),
      minor_sale_price: moneyInput(product.minor_sale_price),
      major_purchase_price: product.major_purchase_price ? moneyInput(product.major_purchase_price) : '',
      major_sale_price: product.major_sale_price ? moneyInput(product.major_sale_price) : '',
      new_major_unit_id: '',
      new_major_factor: '',
      new_major_purchase_price: '',
      new_major_sale_price: ''
    }
  });
});

router.post('/:id/edit', (req, res, next) => {
  const product = productsService.getProduct(req.params.id);
  if (!product) return next();

  const form = {
    name: String(req.body.name || '').trim(),
    company: String(req.body.company || '').trim(),
    main_supplier_id: String(req.body.main_supplier_id || '').trim(),
    low_stock_threshold: String(req.body.low_stock_threshold ?? '5').trim(),
    minor_purchase_price: String(req.body.minor_purchase_price || '').trim(),
    minor_sale_price: String(req.body.minor_sale_price || '').trim(),
    major_purchase_price: String(req.body.major_purchase_price || '').trim(),
    major_sale_price: String(req.body.major_sale_price || '').trim(),
    new_major_unit_id: String(req.body.new_major_unit_id || '').trim(),
    new_major_factor: String(req.body.new_major_factor || '').trim(),
    new_major_purchase_price: String(req.body.new_major_purchase_price || '').trim(),
    new_major_sale_price: String(req.body.new_major_sale_price || '').trim()
  };

  const errors = [];
  const threshold = parseWholeQty(form.low_stock_threshold, { min: 0 });
  if (threshold === null) errors.push('حد التنبيه لازم يكون رقم صحيح 0 أو أكبر.');

  const minorPurchasePrice = parseMoney(form.minor_purchase_price);
  if (minorPurchasePrice === null || minorPurchasePrice <= 0) errors.push('سعر الشراء للوحدة الصغرى غير صحيح.');

  const minorSalePrice = parseMoney(form.minor_sale_price);
  if (minorSalePrice === null || minorSalePrice <= 0) errors.push('سعر البيع للوحدة الصغرى غير صحيح.');

  let majorPurchasePrice = null;
  let majorSalePrice = null;

  if (product.major_unit_id) {
    majorPurchasePrice = parseMoney(form.major_purchase_price);
    if (majorPurchasePrice === null || majorPurchasePrice <= 0) errors.push('سعر الشراء للوحدة الكبرى غير صحيح.');

    majorSalePrice = parseMoney(form.major_sale_price);
    if (majorSalePrice === null || majorSalePrice <= 0) errors.push('سعر البيع للوحدة الكبرى غير صحيح.');
  }

  if (errors.length) {
    return renderEditPage(req, res, product, { form, errors });
  }

  try {
    productsService.updateProduct(product.id, {
      name: form.name,
      company: form.company,
      mainSupplierId: form.main_supplier_id || null,
      minorPurchasePrice,
      minorSalePrice,
      majorPurchasePrice,
      majorSalePrice,
      lowStockThreshold: threshold
    });

    if (!product.major_unit_id && form.new_major_unit_id) {
      const factor = parseWholeQty(form.new_major_factor, { min: 2 });
      const newMajBuy = form.new_major_purchase_price ? parseMoney(form.new_major_purchase_price) : null;
      const newMajSell = form.new_major_sale_price ? parseMoney(form.new_major_sale_price) : null;
      productsService.defineMajorUnit(product.id, {
        majorUnitId: form.new_major_unit_id,
        majorFactor: factor,
        majorPurchasePrice: newMajBuy,
        majorSalePrice: newMajSell
      });
    }

    res.redirect('/products?updated=1');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderEditPage(req, res, product, { form, errors: [error.userMessage] });
  }
});

router.get('/opening-stock', (req, res) => {
  const notice = req.query.saved === '1' ? 'تم اعتماد الأرصدة الافتتاحية للمخزون بنجاح.' : '';
  renderOpeningPage(req, res, { notice });
});

router.post('/opening-stock', (req, res) => {
  if (res.locals.settings.opening_stock_done) {
    return res.redirect('/products/opening-stock');
  }

  const products = productsService.listProducts();
  const form = { major: {}, minor: {} };
  const entries = [];
  const errors = [];

  for (const p of products) {
    const minorRaw = String(req.body[`minor_${p.id}`] ?? '').trim();
    const majorRaw = String(req.body[`major_${p.id}`] ?? '').trim();
    form.minor[p.id] = minorRaw;
    form.major[p.id] = majorRaw;

    const minorQty = minorRaw === '' ? 0 : parseWholeQty(minorRaw, { min: 0 });
    const majorQty = p.major_unit_id ? (majorRaw === '' ? 0 : parseWholeQty(majorRaw, { min: 0 })) : 0;

    if (minorQty === null || majorQty === null) {
      errors.push(`الكمية الافتتاحية للمنتج "${p.name}" لازم تكون رقم صحيح 0 أو أكبر (بدون كسور).`);
      continue;
    }

    entries.push({ productId: p.id, majorQty, minorQty });
  }

  if (errors.length) {
    return renderOpeningPage(req, res, { form, errors });
  }

  try {
    productsService.applyOpeningStock(entries);
    res.redirect('/products/opening-stock?saved=1');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderOpeningPage(req, res, { form, errors: [error.userMessage] });
  }
});

module.exports = router;
