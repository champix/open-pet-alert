import { spawn } from 'node:child_process';
import { check } from './check.js';
import { serve } from './server.js';
import { install, uninstall } from './schedule.js';
import { VERSION } from './update.js';
import { language } from './text.js';

const [command = 'ui', ...options] = process.argv.slice(2);

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

if (command === 'check') {
  await check({ all: options.includes('--all') });
  process.exit(0);
} else if (command === 'ui') {
  const { url, server } = await serve();
  console.log(`Open Pet Alert: ${url}`);
  if (!options.includes('--no-browser')) openBrowser(url);
  if (!server) setTimeout(() => process.exit(0), 1000);
} else if (command === 'install') {
  const scheduler = install(language());
  console.log(scheduler ? `Automatic checks: ${scheduler}`
    : 'No scheduler found on this computer: checks will only run while the page is open.');
} else if (command === 'uninstall') {
  uninstall({ keepData: options.includes('--keep-data') });
  console.log('Automatic checks and shortcut removed.');
} else if (command === 'version') {
  console.log(VERSION);
} else {
  console.log('Usage: open-pet-alert [ui | check [--all] | install | uninstall [--keep-data] | version]');
  process.exitCode = 2;
}
