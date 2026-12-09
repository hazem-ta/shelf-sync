(function () {
  let comboUid = 0;

  function normalizeArabic(value) {
    return String(value ?? '')
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/\u0640/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function getSelectLabel(select) {
    const labelEl = select.closest('label');
    if (labelEl) {
      const parts = [];
      labelEl.childNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push(node.textContent);
        } else if (node.nodeType === Node.ELEMENT_NODE && node.classList.contains('field-label')) {
          parts.push(node.textContent);
        }
      });
      const text = parts.join(' ').replace(/\s+/g, ' ').replace(/\s*\*+\s*$/, '').trim();
      if (text) return text;
    }
    return select.dataset.placeholder || 'بحث واختيار';
  }

  function enhanceSelect(select) {
    if (!select || select.dataset.searchableReady === '1') return;
    select.dataset.searchableReady = '1';

    const uid = ++comboUid;
    const listId = 'combo-list-' + uid;
    const ariaLabel = getSelectLabel(select);

    const wrap = document.createElement('div');
    wrap.className = 'combo-wrap';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'combo-input';
    input.autocomplete = 'off';
    input.placeholder = select.dataset.placeholder || 'اكتب للبحث أو اختار...';
    input.setAttribute('aria-label', ariaLabel);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listId);
    input.setAttribute('aria-autocomplete', 'list');

    const list = document.createElement('div');
    list.id = listId;
    list.className = 'combo-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', ariaLabel);
    list.hidden = true;

    select.classList.add('combo-native');
    select.tabIndex = -1;
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(input);
    wrap.appendChild(select);

    let activeIndex = -1;

    function getHost() {
      return wrap.closest('dialog') || document.body;
    }

    function positionList() {
      if (list.hidden) return;
      if (!input.isConnected) {
        closeList();
        list.remove();
        return;
      }
      const rect = input.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(Math.max(rect.width, 280), vw - 16);
      const left = Math.max(8, Math.min(rect.right - width, vw - width - 8));
      const spaceBelow = vh - rect.bottom - 12;
      const spaceAbove = rect.top - 12;

      list.style.width = `${width}px`;
      list.style.left = `${left}px`;

      if (spaceBelow >= 200 || spaceBelow >= spaceAbove) {
        list.style.top = `${rect.bottom + 4}px`;
        list.style.bottom = '';
        list.style.maxHeight = `${Math.max(120, Math.min(280, spaceBelow))}px`;
      } else {
        list.style.bottom = `${vh - rect.top + 4}px`;
        list.style.top = '';
        list.style.maxHeight = `${Math.max(120, Math.min(280, spaceAbove))}px`;
      }
    }

    function openList() {
      const host = getHost();
      if (list.parentNode !== host) {
        host.appendChild(list);
      }
      if (list.hidden) {
        list.hidden = false;
        window.addEventListener('scroll', positionList, { capture: true, passive: true });
        window.addEventListener('resize', positionList);
      }
      input.setAttribute('aria-expanded', 'true');
      positionList();
    }

    function closeList() {
      if (!list.hidden) {
        list.hidden = true;
        window.removeEventListener('scroll', positionList, { capture: true });
        window.removeEventListener('resize', positionList);
      }
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function syncInputFromSelect() {
      const opt = select.selectedOptions[0];
      input.value = opt && opt.value !== '' ? opt.textContent.trim() : '';
    }

    function renderList(showAll = false) {
      const q = showAll ? '' : normalizeArabic(input.value);
      const opts = Array.from(select.options).filter((opt) => {
        if (!q) return true;
        if (opt.value === '') return false;
        return normalizeArabic(opt.textContent).includes(q);
      });

      list.innerHTML = '';
      activeIndex = -1;

      if (!opts.length) {
        const empty = document.createElement('div');
        empty.className = 'combo-empty';
        empty.textContent = select.options.length <= 1
          ? 'لا توجد أصناف أو عناصر متاحة'
          : 'مفيش نتائج مطابقة';
        list.appendChild(empty);
      } else {
        opts.slice(0, 80).forEach((opt, idx) => {
          const item = document.createElement('button');
          item.type = 'button';
          item.id = 'combo-opt-' + uid + '-' + idx;
          item.className = 'combo-item' + (opt.value === select.value ? ' is-selected' : '');
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', opt.value === select.value ? 'true' : 'false');
          item.textContent = opt.textContent;
          item.dataset.value = opt.value;
          item.addEventListener('mousedown', (e) => {
            e.preventDefault();
            chooseOption(opt.value);
          });
          list.appendChild(item);
        });
        if (!showAll && q) {
          activeIndex = 0;
          highlight(0);
        }
      }

      openList();
    }

    function chooseOption(value) {
      select.value = value;
      syncInputFromSelect();
      closeList();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function highlight(index) {
      const items = list.querySelectorAll('.combo-item');
      items.forEach((el, idx) => {
        el.classList.toggle('is-active', idx === index);
      });
      if (items[index]) {
        input.setAttribute('aria-activedescendant', items[index].id);
        items[index].scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    input.addEventListener('focus', () => {
      renderList(true);
      if (input.value) input.select();
    });

    input.addEventListener('click', () => {
      if (list.hidden) renderList(true);
    });

    input.addEventListener('input', () => {
      renderList(false);
    });

    input.addEventListener('keydown', (e) => {
      const items = list.querySelectorAll('.combo-item');
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (list.hidden) renderList(true);
        const nextItems = list.querySelectorAll('.combo-item');
        if (nextItems.length) {
          activeIndex = (activeIndex + 1) % nextItems.length;
          highlight(activeIndex);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length) {
          activeIndex = activeIndex <= 0 ? items.length - 1 : activeIndex - 1;
          highlight(activeIndex);
        }
      } else if (e.key === 'Enter') {
        if (!list.hidden) {
          e.preventDefault();
          const target = items[activeIndex >= 0 ? activeIndex : 0];
          if (target) {
            chooseOption(target.dataset.value);
          } else {
            closeList();
          }
        }
      } else if (e.key === 'Escape') {
        closeList();
        syncInputFromSelect();
      }
    });

    input.addEventListener('blur', () => {
      setTimeout(() => {
        closeList();
        if (!input.value.trim()) {
          const emptyOpt = Array.from(select.options).find((o) => o.value === '');
          if (emptyOpt) select.value = '';
        }
        syncInputFromSelect();
      }, 150);
    });

    select.addEventListener('searchable:sync', syncInputFromSelect);
    select.addEventListener('searchable:focus', () => {
      input.focus();
    });

    syncInputFromSelect();
  }

  function initAll(root = document) {
    root.querySelectorAll('select[data-searchable]').forEach(enhanceSelect);
  }

  window.ShopSearchable = { enhanceSelect, initAll };
  document.addEventListener('DOMContentLoaded', () => initAll());
})();
