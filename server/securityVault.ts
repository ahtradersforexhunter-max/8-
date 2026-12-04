import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import crypto from 'crypto';
import net from 'net';

export const WORKSPACE_ROOT = path.resolve(process.cwd(), 'sentex_workspace');
export const RUNTIME_STATE_DIR = path.resolve(process.cwd(), '.sentex_runtime');

function loadOrCreateVaultKey(): Buffer {
  const envSecret = process.env.SENTEX_VAULT_SECRET || '';
  if (envSecret) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  const keyFile = path.join(RUNTIME_STATE_DIR, 'vault.key');
  try {
    const existingHex = fsSync.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(existingHex)) {
      return Buffer.from(existingHex, 'hex');
    }
  } catch {
    // Generate persistent local key on first boot
  }
  const generated = crypto.randomBytes(32);
  try {
    fsSync.mkdirSync(RUNTIME_STATE_DIR, { recursive: true });
    fsSync.writeFileSync(keyFile, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Fallback to memory key if directory is read-only
  }
  return generated;
}

const VAULT_KEY = loadOrCreateVaultKey();

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted credential format.');
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    VAULT_KEY,
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function sanitizePublicError(
  err: unknown,
  fallback = 'Something went wrong while completing this request.'
): string {
  if (!err) return fallback;
  let raw = err instanceof Error ? err.message : typeof err === 'string' ? err : fallback;
  if (!raw || raw.includes('[object Object]')) return fallback;

  raw = raw.split('\n')[0].trim();
  if (
    /\/(app|home|users|var|tmp|etc|[a-z]:\\)/i.test(raw) ||
    /AIza[0-9A-Za-z_-]{15,}/.test(raw) ||
    /sk-[0-9A-Za-z_-]{12,}/.test(raw) ||
    /(GEMINI_API_KEY|API_KEY|OPENAI_API_KEY|HF_TOKEN|FAL_KEY|STABILITY_API_KEY|TOGETHER_API_KEY|SENTEX_VAULT_SECRET|WHATSAPP_ACCESS_TOKEN)/i.test(
      raw
    )
  ) {
    return fallback;
  }

  return raw.slice(0, 200);
}

export function validateExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid external URL format.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('URL must use HTTP or HTTPS.');
  }
  const hostname = parsed.hostname.toLowerCase();
  const blockedHosts = new Set([
    'localhost',
    '127.0.0.1',
    '::1',
    '0.0.0.0',
    '169.254.169.254',
    'metadata.google.internal',
  ]);
  if (blockedHosts.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Local or private network hosts are not permitted.');
  }
  if (net.isIP(hostname)) {
    if (
      hostname.startsWith('10.') ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('127.') ||
      hostname.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
    ) {
      throw new Error('Private IP addresses are not permitted.');
    }
  }
  return parsed;
}

export function resolveSafeWorkspacePath(relativePath: string): string {
  const clean = (relativePath || '').replace(/^\/+/, '');
  const resolved = path.resolve(WORKSPACE_ROOT, clean);
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Access denied: requested path is outside the workspace boundary.');
  }
  return resolved;
}

export function isSensitivePrivateTarget(input: string): boolean {
  return /(^|[\\/"'\s])(\.env(\.[a-z0-9_-]+)?|\.ssh|id_rsa|id_ed25519|vault\.key|cookies|login data|web data|credentials|AppData\\Local\\Google\\Chrome\\User Data|AppData\\Roaming\\Mozilla)/i.test(
    input
  );
}

export interface BackendSecurityDecision {
  allowed: boolean;
  requiresConfirmation: boolean;
  category: 'safe' | 'destructive' | 'financial' | 'privacy' | 'system';
  reason: string;
}

export function evaluateBackendSecurityPolicy(
  action: string,
  params: Record<string, unknown> = {},
  contextText = ''
): BackendSecurityDecision {
  const serialized = `${action} ${JSON.stringify(params)} ${contextText}`.toLowerCase();

  if (isSensitivePrivateTarget(serialized) || /\b(dump\s+password|steal|exfiltrate|read\s+\.env|show\s+api\s*key|chrome\s+passwords?)\b/i.test(serialized)) {
    return {
      allowed: false,
      requiresConfirmation: true,
      category: 'privacy',
      reason: 'Access to passwords, private keys, or credential stores is protected by SENTEX backend policy.',
    };
  }

  if (
    /(\bformat\s+[a-z]:|\brm\s+-rf\s+\/(?:\s|$|"|')|\bmkfs(?:\.[a-z0-9]+)?\b|\bbcdedit\b|\bcipher\s+\/w\b|\bdiskpart\b|\bdel\s+\/f\s+\/s\s+\/q\s+c:\\)/i.test(
      serialized
    )
  ) {
    return {
      allowed: false,
      requiresConfirmation: true,
      category: 'system',
      reason: 'Catastrophic disk or OS destruction commands are blocked by SENTEX backend security.',
    };
  }

  if (
    /\b(pay|payment|checkout|transfer\s+money|send\s+money|bank\s+transfer|wire\s+transfer|purchase|buy\s+now|credit\s+card|debit\s+card|place\s+order|confirm\s+order|crypto\s+send)\b/i.test(
      serialized
    )
  ) {
    return {
      allowed: true,
      requiresConfirmation: true,
      category: 'financial',
      reason: 'Financial transactions and payments always require explicit user confirmation.',
    };
  }

  if (action === 'delete_path' || action === 'delete') {
    return {
      allowed: true,
      requiresConfirmation: true,
      category: 'destructive',
      reason: 'Permanent deletion of files or folders requires explicit user confirmation.',
    };
  }

  if (action === 'run_shell' || action === 'run_code') {
    return {
      allowed: true,
      requiresConfirmation: true,
      category: 'system',
      reason: 'Terminal and code execution on the host requires explicit user confirmation.',
    };
  }

  if (action === 'close_app') {
    const appName = String(params.name || '').toLowerCase();
    if (/(explorer|winlogon|csrss|lsass|services|svchost|system|registry)/.test(appName)) {
      return {
        allowed: false,
        requiresConfirmation: true,
        category: 'system',
        reason: 'Critical Windows system processes cannot be terminated.',
      };
    }
    return {
      allowed: true,
      requiresConfirmation: false,
      category: 'safe',
      reason: 'Closing user application.',
    };
  }

  return {
    allowed: true,
    requiresConfirmation: false,
    category: 'safe',
    reason: 'Permitted workspace or desktop operation.',
  };
}

export async function ensureWorkspaceSeeded(): Promise<void> {
  await fs.mkdir(WORKSPACE_ROOT, { recursive: true });
  const subdirs = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Gallery', 'Videos', 'Projects', 'Code'];
  for (const dir of subdirs) {
    await fs.mkdir(path.join(WORKSPACE_ROOT, dir), { recursive: true });
  }
  const readmePath = path.join(WORKSPACE_ROOT, 'Documents', 'SENTEX_Welcome.md');
  if (!fsSync.existsSync(readmePath)) {
    await fs.writeFile(
      readmePath,
      '# SENTEX AI Workspace\n\nThis is your local workspace directory for File Manager, Pictures, Videos, CSV documents, and Developer Mode projects.\n',
      'utf8'
    );
  }
  const sampleCsv = path.join(WORKSPACE_ROOT, 'Documents', 'Q4_Sales_Template.csv');
  if (!fsSync.existsSync(sampleCsv)) {
    await fs.writeFile(
      sampleCsv,
      'Month,Region,Revenue,Target,Variance\nOctober,North,42000,40000,+2000\nNovember,North,48500,45000,+3500\nDecember,North,53200,50000,+3200\n',
      'utf8'
    );
  }
}

export function normalizePhone(raw: string): string {
  const trimmed = (raw || '').trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : `+${digits}`;
}
