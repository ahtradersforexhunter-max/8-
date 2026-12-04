import type {
  GroundingLink,
  SentexView,
  SettingsSection,
  VisualPayload,
  WorkspaceSettings,
} from '../types/sentex';
import { searchSkills, TOTAL_INDEXED_SKILL_COUNT } from './skillRegistry';

export interface SentexDesktopBridge {
  isDesktopApp: true;
  getHealth: () => Promise<Record<string, unknown>>;
  reconnect: () => Promise<Record<string, unknown>>;
  execute: (
    action: string,
    params?: Record<string, unknown>,
    approved?: boolean
  ) => Promise<{ ok: boolean; status: string; data?: Record<string, unknown>; error?: string }>;
  getAutoStart: () => Promise<boolean>;
  setAutoStart: (enabled: boolean) => Promise<{ ok: boolean; autoStartEnabled: boolean }>;
}

declare global {
  interface Window {
    sentexDesktop?: SentexDesktopBridge;
  }
}

export function isDesktopAppEnvironment(): boolean {
  return typeof window !== 'undefined' && Boolean(window.sentexDesktop?.isDesktopApp);
}

export interface PendingExternalUrl {
  title: string;
  url: string;
}

export interface PendingLaptopConfirmation {
  title: string;
  description: string;
  actionType: 'pc_control' | 'file_manager';
  agentAction: string;
  agentParams: Record<string, unknown>;
}

export interface LaptopPermissionFlags {
  allowBrowserControl?: boolean;
  allowFileManager?: boolean;
  allowTerminalExec?: boolean;
  allowMouseKeyboard?: boolean;
  emergencyStopActive?: boolean;
}

export interface CommandExecutionResult {
  handled: boolean;
  replyText?: string;
  speakUrduText?: string;
  links?: GroundingLink[];
  visualPayload?: VisualPayload;
  pendingExternalUrl?: PendingExternalUrl;
  pendingConfirmation?: PendingLaptopConfirmation;
  screenshotBase64?: string;
  autonomousGoal?: string;
  openFolder?: string;
  taskTitle?: string;
  taskDetail?: string;
  actionType?: 'browser' | 'file_manager' | 'pc_control';
}

export interface CommandImageGenOutcome {
  ok: boolean;
  prompt: string;
  providerName?: string;
  modelUsed?: string;
  imageDataUrl?: string;
  error?: string;
}

export interface CommandExecutionContext {
  language: 'en' | 'ur' | 'roman-ur';
  source?: 'dashboard' | 'voice' | 'whatsapp';
  allowBrowserControl: boolean;
  allowFileManager: boolean;
  allowTerminalExec?: boolean;
  allowMouseKeyboard?: boolean;
  emergencyStopActive: boolean;
  settings?: WorkspaceSettings;
  desktopOnline?: boolean;
  onNavigateView: (view: SentexView, settingsSection?: SettingsSection) => void;
  onStopVoice?: () => void;
  onClearChat?: () => void;
  onGenerateImage?: (prompt: string) => Promise<CommandImageGenOutcome>;
}

const KNOWN_SITES: Array<{ keys: string[]; title: string; url: string }> = [
  { keys: ['youtube', 'yt', 'یوٹیوب', 'یو ٹیوب'], title: 'YouTube', url: 'https://www.youtube.com' },
  { keys: ['google', 'گوگل', 'گو گل'], title: 'Google', url: 'https://www.google.com' },
  { keys: ['gmail', 'email', 'جی میل', 'جیمیل'], title: 'Gmail', url: 'https://mail.google.com' },
  { keys: ['whatsapp', 'واٹس ایپ', 'واٹسایپ', 'واٹس اپ', 'وٹساپ'], title: 'WhatsApp Web', url: 'https://web.whatsapp.com' },
  { keys: ['facebook', 'fb', 'فیس بک', 'فیسبک'], title: 'Facebook', url: 'https://www.facebook.com' },
  { keys: ['instagram', 'insta', 'انسٹاگرام', 'انسٹا گرام'], title: 'Instagram', url: 'https://www.instagram.com' },
  { keys: ['github', 'گٹ ہب'], title: 'GitHub', url: 'https://github.com' },
  { keys: ['chatgpt', 'چیٹ جی پی ٹی'], title: 'ChatGPT', url: 'https://chatgpt.com' },
  { keys: ['twitter', 'x.com', 'ٹویٹر'], title: 'X', url: 'https://x.com' },
  { keys: ['linkedin', 'لنکڈ ان'], title: 'LinkedIn', url: 'https://www.linkedin.com' },
  { keys: ['tiktok', 'ٹک ٹاک', 'ٹکٹاک'], title: 'TikTok', url: 'https://www.tiktok.com' },
  { keys: ['netflix', 'نیٹ فلکس'], title: 'Netflix', url: 'https://www.netflix.com' },
  { keys: ['spotify', 'اسپاٹیفائی'], title: 'Spotify', url: 'https://open.spotify.com' },
  { keys: ['maps', 'google maps', 'میپس', 'گوگل میپس'], title: 'Google Maps', url: 'https://maps.google.com' },
];

const LAPTOP_APPS: Array<{ keys: string[]; title: string; cmd: string }> = [
  { keys: ['chrome', 'google chrome', 'کروم', 'گوگل کروم'], title: 'Google Chrome', cmd: 'chrome' },
  { keys: ['notepad', 'نوٹ پیڈ'], title: 'Notepad', cmd: 'notepad' },
  { keys: ['calculator', 'calc', 'کیلکولیٹر'], title: 'Calculator', cmd: 'calc' },
  { keys: ['vs code', 'vscode', 'code', 'وی ایس کوڈ'], title: 'VS Code', cmd: 'code' },
  { keys: ['explorer', 'my computer', 'this pc', 'فائل ایکسپلورر', 'مائی کمپیوٹر'], title: 'File Explorer', cmd: 'explorer' },
  { keys: ['cmd', 'terminal', 'command prompt', 'ٹرمینل'], title: 'Terminal', cmd: 'cmd' },
  { keys: ['powershell', 'پاور شیل'], title: 'PowerShell', cmd: 'powershell' },
  { keys: ['paint', 'mspaint', 'پینٹ'], title: 'Paint', cmd: 'mspaint' },
  { keys: ['task manager', 'taskmgr', 'ٹاسک مینیجر'], title: 'Task Manager', cmd: 'taskmgr' },
  { keys: ['word', 'ms word', 'ورڈ'], title: 'Microsoft Word', cmd: 'winword' },
  { keys: ['excel', 'ms excel', 'ایکسل'], title: 'Microsoft Excel', cmd: 'excel' },
];

export type PcConnectionStatus = 'connected' | 'reconnecting' | 'offline';

export interface LaptopAgentHealth {
  online: boolean;
  status?: PcConnectionStatus;
  mode?: 'electron-desktop' | 'web-sandbox';
  paired?: boolean;
  reconnectAttempt?: number;
  lastConnectedAt?: string | null;
  transport?: 'electron-ipc' | 'web-sandbox';
  version?: string;
  pid?: number;
  platform?: string;
  hostname?: string;
  desktop?: string;
  cpu_percent?: number;
  ram_percent?: number;
  disk_free_gb?: number;
  autoStartEnabled?: boolean;
  error?: string;
}

export async function checkLocalLaptopAgent(
  options?: { allowReconnect?: boolean }
): Promise<LaptopAgentHealth> {
  const bridge = typeof window !== 'undefined' ? window.sentexDesktop : undefined;
  if (bridge?.isDesktopApp) {
    try {
      const data = options?.allowReconnect ? await bridge.reconnect() : await bridge.getHealth();
      const online = data.online === true;
      return {
        online,
        status: online ? 'connected' : 'offline',
        mode: 'electron-desktop',
        paired: Boolean(data.paired ?? online),
        transport: 'electron-ipc',
        lastConnectedAt:
          typeof data.lastConnectedAt === 'string' ? data.lastConnectedAt : new Date().toISOString(),
        version: typeof data.version === 'string' ? data.version : undefined,
        pid: typeof data.pid === 'number' ? data.pid : undefined,
        platform: typeof data.platform === 'string' ? data.platform : undefined,
        hostname: typeof data.hostname === 'string' ? data.hostname : undefined,
        desktop: typeof data.desktop === 'string' ? data.desktop : undefined,
        cpu_percent: typeof data.cpu_percent === 'number' ? data.cpu_percent : undefined,
        ram_percent: typeof data.ram_percent === 'number' ? data.ram_percent : undefined,
        disk_free_gb: typeof data.disk_free_gb === 'number' ? data.disk_free_gb : undefined,
        autoStartEnabled: Boolean(data.autoStartEnabled),
        error: typeof data.error === 'string' ? data.error : undefined,
      };
    } catch {
      return {
        online: false,
        status: 'offline',
        mode: 'electron-desktop',
        transport: 'electron-ipc',
        error: 'Native Desktop Runtime is temporarily unavailable.',
      };
    }
  }

  try {
    const res = await fetch('/api/pc-runtime/status', { cache: 'no-store' });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      online: Boolean(data.online),
      status: data.online ? 'connected' : 'offline',
      mode: 'web-sandbox',
      transport: 'web-sandbox',
      platform: typeof data.platform === 'string' ? data.platform : undefined,
      error:
        typeof data.message === 'string'
          ? data.message
          : 'Browser preview mode active. Native desktop actions require the SENTEX Windows Desktop Application.',
    };
  } catch {
    return {
      online: false,
      status: 'offline',
      mode: 'web-sandbox',
      transport: 'web-sandbox',
      error: 'Browser preview mode active. Native desktop actions require the SENTEX Windows Desktop Application.',
    };
  }
}

export async function getDesktopAutoStart(): Promise<boolean> {
  const bridge = typeof window !== 'undefined' ? window.sentexDesktop : undefined;
  if (!bridge?.isDesktopApp) return false;
  try {
    return await bridge.getAutoStart();
  } catch {
    return false;
  }
}

export async function setDesktopAutoStart(
  enabled: boolean
): Promise<{ ok: boolean; autoStartEnabled: boolean }> {
  const bridge = typeof window !== 'undefined' ? window.sentexDesktop : undefined;
  if (!bridge?.isDesktopApp) return { ok: false, autoStartEnabled: false };
  try {
    return await bridge.setAutoStart(Boolean(enabled));
  } catch {
    return { ok: false, autoStartEnabled: false };
  }
}

export async function callLocalLaptopAgent(
  action: string,
  params: Record<string, unknown>,
  options?: { approved?: boolean }
): Promise<{
  ok: boolean;
  offline?: boolean;
  data?: Record<string, unknown>;
  error?: string;
}> {
  const bridge = typeof window !== 'undefined' ? window.sentexDesktop : undefined;
  if (bridge?.isDesktopApp) {
    try {
      const res = await bridge.execute(action, params, Boolean(options?.approved));
      if (!res.ok) {
        return {
          ok: false,
          offline: false,
          data: res.data,
          error: res.error || 'Desktop runtime rejected action.',
        };
      }
      return { ok: true, data: res.data };
    } catch {
      return {
        ok: false,
        offline: true,
        error: 'Native Desktop Runtime did not respond.',
      };
    }
  }

  return {
    ok: false,
    offline: true,
    error: 'Desktop control requires the installed SENTEX Desktop App (currently running in Web Sandbox mode).',
  };
}

export function isSafeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // invalid url
  }
  return null;
}

export function triggerSafeExternalLink(rawUrl: string): string | null {
  const safeUrl = isSafeHttpUrl(rawUrl);
  if (!safeUrl || typeof document === 'undefined') return null;
  const anchor = document.createElement('a');
  anchor.href = safeUrl;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  return safeUrl;
}

export function triggerFileDownload(filename: string, content: string) {
  if (typeof document === 'undefined') return;
  const safeName = filename.split('/').pop() || 'SENTEX_File.txt';
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function hasUserActivation(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as { userActivation?: { isActive?: boolean } };
  return Boolean(nav.userActivation?.isActive);
}

export async function openWebUrlWithFeedback(
  rawUrl: string,
  source: 'dashboard' | 'voice' | 'whatsapp' = 'dashboard'
): Promise<{
  safeUrl: string | null;
  openedDirectly: boolean;
  laptopOpened: boolean;
}> {
  const userActive = hasUserActivation();
  const safeUrl = isSafeHttpUrl(rawUrl);
  if (!safeUrl) {
    return { safeUrl: null, openedDirectly: false, laptopOpened: false };
  }

  if (isDesktopAppEnvironment()) {
    const desktopOpen = await callLocalLaptopAgent('open_url', { url: safeUrl }, { approved: true });
    if (desktopOpen.ok) {
      return { safeUrl, openedDirectly: true, laptopOpened: true };
    }
  }

  triggerSafeExternalLink(safeUrl);
  const openedDirectly = userActive && source !== 'voice';
  return {
    safeUrl,
    openedDirectly,
    laptopOpened: false,
  };
}

export function stripActionTags(rawText: string): {
  cleanText: string;
  speakUrduText?: string;
} {
  let speakUrduText: string | undefined;
  const cleanText = rawText
    .replace(/\[\[OPEN_URL:(https?:\/\/[^\]]+)\]\]/gi, '')
    .replace(/\[\[OPEN_APP:([^\]]+)\]\]/gi, '')
    .replace(/\[\[CLOSE_APP:([^\]]+)\]\]/gi, '')
    .replace(/\[\[OPEN_FOLDER:([^\]]+)\]\]/gi, '')
    .replace(/\[\[MKDIR:([^\]]+)\]\]/gi, '')
    .replace(/\[\[CREATE_FILE:([^|\]]+)\|([^\]]*)\]\]/gi, '')
    .replace(/\[\[MOVE_PATH:([^|\]]+)\|([^\]]+)\]\]/gi, '')
    .replace(/\[\[COPY_PATH:([^|\]]+)\|([^\]]+)\]\]/gi, '')
    .replace(/\[\[CREATE_SHORTCUT:([^|\]]+)\|?([^\]]*)\]\]/gi, '')
    .replace(/\[\[DOWNLOAD_FILE:([^|\]]+)\|?([^\]]*)\]\]/gi, '')
    .replace(/\[\[MOUSE_MOVE:([^\]]+)\]\]/gi, '')
    .replace(/\[\[MOUSE_CLICK:([^\]]+)\]\]/gi, '')
    .replace(/\[\[DELETE_PATH:([^\]]+)\]\]/gi, '')
    .replace(/\[\[RUN_SHELL:([^\]]+)\]\]/gi, '')
    .replace(/\[\[GENERATE_IMAGE:([^\]]+)\]\]/gi, '')
    .replace(/\[\[KEY_TYPE:([^\]]+)\]\]/gi, '')
    .replace(/\[\[HOTKEY:([^\]]+)\]\]/gi, '')
    .replace(/\[\[AUTONOMOUS_TASK:([^\]]+)\]\]/gi, '')
    .replace(/\[\[SCREENSHOT\]\]/gi, '')
    .replace(/\[\[SPEAK_URDU:([^\]]+)\]\]/gi, (_match, urdu: string) => {
      const cleanedUrdu = urdu.trim();
      if (cleanedUrdu) speakUrduText = cleanedUrdu;
      return '';
    })
    .replace(/\s+\n/g, '\n')
    .trim();
  return { cleanText, speakUrduText };
}

export function extractAndRunActionTags(rawText: string): {
  cleanText: string;
  speakUrduText?: string;
  links: GroundingLink[];
} {
  const links: GroundingLink[] = [];
  rawText.replace(/\[\[OPEN_URL:(https?:\/\/[^\]]+)\]\]/gi, (_match, url: string) => {
    const safe = isSafeHttpUrl(url);
    if (safe) {
      let hostTitle = safe;
      try {
        hostTitle = new URL(safe).hostname.replace(/^www\./, '');
      } catch {
        // keep url
      }
      links.push({ type: 'web', title: `Open ${hostTitle}`, uri: safe });
    }
    return '';
  });
  const { cleanText, speakUrduText } = stripActionTags(rawText);
  return { cleanText, speakUrduText, links };
}

export async function fetchLiveIntelligence(
  kind: 'gold' | 'weather' | 'news' | 'markets',
  query?: string,
  timeframe: '24h' | '7d' | '1m' = '7d'
): Promise<VisualPayload> {
  try {
    const qs = new URLSearchParams({ kind, timeframe });
    if (query) qs.set('q', query);
    const res = await fetch(`/api/intel/live?${qs.toString()}`, { cache: 'no-store' });
    const data = (await res.json()) as VisualPayload;
    return data;
  } catch {
    return {
      kind,
      status: 'unavailable',
      title: `Live ${kind} feed`,
      summary: 'Live intelligence feed is temporarily unavailable right now.',
      speakUrduSummary: 'Live maloomat is waqt dastiyab nahi hain.',
      provider: 'SENTEX Live Intel',
      updatedAt: new Date().toISOString(),
      timeframe,
      metrics: [],
    };
  }
}

export async function executeAsyncActionTags(
  rawText: string,
  source: 'dashboard' | 'voice' | 'whatsapp' = 'dashboard',
  permissions?: LaptopPermissionFlags,
  onGenerateImage?: (prompt: string) => Promise<CommandImageGenOutcome>
): Promise<{
  cleanText: string;
  speakUrduText?: string;
  links: GroundingLink[];
  pendingExternalUrl?: PendingExternalUrl;
  pendingConfirmation?: PendingLaptopConfirmation;
  screenshotBase64?: string;
  autonomousGoal?: string;
  openFolder?: string;
  visualPayload?: VisualPayload;
  laptopOfflineNotice?: boolean;
}> {
  const urlActions: string[] = [];
  const openAppActions: string[] = [];
  const closeAppActions: string[] = [];
  const openFolderActions: string[] = [];
  const mkdirActions: string[] = [];
  const fileActions: Array<{ targetPath: string; content: string }> = [];
  const moveActions: Array<{ source: string; destination: string }> = [];
  const copyActions: Array<{ source: string; destination: string }> = [];
  const shortcutActions: Array<{ targetPath: string; shortcutName: string }> = [];
  const downloadActions: Array<{ url: string; folder: string }> = [];
  const mouseMoveActions: Array<{ x: number; y: number }> = [];
  const mouseClickActions: Array<{ button: string; x?: number; y?: number; double?: boolean }> = [];
  const keyTypeActions: string[] = [];
  const hotkeyActions: string[] = [];
  const deleteActions: string[] = [];
  const shellActions: string[] = [];
  const imagePrompts: string[] = [];
  let autonomousGoal: string | undefined;
  let wantsScreenshot = false;

  rawText.replace(/\[\[OPEN_URL:(https?:\/\/[^\]]+)\]\]/gi, (_m, u: string) => {
    const safe = isSafeHttpUrl(u);
    if (safe) urlActions.push(safe);
    return '';
  });

  rawText.replace(/\[\[GENERATE_IMAGE:([^\]]+)\]\]/gi, (_m, p: string) => {
    const clean = p.trim();
    if (clean) imagePrompts.push(clean);
    return '';
  });

  rawText.replace(/\[\[OPEN_APP:([^\]]+)\]\]/gi, (_m, app: string) => {
    const clean = app.trim();
    if (clean) openAppActions.push(clean);
    return '';
  });

  rawText.replace(/\[\[CLOSE_APP:([^\]]+)\]\]/gi, (_m, app: string) => {
    const clean = app.trim();
    if (clean) closeAppActions.push(clean);
    return '';
  });

  rawText.replace(/\[\[OPEN_FOLDER:([^\]]+)\]\]/gi, (_m, f: string) => {
    const clean = f.trim();
    if (clean) openFolderActions.push(clean);
    return '';
  });

  rawText.replace(/\[\[MKDIR:([^\]]+)\]\]/gi, (_m, p: string) => {
    const clean = p.trim().replace(/^\/+/, '');
    if (clean) mkdirActions.push(clean);
    return '';
  });

  rawText.replace(/\[\[CREATE_FILE:([^|\]]+)\|([^\]]*)\]\]/gi, (_m, p: string, c: string) => {
    const cleanPath = p.trim().replace(/^\/+/, '');
    if (cleanPath) {
      fileActions.push({ targetPath: cleanPath, content: c || '' });
    }
    return '';
  });

  rawText.replace(/\[\[MOVE_PATH:([^|\]]+)\|([^\]]+)\]\]/gi, (_m, s: string, d: string) => {
    const src = s.trim().replace(/^\/+/, '');
    const dst = d.trim().replace(/^\/+/, '');
    if (src && dst) moveActions.push({ source: src, destination: dst });
    return '';
  });

  rawText.replace(/\[\[COPY_PATH:([^|\]]+)\|([^\]]+)\]\]/gi, (_m, s: string, d: string) => {
    const src = s.trim().replace(/^\/+/, '');
    const dst = d.trim().replace(/^\/+/, '');
    if (src && dst) copyActions.push({ source: src, destination: dst });
    return '';
  });

  rawText.replace(/\[\[DOWNLOAD_FILE:([^|\]]+)\|?([^\]]*)\]\]/gi, (_m, u: string, folder: string) => {
    const safe = isSafeHttpUrl(u.trim());
    if (safe) downloadActions.push({ url: safe, folder: (folder || 'Downloads').trim() });
    return '';
  });

  rawText.replace(/\[\[MOUSE_MOVE:([^\]]+)\]\]/gi, (_m, coords: string) => {
    const parts = coords.split(',').map((n) => Number(n.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      mouseMoveActions.push({ x: parts[0], y: parts[1] });
    }
    return '';
  });

  rawText.replace(/\[\[MOUSE_CLICK:([^\]]+)\]\]/gi, (_m, args: string) => {
    const parts = args.split(',').map((p) => p.trim());
    const button = /^(right|middle|left|double)$/i.test(parts[0] || '') ? parts[0].toLowerCase() : 'left';
    const x = parts[1] !== undefined && Number.isFinite(Number(parts[1])) ? Number(parts[1]) : undefined;
    const y = parts[2] !== undefined && Number.isFinite(Number(parts[2])) ? Number(parts[2]) : undefined;
    mouseClickActions.push({
      button: button === 'double' ? 'left' : button,
      double: button === 'double',
      x,
      y,
    });
    return '';
  });

  rawText.replace(/\[\[KEY_TYPE:([^\]]+)\]\]/gi, (_m, txt: string) => {
    if (txt) keyTypeActions.push(txt);
    return '';
  });

  rawText.replace(/\[\[HOTKEY:([^\]]+)\]\]/gi, (_m, keys: string) => {
    if (keys.trim()) hotkeyActions.push(keys.trim());
    return '';
  });

  rawText.replace(/\[\[CREATE_SHORTCUT:([^|\]]+)\|?([^\]]*)\]\]/gi, (_m, t: string, s: string) => {
    const cleanTarget = t.trim().replace(/^\/+/, '');
    if (cleanTarget) {
      shortcutActions.push({
        targetPath: cleanTarget,
        shortcutName: (s || cleanTarget.split('/').pop() || 'SENTEX_File').trim(),
      });
    }
    return '';
  });

  rawText.replace(/\[\[DELETE_PATH:([^\]]+)\]\]/gi, (_m, p: string) => {
    const clean = p.trim();
    if (clean) deleteActions.push(clean);
    return '';
  });

  rawText.replace(/\[\[RUN_SHELL:([^\]]+)\]\]/gi, (_m, cmd: string) => {
    const clean = cmd.trim();
    if (clean) shellActions.push(clean);
    return '';
  });

  rawText.replace(/\[\[AUTONOMOUS_TASK:([^\]]+)\]\]/gi, (_m, g: string) => {
    if (g.trim()) autonomousGoal = g.trim();
    return '';
  });

  if (/\[\[SCREENSHOT\]\]/i.test(rawText)) {
    wantsScreenshot = true;
  }

  const stripped = stripActionTags(rawText);
  const links: GroundingLink[] = [];
  let pendingExternalUrl: PendingExternalUrl | undefined;
  let pendingConfirmation: PendingLaptopConfirmation | undefined;
  let screenshotBase64: string | undefined;
  let anyUrlBlocked = false;

  if (permissions?.emergencyStopActive) {
    return {
      cleanText: 'Emergency Stop is active. All PC control actions are halted.',
      speakUrduText: 'ایمرجنسی اسٹاپ آن ہے۔ تمام پی سی ایکشن روک دیے گئے ہیں۔',
      links,
    };
  }

  if (deleteActions.length > 0) {
    if (permissions?.allowFileManager === false) {
      return {
        cleanText: 'File management is currently disabled.',
        speakUrduText: 'فائل مینیجر کی اجازت بند ہے۔',
        links,
      };
    }
    const target = deleteActions[0];
    pendingConfirmation = {
      title: `Confirm Delete: ${target}`,
      description: `Permanently delete "${target}".`,
      actionType: 'file_manager',
      agentAction: 'delete_path',
      agentParams: { path: target },
    };
    return {
      cleanText: `Confirmation required before deleting "${target}". Click "Approve & Execute" to proceed.`,
      speakUrduText: `فائل یا فولڈر ڈیلیٹ کرنے سے پہلے آپ کی منظوری درکار ہے۔`,
      links,
      pendingConfirmation,
    };
  }

  if (shellActions.length > 0) {
    if (permissions?.allowTerminalExec === false) {
      return {
        cleanText: 'Terminal command execution is disabled.',
        speakUrduText: 'ٹرمینل کمانڈ کی اجازت بند ہے۔',
        links,
      };
    }
    const command = shellActions[0];
    pendingConfirmation = {
      title: 'Confirm Shell Command',
      description: `Run command: ${command}`,
      actionType: 'pc_control',
      agentAction: 'run_shell',
      agentParams: { command },
    };
    return {
      cleanText: `Approval required before running "${command}". Click "Approve & Execute" to confirm.`,
      speakUrduText: `کمانڈ چلانے سے پہلے آپ کی منظوری درکار ہے۔`,
      links,
      pendingConfirmation,
    };
  }

  if (permissions?.allowBrowserControl !== false) {
    for (const url of urlActions) {
      let hostTitle = url;
      try {
        hostTitle = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        // keep url
      }
      const openOutcome = await openWebUrlWithFeedback(url, source);
      if (openOutcome.safeUrl) {
        links.push({ type: 'web', title: `Open ${hostTitle}`, uri: openOutcome.safeUrl });
        if (!openOutcome.openedDirectly) {
          anyUrlBlocked = true;
          pendingExternalUrl = { title: hostTitle, url: openOutcome.safeUrl };
        }
      }
    }
  }

  let desktopNotice = false;
  let failedDesktopReason: string | undefined;
  let openFolder: string | undefined;

  for (const appName of openAppActions) {
    const res = await callLocalLaptopAgent('open_app', { name: appName }, { approved: true });
    if (!res.ok) {
      desktopNotice = true;
      failedDesktopReason = res.error;
    }
  }

  for (const appName of closeAppActions) {
    const res = await callLocalLaptopAgent('close_app', { name: appName }, { approved: true });
    if (!res.ok) {
      desktopNotice = true;
      failedDesktopReason = res.error;
    }
  }

  for (const folderName of openFolderActions) {
    openFolder = folderName;
    if (isDesktopAppEnvironment()) {
      await callLocalLaptopAgent('open_folder', { folder: folderName }, { approved: true });
    }
  }

  if (permissions?.allowMouseKeyboard !== false) {
    for (const mv of mouseMoveActions) {
      const res = await callLocalLaptopAgent('mouse_move', mv, { approved: true });
      if (!res.ok) {
        desktopNotice = true;
        failedDesktopReason = res.error;
      }
    }
    for (const mc of mouseClickActions) {
      const res = await callLocalLaptopAgent('mouse_click', mc, { approved: true });
      if (!res.ok) {
        desktopNotice = true;
        failedDesktopReason = res.error;
      }
    }
    for (const txt of keyTypeActions) {
      const res = await callLocalLaptopAgent('key_type', { text: txt }, { approved: true });
      if (!res.ok) {
        desktopNotice = true;
        failedDesktopReason = res.error;
      }
    }
    for (const hk of hotkeyActions) {
      const res = await callLocalLaptopAgent('hotkey', { keys: hk }, { approved: true });
      if (!res.ok) {
        desktopNotice = true;
        failedDesktopReason = res.error;
      }
    }
  }

  if (permissions?.allowFileManager !== false) {
    for (const dirPath of mkdirActions) {
      const res = await callLocalLaptopAgent('mkdir', { path: dirPath }, { approved: true });
      await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mkdir', targetPath: dirPath }),
      }).catch(() => null);
      if (!res.ok && isDesktopAppEnvironment()) {
        desktopNotice = true;
        failedDesktopReason = res.error;
      }
    }

    for (const fa of fileActions) {
      const desktopRes = await callLocalLaptopAgent(
        'write_file',
        { path: fa.targetPath, content: fa.content },
        { approved: true }
      );
      await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'write',
          targetPath: fa.targetPath,
          content: fa.content,
        }),
      }).catch(() => null);

      if (!desktopRes.ok) {
        triggerFileDownload(fa.targetPath, fa.content);
        if (isDesktopAppEnvironment()) {
          desktopNotice = true;
          failedDesktopReason = desktopRes.error;
        }
      }
    }

    for (const mv of moveActions) {
      const res = await callLocalLaptopAgent('move_path', mv, { approved: true });
      await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move', targetPath: mv.source, newPath: mv.destination }),
      }).catch(() => null);
      if (!res.ok && isDesktopAppEnvironment()) {
        desktopNotice = true;
        failedDesktopReason = res.error;
      }
    }

    for (const cp of copyActions) {
      const res = await callLocalLaptopAgent('copy_path', cp, { approved: true });
      await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'copy', targetPath: cp.source, newPath: cp.destination }),
      }).catch(() => null);
      if (!res.ok && isDesktopAppEnvironment()) {
        desktopNotice = true;
        failedDesktopReason = res.error;
      }
    }

    for (const dl of downloadActions) {
      const dlRes = await fetch('/api/pc-agent/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dl),
      }).catch(() => null);
      if (dlRes && dlRes.ok && isDesktopAppEnvironment()) {
        const dlData = (await dlRes.json().catch(() => ({}))) as {
          base64?: string;
          fileName?: string;
          mimeType?: string;
        };
        if (dlData.base64 && dlData.fileName) {
          await callLocalLaptopAgent(
            'save_image',
            {
              folder: dl.folder,
              fileName: dlData.fileName,
              imageBase64: `data:${dlData.mimeType || 'application/octet-stream'};base64,${dlData.base64}`,
            },
            { approved: true }
          );
        }
      }
    }

    for (const sa of shortcutActions) {
      const scRes = await callLocalLaptopAgent(
        'create_shortcut',
        { targetPath: sa.targetPath, shortcutName: sa.shortcutName },
        { approved: true }
      );
      if (!scRes.ok && isDesktopAppEnvironment()) {
        desktopNotice = true;
        failedDesktopReason = scRes.error;
      }
    }
  }

  let screenSummaryNotice: string | undefined;
  if (wantsScreenshot) {
    const sRes = await callLocalLaptopAgent('screenshot', {}, { approved: true });
    if (sRes.ok && typeof sRes.data?.imageBase64 === 'string') {
      screenshotBase64 = sRes.data.imageBase64;
      const visionRes = await fetch('/api/ai/analyze-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: screenshotBase64,
          mimeType: 'image/png',
          prompt: 'Describe concisely what is currently visible on the user screen and any active windows or errors.',
        }),
      }).catch(() => null);
      if (visionRes && visionRes.ok) {
        const visionData = (await visionRes.json().catch(() => ({}))) as { analysis?: string };
        if (visionData.analysis) {
          screenSummaryNotice = `Screen Analysis:\n${visionData.analysis}`;
        }
      }
    } else {
      desktopNotice = true;
      failedDesktopReason = sRes.error || 'Screen capture requires the installed SENTEX Desktop App.';
    }
  }

  let visualPayload: VisualPayload | undefined;
  let imageErrorNotice: string | undefined;
  let imageSuccessNotice: string | undefined;

  if (imagePrompts.length > 0) {
    const prompt = imagePrompts[0];
    if (onGenerateImage) {
      const outcome = await onGenerateImage(prompt);
      if (outcome.ok) {
        imageSuccessNotice = `Image generated for "${prompt}", saved to Pictures & displayed in Visual Hub (${outcome.providerName || outcome.modelUsed || 'AI Image'}).`;
      } else {
        imageErrorNotice = outcome.error || 'Image generation failed.';
      }
    } else {
      try {
        const imgRes = await fetch('/api/ai/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, aspectRatio: '16:9', imageSize: '1K', provider: 'auto' }),
        });
        const imgData = (await imgRes.json().catch(() => ({}))) as {
          imageDataUrl?: string;
          modelUsed?: string;
          providerName?: string;
          error?: string;
        };
        if (imgRes.ok && imgData.imageDataUrl) {
          await fetch('/api/pc-agent/save-picture', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ imageDataUrl: imgData.imageDataUrl, fileName: prompt.slice(0, 40) }),
          }).catch(() => null);
          imageSuccessNotice = `Generated image for "${prompt}" and saved to Pictures.`;
        } else {
          imageErrorNotice = imgData.error || 'Image generation failed.';
        }
      } catch {
        imageErrorNotice = 'Image generation service unreachable.';
      }
    }
  }

  if (desktopNotice) {
    return {
      cleanText: failedDesktopReason || 'Desktop action could not be completed on this device.',
      speakUrduText: 'ڈیسک ٹاپ ایکشن مکمل نہیں ہو سکا۔',
      links,
      pendingExternalUrl,
      screenshotBase64,
      autonomousGoal,
      openFolder,
      visualPayload,
      laptopOfflineNotice: true,
    };
  }

  if (anyUrlBlocked && pendingExternalUrl) {
    return {
      cleanText: `Browser blocked automatic popup for ${pendingExternalUrl.title}. Click "Open ${pendingExternalUrl.title} Now" above.`,
      speakUrduText: `براؤزر نے پاپ اپ بلاک کر دیا ہے، اوپر اوپن بٹن پر کلک کریں۔`,
      links,
      pendingExternalUrl,
      screenshotBase64,
      autonomousGoal,
      openFolder,
      visualPayload,
      laptopOfflineNotice: false,
    };
  }

  const extraNotices = [imageErrorNotice ? `Image generation unavailable: ${imageErrorNotice}` : imageSuccessNotice, screenSummaryNotice].filter(
    Boolean
  );
  const finalText = extraNotices.length
    ? [stripped.cleanText, ...extraNotices].filter(Boolean).join('\n\n')
    : stripped.cleanText;

  return {
    cleanText: finalText,
    speakUrduText: stripped.speakUrduText,
    links,
    pendingExternalUrl,
    pendingConfirmation,
    screenshotBase64,
    autonomousGoal,
    openFolder,
    visualPayload,
    laptopOfflineNotice: false,
  };
}

function localizedOutcome(
  lang: 'en' | 'ur' | 'roman-ur',
  enText: string,
  romanUrText: string,
  urText: string
): { replyText: string; speakUrduText: string } {
  if (lang === 'en') {
    return { replyText: enText, speakUrduText: urText };
  }
  if (lang === 'ur') {
    return { replyText: urText, speakUrduText: urText };
  }
  return { replyText: romanUrText, speakUrduText: urText };
}

function normalizeSpokenCommand(rawText: string): string {
  return rawText
    .replace(/\byou\s+tube\b/gi, 'youtube')
    .replace(/\bwhat(?:'s|\s)+app\b/gi, 'whatsapp')
    .replace(/\bface\s+book\b/gi, 'facebook')
    .replace(/\binsta\s+gram\b/gi, 'instagram')
    .replace(/\bchat\s+gpt\b/gi, 'chatgpt')
    .replace(/یو\s*ٹیوب/g, 'youtube')
    .replace(/گو\s*گل/g, 'google')
    .replace(/گوگل\s*میپس?/g, 'google maps')
    .replace(/واٹس\s*(?:ایپ|اپ)|وٹساپ/g, 'whatsapp')
    .replace(/فیس\s*بک/g, 'facebook')
    .replace(/انسٹا\s*گرام/g, 'instagram')
    .replace(/جی\s*میل/g, 'gmail')
    .replace(/ٹک\s*ٹاک/g, 'tiktok')
    .replace(/نیٹ\s*فلکس/g, 'netflix')
    .replace(/چیٹ\s*جی\s*پی\s*ٹی/g, 'chatgpt')
    .replace(/ٹویٹر/g, 'twitter')
    .replace(/گوگل\s*کروم|کروم/g, 'chrome')
    .replace(/نوٹ\s*پیڈ/g, 'notepad')
    .replace(/کیلکولیٹر/g, 'calculator')
    .replace(/فائل\s*ایکسپلورر|مائی\s*کمپیوٹر/g, 'explorer')
    .replace(/ٹرمینل|کمانڈ\s*پرامپٹ/g, 'terminal')
    .replace(/ایم\s*ایس\s*ورڈ|ورڈ/g, 'word')
    .replace(/ایکسل/g, 'excel')
    .replace(/سیٹنگز?|سیٹنگ/g, 'settings')
    .replace(/میموری/g, 'memory')
    .replace(/پی\s*سی\s*کنٹرول|اسکلز|فائل\s*مینیجر/g, 'pc control')
    .replace(/وژول\s*ہب/g, 'visual hub')
    .replace(/آٹومیشن/g, 'automation')
    .replace(/ڈیولپر\s*موڈ/g, 'developer mode')
    .replace(/سیکیورٹی\s*سینٹر/g, 'security center')
    .replace(/ڈیش\s*بورڈ/g, 'dashboard')
    .replace(/فائل/g, 'file')
    .replace(/فولڈر/g, 'folder')
    .replace(/شارٹ\s*کٹ/g, 'shortcut')
    .replace(/ڈیسک\s*ٹاپ|ہوم\s*اسکرین/g, 'desktop')
    .replace(
      /کھولنا(?:\s*ہے)?|کھولو|کھول\s*دو|کھول\s*دیں|کھولیں|اوپن(?:\s*(?:کرنا|کروں|کرو|کر\s*دو|کر\s*دیں))?|چلاؤ|چلانا|چلا\s*دو|آن\s*کرو|ان\s*کرو|لگاؤ|لگا\s*دو|شروع\s*کرو/g,
      ' open '
    )
    .replace(/سرچ\s*(?:کرو|کر\s*دو)?|ڈھونڈو/g, ' search ')
    .replace(/بناؤ|بنا\s*دو|بنا\s*دیں|بنائیں|تیار\s*کرو/g, ' banao ')
    .replace(/\s+(?:پر|پہ)\s+/g, ' par ')
    .replace(/\s+میں\s+/g, ' mein ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasOpenIntent(text: string): boolean {
  return (
    /\b(open|launch|start|go to|visit|browse|kholo|khol|khul|kholdo|kholna|chalao|chala|chalana|chalado|on karo|on krdo|krdo|karo|kero|karna|chahiye|play|search|lagao|lagado|dikhao|dikha)\b/i.test(
      text
    ) || /کھول|چلا|سرچ|لگا|دکھا|اوپن|شروع|آن|چاہیے/.test(text)
  );
}

export async function executeDirectCommand(
  rawText: string,
  ctx: CommandExecutionContext
): Promise<CommandExecutionResult> {
  const originalText = rawText.trim();
  if (!originalText) return { handled: false };
  const text = normalizeSpokenCommand(originalText);
  const lower = text.toLowerCase();

  // 0. Slash commands (always responsive even during restricted modes for /help, /stop, etc.)
  if (originalText.startsWith('/')) {
    const [rawCmd, ...argParts] = originalText.slice(1).trim().split(/\s+/);
    const cmd = (rawCmd || '').toLowerCase();
    const arg = argParts.join(' ').trim();

    if (cmd === 'clear') {
      ctx.onClearChat?.();
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Started a fresh conversation thread.',
          'Nayi conversation thread shuru kar di hai.',
          'نئی گفتگو شروع کر دی گئی ہے۔'
        ),
      };
    }

    if (cmd === 'stop') {
      ctx.onStopVoice?.();
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Voice & active playback stopped.',
          'Voice aur playback band kar diya hai.',
          'وائس اور آڈیو روک دیا گیا ہے۔'
        ),
      };
    }

    if (cmd === 'pc' || cmd === 'files') {
      ctx.onNavigateView('skills');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened Integrated Desktop Control & Workspace File Manager.',
          'Integrated Desktop Control aur Workspace File Manager open kar diya hai.',
          'ڈیسک ٹاپ کنٹرول اور فائل مینیجر کھول دیا گیا ہے۔'
        ),
      };
    }

    if (cmd === 'voice') {
      ctx.onNavigateView('voice');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened Voice Conversation Studio.',
          'Voice Conversation Studio open kar diya hai.',
          'وائس اسٹوڈیو کھول دیا گیا ہے۔'
        ),
      };
    }

    if (cmd === 'help' || cmd === 'features' || cmd === 'skills') {
      const skillRes = searchSkills(
        arg,
        {
          settings: ctx.settings || {
            userId: 'local',
            pcControlLevel: 'full_with_confirmation',
            allowMouseKeyboard: ctx.allowMouseKeyboard ?? true,
            allowFileManager: ctx.allowFileManager,
            allowBrowserControl: ctx.allowBrowserControl,
            allowGalleryAccess: true,
            allowTerminalExec: ctx.allowTerminalExec ?? true,
            requireDeleteApproval: true,
            whatsappConnected: false,
            emergencyStopActive: ctx.emergencyStopActive,
          },
          desktopOnline: Boolean(ctx.desktopOnline),
          isDesktopApp: isDesktopAppEnvironment(),
          whatsappConfigured: Boolean(
            ctx.settings?.whatsappMonitoringEnabled &&
              (ctx.settings?.whatsappTrustedNumbers?.length || 0) > 0
          ),
        },
        18
      );

      const visualPayload: VisualPayload = {
        kind: 'skills_catalog',
        status: 'live',
        title: arg
          ? `SENTEX Skill Directory — "${arg}"`
          : `SENTEX Capability Index (${TOTAL_INDEXED_SKILL_COUNT.toLocaleString()}+ Skills)`,
        summary: `Indexed ${TOTAL_INDEXED_SKILL_COUNT.toLocaleString()}+ searchable capabilities across PC Control, Live Markets, Weather, News, Docs, Coding, Vision, and Security. Slash commands: /gold, /markets, /weather <city>, /news <topic>, /pc, /skills <query>, /clear, /stop.`,
        provider: 'SENTEX Unified Skill Registry',
        updatedAt: new Date().toISOString(),
        skills: skillRes.matches,
        skillTotalCount: skillRes.totalIndexed,
        skillQuery: arg,
      };

      return {
        handled: true,
        visualPayload,
        ...localizedOutcome(
          ctx.language,
          `Showing ${skillRes.matches.length} matched skills from ${TOTAL_INDEXED_SKILL_COUNT.toLocaleString()}+ indexed SENTEX capabilities.`,
          `SENTEX ke ${TOTAL_INDEXED_SKILL_COUNT.toLocaleString()}+ skills catalog mein se ${skillRes.matches.length} capabilities niche card mein dikha di hain.`,
          `سینٹیکس کی صلاحیتوں کی فہرست نیچے کارڈ میں دکھا دی گئی ہے۔`
        ),
      };
    }

    if (cmd === 'gold' || cmd === 'markets' || cmd === 'weather' || cmd === 'news') {
      const intel = await fetchLiveIntelligence(cmd, arg || undefined);
      return {
        handled: true,
        actionType: 'browser',
        visualPayload: intel,
        replyText: intel.summary,
        speakUrduText: intel.speakUrduSummary || intel.summary,
      };
    }

    if (cmd === 'research' || cmd === 'search') {
      const targetQ = arg || 'latest technology breakthroughs';
      try {
        const res = await fetch(`/api/intel/live?kind=research&q=${encodeURIComponent(targetQ)}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as {
          status?: string;
          summary?: string;
          sources?: Array<{ title: string; url: string; snippet: string }>;
          error?: string;
        };
        if (data.status === 'live' && data.sources?.length) {
          return {
            handled: true,
            actionType: 'browser',
            replyText: data.summary || 'Live web research results attached below.',
            links: data.sources.map((s) => ({
              type: 'web' as const,
              title: s.title,
              uri: s.url,
              snippet: s.snippet,
            })),
          };
        }
        return {
          handled: true,
          actionType: 'browser',
          replyText: data.error || `No live web results returned for "${targetQ}".`,
        };
      } catch {
        return {
          handled: true,
          actionType: 'browser',
          replyText: 'Live internet research endpoint unreachable.',
        };
      }
    }
  }

  if (ctx.emergencyStopActive) {
    return { handled: false };
  }

  // 1. Stop voice session commands
  if (
    lower === 'stop voice' ||
    lower === 'stop conversation' ||
    lower === 'voice band karo' ||
    lower === 'bat band karo' ||
    lower === 'band karo'
  ) {
    ctx.onStopVoice?.();
    return {
      handled: true,
      ...localizedOutcome(
        ctx.language,
        'Voice conversation stopped.',
        'Voice conversation band kar di gayi hai.',
        'وائس گفتگو بند کر دی گئی ہے۔'
      ),
    };
  }

  // 2. Internal SENTEX module & OS folder navigation commands
  if (hasOpenIntent(text)) {
    if (lower.includes('pictures') || lower.includes('gallery') || lower.includes('tasveer') || lower.includes('videos') || lower.includes('documents') || lower.includes('downloads')) {
      const targetFolder = lower.includes('pictures')
        ? 'Pictures'
        : lower.includes('gallery')
          ? 'Gallery'
          : lower.includes('videos')
            ? 'Videos'
            : lower.includes('downloads')
              ? 'Downloads'
              : 'Documents';
      if (targetFolder === 'Gallery') {
        ctx.onNavigateView('visual_hub');
      } else {
        ctx.onNavigateView('skills');
        if (isDesktopAppEnvironment()) {
          await callLocalLaptopAgent('open_folder', { folder: targetFolder }, { approved: true });
        }
      }
      return {
        handled: true,
        actionType: 'file_manager',
        openFolder: targetFolder,
        taskTitle: `Open ${targetFolder}`,
        taskDetail: `Opened ${targetFolder} workspace directory`,
        ...localizedOutcome(
          ctx.language,
          `Opened ${targetFolder}.`,
          `${targetFolder} open kar diya hai.`,
          `${targetFolder} کھول دیا گیا ہے۔`
        ),
      };
    }
    if (lower.includes('memory') && !lower.includes('file')) {
      ctx.onNavigateView('memory');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened Memory Center.',
          'Memory Center open kar diya hai.',
          'میموری سینٹر کھول دیا گیا ہے۔'
        ),
      };
    }
    if (lower.includes('setting')) {
      ctx.onNavigateView('settings', 'general');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened SENTEX Settings.',
          'SENTEX Settings open kar di hain.',
          'سینٹیکس سیٹنگز کھول دی گئی ہیں۔'
        ),
      };
    }
    if (lower.includes('file manager') || lower.includes('pc control') || lower.includes('skills') || lower.includes('security center')) {
      ctx.onNavigateView('skills');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened Desktop Control and File Manager.',
          'Desktop Control aur File Manager open kar diya hai.',
          'ڈیسک ٹاپ کنٹرول اور فائل مینیجر کھول دیا گیا ہے۔'
        ),
      };
    }
    if (lower.includes('visual hub') || lower.includes('image studio')) {
      ctx.onNavigateView('visual_hub');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened Visual Hub.',
          'Visual Hub open kar diya hai.',
          'وژول ہب کھول دیا گیا ہے۔'
        ),
      };
    }
    if (lower.includes('automation')) {
      ctx.onNavigateView('automation');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened Automation Studio.',
          'Automation Studio open kar diya hai.',
          'آٹومیشن اسٹوڈیو کھول دیا گیا ہے۔'
        ),
      };
    }
    if (lower.includes('developer mode')) {
      ctx.onNavigateView('developer');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Opened Developer Mode.',
          'Developer Mode open kar diya hai.',
          'ڈیولپر موڈ کھول دیا گیا ہے۔'
        ),
      };
    }
    if (lower.includes('dashboard') || lower.includes('overview') || lower.includes('home')) {
      ctx.onNavigateView('overview');
      return {
        handled: true,
        ...localizedOutcome(
          ctx.language,
          'Returned to Intelligence Workspace.',
          'Intelligence Workspace open kar diya hai.',
          'انٹیلی جنس ورک اسپیس کھول دیا گیا ہے۔'
        ),
      };
    }
  }

  // 2.5 Sensitive / Destructive PC Commands (ALWAYS require explicit user confirmation)
  const deleteCmdMatch =
    originalText.match(/^(?:please\s+)?(?:delete|remove|erase)\s+(?:file|folder|path)?\s*["']?(.+?)["']?$/i) ||
    originalText.match(/^(.+?)\s+(?:file|folder)?\s*(?:delete|remove|mitao)\s*(?:karo|krdo|kero)?$/i);
  if (ctx.allowFileManager && deleteCmdMatch && deleteCmdMatch[1]?.trim()) {
    const rawTarget = deleteCmdMatch[1].trim();
    if (!/^(chat|history|memory|note|automation|message)/i.test(rawTarget)) {
      return {
        handled: true,
        actionType: 'file_manager',
        taskTitle: `Delete Path: ${rawTarget}`,
        taskDetail: `Awaiting confirmation to delete "${rawTarget}"`,
        pendingConfirmation: {
          title: `Confirm Delete: ${rawTarget}`,
          description: `Permanently delete "${rawTarget}" on your computer.`,
          actionType: 'file_manager',
          agentAction: 'delete_path',
          agentParams: { path: rawTarget },
        },
        ...localizedOutcome(
          ctx.language,
          `Confirmation required before deleting "${rawTarget}". Click "Approve & Execute" above or in Task Activity.`,
          `"${rawTarget}" delete karne se pehle confirmation zaroori hai. Screen ke upar "Approve & Execute" par click karein.`,
          `"${rawTarget}" ڈیلیٹ کرنے سے پہلے تصدیق ضروری ہے۔ اوپر Approve بٹن دبائیں۔`
        ),
      };
    }
  }

  const shellCmdMatch = originalText.match(/^(?:run\s+(?:shell|command|cmd|powershell)|shell:|cmd:|terminal:)\s*(.+)$/i);
  if (shellCmdMatch && shellCmdMatch[1]?.trim()) {
    if (ctx.allowTerminalExec === false) {
      return {
        handled: true,
        actionType: 'pc_control',
        ...localizedOutcome(
          ctx.language,
          'Terminal command execution is disabled in Security settings.',
          'Security settings mein terminal command execution band hai.',
          'سیکیورٹی سیٹنگز میں ٹرمینل کمانڈ چلانے کی اجازت بند ہے۔'
        ),
      };
    }
    const cmd = shellCmdMatch[1].trim();
    return {
      handled: true,
      actionType: 'pc_control',
      taskTitle: `Run Command: ${cmd.slice(0, 60)}`,
      taskDetail: `Awaiting confirmation to execute "${cmd}"`,
      pendingConfirmation: {
        title: 'Confirm Desktop Shell Command',
        description: `Execute on this computer: ${cmd}`,
        actionType: 'pc_control',
        agentAction: 'run_shell',
        agentParams: { command: cmd },
      },
      ...localizedOutcome(
        ctx.language,
        `Approval required before running "${cmd}". Click "Approve & Execute" to proceed.`,
        `Command "${cmd}" chalane se pehle approval zaroori hai. Screen ke upar "Approve & Execute" par click karein.`,
        `کمانڈ "${cmd}" چلانے سے پہلے منظوری ضروری ہے۔ اوپر Approve بٹن دبائیں۔`
      ),
    };
  }

  if (/\b(shutdown|shut down|restart|reboot)\b.*\b(pc|laptop|computer|system)\b|\b(pc|laptop)\b.*\b(shutdown|shut down|restart|reboot)\b/i.test(text)) {
    if (ctx.allowTerminalExec === false) {
      return {
        handled: true,
        actionType: 'pc_control',
        ...localizedOutcome(
          ctx.language,
          'Terminal execution is disabled in Security settings.',
          'Security settings mein terminal execution band hai.',
          'سیکیورٹی سیٹنگز میں ٹرمینل چلانے کی اجازت بند ہے۔'
        ),
      };
    }
    const isRestart = /\b(restart|reboot)\b/i.test(text);
    const cmd = isRestart ? 'shutdown /r /t 15' : 'shutdown /s /t 15';
    return {
      handled: true,
      actionType: 'pc_control',
      taskTitle: isRestart ? 'Restart Computer' : 'Shutdown Computer',
      taskDetail: `Awaiting confirmation to run "${cmd}"`,
      pendingConfirmation: {
        title: isRestart ? 'Confirm System Restart' : 'Confirm System Shutdown',
        description: `Run "${cmd}" on your Windows computer (15s timer).`,
        actionType: 'pc_control',
        agentAction: 'run_shell',
        agentParams: { command: cmd },
      },
      ...localizedOutcome(
        ctx.language,
        `Confirmation required to ${isRestart ? 'restart' : 'shut down'} your computer. Click "Approve & Execute" if you are sure.`,
        `Computer ${isRestart ? 'restart' : 'shutdown'} karne ke liye aapki tasdeeq zaroori hai. Confirm karne ke liye "Approve & Execute" par click karein.`,
        `کمپیوٹر ${isRestart ? 'ری اسٹارٹ' : 'بند'} کرنے کے لیے آپ کی منظوری درکار ہے۔ تصدیق کے لیے Approve بٹن دبائیں۔`
      ),
    };
  }

  // Real Live Gold Price Telemetry (never fabricated)
  if (
    lower.includes('gold price') ||
    lower.includes('gold rate') ||
    lower.includes('sona') ||
    lower.includes('سونے') ||
    /\bgold\b/i.test(lower)
  ) {
    const intel = await fetchLiveIntelligence('gold', originalText, '7d');
    return {
      handled: true,
      actionType: 'browser',
      visualPayload: intel,
      replyText: intel.summary,
      speakUrduText: intel.speakUrduSummary || intel.summary,
    };
  }

  // Real Live Markets / Crypto / Dollar Rate Telemetry
  if (
    lower.includes('bitcoin') ||
    lower.includes('crypto') ||
    lower.includes('dollar rate') ||
    lower.includes('usd to pkr') ||
    lower.includes('forex') ||
    lower.includes('market rate')
  ) {
    const intel = await fetchLiveIntelligence('markets', originalText, '7d');
    return {
      handled: true,
      actionType: 'browser',
      visualPayload: intel,
      replyText: intel.summary,
      speakUrduText: intel.speakUrduSummary || intel.summary,
    };
  }

  // Real Live Weather Forecast (never fabricated)
  if (
    lower.includes('weather') ||
    lower.includes('mausam') ||
    lower.includes('temperature') ||
    lower.includes('barish') ||
    lower.includes('मौसम') ||
    lower.includes('موسم')
  ) {
    const intel = await fetchLiveIntelligence('weather', originalText);
    return {
      handled: true,
      actionType: 'browser',
      visualPayload: intel,
      replyText: intel.summary,
      speakUrduText: intel.speakUrduSummary || intel.summary,
    };
  }

  // Real Live News Briefing (never fabricated)
  if (
    /\b(latest\s+news|today\s+news|news\s+headlines|breaking\s+news|taza\s+khabar|khabrein|khabar)\b/i.test(lower) ||
    /تازہ\s*خبریں|خبریں/.test(originalText)
  ) {
    const intel = await fetchLiveIntelligence('news', originalText);
    return {
      handled: true,
      actionType: 'browser',
      visualPayload: intel,
      replyText: intel.summary,
      speakUrduText: intel.speakUrduSummary || intel.summary,
    };
  }

  // Direct Image Generation in Chat & Voice -> Routed to Visual Hub Display (never embedded inside chat)
  const genImgMatch =
    originalText.match(/^(?:please\s+)?(?:generate|create|draw|make|render)\s+(?:an?\s+)?(?:image|picture|photo|artwork|illustration|logo)\s+(?:of|showing|for)?\s*(.+)$/i) ||
    originalText.match(/^(.+?)\s+(?:ki\s+)?(?:tasveer|image|photo)\s+(?:banao|banado|create karo)$/i);
  if (genImgMatch && genImgMatch[1]?.trim()) {
    const prompt = genImgMatch[1].trim();
    if (ctx.onGenerateImage) {
      const outcome = await ctx.onGenerateImage(prompt);
      if (outcome.ok) {
        return {
          handled: true,
          actionType: 'browser',
          taskTitle: `Generate Image: ${prompt.slice(0, 48)}`,
          taskDetail: outcome.providerName || outcome.modelUsed || 'Visual Hub AI',
          ...localizedOutcome(
            ctx.language,
            `Generated image for "${prompt}" and displayed it in Visual Hub.`,
            `"${prompt}" ki image bana di hai aur Visual Hub mein display kar di hai.`,
            `آپ کی مطلوبہ تصویر تیار کر کے وژول ہب میں دکھا دی گئی ہے۔`
          ),
        };
      }
      return {
        handled: true,
        actionType: 'browser',
        ...localizedOutcome(
          ctx.language,
          `Image generation unavailable: ${outcome.error || 'Provider rejected request.'}`,
          `Image generate nahi ho saki: ${outcome.error || 'Provider quota/error.'}`,
          `تصویر تیار نہیں ہو سکی: ${outcome.error || 'سروس دستیاب نہیں ہے۔'}`
        ),
      };
    }

    try {
      const imgRes = await fetch('/api/ai/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, aspectRatio: '16:9', imageSize: '1K', provider: 'auto' }),
      });
      const imgData = (await imgRes.json().catch(() => ({}))) as {
        imageDataUrl?: string;
        modelUsed?: string;
        providerName?: string;
        error?: string;
      };
      if (imgRes.ok && imgData.imageDataUrl) {
        return {
          handled: true,
          actionType: 'browser',
          taskTitle: `Generate Image: ${prompt.slice(0, 48)}`,
          taskDetail: imgData.providerName || imgData.modelUsed || 'Visual Hub AI',
          ...localizedOutcome(
            ctx.language,
            `Generated image for "${prompt}". Open Visual Hub to view it.`,
            `"${prompt}" ki image bana di hai. Visual Hub mein dekh sakte hain.`,
            `آپ کی تصویر تیار کر دی گئی ہے، وژول ہب میں دیکھیں۔`
          ),
        };
      }
      return {
        handled: true,
        actionType: 'browser',
        ...localizedOutcome(
          ctx.language,
          `Image generation unavailable: ${imgData.error || 'Provider rejected request.'}`,
          `Image generate nahi ho saki: ${imgData.error || 'Provider quota/error.'}`,
          `تصویر تیار نہیں ہو سکی: ${imgData.error || 'سروس دستیاب نہیں ہے۔'}`
        ),
      };
    } catch {
      return {
        handled: true,
        actionType: 'browser',
        ...localizedOutcome(
          ctx.language,
          'Image generation service is unreachable right now.',
          'Image generation service is waqt dastiyab nahi hai.',
          'تصویر بنانے کی سروس اس وقت دستیاب نہیں ہے۔'
        ),
      };
    }
  }

  // Organize Desktop command
  if (
    ctx.allowFileManager &&
    (lower.includes('organize desktop') ||
      lower.includes('desktop organize') ||
      lower.includes('files ko organize') ||
      lower.includes('ترتیب'))
  ) {
    const orgRes = await callLocalLaptopAgent('organize_desktop', {}, { approved: true });
    if (orgRes.ok) {
      const moved = typeof orgRes.data?.moved === 'number' ? orgRes.data.moved : 0;
      return {
        handled: true,
        actionType: 'pc_control',
        taskTitle: 'Organize Desktop Files',
        taskDetail: `Sorted ${moved} file(s) into Documents, Images, Archives, and Installers.`,
        ...localizedOutcome(
          ctx.language,
          `Desktop files organized into category folders (${moved} file(s) moved).`,
          `Desktop ki ${moved} file(s) ko category folders mein organize kar diya hai.`,
          `ڈیسک ٹاپ کی ${moved} فائلوں کو کیٹیگری فولڈرز میں ترتیب دے دیا گیا ہے۔`
        ),
      };
    }
    return {
      handled: true,
      actionType: 'pc_control',
      ...localizedOutcome(
        ctx.language,
        `Could not organize Desktop: ${orgRes.error || 'Desktop control requires the installed SENTEX Desktop App.'}`,
        `Desktop organize nahi ho saka: ${orgRes.error || 'Real desktop control ke liye SENTEX Desktop App zaroori hai.'}`,
        `ڈیسک ٹاپ کو ترتیب دینے کے لیے سینٹیکس ڈیسک ٹاپ ایپ ضروری ہے۔`
      ),
    };
  }

  // 2.5b Explicit Autonomous Task Launcher ("autonomous: ...", "auto task: ...")
  const autoMatch = originalText.match(/^(?:autonomous|auto\s+task|laptop\s+task|agent)\s*:\s*(.+)$/i);
  if (autoMatch && autoMatch[1]?.trim()) {
    const goal = autoMatch[1].trim();
    return {
      handled: true,
      actionType: 'pc_control',
      autonomousGoal: goal,
      taskTitle: `Autonomous Task: ${goal.slice(0, 50)}`,
      taskDetail: 'Autonomous laptop planner engaged',
      ...localizedOutcome(
        ctx.language,
        `Starting autonomous laptop task: "${goal}".`,
        `Autonomous laptop task shuru kar diya hai: "${goal}".`,
        `خودکار لیپ ٹاپ ٹاسک شروع کیا جا رہا ہے: "${goal}"۔`
      ),
    };
  }

  // 2.6 Desktop Screenshot & Screen Vision Understanding
  if (
    /\b(take|capture|grab|see|read|analyze|describe|lelo|lo|bana|dekho|batao)\b.*\b(screenshot|screen\s*shot|screen\s*capture|my\s+screen|on\s+screen|laptop\s+screen)\b|\b(screenshot|screen\s*capture|screen\s*dekho)\b\s*(?:lo|lelo|karo|kero|banao)?$/i.test(
      text
    )
  ) {
    const res = await callLocalLaptopAgent('screenshot', {}, { approved: true });
    if (res.ok && typeof res.data?.imageBase64 === 'string') {
      let analysisText = '';
      try {
        const visionRes = await fetch('/api/ai/analyze-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: res.data.imageBase64,
            mimeType: 'image/png',
            prompt: 'Describe concisely what is currently visible on the laptop screen and suggest any helpful next action.',
          }),
        });
        if (visionRes.ok) {
          const visionData = (await visionRes.json().catch(() => ({}))) as { analysis?: string };
          if (visionData.analysis) analysisText = `\n\n${visionData.analysis}`;
        }
      } catch {
        // vision analysis optional if unconfigured
      }
      return {
        handled: true,
        actionType: 'pc_control',
        screenshotBase64: res.data.imageBase64,
        taskTitle: 'Capture & Analyze Screen',
        taskDetail: 'Captured via Integrated Desktop Runtime',
        ...localizedOutcome(
          ctx.language,
          `Captured your desktop screen.${analysisText}`,
          `Aapki live desktop screen capture kar li hai.${analysisText}`,
          `آپ کی اسکرین کی تصویر لے لی گئی ہے۔${analysisText}`
        ),
      };
    }
    return {
      handled: true,
      actionType: 'pc_control',
      ...localizedOutcome(
        ctx.language,
        res.error || 'Live desktop screen capture requires the installed SENTEX Desktop App.',
        res.error || 'Live screen capture ke liye SENTEX Desktop App istemal karein.',
        'لائیو اسکرین دیکھنے کے لیے سینٹیکس ڈیسک ٹاپ ایپ ضروری ہے۔'
      ),
    };
  }

  // 2.7 List Desktop / Documents / Downloads Directory
  if (
    ctx.allowFileManager &&
    /\b(list|show|dikhao|batao)\b.*\b(desktop|documents|downloads|laptop)\b.*\b(files|folders|items)?\b/i.test(
      text
    ) &&
    !/\b(create|make|new|bnao|banao)\b/i.test(text)
  ) {
    const dirTarget = lower.includes('documents')
      ? 'Documents'
      : lower.includes('downloads')
        ? 'Downloads'
        : 'Desktop';
    const res = await callLocalLaptopAgent('list_dir', { path: dirTarget }, { approved: true });
    if (res.ok && Array.isArray(res.data?.items)) {
      const items = (res.data.items as Array<{ name?: string; type?: string }>).slice(0, 12);
      const summary =
        items.length > 0
          ? items.map((it) => `${it.type === 'folder' ? '[DIR]' : '[FILE]'} ${it.name}`).join('\n')
          : '(Empty folder)';
      return {
        handled: true,
        actionType: 'file_manager',
        taskTitle: `List ${dirTarget}`,
        taskDetail: `${items.length} items from ${res.data.path || dirTarget}`,
        ...localizedOutcome(
          ctx.language,
          `${dirTarget} (${res.data.path || dirTarget}):\n${summary}`,
          `${dirTarget} (${res.data.path || dirTarget}) ki files:\n${summary}`,
          `${dirTarget} کی فائلیں:\n${summary}`
        ),
      };
    }

    // Fallback to SENTEX sandbox directory in web mode
    try {
      const sbRes = await fetch(`/api/pc-agent/files?path=${encodeURIComponent(dirTarget)}`);
      if (sbRes.ok) {
        const sbData = (await sbRes.json()) as { items?: Array<{ name: string; type: string }> };
        const items = (sbData.items || []).slice(0, 12);
        const summary =
          items.length > 0
            ? items.map((it) => `${it.type === 'folder' ? '[DIR]' : '[FILE]'} ${it.name}`).join('\n')
            : '(Empty folder)';
        return {
          handled: true,
          actionType: 'file_manager',
          taskTitle: `List Workspace ${dirTarget}`,
          taskDetail: `${items.length} items in SENTEX Sandbox Workspace`,
          ...localizedOutcome(
            ctx.language,
            `SENTEX Sandbox ${dirTarget} (browser preview mode):\n${summary}`,
            `SENTEX Sandbox ${dirTarget} (browser preview mode) ki files:\n${summary}`,
            `سینٹیکس ورک اسپیس ${dirTarget} کی فائلیں:\n${summary}`
          ),
        };
      }
    } catch {
      // ignore
    }

    return {
      handled: true,
      actionType: 'file_manager',
      ...localizedOutcome(
        ctx.language,
        res.error || `Cannot list ${dirTarget} outside SENTEX Desktop App.`,
        res.error || `${dirTarget} files dekhne ke liye SENTEX Desktop App open karein.`,
        `${dirTarget} کی فائلیں دیکھنے کے لیے سینٹیکس ڈیسک ٹاپ ایپ ضروری ہے۔`
      ),
    };
  }

  // 3. Desktop App Open (via Integrated Desktop Runtime IPC)
  if (hasOpenIntent(text)) {
    for (const app of LAPTOP_APPS) {
      if (
        app.keys.some((k) => {
          const isAscii = /^[a-z0-9 .]+$/i.test(k);
          return isAscii
            ? new RegExp(`(^|\\s)${k}($|\\s)`, 'i').test(text)
            : text.includes(k);
        })
      ) {
        const res = await callLocalLaptopAgent('open_app', { name: app.cmd }, { approved: true });
        if (res.ok) {
          return {
            handled: true,
            actionType: 'pc_control',
            taskTitle: `Open App: ${app.title}`,
            taskDetail: `Launched ${app.cmd} via Integrated Desktop Runtime`,
            ...localizedOutcome(
              ctx.language,
              `Opened ${app.title} on your PC.`,
              `${app.title} aapke PC par open kar diya hai.`,
              `آپ کے کمپیوٹر پر ${app.title} کھول دیا گیا ہے۔`
            ),
          };
        }
        if (app.cmd === 'chrome') {
          const outcome = await openWebUrlWithFeedback('https://www.google.com', ctx.source);
          return {
            handled: true,
            actionType: 'browser',
            taskTitle: 'Open Google Search tab',
            taskDetail: 'https://www.google.com',
            links: [{ type: 'web', title: 'Open Google', uri: 'https://www.google.com' }],
            pendingExternalUrl: outcome.openedDirectly
              ? undefined
              : { title: 'Google', url: 'https://www.google.com' },
            ...localizedOutcome(
              ctx.language,
              outcome.openedDirectly
                ? 'Opened Google in a browser tab.'
                : 'Browser blocked voice auto-popup for Google. Click "Open Google Now" at the top of SENTEX.',
              outcome.openedDirectly
                ? 'Browser tab mein Google open kar diya hai.'
                : 'Browser ne voice popup block kiya hai — screen ke upar "Open Google Now" button par click karein.',
              outcome.openedDirectly
                ? 'براؤزر ٹیب میں گوگل کھول دیا گیا ہے۔'
                : 'براؤزر نے وائس پاپ اپ بلاک کیا ہے، اسکرین کے اوپر اوپن گوگل بٹن پر کلک کریں۔'
            ),
          };
        }
        return {
          handled: true,
          actionType: 'pc_control',
          ...localizedOutcome(
            ctx.language,
            res.error || `${app.title} launch requires the installed SENTEX Desktop App.`,
            res.error || `${app.title} kholne ke liye SENTEX Desktop App install/launch karein.`,
            `${app.title} کھولنے کے لیے سینٹیکس ڈیسک ٹاپ ایپ ضروری ہے۔`
          ),
        };
      }
    }
  }

  // 4. Direct External Website / Search Opening (YouTube, Google, etc.)
  if (ctx.allowBrowserControl) {
    const ytSearchMatch =
      text.match(/(?:search|play|find|dekho)\s+(.+?)\s+(?:on|in|pe|par)\s+youtube/i) ||
      text.match(/youtube\s+(?:pe|par|mein|me|on)\s+(.+?)\s*(?:search|play|open|chalao|lagao|dikhao)?$/i) ||
      text.match(/youtube\s+(.+?)\s+(?:search|play|chalao|lagao|dikhao)/i);

    if (ytSearchMatch && ytSearchMatch[1]?.trim()) {
      const q = ytSearchMatch[1].replace(/\b(open|karo|kero|search|play)\b/gi, '').trim();
      if (q) {
        const targetUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
        const outcome = await openWebUrlWithFeedback(targetUrl, ctx.source);
        return {
          handled: true,
          actionType: 'browser',
          taskTitle: `Open YouTube search: ${q}`,
          taskDetail: targetUrl,
          links: [{ type: 'web', title: `Open YouTube: ${q}`, uri: targetUrl }],
          pendingExternalUrl: outcome.openedDirectly
            ? undefined
            : { title: `YouTube: ${q}`, url: targetUrl },
          ...localizedOutcome(
            ctx.language,
            outcome.openedDirectly
              ? `Opened YouTube searching for ${q}.`
              : `Browser blocked automatic popup. Click "Open YouTube: ${q}" at the top of the screen.`,
            outcome.openedDirectly
              ? `YouTube par "${q}" open kar diya hai.`
              : `Browser ne popup block kiya hai — screen ke upar "Open YouTube: ${q}" button par click karein.`,
            outcome.openedDirectly
              ? `یوٹیوب پر "${q}" کھول دیا گیا ہے۔`
              : `براؤزر نے پاپ اپ بلاک کر دیا ہے، اسکرین کے اوپر بٹن پر کلک کریں۔`
          ),
        };
      }
    }

    const googleSearchMatch =
      text.match(/(?:search|find|check)\s+(.+?)\s+(?:on|in|pe|par)\s+google/i) ||
      text.match(/google\s+(?:pe|par|mein|me)\s+(.+?)\s*(?:search|check|open|karo)?$/i) ||
      text.match(/google\s+(.+?)\s+(?:search|check|karo)/i);

    if (googleSearchMatch && googleSearchMatch[1]?.trim()) {
      const q = googleSearchMatch[1].replace(/\b(open|karo|kero|search|check)\b/gi, '').trim();
      if (q) {
        const targetUrl = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
        const outcome = await openWebUrlWithFeedback(targetUrl, ctx.source);
        return {
          handled: true,
          actionType: 'browser',
          taskTitle: `Open Google search: ${q}`,
          taskDetail: targetUrl,
          links: [{ type: 'web', title: `Open Google: ${q}`, uri: targetUrl }],
          pendingExternalUrl: outcome.openedDirectly
            ? undefined
            : { title: `Google: ${q}`, url: targetUrl },
          ...localizedOutcome(
            ctx.language,
            outcome.openedDirectly
              ? `Opened Google searching for ${q}.`
              : `Browser blocked automatic popup. Click "Open Google: ${q}" at the top of the screen.`,
            outcome.openedDirectly
              ? `Google par "${q}" search open kar diya hai.`
              : `Browser ne popup block kiya hai — screen ke upar "Open Google: ${q}" button par click karein.`,
            outcome.openedDirectly
              ? `گوگل پر "${q}" سرچ کھول دیا گیا ہے۔`
              : `براؤزر نے پاپ اپ بلاک کر دیا ہے، اسکرین کے اوپر بٹن پر کلک کریں۔`
          ),
        };
      }
    }

    if (hasOpenIntent(text) || KNOWN_SITES.some((s) => s.keys.some((k) => lower === k || text === k))) {
      for (const site of KNOWN_SITES) {
        if (
          site.keys.some((k) => {
            const isAscii = /^[a-z0-9 .]+$/i.test(k);
            return isAscii
              ? new RegExp(`(^|\\s)${k.replace('.', '\\.')}($|\\s)`, 'i').test(text)
              : text.includes(k);
          })
        ) {
          const outcome = await openWebUrlWithFeedback(site.url, ctx.source);
          return {
            handled: true,
            actionType: 'browser',
            taskTitle: `Open ${site.title}`,
            taskDetail: site.url,
            links: [{ type: 'web', title: `Open ${site.title}`, uri: site.url }],
            pendingExternalUrl: outcome.openedDirectly
              ? undefined
              : { title: site.title, url: site.url },
            ...localizedOutcome(
              ctx.language,
              outcome.openedDirectly
                ? `Opened ${site.title}.`
                : `Browser blocked automatic popup for ${site.title}. Click "Open ${site.title} Now" above.`,
              outcome.openedDirectly
                ? `${site.title} open kar diya hai.`
                : `Browser ne popup block kiya hai — screen ke upar "Open ${site.title} Now" par click karein.`,
              outcome.openedDirectly
                ? `${site.title} کھول دیا گیا ہے۔`
                : `براؤزر نے پاپ اپ بلاک کر دیا ہے، اسکرین کے اوپر بٹن پر کلک کریں۔`
            ),
          };
        }
      }

      const domainMatch = text.match(/\b((?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?)\b/i);
      if (domainMatch && domainMatch[1]) {
        const rawDomain = domainMatch[1];
        const urlCandidate = /^https?:\/\//i.test(rawDomain) ? rawDomain : `https://${rawDomain}`;
        const safe = isSafeHttpUrl(urlCandidate);
        if (safe) {
          const outcome = await openWebUrlWithFeedback(safe, ctx.source);
          return {
            handled: true,
            actionType: 'browser',
            taskTitle: `Open ${rawDomain}`,
            taskDetail: safe,
            links: [{ type: 'web', title: `Open ${rawDomain}`, uri: safe }],
            pendingExternalUrl: outcome.openedDirectly
              ? undefined
              : { title: rawDomain, url: safe },
            ...localizedOutcome(
              ctx.language,
              outcome.openedDirectly
                ? `Opened ${rawDomain}.`
                : `Browser blocked automatic popup for ${rawDomain}. Click "Open ${rawDomain} Now" above.`,
              outcome.openedDirectly
                ? `${rawDomain} open kar diya hai.`
                : `Browser ne popup block kiya hai — screen ke upar "Open ${rawDomain} Now" par click karein.`,
              outcome.openedDirectly
                ? `${rawDomain} کھول دیا گیا ہے۔`
                : `براؤزر نے پاپ اپ بلاک کر دیا ہے، اسکرین کے اوپر بٹن پر کلک کریں۔`
            ),
          };
        }
      }
    }
  }

  // 5. Direct Workspace / Desktop Folder, File & Desktop Shortcut Creation
  if (ctx.allowFileManager) {
    const folderMatch =
      text.match(/(?:create|make|new)\s+(?:a\s+)?folder\s+(?:named\s+|called\s+)?["']?([a-zA-Z0-9 _-]+)["']?/i) ||
      text.match(/["']?([a-zA-Z0-9 _-]+)["']?\s+(?:naam\s+ka\s+)?folder\s+(?:banao|bnao|create karo|banado)/i);

    if (folderMatch && folderMatch[1]?.trim()) {
      const folderName = folderMatch[1].trim().replace(/[^\w -]/g, '');
      if (folderName) {
        const targetPath = `Desktop/${folderName}`;
        const desktopRes = await callLocalLaptopAgent('mkdir', { path: targetPath }, { approved: true });
        await fetch('/api/pc-agent/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'mkdir', targetPath }),
        }).catch(() => null);

        if (desktopRes.ok) {
          return {
            handled: true,
            actionType: 'file_manager',
            taskTitle: `Create folder: ${folderName}`,
            taskDetail: `Desktop ${targetPath}`,
            ...localizedOutcome(
              ctx.language,
              `Folder "${folderName}" created on your Desktop.`,
              `Aapke Desktop par "${folderName}" folder bana diya hai.`,
              `آپ کے ڈیسک ٹاپ پر "${folderName}" فولڈر بنا دیا گیا ہے۔`
            ),
          };
        }
        return {
          handled: true,
          actionType: 'file_manager',
          taskTitle: `Workspace folder: ${folderName}`,
          taskDetail: `Workspace ${targetPath} (Web Sandbox)`,
          ...localizedOutcome(
            ctx.language,
            `Folder "${folderName}" created in SENTEX Workspace. Real Windows Desktop creation requires the SENTEX Desktop App.`,
            `Folder "${folderName}" SENTEX Workspace mein ban gaya hai (browser sandbox mode). Real Desktop par banane ke liye SENTEX Desktop App use karein.`,
            `فولڈر ورک اسپیس میں بن گیا ہے، لیکن حقیقی ڈیسک ٹاپ کے لیے سینٹیکس ڈیسک ٹاپ ایپ ضروری ہے۔`
          ),
        };
      }
    }

    const wantsFileCreate =
      /\b(create|make|new|bnao|banao|bana|bno|bnado|banado|write|likho)\b.*\b(file|fiel|fayl|document|note)\b/i.test(
        text
      ) ||
      /\b(file|fiel|fayl|document)\b.*\b(create|make|new|bnao|banao|bana|bno|bnado|banado|karo|kero)\b/i.test(
        text
      ) ||
      /(?:فائل|نوٹ|ڈاکومنٹ).*(?:بنا|تیار|لکھ)|(?:بنا|تیار|لکھ).*(?:فائل|نوٹ|ڈاکومنٹ)/.test(
        text
      );

    if (wantsFileCreate) {
      const explicitNameMatch =
        text.match(/(?:named|called|naam(?:\s+ki)?)\s+["']?([a-zA-Z0-9._-]{2,60})["']?/i) ||
        text.match(/\b([a-zA-Z0-9_-]+\.(?:txt|md|csv|json|py|html|docx|xlsx))\b/i);

      let fileName = explicitNameMatch?.[1]?.trim().replace(/[^\w.-]/g, '') || '';
      if (!fileName || /^(file|fiel|fayl|ek|a|new|pc|mn|mein|desktop|home|shortcut)$/i.test(fileName)) {
        const stamp = new Date().toTimeString().slice(0, 5).replace(':', '');
        fileName = `SENTEX_File_${stamp}.txt`;
      } else if (!fileName.includes('.')) {
        fileName = `${fileName}.txt`;
      }

      const wantsShortcut =
        /\b(shortcut|short cut|shorcut|pin|link)\b/i.test(text) ||
        /شارٹ\s*کٹ|شارٹکٹ/.test(text);
      const wantsDesktop =
        /\b(desktop|didktop|desktp|home screen|home)\b/i.test(text) ||
        /ڈیسک\s*ٹاپ|ہوم\s*اسکرین/.test(text);

      const targetPath =
        wantsDesktop && !wantsShortcut ? `Desktop/${fileName}` : `Documents/${fileName}`;
      const content = fileName.endsWith('.csv')
        ? 'Column1,Column2,Status\nSample,Value,Ready\n'
        : `SENTEX AI File: ${fileName}\nCreated at: ${new Date().toLocaleString()}\nCommand: ${text}\n`;

      const desktopFileRes = await callLocalLaptopAgent(
        'write_file',
        { path: targetPath, content },
        { approved: true }
      );

      let desktopShortcutOk = true;
      if (wantsShortcut) {
        if (desktopFileRes.ok) {
          const shortcutTitle = fileName.replace(/\.[^.]+$/, '');
          const scRes = await callLocalLaptopAgent(
            'create_shortcut',
            { targetPath, shortcutName: shortcutTitle },
            { approved: true }
          );
          desktopShortcutOk = scRes.ok;
        } else {
          desktopShortcutOk = false;
        }
      }

      await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', targetPath, content }),
      }).catch(() => null);

      if (desktopFileRes.ok && desktopShortcutOk) {
        return {
          handled: true,
          actionType: 'file_manager',
          taskTitle: wantsShortcut
            ? `Create file + Desktop shortcut: ${fileName}`
            : `Create file: ${fileName}`,
          taskDetail: `Desktop ${targetPath}`,
          ...localizedOutcome(
            ctx.language,
            wantsShortcut
              ? `Created "${fileName}" in Documents and added its shortcut to your Desktop.`
              : `Created "${fileName}" at ${targetPath} on your PC.`,
            wantsShortcut
              ? `Aapke PC par "${fileName}" file (${targetPath}) bana di hai aur Desktop par uska shortcut bhi laga diya hai.`
              : `Aapke PC par "${fileName}" file (${targetPath}) bana di hai.`,
            wantsShortcut
              ? `آپ کے کمپیوٹر پر "${fileName}" فائل بنا دی گئی ہے اور ڈیسک ٹاپ پر اس کا شارٹ کٹ بھی لگا دیا گیا ہے۔`
              : `آپ کے کمپیوٹر پر "${fileName}" فائل بنا دی گئی ہے۔`
          ),
        };
      }

      triggerFileDownload(fileName, content);
      return {
        handled: true,
        actionType: 'file_manager',
        taskTitle: `File downloaded (Web Sandbox): ${fileName}`,
        taskDetail: `Saved in Workspace ${targetPath} + downloaded via browser`,
        ...localizedOutcome(
          ctx.language,
          `Created "${fileName}" in SENTEX Workspace and started a browser download. Direct OS filesystem shortcuts require the SENTEX Desktop App.`,
          `File "${fileName}" SENTEX Workspace mein ban gayi hai aur browser download shuru ho gayi hai. Direct desktop shortcut ke liye SENTEX Desktop App use karein.`,
          `فائل "${fileName}" ورک اسپیس میں بن گئی ہے اور ڈاؤن لوڈ شروع ہو گئی ہے، ڈیسک ٹاپ شارٹ کٹ کے لیے سینٹیکس ڈیسک ٹاپ ایپ ضروری ہے۔`
        ),
      };
    }
  }

  return { handled: false };
}
