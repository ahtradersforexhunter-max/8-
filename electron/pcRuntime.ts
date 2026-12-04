import { app, desktopCapturer, safeStorage, shell } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import net from 'net';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';

export type DesktopRuntimeConnectionStatus = 'connected' | 'reconnecting' | 'offline';

export interface DesktopRuntimeHealth {
  online: boolean;
  status: DesktopRuntimeConnectionStatus;
  paired: boolean;
  transport: 'electron-ipc';
  version: string;
  pid: number;
  platform: string;
  hostname: string;
  desktop: string;
  documents: string;
  downloads: string;
  pictures: string;
  videos: string;
  cpu_percent: number;
  ram_percent: number;
  disk_free_gb: number;
  uptime_seconds: number;
  autoStartEnabled: boolean;
  lastConnectedAt: string;
  error?: string;
}

interface PersistedDesktopIdentity {
  pairingId: string;
  encryptedTokenHex?: string;
  fallbackToken?: string;
  pairedAt: string;
  autoStartEnabled: boolean;
}

const RUNTIME_VERSION = '3.5.0-full-laptop';
const STARTED_AT = Date.now();

const ALLOWED_QUICK_APPS: Record<string, { win?: string; mac?: string; linux?: string; procWin?: string }> = {
  chrome: { win: 'chrome', mac: 'Google Chrome', linux: 'google-chrome', procWin: 'chrome' },
  googlechrome: { win: 'chrome', mac: 'Google Chrome', linux: 'google-chrome', procWin: 'chrome' },
  msedge: { win: 'msedge', mac: 'Microsoft Edge', linux: 'microsoft-edge', procWin: 'msedge' },
  edge: { win: 'msedge', mac: 'Microsoft Edge', linux: 'microsoft-edge', procWin: 'msedge' },
  firefox: { win: 'firefox', mac: 'Firefox', linux: 'firefox', procWin: 'firefox' },
  notepad: { win: 'notepad', mac: 'TextEdit', linux: 'gedit', procWin: 'notepad' },
  calc: { win: 'calc', mac: 'Calculator', linux: 'gnome-calculator', procWin: 'CalculatorApp' },
  calculator: { win: 'calc', mac: 'Calculator', linux: 'gnome-calculator', procWin: 'CalculatorApp' },
  code: { win: 'code', mac: 'Visual Studio Code', linux: 'code', procWin: 'Code' },
  vscode: { win: 'code', mac: 'Visual Studio Code', linux: 'code', procWin: 'Code' },
  cursor: { win: 'cursor', mac: 'Cursor', linux: 'cursor', procWin: 'Cursor' },
  explorer: { win: 'explorer', mac: 'Finder', linux: 'xdg-open', procWin: 'explorer' },
  cmd: { win: 'cmd', mac: 'Terminal', linux: 'x-terminal-emulator', procWin: 'cmd' },
  terminal: { win: 'wt', mac: 'Terminal', linux: 'x-terminal-emulator', procWin: 'WindowsTerminal' },
  wt: { win: 'wt', mac: 'Terminal', linux: 'x-terminal-emulator', procWin: 'WindowsTerminal' },
  powershell: { win: 'powershell', mac: 'Terminal', linux: 'pwsh', procWin: 'powershell' },
  mspaint: { win: 'mspaint', mac: 'Preview', linux: 'gimp', procWin: 'mspaint' },
  paint: { win: 'mspaint', mac: 'Preview', linux: 'gimp', procWin: 'mspaint' },
  taskmgr: { win: 'taskmgr', mac: 'Activity Monitor', linux: 'gnome-system-monitor', procWin: 'Taskmgr' },
  winword: { win: 'winword', mac: 'Microsoft Word', linux: 'libreoffice', procWin: 'WINWORD' },
  word: { win: 'winword', mac: 'Microsoft Word', linux: 'libreoffice', procWin: 'WINWORD' },
  excel: { win: 'excel', mac: 'Microsoft Excel', linux: 'libreoffice', procWin: 'EXCEL' },
  powerpnt: { win: 'powerpnt', mac: 'Microsoft PowerPoint', linux: 'libreoffice', procWin: 'POWERPNT' },
  powerpoint: { win: 'powerpnt', mac: 'Microsoft PowerPoint', linux: 'libreoffice', procWin: 'POWERPNT' },
  vlc: { win: 'vlc', mac: 'VLC', linux: 'vlc', procWin: 'vlc' },
  snippingtool: { win: 'snippingtool', mac: 'Screenshot', linux: 'gnome-screenshot', procWin: 'SnippingTool' },
  photos: { win: 'ms-photos:', mac: 'Photos', linux: 'eog', procWin: 'Microsoft.Photos' },
  settings: { win: 'ms-settings:', mac: 'System Settings', linux: 'gnome-control-center', procWin: 'SystemSettings' },
};

const CRITICAL_SYSTEM_PROCESSES = new Set([
  'explorer',
  'winlogon',
  'csrss',
  'lsass',
  'services',
  'smss',
  'svchost',
  'system',
  'wininit',
  'dwm',
]);

function getDataDir(): string {
  try {
    return app.getPath('userData');
  } catch {
    return path.join(os.homedir(), '.sentex-runtime');
  }
}

function getIdentityFilePath(): string {
  return path.join(getDataDir(), 'desktop-identity.json');
}

function getAuditLogPath(): string {
  return path.join(getDataDir(), 'security-audit.jsonl');
}

function writeAuditLog(action: string, status: 'allowed' | 'blocked' | 'executed' | 'error', detail: string) {
  try {
    const dir = getDataDir();
    fs.mkdirSync(dir, { recursive: true });
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      action,
      status,
      detail: detail.slice(0, 300),
    });
    fs.appendFileSync(getAuditLogPath(), `${entry}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // non-fatal audit write failure
  }
}

function resolveKnownFolder(
  name: 'desktop' | 'documents' | 'downloads' | 'pictures' | 'videos' | 'music' | 'home'
): string {
  try {
    const p = app.getPath(name);
    if ((name === 'desktop' || name === 'pictures' || name === 'documents') && process.platform === 'win32') {
      const home = os.homedir();
      const folderCap = name.charAt(0).toUpperCase() + name.slice(1);
      const oneDrivePath = path.join(home, 'OneDrive', folderCap);
      if (fs.existsSync(oneDrivePath) && (!fs.existsSync(p) || fs.readdirSync(p).length === 0)) {
        return oneDrivePath;
      }
    }
    if (p) return p;
  } catch {
    // fallback below
  }
  const home = os.homedir();
  if (name === 'home') return home;
  return path.join(home, name.charAt(0).toUpperCase() + name.slice(1));
}

function resolveUserPath(rawPath: string): string {
  const home = resolveKnownFolder('home');
  const clean = String(rawPath || '').trim();
  if (!clean) return home;

  if (clean.startsWith('~')) {
    return path.resolve(home, clean.slice(1).replace(/^[\\/]+/, ''));
  }
  if (path.isAbsolute(clean)) {
    return path.resolve(clean);
  }

  const normalized = clean.replace(/\\/g, '/').replace(/^\/+/, '');
  const lower = normalized.toLowerCase();

  const knownRoots: Array<{ prefix: string; folder: 'desktop' | 'documents' | 'downloads' | 'pictures' | 'videos' | 'music' }> = [
    { prefix: 'desktop', folder: 'desktop' },
    { prefix: 'documents', folder: 'documents' },
    { prefix: 'downloads', folder: 'downloads' },
    { prefix: 'pictures', folder: 'pictures' },
    { prefix: 'gallery', folder: 'pictures' },
    { prefix: 'videos', folder: 'videos' },
    { prefix: 'music', folder: 'music' },
  ];

  for (const item of knownRoots) {
    if (lower === item.prefix || lower.startsWith(`${item.prefix}/`)) {
      const rest = normalized.slice(item.prefix.length).replace(/^\/+/, '');
      const rootDir = resolveKnownFolder(item.folder);
      return rest ? path.resolve(rootDir, rest) : rootDir;
    }
  }

  return path.resolve(home, normalized);
}

function isProtectedSystemPath(targetPath: string): boolean {
  const norm = path.resolve(targetPath).toLowerCase().replace(/[\\/]+$/, '');
  const home = resolveKnownFolder('home').toLowerCase().replace(/[\\/]+$/, '');
  if (!norm || norm === home || norm === path.parse(norm).root.toLowerCase().replace(/[\\/]+$/, '')) {
    return true;
  }
  if (/(^|[\\/])(\.env(\..*)?|\.ssh|id_rsa|vault\.key|login data|cookies)/i.test(norm)) {
    return true;
  }
  if (process.platform === 'win32') {
    const blocked = ['c:\\windows', 'c:\\program files', 'c:\\program files (x86)', 'c:\\users'];
    return blocked.some((b) => norm === b || norm.startsWith(b + '\\'));
  }
  const blockedUnix = ['/bin', '/boot', '/dev', '/etc', '/lib', '/proc', '/root', '/sbin', '/sys', '/usr', '/var'];
  return blockedUnix.some((b) => norm === b || norm.startsWith(b + '/'));
}

function validateSafeDownloadUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Private/local network downloads are blocked.');
  }
  if (net.isIP(host)) {
    if (
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('127.') ||
      host.startsWith('169.254.')
    ) {
      throw new Error('Private IP downloads are blocked.');
    }
  }
  return parsed;
}

function runPowerShellEnv(
  script: string,
  extraEnv: Record<string, string> = {},
  timeout = 12000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        env: { ...process.env, ...extraEnv },
        timeout,
        maxBuffer: 512 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr || err.message));
        } else {
          resolve({ stdout: stdout || '', stderr: stderr || '' });
        }
      }
    );
  });
}

function mapHotkeyToSendKeys(rawKeys: string): string {
  const parts = rawKeys
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  let mods = '';
  let mainKey = '';
  const specialMap: Record<string, string> = {
    enter: '{ENTER}',
    return: '{ENTER}',
    tab: '{TAB}',
    esc: '{ESC}',
    escape: '{ESC}',
    backspace: '{BACKSPACE}',
    delete: '{DELETE}',
    del: '{DELETE}',
    up: '{UP}',
    down: '{DOWN}',
    left: '{LEFT}',
    right: '{RIGHT}',
    home: '{HOME}',
    end: '{END}',
    pgup: '{PGUP}',
    pgdn: '{PGDN}',
    space: ' ',
    f1: '{F1}',
    f2: '{F2}',
    f3: '{F3}',
    f4: '{F4}',
    f5: '{F5}',
    f11: '{F11}',
    f12: '{F12}',
  };
  for (const p of parts) {
    if (p === 'ctrl' || p === 'control') mods += '^';
    else if (p === 'alt') mods += '%';
    else if (p === 'shift') mods += '+';
    else mainKey = specialMap[p] || (p.length === 1 ? p : `{${p.toUpperCase()}}`);
  }
  return `${mods}${mainKey || '{ENTER}'}`;
}

export class NativePcRuntime {
  private identity: PersistedDesktopIdentity | null = null;
  private prevCpus = os.cpus().map((c) => ({ ...c.times }));

  init(): DesktopRuntimeHealth {
    this.ensureIdentity();
    return this.getHealth();
  }

  private ensureIdentity(): PersistedDesktopIdentity {
    if (this.identity) return this.identity;
    const filePath = getIdentityFilePath();
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as PersistedDesktopIdentity;
      if (parsed && parsed.pairingId) {
        this.identity = parsed;
        return parsed;
      }
    } catch {
      // Create fresh identity
    }

    const tokenPlain = crypto.randomBytes(32).toString('hex');
    let encryptedTokenHex: string | undefined;
    let fallbackToken: string | undefined;

    try {
      if (safeStorage.isEncryptionAvailable()) {
        encryptedTokenHex = safeStorage.encryptString(tokenPlain).toString('hex');
      } else {
        fallbackToken = tokenPlain;
      }
    } catch {
      fallbackToken = tokenPlain;
    }

    const created: PersistedDesktopIdentity = {
      pairingId: `sentex-win-${crypto.randomBytes(8).toString('hex')}`,
      ...(encryptedTokenHex ? { encryptedTokenHex } : {}),
      ...(fallbackToken ? { fallbackToken } : {}),
      pairedAt: new Date().toISOString(),
      autoStartEnabled: false,
    };

    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(created, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // ignore write failure
    }

    this.identity = created;
    writeAuditLog('runtime_init', 'executed', 'Initialized integrated desktop identity');
    return created;
  }

  getAutoStart(): boolean {
    try {
      if (process.platform === 'win32' || process.platform === 'darwin') {
        const loginSettings = app.getLoginItemSettings();
        return Boolean(loginSettings.openAtLogin);
      }
    } catch {
      // ignore
    }
    return Boolean(this.ensureIdentity().autoStartEnabled);
  }

  setAutoStart(enabled: boolean): { ok: boolean; autoStartEnabled: boolean } {
    const id = this.ensureIdentity();
    id.autoStartEnabled = Boolean(enabled);
    try {
      fs.mkdirSync(path.dirname(getIdentityFilePath()), { recursive: true });
      fs.writeFileSync(getIdentityFilePath(), JSON.stringify(id, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // ignore
    }

    try {
      if (process.platform === 'win32' || process.platform === 'darwin') {
        app.setLoginItemSettings({
          openAtLogin: Boolean(enabled),
          args: enabled ? ['--sentex-background-launch'] : [],
        });
      }
    } catch {
      // ignore
    }

    writeAuditLog('set_autostart', 'executed', `Auto-start=${String(enabled)}`);
    return { ok: true, autoStartEnabled: Boolean(enabled) };
  }

  getHealth(): DesktopRuntimeHealth {
    const id = this.ensureIdentity();
    const cpus = os.cpus();
    let idleDiff = 0;
    let totalDiff = 0;
    cpus.forEach((cpu, idx) => {
      const prev = this.prevCpus[idx] || cpu.times;
      const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
      const currTotal = cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
      idleDiff += Math.max(0, cpu.times.idle - prev.idle);
      totalDiff += Math.max(1, currTotal - prevTotal);
    });
    this.prevCpus = cpus.map((c) => ({ ...c.times }));
    const cpuPercent = Math.min(99, Math.max(2, Math.round((1 - idleDiff / Math.max(1, totalDiff)) * 100)));

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const ramPercent = Math.round(((totalMem - freeMem) / Math.max(1, totalMem)) * 100);

    let diskFreeGb = 0;
    try {
      const home = resolveKnownFolder('home');
      const stat = fs.statfsSync(home);
      diskFreeGb = +((stat.bavail * stat.bsize) / 1024 ** 3).toFixed(2);
    } catch {
      diskFreeGb = 0;
    }

    return {
      online: true,
      status: 'connected',
      paired: Boolean(id.pairingId),
      transport: 'electron-ipc',
      version: RUNTIME_VERSION,
      pid: process.pid,
      platform: process.platform === 'win32' ? 'Windows' : os.platform(),
      hostname: os.hostname(),
      desktop: resolveKnownFolder('desktop'),
      documents: resolveKnownFolder('documents'),
      downloads: resolveKnownFolder('downloads'),
      pictures: resolveKnownFolder('pictures'),
      videos: resolveKnownFolder('videos'),
      cpu_percent: cpuPercent,
      ram_percent: ramPercent,
      disk_free_gb: diskFreeGb,
      uptime_seconds: Math.round((Date.now() - STARTED_AT) / 1000),
      autoStartEnabled: this.getAutoStart(),
      lastConnectedAt: new Date().toISOString(),
    };
  }

  async execute(
    action: string,
    params: Record<string, unknown> = {},
    approved = false
  ): Promise<{ ok: boolean; status: string; data?: Record<string, unknown>; error?: string }> {
    try {
      switch (action) {
        case 'open_url': {
          const url = String(params.url || '').trim();
          const parsed = new URL(url);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            throw new Error('Only HTTP/HTTPS URLs are permitted.');
          }
          await shell.openExternal(parsed.toString());
          writeAuditLog('open_url', 'executed', parsed.hostname);
          return { ok: true, status: 'executed', data: { status: 'executed', url: parsed.toString() } };
        }

        case 'open_folder': {
          const target = resolveUserPath(String(params.path || 'Documents'));
          if (isProtectedSystemPath(target)) throw new Error('Target folder is protected.');
          await fsp.mkdir(target, { recursive: true });
          const errMsg = await shell.openPath(target);
          if (errMsg) throw new Error(errMsg);
          writeAuditLog('open_folder', 'executed', path.basename(target));
          return { ok: true, status: 'executed', data: { status: 'executed', path: target } };
        }

        case 'open_app': {
          const rawApp = String(params.name || params.app || '').trim().toLowerCase().replace(/\s+/g, '');
          const spacedApp = String(params.name || params.app || '').trim().toLowerCase();
          if (!spacedApp) throw new Error('Application name is required.');
          if (/[&|;<>^`\n\r"'$()]/.test(spacedApp)) {
            throw new Error('Invalid characters in application name.');
          }
          const entry = ALLOWED_QUICK_APPS[spacedApp] || ALLOWED_QUICK_APPS[rawApp];
          if (!entry) {
            writeAuditLog('open_app', 'blocked', spacedApp);
            throw new Error(
              `Application "${spacedApp}" requires explicit Run Command approval to launch.`
            );
          }
          const appCmd =
            process.platform === 'win32'
              ? entry.win
              : process.platform === 'darwin'
                ? entry.mac
                : entry.linux;

          if (!appCmd) throw new Error(`Application "${spacedApp}" is unavailable on this OS.`);

          if (process.platform === 'win32') {
            if (appCmd.endsWith(':')) {
              await shell.openExternal(appCmd);
            } else {
              const targetArg = typeof params.arg === 'string' && params.arg.trim() ? [resolveUserPath(params.arg.trim())] : [];
              const child = spawn('cmd.exe', ['/c', 'start', '', appCmd, ...targetArg], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
                shell: false,
              });
              child.unref();
            }
          } else if (process.platform === 'darwin') {
            const child = spawn('open', ['-a', appCmd], { detached: true, stdio: 'ignore', shell: false });
            child.unref();
          } else {
            const child = spawn(appCmd, [], { detached: true, stdio: 'ignore', shell: false });
            child.unref();
          }
          writeAuditLog('open_app', 'executed', spacedApp);
          return { ok: true, status: 'executed', data: { status: 'executed', app: spacedApp } };
        }

        case 'close_app': {
          const rawApp = String(params.name || params.app || '').trim().toLowerCase().replace(/\.exe$/i, '');
          if (!rawApp || /[&|;<>^`\n\r"'$()]/.test(rawApp)) {
            throw new Error('Valid application name is required.');
          }
          if (CRITICAL_SYSTEM_PROCESSES.has(rawApp)) {
            writeAuditLog('close_app', 'blocked', rawApp);
            throw new Error('System-critical processes cannot be closed.');
          }
          const entry = ALLOWED_QUICK_APPS[rawApp];
          const procName = entry?.procWin || rawApp;
          if (process.platform !== 'win32') {
            throw new Error('Application closing is natively supported on Windows.');
          }
          await runPowerShellEnv(
            '$procs = Get-Process -Name $env:SENTEX_PROC -ErrorAction SilentlyContinue; ' +
            'if (-not $procs) { throw "Process not running." }; ' +
            'foreach ($p in $procs) { if (-not $p.CloseMainWindow()) { Stop-Process -Id $p.Id -ErrorAction Stop } }',
            { SENTEX_PROC: procName }
          );
          writeAuditLog('close_app', 'executed', procName);
          return { ok: true, status: 'executed', data: { status: 'executed', closedApp: rawApp } };
        }

        case 'mouse_move': {
          if (process.platform !== 'win32') {
            throw new Error('Direct OS mouse control requires Windows.');
          }
          const x = Math.max(0, Math.round(Number(params.x ?? 0)));
          const y = Math.max(0, Math.round(Number(params.y ?? 0)));
          const ps =
            'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y);" -Name U32 -Namespace Win32; ' +
            '[Win32.U32]::SetCursorPos([int]$env:SENTEX_X, [int]$env:SENTEX_Y) | Out-Null';
          await runPowerShellEnv(ps, { SENTEX_X: String(x), SENTEX_Y: String(y) });
          writeAuditLog('mouse_move', 'executed', `${x},${y}`);
          return { ok: true, status: 'executed', data: { status: 'executed', x, y } };
        }

        case 'mouse_click': {
          if (process.platform !== 'win32') {
            throw new Error('Direct OS mouse click requires Windows.');
          }
          const x = params.x !== undefined ? Math.max(0, Math.round(Number(params.x))) : null;
          const y = params.y !== undefined ? Math.max(0, Math.round(Number(params.y))) : null;
          const button = String(params.button || 'left').toLowerCase();
          const doubleClick = Boolean(params.double || params.doubleClick);
          const flags =
            button === 'right'
              ? { down: '0x0008', up: '0x0010' }
              : button === 'middle'
                ? { down: '0x0020', up: '0x0040' }
                : { down: '0x0002', up: '0x0004' };
          const movePart =
            x !== null && y !== null
              ? '[Win32.U32Click]::SetCursorPos([int]$env:SENTEX_X, [int]$env:SENTEX_Y) | Out-Null; Start-Sleep -Milliseconds 40; '
              : '';
          const clickTwice = doubleClick
            ? `Start-Sleep -Milliseconds 80; [Win32.U32Click]::mouse_event(${flags.down},0,0,0,[UIntPtr]::Zero); [Win32.U32Click]::mouse_event(${flags.up},0,0,0,[UIntPtr]::Zero);`
            : '';
          const ps =
            'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\\"user32.dll\\")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);" -Name U32Click -Namespace Win32; ' +
            movePart +
            `[Win32.U32Click]::mouse_event(${flags.down},0,0,0,[UIntPtr]::Zero); [Win32.U32Click]::mouse_event(${flags.up},0,0,0,[UIntPtr]::Zero); ` +
            clickTwice;
          await runPowerShellEnv(ps, {
            SENTEX_X: String(x ?? 0),
            SENTEX_Y: String(y ?? 0),
          });
          writeAuditLog('mouse_click', 'executed', `${button}${doubleClick ? 'x2' : ''}`);
          return { ok: true, status: 'executed', data: { status: 'executed', button, x, y, doubleClick } };
        }

        case 'mouse_scroll': {
          if (process.platform !== 'win32') {
            throw new Error('Direct OS mouse scroll requires Windows.');
          }
          const delta = Math.round(Number(params.delta ?? -240));
          const ps =
            'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);" -Name U32Scroll -Namespace Win32; ' +
            '[Win32.U32Scroll]::mouse_event(0x0800, 0, 0, [int]$env:SENTEX_DELTA, [UIntPtr]::Zero)';
          await runPowerShellEnv(ps, { SENTEX_DELTA: String(delta) });
          writeAuditLog('mouse_scroll', 'executed', String(delta));
          return { ok: true, status: 'executed', data: { status: 'executed', delta } };
        }

        case 'key_type': {
          if (process.platform !== 'win32') {
            throw new Error('Direct OS keyboard typing requires Windows.');
          }
          const rawText = String(params.text ?? '');
          if (!rawText) throw new Error('Text to type is required.');
          // Escape SendKeys special chars so literal typing stays safe
          const escaped = rawText
            .replace(/([+^%~(){}[\]])/g, '{$1}')
            .replace(/\r?\n/g, '{ENTER}');
          const ps =
            'Add-Type -AssemblyName System.Windows.Forms; ' +
            '[System.Windows.Forms.SendKeys]::SendWait($env:SENTEX_KEYS_TEXT)';
          await runPowerShellEnv(ps, { SENTEX_KEYS_TEXT: escaped });
          writeAuditLog('key_type', 'executed', `${rawText.length} chars`);
          return { ok: true, status: 'executed', data: { status: 'executed', length: rawText.length } };
        }

        case 'hotkey': {
          if (process.platform !== 'win32') {
            throw new Error('Direct OS keyboard hotkeys require Windows.');
          }
          const rawKeys = String(params.keys || '');
          if (!rawKeys) throw new Error('Hotkey combination is required.');
          const sendKeysSpec = mapHotkeyToSendKeys(rawKeys);
          const ps =
            'Add-Type -AssemblyName System.Windows.Forms; ' +
            '[System.Windows.Forms.SendKeys]::SendWait($env:SENTEX_HOTKEY)';
          await runPowerShellEnv(ps, { SENTEX_HOTKEY: sendKeysSpec });
          writeAuditLog('hotkey', 'executed', rawKeys);
          return { ok: true, status: 'executed', data: { status: 'executed', keys: rawKeys } };
        }

        case 'mkdir': {
          const full = resolveUserPath(String(params.path || ''));
          if (isProtectedSystemPath(full)) throw new Error('Target directory is protected.');
          await fsp.mkdir(full, { recursive: true });
          writeAuditLog('mkdir', 'executed', path.basename(full));
          return { ok: true, status: 'executed', data: { status: 'executed', path: full } };
        }

        case 'write_file': {
          const full = resolveUserPath(String(params.path || ''));
          if (isProtectedSystemPath(full)) throw new Error('Target file path is protected.');
          await fsp.mkdir(path.dirname(full), { recursive: true });
          await fsp.writeFile(full, String(params.content ?? ''), 'utf8');
          writeAuditLog('write_file', 'executed', path.basename(full));
          return { ok: true, status: 'executed', data: { status: 'executed', path: full } };
        }

        case 'read_file': {
          const full = resolveUserPath(String(params.path || ''));
          if (isProtectedSystemPath(full)) throw new Error('Target file path is protected.');
          const st = await fsp.stat(full);
          if (st.size > 2 * 1024 * 1024) throw new Error('File exceeds 2 MB safety preview limit.');
          const content = await fsp.readFile(full, 'utf8');
          writeAuditLog('read_file', 'executed', path.basename(full));
          return { ok: true, status: 'executed', data: { status: 'executed', path: full, content } };
        }

        case 'move_path': {
          const src = resolveUserPath(String(params.source || ''));
          const dst = resolveUserPath(String(params.destination || ''));
          if (isProtectedSystemPath(src) || isProtectedSystemPath(dst)) {
            throw new Error('Protected OS paths cannot be moved.');
          }
          await fsp.mkdir(path.dirname(dst), { recursive: true });
          await fsp.rename(src, dst);
          writeAuditLog('move_path', 'executed', `${path.basename(src)}->${path.basename(dst)}`);
          return { ok: true, status: 'executed', data: { status: 'executed', source: src, destination: dst } };
        }

        case 'copy_path': {
          const src = resolveUserPath(String(params.source || ''));
          const dst = resolveUserPath(String(params.destination || ''));
          if (isProtectedSystemPath(src) || isProtectedSystemPath(dst)) {
            throw new Error('Protected OS paths cannot be copied.');
          }
          await fsp.mkdir(path.dirname(dst), { recursive: true });
          await fsp.cp(src, dst, { recursive: true });
          writeAuditLog('copy_path', 'executed', `${path.basename(src)}->${path.basename(dst)}`);
          return { ok: true, status: 'executed', data: { status: 'executed', source: src, destination: dst } };
        }

        case 'list_dir':
        case 'list_directory': {
          const rawDir = String(params.path || 'Desktop');
          const full = resolveUserPath(rawDir);
          const entries = await fsp.readdir(full, { withFileTypes: true });
          const items = await Promise.all(
            entries.slice(0, 300).map(async (e) => {
              const ep = path.join(full, e.name);
              let size = 0;
              try {
                if (e.isFile()) size = (await fsp.stat(ep)).size;
              } catch {
                size = 0;
              }
              return {
                name: e.name,
                path: ep,
                type: e.isDirectory() ? 'folder' : 'file',
                size,
              };
            })
          );
          items.sort((a, b) =>
            a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1
          );
          return {
            ok: true,
            status: 'executed',
            data: { status: 'executed', path: full, items, entries: items },
          };
        }

        case 'save_image': {
          const folderRaw = String(params.folder || 'Pictures');
          const dir = resolveUserPath(folderRaw);
          if (isProtectedSystemPath(dir)) throw new Error('Target directory is protected.');
          await fsp.mkdir(dir, { recursive: true });
          const safeName = path.basename(String(params.fileName || `sentex_${Date.now()}.png`)).replace(/[<>:"/\\|?*]/g, '_');
          const dest = path.join(dir, safeName);
          const b64 = String(params.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
          if (!b64) throw new Error('Image data is required.');
          await fsp.writeFile(dest, Buffer.from(b64, 'base64'));
          writeAuditLog('save_image', 'executed', safeName);
          return { ok: true, status: 'executed', data: { status: 'executed', path: dest, fileName: safeName } };
        }

        case 'download_file': {
          const urlStr = String(params.url || '').trim();
          const parsed = validateSafeDownloadUrl(urlStr);
          const folderRaw = String(params.folder || 'Downloads');
          const dir = resolveUserPath(folderRaw);
          if (isProtectedSystemPath(dir)) throw new Error('Target folder is protected.');
          await fsp.mkdir(dir, { recursive: true });

          const resp = await fetch(parsed.toString());
          if (!resp.ok) throw new Error(`Download failed with status ${resp.status}.`);
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length > 50 * 1024 * 1024) throw new Error('File exceeds 50 MB download limit.');

          const urlName = path.basename(parsed.pathname) || `download_${Date.now()}`;
          const safeName = path.basename(String(params.fileName || urlName)).replace(/[<>:"/\\|?*]/g, '_');
          const dest = path.join(dir, safeName);
          await fsp.writeFile(dest, buf);
          writeAuditLog('download_file', 'executed', safeName);
          return {
            ok: true,
            status: 'executed',
            data: { status: 'executed', path: dest, fileName: safeName, sizeBytes: buf.length },
          };
        }

        case 'create_shortcut': {
          const targetRaw = String(params.targetPath || params.target || '').trim();
          if (!targetRaw) throw new Error('Target path is required for shortcut.');
          const targetAbs = resolveUserPath(targetRaw);
          const desktopDir = resolveKnownFolder('desktop');
          await fsp.mkdir(desktopDir, { recursive: true });
          const baseName =
            String(params.shortcutName || path.basename(targetAbs) || 'SENTEX_Shortcut')
              .replace(/[<>:"/\\|?*]/g, '')
              .trim() || 'SENTEX_Shortcut';

          if (process.platform === 'win32') {
            const lnkName = baseName.toLowerCase().endsWith('.lnk') ? baseName : `${baseName}.lnk`;
            const lnkPath = path.join(desktopDir, lnkName);
            const psScript =
              '$ws = New-Object -ComObject WScript.Shell; ' +
              '$s = $ws.CreateShortcut($env:SENTEX_LNK); ' +
              '$s.TargetPath = $env:SENTEX_TGT; ' +
              '$s.WorkingDirectory = Split-Path -Parent $env:SENTEX_TGT; ' +
              '$s.Save()';
            await runPowerShellEnv(psScript, { SENTEX_LNK: lnkPath, SENTEX_TGT: targetAbs });
            writeAuditLog('create_shortcut', 'executed', lnkName);
            return {
              ok: true,
              status: 'executed',
              data: { status: 'executed', shortcutPath: lnkPath, targetPath: targetAbs },
            };
          } else {
            const linkPath = path.join(desktopDir, baseName);
            try {
              await fsp.unlink(linkPath);
            } catch {
              // ignore
            }
            await fsp.symlink(targetAbs, linkPath);
            writeAuditLog('create_shortcut', 'executed', baseName);
            return {
              ok: true,
              status: 'executed',
              data: { status: 'executed', shortcutPath: linkPath, targetPath: targetAbs },
            };
          }
        }

        case 'organize_desktop': {
          const targetDir = resolveUserPath(String(params.path || 'Desktop'));
          const categories: Record<string, Set<string>> = {
            Documents: new Set(['.pdf', '.doc', '.docx', '.txt', '.md', '.csv', '.xlsx', '.xls', '.pptx', '.ppt']),
            Images: new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp']),
            Videos: new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm']),
            Archives: new Set(['.zip', '.rar', '.7z', '.tar', '.gz']),
            Installers: new Set(['.exe', '.msi']),
          };
          let moved = 0;
          const entries = await fsp.readdir(targetDir, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isFile()) continue;
            const ext = path.extname(entry.name).toLowerCase();
            if (ext === '.lnk' || ext === '.url' || ext === '.ini') continue;
            for (const [folder, exts] of Object.entries(categories)) {
              if (exts.has(ext)) {
                const destDir = path.join(targetDir, folder);
                await fsp.mkdir(destDir, { recursive: true });
                const dest = path.join(destDir, entry.name);
                if (!fs.existsSync(dest)) {
                  await fsp.rename(path.join(targetDir, entry.name), dest);
                  moved += 1;
                }
                break;
              }
            }
          }
          writeAuditLog('organize_desktop', 'executed', `Moved ${moved} files`);
          return {
            ok: true,
            status: 'executed',
            data: { status: 'executed', moved, path: targetDir },
          };
        }

        case 'screenshot': {
          const sources = await desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: { width: 1920, height: 1080 },
          });
          if (!sources.length) {
            throw new Error('No active display screen source found.');
          }
          const pngBuf = sources[0].thumbnail.toPNG();
          if (!pngBuf || pngBuf.length === 0) {
            throw new Error('Screen capture returned an empty image buffer.');
          }
          writeAuditLog('screenshot', 'executed', `${pngBuf.length} bytes`);
          return {
            ok: true,
            status: 'executed',
            data: { status: 'executed', imageBase64: pngBuf.toString('base64') },
          };
        }

        case 'delete_path': {
          if (!approved) {
            writeAuditLog('delete_path', 'blocked', 'Missing explicit confirmation');
            throw new Error('Explicit user confirmation required before deleting.');
          }
          const full = resolveUserPath(String(params.path || ''));
          if (isProtectedSystemPath(full)) {
            writeAuditLog('delete_path', 'blocked', 'Protected system path');
            throw new Error('Deleting protected OS or home root paths is forbidden.');
          }
          await fsp.rm(full, { recursive: true, force: false });
          writeAuditLog('delete_path', 'executed', path.basename(full));
          return { ok: true, status: 'executed', data: { status: 'executed', deleted: full } };
        }

        case 'run_shell': {
          if (!approved) {
            writeAuditLog('run_shell', 'blocked', 'Missing explicit confirmation');
            throw new Error('Explicit user confirmation required before shell execution.');
          }
          const cmd = String(params.command || '').trim();
          if (!cmd) throw new Error('Command string is required.');
          if (/format\s+[a-z]:|rm\s+-rf\s+\/\s*$|mkfs/i.test(cmd)) {
            writeAuditLog('run_shell', 'blocked', 'Destructive disk command blocked');
            throw new Error('Catastrophic disk-wipe commands are blocked by SENTEX safety policy.');
          }

          const result = await new Promise<{ returncode: number; stdout: string; stderr: string }>(
            (resolve, reject) => {
              const bin = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
              const args = process.platform === 'win32' ? ['/d', '/s', '/c', cmd] : ['-c', cmd];
              execFile(bin, args, { timeout: 20000, maxBuffer: 512 * 1024 }, (err, stdout, stderr) => {
                if (err && typeof (err as NodeJS.ErrnoException).code === 'string' && !('status' in err)) {
                  reject(err);
                  return;
                }
                const exitCode =
                  typeof (err as { code?: number })?.code === 'number'
                    ? ((err as { code?: number }).code ?? 1)
                    : 0;
                resolve({
                  returncode: exitCode,
                  stdout: (stdout || '').slice(0, 4000),
                  stderr: (stderr || '').slice(0, 2000),
                });
              });
            }
          );
          writeAuditLog('run_shell', 'executed', `exit=${result.returncode}`);
          return { ok: true, status: 'executed', data: { status: 'executed', ...result } };
        }

        default:
          throw new Error(`Action "${action}" is not supported by the native desktop runtime.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Desktop runtime action failed.';
      writeAuditLog(action, 'error', msg);
      return { ok: false, status: 'error', error: msg };
    }
  }
}
