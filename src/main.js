import { spawn } from 'node:child_process';
import { check } from './check.js';
import { serve } from './server.js';
import { install, uninstall } from './schedule.js';
import { read } from './store.js';

const VERSION = '0.1.0';
const [command = 'ui', ...options] = process.argv.slice(2);
const lang = read('config', null)?.lang ?? (Intl.DateTimeFormat().resolvedOptions().locale.startsWith('fr') ? 'fr' : 'en');

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

if (command === 'check') {
  await check();
  process.exit(0);
} else if (command === 'ui') {
  const { url, server } = await serve();
  console.log(`Open Pet Alert: ${url}`);
  if (!options.includes('--no-browser')) openBrowser(url);
  if (!server) setTimeout(() => process.exit(0), 1000);
} else if (command === 'install') {
  const scheduler = install(lang);
  console.log(scheduler ? `Hourly check: ${scheduler}`
    : 'No scheduler found on this computer: checks will only run while the page is open.');
} else if (command === 'uninstall') {
  uninstall({ keepData: options.includes('--keep-data') });
  console.log('Hourly check and shortcut removed.');
} else if (command === 'version') {
  console.log(VERSION);
} else {
  console.log('Usage: open-pet-alert [ui | check | install | uninstall [--keep-data] | version]');
  process.exitCode = 2;
}
