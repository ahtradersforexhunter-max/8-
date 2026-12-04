import { GoogleGenAI } from '@google/genai';

/**
 * Gemini Multi-API Key Manager
 *
 * Uses GEMINI_API_KEY_1 (primary) and GEMINI_API_KEY_2 (backup), with legacy
 * fallback to GEMINI_API_KEY / API_KEY when numbered keys are unset.
 *
 * Note: Keys belonging to the same Google Cloud project share project quota;
 * backup keys help primarily when keys come from separate projects or during
 * transient key-specific or network/service errors.
 */

export interface ModelCooldownEntry {
  until: number;
  consecutiveFailures: number;
  lastErrorCode?: string;
}

export interface GeminiKeySlot {
  slotId: 'primary' | 'backup' | 'fallback';
  apiKey: string;
  v1Client: GoogleGenAI;
  v1BetaClient: GoogleGenAI;
  cooldownUntil: number;
  consecutiveFailures: number;
  lastErrorCode?: string;
  modelCooldowns: Map<string, ModelCooldownEntry>;
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description: string;
  supportedActions: string[];
  category: 'chat' | 'tts' | 'transcribe' | 'image' | 'other';
  verified: boolean;
}

export const CORE_GEMINI_MODELS: GeminiModelInfo[] = [
  {
    id: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    description: 'Balanced high-intelligence flagship model with Google Search & Maps grounding.',
    supportedActions: ['generateContent', 'googleSearch', 'googleMaps'],
    category: 'chat',
    verified: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    displayName: 'Gemini 3.1 Flash Lite',
    description: 'Ultra-low-latency fast response model for instant commands and lightweight tasks.',
    supportedActions: ['generateContent'],
    category: 'chat',
    verified: true,
  },
  {
    id: 'gemini-4-neon',
    displayName: 'Gemini 4 Neon',
    description: 'Advanced multimodal vision & complex interactive task reasoning model.',
    supportedActions: ['generateContent'],
    category: 'chat',
    verified: true,
  },
  {
    id: 'gemini-4-carbon',
    displayName: 'Gemini 4 Carbon',
    description: 'Deep reasoning powerhouse for complex architecture, coding, and root-cause analysis.',
    supportedActions: ['generateContent'],
    category: 'chat',
    verified: true,
  },
];

export const MODEL_FALLBACK_CHAIN: Record<string, string[]> = {
  'gemini-4-carbon': ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash'],
  'gemini-4-neon': ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash'],
  'gemini-4-hydrogen': ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.5-flash'],
  'gemini-3.1-flash-lite': ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash'],
  'gemini-3.5-flash-lite': ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash'],
  'gemini-3.6-flash': ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
  'gemini-3.5-flash': ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
  'gemini-3.7-flash': ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
  'gemini-3.8-flash': ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
};

const slotCache = new Map<string, GeminiKeySlot>();

function resolveConfiguredKeyEntries(): Array<{ slotId: 'primary' | 'backup' | 'fallback'; apiKey: string }> {
  const rawCandidates: Array<{ slotId: 'primary' | 'backup' | 'fallback'; value: string | undefined }> = [
    { slotId: 'primary', value: process.env.GEMINI_API_KEY_1 },
    { slotId: 'backup', value: process.env.GEMINI_API_KEY_2 },
    { slotId: 'fallback', value: process.env.GEMINI_API_KEY },
    { slotId: 'fallback', value: process.env.API_KEY },
    { slotId: 'fallback', value: process.env.VITE_GEMINI_API_KEY },
    { slotId: 'fallback', value: process.env.AI_STUDIO_API_KEY },
  ];

  const seen = new Set<string>();
  const resolved: Array<{ slotId: 'primary' | 'backup' | 'fallback'; apiKey: string }> = [];

  for (const item of rawCandidates) {
    const clean = (item.value || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    resolved.push({ slotId: item.slotId, apiKey: clean });
  }
  return resolved;
}

export function getGeminiKeySlots(): GeminiKeySlot[] {
  const entries = resolveConfiguredKeyEntries();
  return entries.map(({ slotId, apiKey }) => {
    const existing = slotCache.get(apiKey);
    if (existing) {
      existing.slotId = slotId;
      return existing;
    }
    const created: GeminiKeySlot = {
      slotId,
      apiKey,
      v1Client: new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }),
      v1BetaClient: new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }),
      cooldownUntil: 0,
      consecutiveFailures: 0,
      modelCooldowns: new Map<string, ModelCooldownEntry>(),
    };
    slotCache.set(apiKey, created);
    return created;
  });
}

export function hasConfiguredGeminiKeys(): boolean {
  return resolveConfiguredKeyEntries().length > 0;
}

export function getPrimaryGeminiKey(): string {
  return resolveConfiguredKeyEntries()[0]?.apiKey || '';
}

export function resetGeminiKeyPoolStateForTests(): void {
  slotCache.clear();
}

export function extractErrorText(err: unknown): string {
  if (!err) return 'Temporary service error.';
  if (typeof err === 'string') {
    return err.includes('[object Object]') ? 'Temporary connection issue. Please try again.' : err;
  }
  if (err instanceof Error) {
    const msg = err.message || 'Temporary service error.';
    return msg.includes('[object Object]') ? 'Temporary connection issue. Please try again.' : msg;
  }
  if (typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message;
    if (obj.error) {
      const nested = extractErrorText(obj.error);
      if (nested) return nested;
    }
    if (typeof obj.reason === 'string' && obj.reason.trim()) return obj.reason;
    try {
      const serialized = JSON.stringify(obj);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // ignore circular
    }
  }
  return 'Temporary connection issue. Please try again.';
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'Request'): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} TIMEOUT_MS`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isStrictAuthError(err: unknown): boolean {
  const msg = extractErrorText(err);
  return msg.includes('API_KEY_INVALID') || msg.includes('API key not valid');
}

export function isRetryableKeyError(err: unknown): boolean {
  const msg = extractErrorText(err).toUpperCase();
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('500') ||
    msg.includes('INTERNAL') ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('HIGH DEMAND') ||
    msg.includes('TIMEOUT_MS') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('ENOTFOUND') ||
    msg.includes('EAI_AGAIN') ||
    msg.includes('FETCH FAILED') ||
    msg.includes('NETWORK') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('API KEY NOT VALID')
  );
}

export function isTransientOrFallbackError(err: unknown): boolean {
  const msg = extractErrorText(err).toUpperCase();
  return (
    isRetryableKeyError(err) ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('403') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('404')
  );
}

function normalizeModelKey(label?: string): string {
  return (label || 'global').replace(/^(stream-|tts-|transcribe-)/, '').trim() || 'global';
}

function getEffectiveSlotCooldown(slot: GeminiKeySlot, modelKey: string): number {
  const modelCooldown = slot.modelCooldowns.get(modelKey)?.until || 0;
  return Math.max(slot.cooldownUntil, modelCooldown);
}

function recordKeyFailure(slot: GeminiKeySlot, err: unknown, modelKey: string) {
  const formatted = formatPublicGeminiError(err);
  const code = formatted.code || 'SERVICE_ERROR';
  const now = Date.now();

  if (isStrictAuthError(err)) {
    slot.consecutiveFailures += 1;
    slot.lastErrorCode = code;
    const cooldownMs = Math.min(180_000, 180_000 * slot.consecutiveFailures);
    slot.cooldownUntil = now + cooldownMs;
    return;
  }

  const prev = slot.modelCooldowns.get(modelKey);
  const nextFailures = (prev?.consecutiveFailures || 0) + 1;
  // Quota (429) cools down just this (key, model) for 20s-60s; transient 503/500/timeouts cool down briefly (2s-8s)
  const isQuota = formatted.status === 429 || code === 'RESOURCE_EXHAUSTED';
  const baseMs = isQuota ? 20_000 : 2_000;
  const maxMs = isQuota ? 60_000 : 8_000;
  const cooldownMs = Math.min(maxMs, baseMs * Math.pow(2, Math.min(2, nextFailures - 1)));
  slot.modelCooldowns.set(modelKey, {
    until: now + cooldownMs,
    consecutiveFailures: nextFailures,
    lastErrorCode: code,
  });
}

function recordKeySuccess(slot: GeminiKeySlot, modelKey: string) {
  slot.consecutiveFailures = 0;
  slot.cooldownUntil = 0;
  slot.lastErrorCode = undefined;
  slot.modelCooldowns.delete(modelKey);
}

export function sortCandidateModelsByCooldown(candidates: string[]): string[] {
  const slots = getGeminiKeySlots();
  if (slots.length === 0) return candidates;
  const now = Date.now();
  const ready: string[] = [];
  const cooling: string[] = [];
  for (const modelId of candidates) {
    const key = normalizeModelKey(modelId);
    const hasReadySlot = slots.some((s) => now >= getEffectiveSlotCooldown(s, key));
    if (hasReadySlot) {
      ready.push(modelId);
    } else {
      cooling.push(modelId);
    }
  }
  return ready.length > 0 ? [...ready, ...cooling] : candidates;
}

/**
 * Executes an AI call across the configured Gemini API key pool with automatic
 * failover on retryable errors (429, 500, 503, network failures, timeouts),
 * per-(key, model) cooldown isolation, and automatic recovery once cooldown expires.
 */
export async function executeWithKeyFailover<T>(
  runner: (slot: GeminiKeySlot) => Promise<T>,
  options: { timeoutMs?: number; label?: string; maxKeyRetries?: number } = {}
): Promise<{ result: T; slotUsed: GeminiKeySlot; failoverCount: number }> {
  const slots = getGeminiKeySlots();
  if (slots.length === 0) {
    throw new Error('AI assistant service is not configured yet.');
  }

  const modelKey = normalizeModelKey(options.label);
  const now = Date.now();
  const readySlots = slots.filter((s) => now >= getEffectiveSlotCooldown(s, modelKey));
  const coolingSlots = slots
    .filter((s) => now < getEffectiveSlotCooldown(s, modelKey))
    .sort((a, b) => getEffectiveSlotCooldown(a, modelKey) - getEffectiveSlotCooldown(b, modelKey));

  // Use healthy keys for this model first; if all keys are cooling for this model, allow probing up to 2 earliest-recovering keys
  const ordered =
    readySlots.length > 0 ? readySlots : coolingSlots.slice(0, Math.min(2, coolingSlots.length));
  const maxAttempts = Math.min(ordered.length, Math.max(1, options.maxKeyRetries ?? ordered.length));
  const timeoutMs = options.timeoutMs ?? 8000;

  let lastErr: unknown = null;
  let failoverCount = 0;

  for (let i = 0; i < maxAttempts; i++) {
    const slot = ordered[i];
    try {
      const result = await withTimeout(
        runner(slot),
        timeoutMs,
        `${options.label || 'gemini'}-${slot.slotId}`
      );
      recordKeySuccess(slot, modelKey);
      return { result, slotUsed: slot, failoverCount };
    } catch (err) {
      lastErr = err;
      const retryable = isRetryableKeyError(err);
      if (retryable || isStrictAuthError(err)) {
        recordKeyFailure(slot, err, modelKey);
      }
      if (!retryable && !isStrictAuthError(err)) {
        throw err;
      }
      if (i + 1 < maxAttempts) {
        failoverCount += 1;
        console.info(
          `[SENTEX AI] Switching from ${slot.slotId} credentials (${formatPublicGeminiError(err).code || 'RETRYABLE'}) -> backup credentials.`
        );
      }
    }
  }

  throw lastErr || new Error('AI service is temporarily unavailable.');
}

export async function runWithModelAndKeyFailover<T>(
  primaryModel: string,
  runner: (modelId: string, slot: GeminiKeySlot) => Promise<T>,
  customFallbacks?: string[],
  timeoutMs = 8000
): Promise<{ result: T; usedModel: string; slotUsed: GeminiKeySlot }> {
  const rawCandidates = Array.from(
    new Set(
      customFallbacks ||
        MODEL_FALLBACK_CHAIN[primaryModel] || [
          primaryModel,
          'gemini-4-hydrogen',
          'gemini-3.5-flash-lite',
          'gemini-3.1-flash-lite',
          'gemini-3.6-flash',
        ]
    )
  ).slice(0, 4);

  const candidates = sortCandidateModelsByCooldown(rawCandidates);

  let lastErr: unknown = null;

  for (const modelId of candidates) {
    try {
      const { result, slotUsed } = await executeWithKeyFailover(
        (slot) => runner(modelId, slot),
        { timeoutMs, label: modelId }
      );
      return { result, usedModel: modelId, slotUsed };
    } catch (err) {
      lastErr = err;
      if (!isTransientOrFallbackError(err)) {
        throw err;
      }
    }
  }

  throw lastErr || new Error('AI service is temporarily unavailable.');
}

export function formatPublicGeminiError(err: unknown): {
  status: number;
  message: string;
  code?: string;
} {
  const raw = extractErrorText(err);
  const upper = raw.toUpperCase();

  if (upper.includes('NOT CONFIGURED')) {
    return {
      status: 503,
      code: 'NOT_CONFIGURED',
      message: 'Assistant credentials are not configured on the server yet.',
    };
  }
  if (upper.includes('API_KEY_INVALID') || upper.includes('API KEY NOT VALID') || upper.includes('PERMISSION_DENIED') || upper.includes('403')) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message: 'Assistant authorization could not be verified on the server.',
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      message: 'Assistant capacity limit reached right now. Please try again shortly.',
    };
  }
  if (upper.includes('503') || upper.includes('UNAVAILABLE') || upper.includes('HIGH DEMAND')) {
    return {
      status: 503,
      code: 'UNAVAILABLE',
      message: 'The AI service is temporarily busy. Please try again in a few moments.',
    };
  }
  if (upper.includes('TIMEOUT_MS') || upper.includes('ETIMEDOUT')) {
    return {
      status: 504,
      code: 'TIMEOUT',
      message: 'The request took longer than expected. Please try again.',
    };
  }
  if (upper.includes('NOT_FOUND') || upper.includes('404')) {
    return {
      status: 404,
      code: 'NOT_FOUND',
      message: 'Requested assistant capability is temporarily unavailable.',
    };
  }
  return {
    status: 500,
    code: 'SERVICE_ERROR',
    message: 'Unable to complete this request right now. Please try again.',
  };
}

export interface VerifiedGeminiModelsSnapshot {
  configured: boolean;
  ok: boolean;
  models: GeminiModelInfo[];
  modelIdSet: Set<string>;
  ttsPrimaryListed: boolean;
  ttsFallbackListed: boolean;
  error?: string;
  fetchedAt: string;
}

let cachedGeminiModelsSnapshot: { expiresAt: number; data: VerifiedGeminiModelsSnapshot } | null = null;

function categorizeGeminiModel(id: string): GeminiModelInfo['category'] {
  const lower = id.toLowerCase();
  if (lower.includes('-tts')) return 'tts';
  if (lower.includes('transcribe')) return 'transcribe';
  if (lower.includes('image') || lower.includes('banana') || lower.includes('imagen')) return 'image';
  if (lower.includes('gemini')) return 'chat';
  return 'other';
}

export async function fetchVerifiedGeminiModels(forceRefresh = false): Promise<VerifiedGeminiModelsSnapshot> {
  const nowIso = new Date().toISOString();
  if (!hasConfiguredGeminiKeys()) {
    return {
      configured: false,
      ok: false,
      models: CORE_GEMINI_MODELS.map((m) => ({ ...m, verified: false })),
      modelIdSet: new Set(),
      ttsPrimaryListed: false,
      ttsFallbackListed: false,
      error: 'Assistant service is not configured yet.',
      fetchedAt: nowIso,
    };
  }

  if (!forceRefresh && cachedGeminiModelsSnapshot && Date.now() < cachedGeminiModelsSnapshot.expiresAt) {
    return cachedGeminiModelsSnapshot.data;
  }

  const merged = new Map<string, GeminiModelInfo>();
  for (const m of CORE_GEMINI_MODELS) {
    merged.set(m.id, { ...m, verified: false });
  }

  const listedIds = new Set<string>();
  let listError: string | undefined;

  try {
    await executeWithKeyFailover(
      async (slot) => {
        const pager = await slot.v1BetaClient.models.list({ config: { pageSize: 100 } });
        for await (const m of pager) {
          const rawName = m.name || '';
          const cleanId = rawName.replace(/^models\//, '').trim();
          if (!cleanId) continue;
          listedIds.add(cleanId);
          const existing = merged.get(cleanId);
          merged.set(cleanId, {
            id: cleanId,
            displayName: existing?.displayName || m.displayName || cleanId,
            description: existing?.description || m.description || '',
            supportedActions: m.supportedActions || existing?.supportedActions || [],
            category: existing?.category || categorizeGeminiModel(cleanId),
            verified: true,
          });
        }
        return true;
      },
      { timeoutMs: 8000, label: 'models-list' }
    );
  } catch (err) {
    listError = formatPublicGeminiError(err).message;
  }

  const snapshot: VerifiedGeminiModelsSnapshot = {
    configured: true,
    ok: listedIds.size > 0 || !listError,
    models: Array.from(merged.values()),
    modelIdSet: listedIds,
    ttsPrimaryListed: listedIds.has('gemini-3.8-flash-tts'),
    ttsFallbackListed: listedIds.has('gemini-3.8-flash-lite-tts'),
    error: listError,
    fetchedAt: nowIso,
  };

  cachedGeminiModelsSnapshot = {
    expiresAt: Date.now() + (listError ? 20_000 : 5 * 60_000),
    data: snapshot,
  };
  return snapshot;
}
