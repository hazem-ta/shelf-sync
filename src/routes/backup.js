const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { execFile } = require('child_process');
const Database = require('better-sqlite3');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');

const router = express.Router();

const dataDir = path.join(__dirname, '..', '..', 'data');
const pendingPath = path.join(dataDir, 'restore-pending.db');
const infoPath = path.join(dataDir, 'backup-info.json');
const defaultBackupDir = path.join(os.homedir(), 'Documents', 'Shop Backups');
const BACKUP_PATTERN = /^shop-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.db$/;

function pad(value) {
  return String(value).padStart(2, '0');
}

function removeIfExists(filePath) {
  try {
    fs.rmSync(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function localStamp() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
}

function localDisplay() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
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

function readInfo() {
  try {
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    if (info && typeof info === 'object') return info;
  } catch (error) {
    // No backup settings have been saved yet.
  }

  return null;
}

function writeInfo(patch) {
  const current = readInfo() || {};
  fs.writeFileSync(infoPath, JSON.stringify({ ...current, ...patch }, null, 2));
}

function getBackupDir() {
  const info = readInfo();
  return info && typeof info.dir === 'string' && info.dir.trim()
    ? info.dir
    : defaultBackupDir;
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

function backupLabel(name) {
  const match = name.match(/^shop-backup-(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  return match ? `${match[1]} ${match[2]}:${match[3]}` : name;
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

    for (const table of ['settings', 'products', 'sales', 'purchases', 'schema_migrations']) {
      if (!tables.has(table)) throw new Error(`backup is missing table: ${table}`);
    }

    check.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    check.close();
    removeIfExists(`${filePath}-wal`);
    removeIfExists(`${filePath}-shm`);
  }
}

// The dialog is compiled once into a DLL (see ensurePickerDll) so every click
// does not pay the C# compile cost again.
const FOLDER_PICKER_SOURCE = String.raw`using System;
using System.Text;
using System.Runtime.InteropServices;

public static class ShopFolderPicker
{
    private const uint FOS_PICKFOLDERS = 0x00000020;
    private const uint FOS_FORCEFILESYSTEM = 0x00000040;
    private const uint FOS_PATHMUSTEXIST = 0x00000800;
    private const int SIGDN_FILESYSPATH = unchecked((int)0x80058000);

    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialog { }

    [ComImport, Guid("d57c7288-d4ad-4768-be02-9d969532d960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog
    {
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint fos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
        void AddPlace(IShellItem psi, int fdap);
        void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
        void Close(int hr);
        void SetClientGuid(ref Guid guid);
        void ClearClientData();
        void SetFilter(IntPtr pFilter);
        void GetResults(out IntPtr ppenum);
        void GetSelectedItems(out IntPtr ppsai);
    }

    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(int sigdnName, out IntPtr ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

    private delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder name, int maxCount);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr SetActiveWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();

    // The dialog is created by a hidden background process, so Windows opens it
    // behind the browser. Find it and force it to the front.
    public static IntPtr FindDialog()
    {
        IntPtr found = IntPtr.Zero;
        uint processId = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;

        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            uint owner;
            GetWindowThreadProcessId(hWnd, out owner);

            if (owner != processId || !IsWindowVisible(hWnd)) return true;

            StringBuilder name = new StringBuilder(64);
            GetClassName(hWnd, name, name.Capacity);

            if (name.ToString() != "#32770") return true;

            found = hWnd;
            return false;
        }, IntPtr.Zero);

        return found;
    }

    public static void BringToFront(IntPtr hWnd)
    {
        IntPtr foreground = GetForegroundWindow();
        uint foregroundThread = GetWindowThreadProcessId(foreground, IntPtr.Zero);
        uint currentThread = GetCurrentThreadId();

        // A background process may not steal the focus on its own, so briefly
        // share the input state with the window that currently has it.
        AttachThreadInput(currentThread, foregroundThread, true);
        SetWindowPos(hWnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002);
        BringWindowToTop(hWnd);
        SetForegroundWindow(hWnd);
        SetActiveWindow(hWnd);
        AttachThreadInput(currentThread, foregroundThread, false);
    }

    public static string Pick(string title, string initialDir, IntPtr owner)
    {
        IFileOpenDialog dialog = (IFileOpenDialog)new FileOpenDialog();

        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
        dialog.SetTitle(title);
        dialog.SetOkButtonLabel("اختار الفولدر ده");

        if (!string.IsNullOrEmpty(initialDir))
        {
            try
            {
                Guid iid = typeof(IShellItem).GUID;
                IShellItem folder;
                if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref iid, out folder) == 0)
                {
                    dialog.SetFolder(folder);
                    Marshal.ReleaseComObject(folder);
                }
            }
            catch { }
        }

        int hr = dialog.Show(owner);
        string result = null;

        if (hr == 0)
        {
            IShellItem item;
            dialog.GetResult(out item);
            IntPtr name;
            item.GetDisplayName(SIGDN_FILESYSPATH, out name);
            result = Marshal.PtrToStringUni(name);
            Marshal.FreeCoTaskMem(name);
            Marshal.ReleaseComObject(item);
        }

        Marshal.ReleaseComObject(dialog);
        return result;
    }
}
`;

// Runs as a .ps1 file so the Arabic strings keep their letters (a -Command
// argument gets re-encoded as "?" on machines with a non-Arabic code page).
// The dialog is shown by a topmost hidden owner, so it opens in front of the
// browser instead of behind it.
const FOLDER_PICKER_SCRIPT = String.raw`param(
  [string]$OutFile,
  [string]$InitialDir,
  [string]$DllPath
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms | Out-Null
Add-Type -AssemblyName System.Drawing | Out-Null
Add-Type -Path $DllPath | Out-Null

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Size = New-Object System.Drawing.Size(1, 1)

# The dialog opens behind the browser because this process runs in the
# background, so push it to the front once it appears and keep it there.
$script:pushes = 0
$script:pullToFront = New-Object System.Windows.Forms.Timer
$script:pullToFront.Interval = 250
$script:pullToFront.Add_Tick({
  $dialogHandle = [ShopFolderPicker]::FindDialog()
  if ($dialogHandle -ne [IntPtr]::Zero) {
    [ShopFolderPicker]::BringToFront($dialogHandle)
    $script:pushes = $script:pushes + 1
    if ($script:pushes -ge 8) {
      $script:pullToFront.Stop()
    }
  }
})

try {
  $owner.Show()
  $script:pullToFront.Start()
  $selected = [ShopFolderPicker]::Pick('اختار مكان النسخ الاحتياطي', $InitialDir, $owner.Handle)
} finally {
  $script:pullToFront.Stop()
  $owner.Close()
  $owner.Dispose()
}

[System.IO.File]::WriteAllText($OutFile, [string]$selected, (New-Object System.Text.UTF8Encoding($false)))
`;

// The dialog is compiled into a DLL the first time the program runs, so later
// clicks skip the C# compile step and open the window straight away.
const PICKER_DLL = path.join(os.tmpdir(), 'shop-folder-picker-v1.dll');
let pickerDllPromise = null;

function ensurePickerDll() {
  if (pickerDllPromise) return pickerDllPromise;

  pickerDllPromise = new Promise((resolve) => {
    if (fs.existsSync(PICKER_DLL)) {
      resolve(PICKER_DLL);
      return;
    }

    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const scriptPath = path.join(os.tmpdir(), `shop-folder-picker-build-${stamp}.ps1`);
    const buildPath = path.join(os.tmpdir(), `shop-folder-picker-build-${stamp}.dll`);

    const script = [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -TypeDefinition @'\n" + FOLDER_PICKER_SOURCE + "\n'@ -OutputAssembly $args[0] -OutputType Library"
    ].join('\n');

    try {
      fs.writeFileSync(scriptPath, `\uFEFF${script}`, 'utf8');
    } catch (error) {
      console.error(error);
      pickerDllPromise = null;
      resolve(null);
      return;
    }

    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, buildPath], { windowsHide: true }, (error) => {
      try {
        if (!error && fs.existsSync(buildPath)) {
          fs.renameSync(buildPath, PICKER_DLL);
          resolve(PICKER_DLL);
          return;
        }
      } catch (renameError) {
        console.error(renameError);
      } finally {
        for (const filePath of [scriptPath, buildPath]) {
          try {
            fs.rmSync(filePath, { force: true });
          } catch (cleanupError) {
            // Temporary files only.
          }
        }
      }

      pickerDllPromise = null;
      resolve(null);
    });
  });

  return pickerDllPromise;
}

// Compile in the background at startup so the first click is fast too.
setTimeout(() => {
  ensurePickerDll();
}, 1000).unref();

async function chooseFolder(initialDir) {
  const dllPath = await ensurePickerDll();
  if (!dllPath) return null;

  return new Promise((resolve) => {
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const scriptPath = path.join(os.tmpdir(), `shop-pick-folder-${stamp}.ps1`);
    const outPath = path.join(os.tmpdir(), `shop-pick-folder-${stamp}.txt`);

    const cleanup = () => {
      for (const filePath of [scriptPath, outPath]) {
        try {
          fs.rmSync(filePath, { force: true });
        } catch (error) {
          // Temporary files only.
        }
      }
    };

    try {
      fs.writeFileSync(scriptPath, `\uFEFF${FOLDER_PICKER_SCRIPT}`, 'utf8');
    } catch (error) {
      console.error(error);
      cleanup();
      resolve(null);
      return;
    }

    const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, outPath, initialDir || '', dllPath];

    execFile('powershell.exe', args, { windowsHide: true }, () => {
      let selected = null;

      try {
        selected = fs.readFileSync(outPath, 'utf8').trim() || null;
      } catch (error) {
        selected = null;
      }

      cleanup();
      resolve(selected);
    });
  });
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
      <td>${escapeHtml(group.dir)}</td>
      <td>${backupLabel(file.name)}</td>
      <td>${formatSize(file.size)}</td>
      <td><a class="link" href="/backup/restore?dir=${encodeURIComponent(group.dir)}&file=${encodeURIComponent(file.name)}">استعادة</a></td>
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

          <h3 class="subhead">مكان النسخ</h3>
          <p class="backup-path">${escapeHtml(backupDir)}</p>
          <form method="post" action="/backup/folder" class="form-actions">
            <button type="submit" class="btn btn-secondary">اختار مكان النسخ</button>
          </form>

          <h3 class="subhead">اعمل نسخة جديدة</h3>
          <form method="post" action="/backup" class="form-actions">
            <button type="submit" class="btn">اعمل نسخة جديدة</button>
          </form>
        </section>

        <section class="card table-card span-full" aria-labelledby="restore-title">
          <div class="card-head">
            <h2 id="restore-title">استعادة من نسخة</h2>
            <span class="muted-small">هتستبدل البيانات الحالية</span>
          </div>
          ${restoreRows ? `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>المكان</th>
                    <th>تاريخ النسخة</th>
                    <th>الحجم</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>${restoreRows}</tbody>
              </table>
            </div>` : '<div class="empty-state"><p>مفيش نسخ احتياطية لسه.</p></div>'}
        </section>
      </div>
    `
  }));
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1'
    ? 'اتعملت النسخة الاحتياطية.'
    : (req.query.folder === '1'
      ? 'اتحفظ مكان النسخ.'
      : (req.query.folder === 'cancel'
        ? 'مفيش تغيير في مكان النسخ.'
        : (req.query.settings === '1' ? 'اتحفظت بيانات المحل.' : '')));
  renderBackupPage(req, res, { notice });
});

router.post('/folder', async (req, res) => {
  const selected = await chooseFolder(getBackupDir());

  if (!selected) {
    return res.redirect('/backup?folder=cancel');
  }

  try {
    if (!fs.statSync(selected).isDirectory()) throw new Error('not a directory');
  } catch (error) {
    return renderBackupPage(req, res, { errors: ['المكان المختار مش موجود. جرّب تاني.'] });
  }

  writeInfo({ dir: selected });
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

  res.redirect('/backup?saved=1');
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
          <p class="muted">راجع النسخة قبل ما تأكد.</p>
        </div>
      </header>

      <section class="card">
        <div class="alert-warning">
          الاستعادة هتستبدل كل بيانات المحل الحالية بالنسخة دي. لو مش متأكد، اعمل نسخة احتياطية الأول.
        </div>

        <div class="info-grid">
          <div><span class="muted-small">المكان</span><strong>${escapeHtml(location)}</strong></div>
          <div><span class="muted-small">تاريخ النسخة</span><strong>${escapeHtml(backupLabel(file))}</strong></div>
          <div><span class="muted-small">الحجم</span><strong>${formatSize(stats.size)}</strong></div>
        </div>

        <form method="post" action="/backup/restore" class="form-actions">
          <input type="hidden" name="dir" value="${escapeHtml(location)}">
          <input type="hidden" name="file" value="${escapeHtml(file)}">
          <button type="submit" class="btn">أيوه، استعيد النسخة</button>
          <a class="btn btn-secondary" href="/backup">رجوع</a>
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
      <header class="page-head">
        <div>
          <h1>تم تجهيز الاستعادة</h1>
        </div>
      </header>

      <div class="card empty-state">
        <p>البرنامج هيقفل لوحده دلوقتي. افتحه تاني من الاختصار وهتلاقي بيانات النسخة.</p>
      </div>
    `
  }));

  setTimeout(() => process.exit(0), 2000);
});

module.exports = router;
