import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ICONS } from './paths.js';
import { log } from './store.js';

const xml = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);

// Set up by schedule.js, so that Windows shows our own name and icon.
export const WINDOWS_ID = 'OpenPetAlert';
export const WINDOWS_KEY = `HKCU:\\Software\\Classes\\AppUserModelId\\${WINDOWS_ID}`;

export const powershell = script => ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-EncodedCommand', Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')]];

function command(title, body, url) {
  if (process.platform === 'win32') {
    const open = url ? ` activationType="protocol" launch="${xml(url)}"` : '';
    const toast = `<toast${open}><visual><binding template="ToastGeneric"><text>${xml(title)}</text><text>${xml(body)}</text></binding></visual></toast>`;
    // The toast is passed as base64, so listing text can never become PowerShell code.
    const b64 = Buffer.from(toast, 'utf8').toString('base64');
    return powershell(`
      $ErrorActionPreference='Stop'
      [void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
      [void][Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom,ContentType=WindowsRuntime]
      $x=New-Object Windows.Data.Xml.Dom.XmlDocument
      $x.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))
      $id='{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
      if (Test-Path '${WINDOWS_KEY}') { $id='${WINDOWS_ID}' }
      [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($x))`);
  }
  if (process.platform === 'darwin') {
    return ['osascript', ['-e', 'on run a', '-e', 'display notification (item 2 of a) with title (item 1 of a)', '-e', 'end run', title, body]];
  }
  return ['notify-send', ['-a', 'Open Pet Alert', '-i', path.join(ICONS, 'icon.png'), '-u', 'critical', '--', title,
    `${xml(body)}${url ? `\n<a href="${xml(url)}">${xml(url)}</a>` : ''}`]];
}

export function notify(title, body, url) {
  const [cmd, args] = command(title, body, url);
  const r = spawnSync(cmd, args, { timeout: 30_000, windowsHide: true, encoding: 'utf8' });
  const ok = !r.error && r.status === 0;
  log(`notification ${ok ? 'shown' : `not shown (${(r.error?.message ?? r.stderr ?? '').trim().slice(0, 200)})`}: ${title}`);
  return ok;
}
