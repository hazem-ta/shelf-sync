const fs = require('fs');
const path = require('path');
const { exec, spawn } = require('child_process');

function findAppBrowser() {
  const candidates = [];
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const localApp = process.env.LOCALAPPDATA || '';

  candidates.push(
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe')
  );
  if (localApp) {
    candidates.push(path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }

  return candidates.find((exe) => {
    try {
      return fs.existsSync(exe);
    } catch (error) {
      return false;
    }
  }) || null;
}

// Opens the app in a standalone desktop window (--app) when Edge or Chrome is found.
function openBrowser(url) {
  const browserExe = findAppBrowser();
  if (browserExe) {
    try {
      const child = spawn(browserExe, [`--app=${url}`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
      return;
    } catch (error) {
      // Fallback to default browser below.
    }
  }

  exec(`start "" "${url}"`, { windowsHide: true }, (error) => {
    if (error) console.error('Could not open the browser:', error.message);
  });
}

module.exports = { findAppBrowser, openBrowser };
