(function () {
  function getCellSortValue(row, colIndex) {
    const cell = row.cells[colIndex];
    if (!cell) return '';
    return cell.dataset.sortValue !== undefined
      ? cell.dataset.sortValue
      : cell.textContent.trim();
  }

  function compareValues(rawA, rawB, sortType, dir) {
    if (sortType === 'number') {
      const strA = String(rawA).trim();
      const strB = String(rawB).trim();
      const na = strA === '' ? NaN : Number(strA);
      const nb = strB === '' ? NaN : Number(strB);
      const aIsNaN = Number.isNaN(na);
      const bIsNaN = Number.isNaN(nb);
      if (aIsNaN && bIsNaN) return 0;
      if (aIsNaN) return 1;
      if (bIsNaN) return -1;
      return (na - nb) * dir;
    }

    if (sortType === 'date') {
      return String(rawA).localeCompare(String(rawB)) * dir;
    }

    return String(rawA).localeCompare(String(rawB), 'ar') * dir;
  }

  function initSortableTable(table) {
    const tbody = table.tBodies[0] || table.querySelector('tbody');
    if (!tbody) return;

    const initialRows = Array.from(tbody.children).filter((el) => el.tagName === 'TR');
    initialRows.forEach((tr, idx) => {
      tr.dataset.origIdx = String(idx);
    });

    const headers = Array.from(table.querySelectorAll('thead th[data-sort]'));
    headers.forEach((th) => {
      const colIndex = th.cellIndex;
      const sortType = th.dataset.sort || 'text';
      const labelText = th.textContent.trim();

      th.tabIndex = 0;
      th.setAttribute('role', 'button');
      th.setAttribute('aria-sort', 'none');
      th.setAttribute('aria-label', labelText + ' — اضغط للترتيب');

      if (!th.querySelector('.sort-indicator')) {
        const indicator = document.createElement('span');
        indicator.className = 'sort-indicator';
        indicator.setAttribute('aria-hidden', 'true');
        th.appendChild(indicator);
      }

      function handleSort(event) {
        if (event.type === 'keydown') {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
        }

        const current = th.getAttribute('aria-sort') || 'none';
        const next = current === 'none'
          ? 'ascending'
          : (current === 'ascending' ? 'descending' : 'none');

        headers.forEach((sibling) => {
          sibling.setAttribute('aria-sort', 'none');
        });
        th.setAttribute('aria-sort', next);

        const rows = Array.from(tbody.children).filter((el) => el.tagName === 'TR');

        if (next === 'none') {
          rows.sort((a, b) => Number(a.dataset.origIdx) - Number(b.dataset.origIdx));
        } else {
          const dir = next === 'ascending' ? 1 : -1;
          rows.sort((a, b) => {
            const cmp = compareValues(
              getCellSortValue(a, colIndex),
              getCellSortValue(b, colIndex),
              sortType,
              dir
            );
            if (cmp !== 0) return cmp;
            return Number(a.dataset.origIdx) - Number(b.dataset.origIdx);
          });
        }

        const fragment = document.createDocumentFragment();
        rows.forEach((tr) => fragment.appendChild(tr));
        tbody.appendChild(fragment);
      }

      th.addEventListener('click', handleSort);
      th.addEventListener('keydown', handleSort);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('table[data-sortable]').forEach(initSortableTable);
  });
})();
