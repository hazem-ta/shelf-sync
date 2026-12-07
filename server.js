const app = require('./src/app');
const { openBrowser } = require('./src/lib/browser');
const { runAutoBackup } = require('./src/lib/backup');

const HOST = '127.0.0.1';
const PORT = 3000;
const url = `http://${HOST}:${PORT}`;

const server = app.listen(PORT, HOST, () => {
  console.log(`Shop app is running at ${url}`);
  if (process.env.OPEN_BROWSER === '1') openBrowser(url);
  runAutoBackup();
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    // The launcher detects the running server and opens the browser itself.
    console.log('Shop app is already running.');
    process.exit(0);
  }

  console.error('Failed to start the server:', error);
  process.exit(1);
});
