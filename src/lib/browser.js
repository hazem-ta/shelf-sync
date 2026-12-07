const { exec } = require('child_process');

// Opens the default browser on Windows. The launcher sets OPEN_BROWSER=1.
function openBrowser(url) {
  exec(`start "" "${url}"`, { windowsHide: true }, (error) => {
    if (error) console.error('Could not open the browser:', error.message);
  });
}

module.exports = { openBrowser };
