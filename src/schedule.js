import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { APP, DATA, ICONS, ROOT } from './paths.js';
import { powershell, WINDOWS_KEY } from './notify.js';
import { t } from './text.js';
import { VERSION } from './update.js';

const NAME = 'open-pet-alert';
const MAIN = path.join(APP, 'src', 'main.js');
const MARK = `# ${NAME}`;
const home = os.homedir();
const run = (cmd, args, input) => spawnSync(cmd, args, { encoding: 'utf8', input, windowsHide: true, timeout: 60_000 });
const must = (cmd, args, input) => {
  const r = run(cmd, args, input);
  if (r.error || r.status !== 0) throw new Error(`${cmd}: ${(r.error?.message ?? (r.stderr || r.stdout)).trim()}`);
  return r.stdout;
};
const write = (file, text, mode = 0o644) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
};
const sh = s => `'${String(s).replaceAll("'", "'\\''")}'`;
const ps = s => `'${String(s).replaceAll("'", "''")}'`;
const xml = s => String(s).replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`);
// Runs every 15 minutes, for Facebook. Each website is still only visited once an hour.
const quarter = () => { const m = Math.floor(Math.random() * 15); return [m, m + 15, m + 30, m + 45]; };

const units = path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user');
const desktop = path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'applications', `${NAME}.desktop`);
const agent = path.join(home, 'Library', 'LaunchAgents', 'org.openpetalert.check.plist');
const macApp = path.join(home, 'Applications', 'Open Pet Alert.app');
const oldMacApp = path.join(home, 'Applications', 'Open Pet Alert.command'); // version 0.2.0 and earlier
const launcher = path.join(ROOT, 'open-pet-alert');

const systemd = () => run('systemctl', ['--user', 'show-environment']).status === 0;
const crontab = () => run('crontab', ['-l']);

function linux(lang) {
  write(launcher, `#!/bin/sh\nBUN_BE_BUN=1 BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 exec ${sh(process.execPath)} ${sh(MAIN)} "$@"\n`, 0o755);
  write(desktop, `[Desktop Entry]\nType=Application\nName=${t(lang, 'shortcut')}\nExec="${launcher}" ui\nIcon=${path.join(ICONS, 'icon.png')}\nTerminal=false\nCategories=Utility;\n`);
  if (systemd()) {
    write(path.join(units, `${NAME}.service`), `[Unit]\nDescription=Open Pet Alert check\n\n[Service]\nType=oneshot\nExecStart="${launcher}" check\nTimeoutStartSec=45min\n`);
    write(path.join(units, `${NAME}.timer`), '[Unit]\nDescription=Open Pet Alert, every 15 minutes\n\n[Timer]\nOnCalendar=*:0/15\nRandomizedDelaySec=10min\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n');
    must('systemctl', ['--user', 'daemon-reload']);
    must('systemctl', ['--user', 'enable', '--now', `${NAME}.timer`]);
    return 'systemd';
  }
  const now = crontab();
  if (now.error) return null;
  const others = now.status === 0 ? now.stdout.split('\n').filter(l => l && !l.endsWith(MARK)) : [];
  must('crontab', ['-'], `${[...others, `${quarter().join(',')} * * * * ${sh(launcher)} check >/dev/null 2>&1 ${MARK}`].join('\n')}\n`);
  return 'cron';
}

function mac() {
  write(launcher, `#!/bin/sh\nBUN_BE_BUN=1 BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 exec ${sh(process.execPath)} ${sh(MAIN)} "$@"\n`, 0o755);
  // A small app of our own: it shows up in Spotlight and opens no Terminal window.
  fs.rmSync(oldMacApp, { force: true });
  write(path.join(macApp, 'Contents', 'MacOS', NAME), `#!/bin/sh\nnohup ${sh(launcher)} ui >/dev/null 2>&1 </dev/null &\n`, 0o755);
  fs.mkdirSync(path.join(macApp, 'Contents', 'Resources'), { recursive: true });
  fs.copyFileSync(path.join(ICONS, 'icon.icns'), path.join(macApp, 'Contents', 'Resources', 'icon.icns'));
  write(path.join(macApp, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Open Pet Alert</string>
<key>CFBundleIdentifier</key><string>org.openpetalert.app</string>
<key>CFBundleExecutable</key><string>${NAME}</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${VERSION}</string>
<key>LSUIElement</key><true/>
</dict></plist>
`);
  fs.utimesSync(macApp, new Date(), new Date()); // tells Finder to look at the icon again
  write(agent, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>org.openpetalert.check</string>
<key>ProgramArguments</key><array><string>${xml(launcher)}</string><string>check</string></array>
<key>StartCalendarInterval</key><array>${quarter().map(m => `<dict><key>Minute</key><integer>${m}</integer></dict>`).join('')}</array>
</dict></plist>
`);
  run('launchctl', ['bootout', `gui/${process.getuid()}`, agent]);
  must('launchctl', ['bootstrap', `gui/${process.getuid()}`, agent]);
  return 'launchd';
}

function windows(lang) {
  const cmd = path.join(ROOT, 'open-pet-alert.cmd');
  write(cmd, `@echo off\r\nchcp 65001 >nul\r\nset BUN_BE_BUN=1\r\nset BUN_RUNTIME_TRANSPILER_CACHE_PATH=0\r\n"${process.execPath}" "${MAIN}" %*\r\n`);
  // conhost --headless keeps a console window from popping up at every check.
  const hidden = what => `--headless cmd.exe /d /c ""${cmd}" ${what}"`;
  const start = new Date(Date.now() + 900_000).toISOString();
  must(...powershell(`
    $ErrorActionPreference='Stop'
    $a=New-ScheduledTaskAction -Execute "$env:SystemRoot\\System32\\conhost.exe" -Argument ${ps(hidden('check'))}
    $g=New-ScheduledTaskTrigger -Once -At ([DateTime]::Parse('${start}')) -RepetitionInterval (New-TimeSpan -Minutes 15)
    $s=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 45)
    $u=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    [void](Register-ScheduledTask -TaskName '${NAME}' -Action $a -Trigger $g -Settings $s -Principal $u -Force)
    $l=(New-Object -ComObject WScript.Shell).CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Programs'),'Open Pet Alert.lnk'))
    $l.TargetPath="$env:SystemRoot\\System32\\conhost.exe"; $l.Arguments=${ps(hidden('ui'))}; $l.WindowStyle=7
    $l.Description=${ps(t(lang, 'shortcut'))}; $l.IconLocation=${ps(`${path.join(ICONS, 'icon.ico')},0`)}; $l.Save()
    [void](New-Item '${WINDOWS_KEY}' -Force)
    Set-ItemProperty '${WINDOWS_KEY}' DisplayName 'Open Pet Alert'
    Set-ItemProperty '${WINDOWS_KEY}' IconUri ${ps(path.join(ICONS, 'icon.png'))}`));
  return 'task scheduler';
}

/** Sets up the automatic check and the shortcut. Returns the scheduler used, or null if there is none. */
export const install = lang => ({ win32: windows, darwin: mac }[process.platform] ?? linux)(lang);

export function uninstall({ keepData = false } = {}) {
  if (process.platform === 'win32') {
    run(...powershell(`
      Unregister-ScheduledTask -TaskName '${NAME}' -Confirm:$false -ErrorAction SilentlyContinue
      Remove-Item ([IO.Path]::Combine([Environment]::GetFolderPath('Programs'),'Open Pet Alert.lnk')) -ErrorAction SilentlyContinue
      Remove-Item '${WINDOWS_KEY}' -Recurse -ErrorAction SilentlyContinue`));
  } else if (process.platform === 'darwin') {
    run('launchctl', ['bootout', `gui/${process.getuid()}`, agent]);
    for (const f of [agent, macApp, oldMacApp]) fs.rmSync(f, { recursive: true, force: true });
  } else {
    run('systemctl', ['--user', 'disable', '--now', `${NAME}.timer`]);
    for (const f of [`${NAME}.timer`, `${NAME}.service`]) fs.rmSync(path.join(units, f), { force: true });
    run('systemctl', ['--user', 'daemon-reload']);
    fs.rmSync(desktop, { force: true });
    const now = crontab();
    if (!now.error && now.status === 0 && now.stdout.includes(MARK)) {
      must('crontab', ['-'], now.stdout.split('\n').filter(l => !l.endsWith(MARK)).join('\n'));
    }
  }
  if (!keepData) fs.rmSync(DATA, { recursive: true, force: true });
}
