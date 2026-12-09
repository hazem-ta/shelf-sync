(function () {
  const STATIC_ACTIONS = [
    { label: 'فاتورة بيع جديدة', href: '/sales/new', meta: 'إجراء سريع' },
    { label: 'فاتورة توريد جديدة', href: '/purchases/new', meta: 'إجراء سريع' },
    { label: 'مرتجع بيع', href: '/returns/sales/new', meta: 'إجراء سريع' },
    { label: 'المنتجات', href: '/products', meta: 'شاشة' },
    { label: 'العملاء', href: '/customers', meta: 'شاشة' },
    { label: 'الموردين', href: '/suppliers', meta: 'شاشة' },
    { label: 'الخزن والمصاريف', href: '/safes', meta: 'شاشة' },
    { label: 'التقارير', href: '/reports', meta: 'شاشة' },
    { label: 'الإعدادات', href: '/backup', meta: 'شاشة' }
  ];

  const dialog = document.getElementById('command-palette');
  const input = document.getElementById('cp-input');
  const list = document.getElementById('cp-list');
  const statusEl = document.getElementById('cp-status');

  let previousFocus = null;
  let activeIndex = -1;
  let currentController = null;
  let debounceTimer = null;

  function normalizeText(value) {
    return String(value == null ? '' : value)
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function filterStaticActions(query) {
    const norm = normalizeText(query);
    if (!norm) return STATIC_ACTIONS.slice();
    return STATIC_ACTIONS.filter((action) => (
      normalizeText(action.label + ' ' + action.meta).includes(norm)
    ));
  }

  function getOptionItems() {
    if (!list) return [];
    return Array.from(list.querySelectorAll('.cp-item'));
  }

  function setActiveIndex(nextIndex) {
    const items = getOptionItems();
    if (!items.length || nextIndex < 0 || nextIndex >= items.length) {
      activeIndex = -1;
      items.forEach((item) => {
        item.classList.remove('is-active');
        item.setAttribute('aria-selected', 'false');
      });
      if (input) input.removeAttribute('aria-activedescendant');
      return;
    }

    activeIndex = nextIndex;
    items.forEach((item, idx) => {
      const isActive = idx === activeIndex;
      item.classList.toggle('is-active', isActive);
      item.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    const activeItem = items[activeIndex];
    if (input && activeItem.id) {
      input.setAttribute('aria-activedescendant', activeItem.id);
    }
    activeItem.scrollIntoView({ block: 'nearest' });
  }

  function createOptionEl(item, optionIdx) {
    const anchor = document.createElement('a');
    anchor.className = 'cp-item';
    anchor.id = 'cp-opt-' + optionIdx;
    anchor.setAttribute('role', 'option');
    anchor.setAttribute('aria-selected', 'false');
    anchor.href = item.href || '#';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'cp-item-label';
    labelSpan.textContent = item.label || '';
    anchor.appendChild(labelSpan);

    if (item.meta) {
      const metaSpan = document.createElement('span');
      metaSpan.className = 'cp-item-meta';
      metaSpan.textContent = item.meta;
      anchor.appendChild(metaSpan);
    }

    return anchor;
  }

  function appendGroup(fragment, title, items, optionState) {
    if (!items || !items.length) return;

    const groupEl = document.createElement('div');
    groupEl.className = 'cp-group';
    groupEl.setAttribute('role', 'group');

    if (title) {
      const titleEl = document.createElement('div');
      titleEl.className = 'cp-group-title';
      titleEl.textContent = title;
      groupEl.appendChild(titleEl);
    }

    items.forEach((rawItem) => {
      const normalizedItem = {
        label: rawItem.label || rawItem.title || rawItem.name || '',
        meta: rawItem.meta || rawItem.subtitle || '',
        href: rawItem.href || rawItem.url || '#'
      };
      const optEl = createOptionEl(normalizedItem, optionState.count);
      optionState.count += 1;
      groupEl.appendChild(optEl);
    });

    fragment.appendChild(groupEl);
  }

  function appendEmptyState(fragment, query, optionState) {
    const emptyWrap = document.createElement('div');
    emptyWrap.className = 'cp-empty';

    const emptyText = document.createElement('p');
    emptyText.className = 'cp-empty-text';
    emptyText.textContent = 'مفيش نتائج';
    emptyWrap.appendChild(emptyText);

    const encoded = encodeURIComponent(query);
    const fallbacks = [
      { label: 'البحث في فواتير البيع عن «' + query + '»', href: '/sales?q=' + encoded, meta: 'بحث' },
      { label: 'البحث في المنتجات عن «' + query + '»', href: '/products?q=' + encoded, meta: 'بحث' },
      { label: 'البحث في العملاء عن «' + query + '»', href: '/customers?q=' + encoded, meta: 'بحث' }
    ];

    const fallbackList = document.createElement('div');
    fallbackList.className = 'cp-fallbacks';
    fallbacks.forEach((item) => {
      const optEl = createOptionEl(item, optionState.count);
      optionState.count += 1;
      fallbackList.appendChild(optEl);
    });
    emptyWrap.appendChild(fallbackList);

    fragment.appendChild(emptyWrap);
  }

  function renderResults(staticMatches, serverGroups, query, isLoading) {
    if (!list) return;

    const fragment = document.createDocumentFragment();
    const optionState = { count: 0 };

    if (staticMatches.length) {
      appendGroup(fragment, query ? 'إجراءات وشاشات' : 'وصول سريع', staticMatches, optionState);
    }

    const groups = Array.isArray(serverGroups) ? serverGroups : [];
    groups.forEach((group) => {
      const groupItems = Array.isArray(group && group.items) ? group.items : [];
      if (groupItems.length) {
        appendGroup(fragment, group.label || group.title || '', groupItems, optionState);
      }
    });

    const matchCount = optionState.count;

    if (query && query.length >= 2 && matchCount === 0 && !isLoading) {
      appendEmptyState(fragment, query, optionState);
    }

    list.replaceChildren(fragment);
    setActiveIndex(-1);

    if (statusEl) {
      if (isLoading && matchCount === 0) {
        statusEl.textContent = 'جاري البحث…';
      } else if (matchCount === 0) {
        statusEl.textContent = 'مفيش نتائج';
      } else {
        statusEl.textContent = 'عدد النتائج: ' + matchCount;
      }
    }
  }

  function cancelPendingSearch() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (currentController) {
      currentController.abort();
      currentController = null;
    }
  }

  function handleInput() {
    if (!input) return;
    const rawValue = input.value;
    const q = rawValue.trim();
    const staticMatches = filterStaticActions(q);

    cancelPendingSearch();

    if (q.length < 2) {
      renderResults(staticMatches, [], q, false);
      return;
    }

    renderResults(staticMatches, [], q, true);

    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const controller = new AbortController();
      currentController = controller;

      fetch('/search.json?q=' + encodeURIComponent(q), {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      })
        .then((res) => {
          if (!res.ok) throw new Error('Search request failed');
          return res.json();
        })
        .then((data) => {
          if (controller.signal.aborted || !dialog || !dialog.open || input.value.trim() !== q) {
            return;
          }
          const groups = Array.isArray(data && data.groups)
            ? data.groups
            : (Array.isArray(data) ? data : []);
          renderResults(staticMatches, groups, q, false);
        })
        .catch((err) => {
          if (err && err.name === 'AbortError') return;
          if (!dialog || !dialog.open || input.value.trim() !== q) return;
          renderResults(staticMatches, [], q, false);
        })
        .finally(() => {
          if (currentController === controller) {
            currentController = null;
          }
        });
    }, 220);
  }

  function open() {
    if (!dialog || !input) return;

    if (!dialog.open) {
      previousFocus = document.activeElement;
      dialog.showModal();
    }

    input.focus();
    input.select();

    const q = input.value.trim();
    if (q.length >= 2) {
      handleInput();
    } else {
      renderResults(filterStaticActions(q), [], q, false);
    }
  }

  function close() {
    cancelPendingSearch();
    if (dialog && dialog.open) {
      dialog.close();
    }
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
    previousFocus = null;
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-open-palette]')) {
      event.preventDefault();
      open();
      return;
    }
    if (event.target.closest('[data-close-palette]')) {
      event.preventDefault();
      close();
    }
  });

  if (dialog) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        close();
      }
    });

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });

    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }

      const items = getOptionItems();
      if (!items.length) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = activeIndex < items.length - 1 ? activeIndex + 1 : 0;
        setActiveIndex(next);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prev = activeIndex > 0 ? activeIndex - 1 : items.length - 1;
        setActiveIndex(prev);
      } else if (event.key === 'Home') {
        event.preventDefault();
        setActiveIndex(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        setActiveIndex(items.length - 1);
      } else if (event.key === 'Enter') {
        const target = (activeIndex >= 0 && items[activeIndex]) ? items[activeIndex] : items[0];
        if (target && target.getAttribute('href')) {
          event.preventDefault();
          window.location.href = target.getAttribute('href');
        }
      }
    });
  }

  if (input) {
    input.addEventListener('input', handleInput);
  }

  window.ShopPalette = { open, close };
})();
