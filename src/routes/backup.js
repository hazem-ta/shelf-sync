const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const Database = require('better-sqlite3');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { dataDir } = require('../lib/paths');
const {
  BACKUP_PATTERN,
  localStamp,
  localDisplay,
  readInfo,
  writeInfo,
  getBackupDir,
  backupLabel
} = require('../lib/backup');

const router = express.Router();

const pendingPath = path.join(dataDir, 'restore-pending.db');

function removeIfExists(filePath) {
  try {
    fs.rmSync(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function driveRoot(letter) {
  return `${letter}:\\`;
}

function listDrives() {
  const drives = [];

  for (let code = 65; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    const root = driveRoot(letter);

    try {
      if (fs.statSync(root).isDirectory()) drives.push({ letter, root });
    } catch (error) {
      // Drive is not available.
    }
  }

  return drives;
}

function listBackupsIn(dir) {
  try {
    return fs.readdirSync(dir)
      .filter((name) => BACKUP_PATTERN.test(name))
      .map((name) => {
        const fullPath = path.join(dir, name);
        const stats = fs.statSync(fullPath);
        return { name, fullPath, size: stats.size };
      })
      .sort((a, b) => b.name.localeCompare(a.name));
  } catch (error) {
    return [];
  }
}

// "2026-12-06 07:15" reads backwards in an RTL paragraph, so use words.
function displayStamp(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(value || ''));
  return match
    ? `${match[3]}-${match[2]}-${match[1]} الساعة ${match[4]}:${match[5]}`
    : String(value || '');
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
  return `${Math.max(1, Math.round(bytes / 1024))} ك.ب`;
}

function resolveBackupPath(dirValue, file) {
  if (!BACKUP_PATTERN.test(file)) return null;

  const dir = path.resolve(String(dirValue || ''));
  let stats;

  try {
    stats = fs.statSync(dir);
  } catch (error) {
    return null;
  }

  if (!stats.isDirectory()) return null;

  const fullPath = path.join(dir, file);
  if (path.dirname(fullPath) !== dir) return null;
  if (!fs.existsSync(fullPath)) return null;

  return fullPath;
}

function validateBackup(filePath) {
  const check = new Database(filePath, { fileMustExist: true });

  try {
    const integrity = check.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error('backup integrity check failed');

    const tables = new Set(
      check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name)
    );

    for (const table of ['settings', 'units', 'products', 'sales', 'purchases', 'safe_transfers', 'schema_migrations']) {
      if (!tables.has(table)) throw new Error(`backup is missing table: ${table}`);
    }

    check.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    check.close();
    removeIfExists(`${filePath}-wal`);
    removeIfExists(`${filePath}-shm`);
  }
}

function resolveBrowseDir(requested) {
  let candidate = requested ? path.resolve(String(requested)) : path.resolve(getBackupDir());

  while (candidate) {
    try {
      if (fs.statSync(candidate).isDirectory()) return candidate;
    } catch (error) {
      // Walk up until an existing directory is found.
    }

    const parent = path.dirname(candidate);
    if (parent === candidate) break;
    candidate = parent;
  }

  const home = os.homedir();
  try {
    if (fs.statSync(home).isDirectory()) return home;
  } catch (error) {
    // Fallback to available drives below.
  }

  const drives = listDrives();
  if (drives.length) return drives[0].root;

  return path.resolve('.');
}

function buildBreadcrumbs(dirPath) {
  const resolved = path.resolve(dirPath);
  const parsed = path.parse(resolved);
  const rootLabel = parsed.root.replace(/[\\/]+$/, '') || parsed.root;
  const crumbs = [{ label: rootLabel, path: parsed.root }];
  const rest = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);

  let current = parsed.root;
  for (const segment of rest) {
    current = path.join(current, segment);
    crumbs.push({ label: segment, path: current });
  }

  return crumbs;
}

function getQuickPlaces() {
  const candidates = [
    { label: 'المستندات', path: path.join(os.homedir(), 'Documents') },
    { label: 'سطح المكتب', path: path.join(os.homedir(), 'Desktop') },
    { label: 'التنزيلات', path: path.join(os.homedir(), 'Downloads') }
  ];

  const places = candidates.filter((place) => {
    try {
      return fs.statSync(place.path).isDirectory();
    } catch (error) {
      return false;
    }
  });

  return places.concat(
    listDrives().map((drive) => ({
      label: `قرص ${drive.letter}:`,
      path: drive.root
    }))
  );
}

function renderBackupPage(req, res, { errors = [], notice = '' } = {}) {
  const drives = listDrives();
  const backupDir = getBackupDir();
  const info = readInfo();

  const sources = [];
  const seen = new Set();

  function addSource(dir) {
    const resolved = path.resolve(dir);
    const key = resolved.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    sources.push(resolved);
  }

  addSource(backupDir);
  for (const drive of drives) addSource(drive.root);

  const restoreGroups = sources
    .map((dir) => ({ dir, files: listBackupsIn(dir) }))
    .filter((group) => group.files.length);

  const restoreRows = restoreGroups.map((group) => group.files.map((file) => `
    <tr>
      <td dir="ltr">${escapeHtml(group.dir)}</td>
      <td>${escapeHtml(backupLabel(file.name))}</td>
      <td class="row-actions">
        <a class="btn btn-small btn-secondary" href="/backup/restore?dir=${encodeURIComponent(group.dir)}&file=${encodeURIComponent(file.name)}">استعادة</a>
        <form method="post" action="/backup/delete" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تحذف النسخة الاحتياطية دي نهائيًا؟')">
          <input type="hidden" name="dir" value="${escapeHtml(group.dir)}">
          <input type="hidden" name="file" value="${escapeHtml(file.name)}">
          <button type="submit" class="btn btn-small btn-danger-soft">حذف</button>
        </form>
      </td>
    </tr>`).join('')).join('');

  const lastBackup = info && info.at && info.path ? `
    <div class="backup-status">
      <span class="backup-status-icon" aria-hidden="true">✓</span>
      <div>
        <strong>آخر نسخة: ${escapeHtml(displayStamp(info.at))}</strong>
        <span class="muted-small">${escapeHtml(path.basename(info.path))}</span>
      </div>
    </div>` : `
    <div class="backup-status is-empty">
      <span class="backup-status-icon" aria-hidden="true">!</span>
      <div>
        <strong>لسه ماعملتش نسخة احتياطية.</strong>
      </div>
    </div>`;

  res.send(renderPage({
    title: 'الإعدادات',
    active: '/backup',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>الإعدادات</h1>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-secondary" data-open-shortcuts>اختصارات الكيبورد (?)</button>
        </div>
      </header>

      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
      ${renderErrors(errors)}

      <div class="settings-grid">
        <section class="card" aria-labelledby="settings-title">
          <div class="card-head">
            <h2 id="settings-title">بيانات المحل</h2>
            <span class="muted-small">تظهر على الفاتورة</span>
          </div>
          <form method="post" action="/settings" class="form">
            <label>
              اسم المحل
              <input type="text" name="shop_name" maxlength="120" value="${escapeHtml(res.locals.settings.shop_name)}">
            </label>
            <label>
              العنوان
              <input type="text" name="shop_address" maxlength="200" value="${escapeHtml(res.locals.settings.shop_address)}">
            </label>
            <label>
              رقم الموبايل
              <input type="tel" name="shop_phone" maxlength="40" value="${escapeHtml(res.locals.settings.shop_phone)}">
            </label>
            <button type="submit" class="btn">حفظ البيانات</button>
          </form>
        </section>

        <section class="card" aria-labelledby="backup-title">
          <div class="card-head">
            <h2 id="backup-title">النسخ الاحتياطي</h2>
          </div>

          ${lastBackup}

          <div class="backup-folder-box">
            <div class="backup-folder-meta">
              <span class="muted-small">مكان حفظ النسخ</span>
              <code class="backup-path-text" dir="ltr">${escapeHtml(backupDir)}</code>
            </div>
            <button type="button" class="btn btn-secondary" id="open-folder-picker">اختار مكان النسخ</button>
          </div>
          <form method="post" action="/backup" class="backup-create-form">
            <button type="submit" class="btn backup-create-btn">اعمل نسخة احتياطية دلوقتي</button>
          </form>
        </section>

        <section class="card table-card span-full" aria-labelledby="restore-title">
          <div class="card-head">
            <h2 id="restore-title">استعادة من نسخة</h2>
            <span class="muted-small">هتستبدل البيانات الحالية بالنسخة المختارة</span>
          </div>
          <div class="backup-import-banner" id="import-dropzone">
            <div class="backup-import-copy">
              <span class="backup-import-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              </span>
              <div>
                <h3>استيراد نسخة احتياطية من جهاز تاني أو فلاشة</h3>
                <p class="muted-small">اختار ملف النسخة (<code>.db</code>) من الكمبيوتر أو اسحبه هنا، والبرنامج هيفحصه قبل الاستعادة.</p>
              </div>
            </div>
            <div class="backup-import-actions">
              <input type="file" id="import-backup-input" accept=".db,application/x-sqlite3,application/octet-stream" hidden>
              <button type="button" class="btn btn-lg backup-import-btn" id="import-backup-btn">استيراد ملف نسخة من الجهاز (.db)</button>
            </div>
          </div>
          <div class="alert-error" id="import-backup-error" role="alert" hidden style="margin:0 20px 16px"></div>
          ${restoreRows ? `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>المكان</th>
                    <th>تاريخ النسخة</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>${restoreRows}</tbody>
              </table>
            </div>` : '<div class="empty-state"><p>مفيش نسخ احتياطية لسه. تقدر تعمل نسخة جديدة أو تستورد ملف نسخة (.db) من الجهاز.</p></div>'}
        </section>
      </div>

      <dialog id="folder-picker-modal" class="shop-modal folder-picker-modal" aria-labelledby="fp-title" data-current-dir="${escapeHtml(backupDir)}">
        <div class="modal-head">
          <h3 id="fp-title">اختار مكان النسخ الاحتياطي</h3>
          <button type="button" class="btn btn-small btn-secondary" data-close-fp>إغلاق</button>
        </div>
        <div class="fp-layout">
          <aside class="fp-sidebar">
            <div class="fp-section-title">أماكن سريعة</div>
            <div id="fp-places" class="fp-places"></div>
          </aside>
          <div class="fp-main">
            <div class="fp-toolbar">
              <button type="button" class="btn btn-small btn-secondary" id="fp-up">لأعلى</button>
              <div id="fp-breadcrumbs" class="fp-breadcrumbs" dir="ltr"></div>
              <input type="search" id="fp-filter" placeholder="ابحث عن فولدر...">
              <button type="button" class="btn btn-small btn-secondary" id="fp-new-toggle">+ فولدر جديد</button>
            </div>
            <div id="fp-new-row" class="fp-new-folder-row" hidden style="display:none">
              <input type="text" id="fp-new-name" maxlength="80" placeholder="اسم الفولدر الجديد...">
              <button type="button" class="btn btn-small" id="fp-new-create">إنشاء</button>
            </div>
            <div id="fp-error" class="fp-error" role="alert" hidden></div>
            <div id="fp-list" class="fp-list"></div>
          </div>
        </div>
        <div class="fp-footer">
          <div class="fp-selected-wrap">
            <span class="muted-small">الفولدر المختار:</span>
            <code id="fp-current-path" class="fp-current-path" dir="ltr"></code>
          </div>
          <form method="post" action="/backup/folder" class="fp-footer-actions">
            <input type="hidden" name="dir" id="fp-selected-dir">
            <button type="submit" class="btn" id="fp-confirm">اختار الفولدر ده</button>
            <button type="button" class="btn btn-secondary" data-close-fp>إلغاء</button>
          </form>
        </div>
      </dialog>

      <script>
      (function () {
        const btn = document.getElementById('import-backup-btn');
        const input = document.getElementById('import-backup-input');
        const dropzone = document.getElementById('import-dropzone');
        const errBox = document.getElementById('import-backup-error');

        if (btn && input) {
          const defaultLabel = btn.textContent;
          let uploading = false;

          async function handleBackupFile(file) {
            if (!file || uploading) return;
            uploading = true;
            errBox.hidden = true;
            errBox.textContent = '';
            btn.disabled = true;
            btn.textContent = 'جارٍ فحص النسخة...';

            try {
              const res = await fetch('/backup/import', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/octet-stream',
                  'X-Backup-Filename': encodeURIComponent(file.name || '')
                },
                body: file
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok || !data.redirect) {
                errBox.textContent = data.error || 'الملف ده مش نسخة احتياطية صالحة للبرنامج.';
                errBox.hidden = false;
                btn.disabled = false;
                btn.textContent = defaultLabel;
                uploading = false;
                return;
              }
              window.location.href = data.redirect;
            } catch (error) {
              errBox.textContent = 'حصل خطأ أثناء قراءة الملف. جرّب تاني.';
              errBox.hidden = false;
              btn.disabled = false;
              btn.textContent = defaultLabel;
              uploading = false;
            }
          }

          btn.addEventListener('click', () => {
            input.value = '';
            input.click();
          });

          input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            if (file) handleBackupFile(file);
          });

          if (dropzone) {
            dropzone.addEventListener('dragover', (event) => {
              event.preventDefault();
              dropzone.classList.add('is-dragover');
            });

            dropzone.addEventListener('dragleave', (event) => {
              if (!dropzone.contains(event.relatedTarget)) {
                dropzone.classList.remove('is-dragover');
              }
            });

            dropzone.addEventListener('drop', (event) => {
              event.preventDefault();
              dropzone.classList.remove('is-dragover');
              const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
              if (file) handleBackupFile(file);
            });
          }
        }

        const openPickerBtn = document.getElementById('open-folder-picker');
        const modal = document.getElementById('folder-picker-modal');
        if (!openPickerBtn || !modal) return;

        const placesEl = document.getElementById('fp-places');
        const breadcrumbsEl = document.getElementById('fp-breadcrumbs');
        const listEl = document.getElementById('fp-list');
        const upBtn = document.getElementById('fp-up');
        const filterInput = document.getElementById('fp-filter');
        const newToggleBtn = document.getElementById('fp-new-toggle');
        const newRow = document.getElementById('fp-new-row');
        const newNameInput = document.getElementById('fp-new-name');
        const newCreateBtn = document.getElementById('fp-new-create');
        const fpError = document.getElementById('fp-error');
        const currentPathEl = document.getElementById('fp-current-path');
        const selectedDirInput = document.getElementById('fp-selected-dir');
        const confirmBtn = document.getElementById('fp-confirm');

        const initialBackupDir = modal.getAttribute('data-current-dir') || '';
        let currentDir = '';
        let parentDir = null;
        let loadedFolders = [];

        function setError(message) {
          if (!message) {
            fpError.hidden = true;
            fpError.textContent = '';
            return;
          }
          fpError.textContent = message;
          fpError.hidden = false;
        }

        function setNewRowOpen(open) {
          newRow.hidden = !open;
          newRow.style.display = open ? 'flex' : 'none';
          if (open) {
            newNameInput.focus();
          }
        }

        function renderPlaces(places) {
          placesEl.textContent = '';
          const activeLower = currentDir.toLowerCase();
          for (const place of places) {
            const placeBtn = document.createElement('button');
            placeBtn.type = 'button';
            placeBtn.className = 'fp-place-btn';
            if (place.path && place.path.toLowerCase() === activeLower) {
              placeBtn.classList.add('is-active');
            }
            placeBtn.textContent = place.label;
            placeBtn.addEventListener('click', () => loadDir(place.path));
            placesEl.appendChild(placeBtn);
          }
        }

        function renderBreadcrumbs(crumbs) {
          breadcrumbsEl.textContent = '';
          crumbs.forEach((crumb, index) => {
            if (index > 0) {
              const sep = document.createElement('span');
              sep.className = 'fp-crumb-sep';
              sep.textContent = '/';
              breadcrumbsEl.appendChild(sep);
            }
            const crumbBtn = document.createElement('button');
            crumbBtn.type = 'button';
            crumbBtn.className = 'fp-crumb';
            crumbBtn.textContent = crumb.label;
            crumbBtn.addEventListener('click', () => loadDir(crumb.path));
            breadcrumbsEl.appendChild(crumbBtn);
          });
        }

        function renderFolders() {
          listEl.textContent = '';
          const term = filterInput.value.trim().toLowerCase();
          const filtered = term
            ? loadedFolders.filter((folder) => folder.name.toLowerCase().includes(term))
            : loadedFolders;

          if (!filtered.length) {
            const empty = document.createElement('div');
            empty.className = 'fp-empty';
            empty.textContent = loadedFolders.length
              ? 'مفيش فولدرات مطابقة للبحث.'
              : 'مفيش فولدرات فرعية هنا.';
            listEl.appendChild(empty);
            return;
          }

          for (const folder of filtered) {
            const folderBtn = document.createElement('button');
            folderBtn.type = 'button';
            folderBtn.className = 'fp-folder-btn';

            const icon = document.createElement('span');
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = '📁';

            const label = document.createElement('span');
            label.textContent = folder.name;

            folderBtn.appendChild(icon);
            folderBtn.appendChild(label);
            folderBtn.addEventListener('click', () => loadDir(folder.path));
            listEl.appendChild(folderBtn);
          }
        }

        async function loadDir(dir) {
          setError('');
          try {
            const res = await fetch('/backup/browse?dir=' + encodeURIComponent(dir || ''));
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.current) {
              setError(data.error || 'مقدرناش نفتح الفولدر ده.');
              return;
            }
            currentDir = data.current;
            parentDir = data.parent || null;
            loadedFolders = Array.isArray(data.folders) ? data.folders : [];

            upBtn.disabled = !parentDir;
            currentPathEl.textContent = currentDir;
            selectedDirInput.value = currentDir;
            confirmBtn.disabled = !currentDir;
            filterInput.value = '';

            renderPlaces(Array.isArray(data.quickPlaces) ? data.quickPlaces : []);
            renderBreadcrumbs(Array.isArray(data.breadcrumbs) ? data.breadcrumbs : []);
            renderFolders();
          } catch (error) {
            setError('حصل خطأ أثناء عرض الفولدرات.');
          }
        }

        async function createFolder() {
          const name = newNameInput.value.trim();
          setError('');
          newCreateBtn.disabled = true;
          try {
            const res = await fetch('/backup/mkdir', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
              },
              body: new URLSearchParams({ parent: currentDir, name })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.path) {
              setError(data.error || 'مقدرناش ننشئ الفولدر هنا.');
              return;
            }
            newNameInput.value = '';
            setNewRowOpen(false);
            await loadDir(data.path);
          } catch (error) {
            setError('حصل خطأ أثناء إنشاء الفولدر.');
          } finally {
            newCreateBtn.disabled = false;
          }
        }

        openPickerBtn.addEventListener('click', () => {
          setError('');
          setNewRowOpen(false);
          newNameInput.value = '';
          if (typeof modal.showModal === 'function') {
            modal.showModal();
          } else {
            modal.setAttribute('open', '');
          }
          loadDir(currentDir || initialBackupDir);
        });

        upBtn.addEventListener('click', () => {
          if (parentDir) loadDir(parentDir);
        });

        filterInput.addEventListener('input', renderFolders);

        newToggleBtn.addEventListener('click', () => {
          setError('');
          setNewRowOpen(newRow.hidden);
        });

        newCreateBtn.addEventListener('click', createFolder);
        newNameInput.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            createFolder();
          }
        });

        modal.querySelectorAll('[data-close-fp]').forEach((closeBtn) => {
          closeBtn.addEventListener('click', () => modal.close());
        });

        modal.addEventListener('click', (event) => {
          if (event.target === modal) modal.close();
        });
      })();
      </script>
    `
  }));
}

router.get('/', (req, res) => {
  const notice = req.query.folder === '1'
    ? 'اتحفظ مكان النسخ.'
    : (req.query.folder === 'cancel'
      ? 'مفيش تغيير في مكان النسخ.'
      : (req.query.settings === '1' ? 'اتحفظت بيانات المحل.' : ''));
  renderBackupPage(req, res, { notice });
});

router.get('/browse', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const current = resolveBrowseDir(req.query.dir);
  const parentDir = path.dirname(current);
  const parent = parentDir !== current ? parentDir : null;

  let entries = [];
  try {
    entries = fs.readdirSync(current, { withFileTypes: true });
  } catch (error) {
    entries = [];
  }

  const folders = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.startsWith('$') || entry.name === 'System Volume Information') {
      continue;
    }

    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(path.join(current, entry.name)).isDirectory();
      } catch (error) {
        isDir = false;
      }
    }

    if (isDir) {
      folders.push({
        name: entry.name,
        path: path.join(current, entry.name)
      });
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  res.json({
    current,
    parent,
    breadcrumbs: buildBreadcrumbs(current),
    quickPlaces: getQuickPlaces(),
    folders
  });
});

router.post('/mkdir', express.json(), (req, res) => {
  const body = req.body || {};
  const parent = String(body.parent || '').trim();
  const name = String(body.name || '').trim();

  let parentValid = false;
  if (parent) {
    try {
      parentValid = fs.statSync(parent).isDirectory();
    } catch (error) {
      parentValid = false;
    }
  }
  if (!parentValid) {
    return res.status(400).json({ error: 'الفولدر الأب مش موجود.' });
  }

  if (!name || name.length > 80 || name === '.' || name === '..' || /[\\/:*?"<>|]/.test(name)) {
    return res.status(400).json({ error: 'اكتب اسم فولدر صحيح من غير رموز ممنوعة.' });
  }

  const target = path.join(path.resolve(parent), name);
  if (fs.existsSync(target)) {
    return res.status(400).json({ error: 'فيه فولدر بنفس الاسم موجود بالفعل.' });
  }

  try {
    fs.mkdirSync(target);
  } catch (error) {
    return res.status(400).json({ error: 'مقدرناش ننشئ الفولدر هنا.' });
  }

  res.json({ path: target });
});

router.post('/folder', (req, res) => {
  const selected = String((req.body && req.body.dir) || '').trim();

  if (!selected) {
    return res.redirect('/backup?folder=cancel');
  }

  const resolved = path.resolve(selected);
  try {
    if (!fs.statSync(resolved).isDirectory()) throw new Error('not a directory');
  } catch (error) {
    return renderBackupPage(req, res, { errors: ['المكان المختار مش موجود. جرّب تاني.'] });
  }

  writeInfo({ dir: resolved });
  res.redirect('/backup?folder=1');
});

router.post('/', async (req, res) => {
  const backupDir = getBackupDir();

  try {
    fs.mkdirSync(backupDir, { recursive: true });
  } catch (error) {
    return renderBackupPage(req, res, { errors: ['مقدرناش نعمل فولدر النسخ. اختار مكان تاني.'] });
  }

  const stamp = localStamp();
  let fileName = `shop-backup-${stamp}.db`;
  let counter = 2;

  while (fs.existsSync(path.join(backupDir, fileName))) {
    fileName = `shop-backup-${stamp}-${counter}.db`;
    counter += 1;
  }

  const destination = path.join(backupDir, fileName);

  try {
    await db.backup(destination);
    writeInfo({ dir: backupDir, at: localDisplay(), path: destination });
  } catch (error) {
    console.error(error);
    try {
      fs.rmSync(destination, { force: true });
    } catch (cleanupError) {
      // Ignore cleanup errors.
    }

    return renderBackupPage(req, res, {
      errors: ['مقدرناش نعمل النسخة. اتأكد إن المكان عليه مساحة فاضية.']
    });
  }

  res.redirect('/backup');
});

router.post('/delete', (req, res) => {
  const dir = String(req.body.dir || '');
  const file = String(req.body.file || '');
  const fullPath = resolveBackupPath(dir, file);

  let isFile = false;
  if (fullPath) {
    try {
      isFile = fs.statSync(fullPath).isFile();
    } catch (error) {
      isFile = false;
    }
  }

  if (!fullPath || !isFile) {
    return renderBackupPage(req, res, { errors: ['النسخة مش موجودة.'] });
  }

  try {
    fs.rmSync(fullPath);
  } catch (error) {
    console.error(error);
    return renderBackupPage(req, res, { errors: ['مقدرناش نحذف النسخة. اتأكد إنها مش مفتوحة في برنامج تاني.'] });
  }

  res.redirect('/backup');
});

router.post('/import', express.raw({ type: 'application/octet-stream', limit: '200mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: 'اختار ملف نسخة احتياطية الأول.' });
  }

  const tempName = `import-check-${localStamp()}-${Math.random().toString(16).slice(2)}.db`;
  const tempPath = path.join(dataDir, tempName);

  try {
    fs.writeFileSync(tempPath, req.body);
    validateBackup(tempPath);
  } catch (error) {
    removeIfExists(tempPath);
    removeIfExists(`${tempPath}-wal`);
    removeIfExists(`${tempPath}-shm`);
    return res.status(400).json({ error: 'الملف ده مش نسخة احتياطية صالحة للبرنامج.' });
  }

  const backupDir = getBackupDir();
  try {
    fs.mkdirSync(backupDir, { recursive: true });
  } catch (error) {
    removeIfExists(tempPath);
    removeIfExists(`${tempPath}-wal`);
    removeIfExists(`${tempPath}-shm`);
    return res.status(500).json({ error: 'مقدرناش نجهّز فولدر النسخ الاحتياطي.' });
  }

  let requestedName = '';
  try {
    requestedName = path.basename(decodeURIComponent(String(req.get('x-backup-filename') || '')));
  } catch (error) {
    requestedName = '';
  }

  let fileName = requestedName;
  if (!BACKUP_PATTERN.test(fileName) || fs.existsSync(path.join(backupDir, fileName))) {
    const stamp = localStamp();
    fileName = `shop-backup-${stamp}.db`;
    let counter = 2;
    while (fs.existsSync(path.join(backupDir, fileName))) {
      fileName = `shop-backup-${stamp}-${counter}.db`;
      counter += 1;
    }
  }

  const destination = path.join(backupDir, fileName);
  try {
    fs.copyFileSync(tempPath, destination);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'مقدرناش نحفظ النسخة المستوردة في فولدر النسخ.' });
  } finally {
    removeIfExists(tempPath);
    removeIfExists(`${tempPath}-wal`);
    removeIfExists(`${tempPath}-shm`);
  }

  res.json({
    redirect: `/backup/restore?dir=${encodeURIComponent(backupDir)}&file=${encodeURIComponent(fileName)}`
  });
});

router.get('/restore', (req, res) => {
  const dir = String(req.query.dir || '');
  const file = String(req.query.file || '');
  const fullPath = resolveBackupPath(dir, file);

  if (!fullPath) {
    return renderBackupPage(req, res, { errors: ['النسخة مش موجودة.'] });
  }

  const stats = fs.statSync(fullPath);
  const location = path.dirname(fullPath);

  res.send(renderPage({
    title: 'استعادة نسخة',
    active: '/backup',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>استعادة نسخة احتياطية</h1>
          <p class="muted">راجع تفاصيل النسخة قبل تأكيد الاستعادة.</p>
        </div>
      </header>

      <section class="card restore-card" style="margin-inline:auto">
        <div class="restore-callout">
          <strong>تحذير قبل الاستعادة:</strong> الاستعادة هتستبدل كل بيانات المحل الحالية بالنسخة دي.
        </div>

        <p class="restore-safety-note">
          أمان إضافي: البرنامج بياخد نسخة أمان من بياناتك الحالية تلقائيًا قبل ما يبدّلها.
        </p>

        <div class="restore-meta-grid">
          <div><span class="muted-small">تاريخ النسخة</span><strong>${escapeHtml(backupLabel(file))}</strong></div>
          <div><span class="muted-small">اسم الملف</span><strong dir="ltr">${escapeHtml(file)}</strong></div>
          <div><span class="muted-small">المكان</span><strong dir="ltr">${escapeHtml(location)}</strong></div>
          <div><span class="muted-small">الحجم</span><strong>${formatSize(stats.size)}</strong></div>
        </div>

        <form method="post" action="/backup/restore" class="restore-actions">
          <input type="hidden" name="dir" value="${escapeHtml(location)}">
          <input type="hidden" name="file" value="${escapeHtml(file)}">
          <button type="submit" class="btn">أيوه، استعيد النسخة دي</button>
          <a class="btn btn-secondary" href="/backup">إلغاء ورجوع للإعدادات</a>
        </form>
      </section>
    `
  }));
});

router.post('/restore', async (req, res) => {
  const dir = String(req.body.dir || '');
  const file = String(req.body.file || '');
  const source = resolveBackupPath(dir, file);

  if (!source) {
    return renderBackupPage(req, res, { errors: ['النسخة مش موجودة.'] });
  }

  try {
    removeIfExists(pendingPath);
    removeIfExists(`${pendingPath}-wal`);
    removeIfExists(`${pendingPath}-shm`);
    fs.copyFileSync(source, pendingPath);

    validateBackup(pendingPath);

    const safetyPath = path.join(dataDir, `shop-before-restore-${localStamp()}.db`);
    await db.backup(safetyPath);
  } catch (error) {
    console.error(error);
    removeIfExists(pendingPath);
    removeIfExists(`${pendingPath}-wal`);
    removeIfExists(`${pendingPath}-shm`);
    return renderBackupPage(req, res, { errors: ['النسخة دي مش صالحة. جرّب نسخة تانية.'] });
  }

  res.send(renderPage({
    title: 'تم تجهيز الاستعادة',
    active: '/backup',
    settings: res.locals.settings,
    content: `
      <section class="card restore-done-card" style="margin-inline:auto">
        <div class="restore-done-badge" aria-hidden="true">✓</div>
        <h1>تم تجهيز الاستعادة بنجاح</h1>
        <p class="muted">البرنامج هيقفل لوحده خلال لحظات. افتحه تاني من الاختصار وهتلاقي كل بيانات النسخة شغالة.</p>
      </section>
    `
  }));

  setTimeout(() => process.exit(0), 2000);
});

module.exports = router;
