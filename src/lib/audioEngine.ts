export type BackgroundAudioStatus = 'missing_asset' | 'ready' | 'playing' | 'paused';

export interface BackgroundAudioSnapshot {
  status: BackgroundAudioStatus;
  enabled: boolean;
  volume: number;
  aiSpeaking: boolean;
  hasAsset: boolean;
  assetName: string | null;
  sourceKind: 'server' | 'local-import' | null;
  referenceUrl: string;
  autoplayBlocked: boolean;
  error: string | null;
}

const REFERENCE_SOUNDTRACK_URL = 'https://youtube.com/shorts/kbM0eMDlxbQ';
const DEFAULT_UPLOADED_ASSET_URL =
  '/assets/aistudio/vfs_world-sad-love-breakup-mashup-instrumental-feel-the-music-459780_16d142a7.mp3';
const DEFAULT_UPLOADED_ASSET_NAME =
  'vfs_world-sad-love-breakup-mashup-instrumental-feel-the-music-459780_16d142a7.mp3';

const PREF_STORAGE_KEY = 'sentex_music_prefs_v1';
const IDB_NAME = 'sentex_audio_store';
const IDB_STORE = 'soundtracks';
const IDB_KEY = 'primary_theme';
const DEFAULT_SOFT_VOLUME = 0.18;

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open audio database'));
  });
}

async function saveBlobToIdb(blob: Blob, name: string): Promise<void> {
  const db = await openAudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({ blob, name, savedAt: Date.now() }, IDB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function loadBlobFromIdb(): Promise<{ blob: Blob; name: string } | null> {
  try {
    const db = await openAudioDb();
    const record = await new Promise<{ blob?: Blob; name?: string } | undefined>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result as { blob?: Blob; name?: string } | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record?.blob) {
      return { blob: record.blob, name: record.name || 'Imported Soundtrack' };
    }
    return null;
  } catch {
    return null;
  }
}

async function clearBlobFromIdb(): Promise<void> {
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

class SentexBackgroundAudioEngine {
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private mediaElSourceConnected = false;

  // Web Audio gapless buffer loop state
  private decodedBuffer: AudioBuffer | null = null;
  private decodedAssetUrl: string | null = null;
  private decodePromise: Promise<AudioBuffer | null> | null = null;
  private bufferSource: AudioBufferSourceNode | null = null;
  private bufferStartCtxTime = 0;
  private pauseOffsetSec = 0;
  private pauseTimer: ReturnType<typeof setTimeout> | null = null;

  private objectUrl: string | null = null;
  private currentAssetUrl: string | null = null;

  private enabled = false;
  private hasExplicitPref = false;
  private volume = DEFAULT_SOFT_VOLUME;
  private aiSpeaking = false;
  private status: BackgroundAudioStatus = 'missing_asset';
  private assetName: string | null = null;
  private sourceKind: 'server' | 'local-import' | null = null;
  private autoplayBlocked = false;
  private gestureUnlockBound = false;
  private error: string | null = null;
  private initialized = false;
  private playSeq = 0;
  private listeners = new Set<(snap: BackgroundAudioSnapshot) => void>();

  constructor() {
    this.loadSavedPrefs();
  }

  private loadSavedPrefs() {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(PREF_STORAGE_KEY);
      if (raw) {
        this.hasExplicitPref = true;
        const parsed = JSON.parse(raw) as { enabled?: boolean; volume?: number };
        if (typeof parsed.enabled === 'boolean') this.enabled = parsed.enabled;
        if (typeof parsed.volume === 'number' && parsed.volume >= 0.05 && parsed.volume <= 0.8) {
          this.volume = parsed.volume;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  private savePrefs() {
    if (typeof window === 'undefined') return;
    this.hasExplicitPref = true;
    try {
      window.localStorage.setItem(
        PREF_STORAGE_KEY,
        JSON.stringify({ enabled: this.enabled, volume: this.volume })
      );
    } catch {
      // ignore
    }
  }

  public getSnapshot(): BackgroundAudioSnapshot {
    return {
      status: this.status,
      enabled: this.enabled,
      volume: this.volume,
      aiSpeaking: this.aiSpeaking,
      hasAsset: this.sourceKind !== null,
      assetName: this.assetName,
      sourceKind: this.sourceKind,
      referenceUrl: REFERENCE_SOUNDTRACK_URL,
      autoplayBlocked: this.autoplayBlocked,
      error: this.error,
    };
  }

  public subscribe(listener: (snap: BackgroundAudioSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  private ensureWebAudioGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        this.audioCtx = new Ctor();
        this.gainNode = this.audioCtx.createGain();
        this.gainNode.gain.value = 0;
        this.gainNode.connect(this.audioCtx.destination);
      }
    }
    return this.audioCtx;
  }

  private ensureAudioElement(): HTMLAudioElement | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioEl) {
      const el = new Audio();
      el.loop = true;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.volume = this.computeTargetGain();
      this.audioEl = el;
    }

    const ctx = this.ensureWebAudioGraph();
    if (ctx && this.gainNode && this.audioEl && !this.mediaElSourceConnected) {
      try {
        const src = ctx.createMediaElementSource(this.audioEl);
        src.connect(this.gainNode);
        this.mediaElSourceConnected = true;
        this.audioEl.volume = 1;
      } catch {
        // Fallback to direct HTMLAudioElement volume control
      }
    }
    return this.audioEl;
  }

  private computeTargetGain(): number {
    if (!this.enabled || this.status === 'missing_asset') return 0;
    return this.aiSpeaking ? Math.max(0.025, +(this.volume * 0.22).toFixed(3)) : this.volume;
  }

  private rampVolume(target: number, durationSec = 0.45) {
    if (this.gainNode && this.audioCtx) {
      const now = this.audioCtx.currentTime;
      try {
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
        this.gainNode.gain.linearRampToValueAtTime(target, now + durationSec);
      } catch {
        this.gainNode.gain.value = target;
      }
    } else if (this.audioEl) {
      this.audioEl.volume = Math.min(1, Math.max(0, target));
    }
  }

  private clearPauseTimer() {
    if (this.pauseTimer) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  private stopActiveSourcesImmediate() {
    if (this.bufferSource) {
      try {
        this.bufferSource.onended = null;
        this.bufferSource.stop();
        this.bufferSource.disconnect();
      } catch {
        // ignore
      }
      this.bufferSource = null;
    }
    if (this.audioEl && !this.audioEl.paused) {
      this.audioEl.pause();
    }
  }

  private async loadDecodedBuffer(url: string): Promise<AudioBuffer | null> {
    if (this.decodedBuffer && this.decodedAssetUrl === url) {
      return this.decodedBuffer;
    }
    if (this.decodePromise && this.decodedAssetUrl === url) {
      return this.decodePromise;
    }

    const ctx = this.ensureWebAudioGraph();
    if (!ctx) return null;

    this.decodedAssetUrl = url;
    this.decodedBuffer = null;

    this.decodePromise = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const buf = await ctx.decodeAudioData(arr);
        if (this.decodedAssetUrl === url) {
          this.decodedBuffer = buf;
          this.pauseOffsetSec = 0;
          return buf;
        }
        return null;
      } catch {
        return null;
      } finally {
        if (this.decodedAssetUrl === url) {
          this.decodePromise = null;
        }
      }
    })();

    return this.decodePromise;
  }

  private bindAutoplayUnlock() {
    if (typeof window === 'undefined' || this.gestureUnlockBound) return;
    this.gestureUnlockBound = true;

    const onFirstGesture = () => {
      this.gestureUnlockBound = false;
      window.removeEventListener('click', onFirstGesture, false);
      window.removeEventListener('keydown', onFirstGesture, false);
      window.removeEventListener('touchstart', onFirstGesture, false);
      // Run after React bubble handlers so clicking "Music OFF" stays OFF
      queueMicrotask(() => {
        if (this.enabled && this.status !== 'playing') {
          void this.play();
        }
      });
    };

    window.addEventListener('click', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
    window.addEventListener('touchstart', onFirstGesture, { passive: true });
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    await this.refreshAsset();
  }

  public async syncSavedPreferences(musicEnabled?: boolean, musicVolume?: number): Promise<void> {
    if (typeof musicVolume === 'number' && musicVolume >= 0.05 && musicVolume <= 0.8) {
      this.setVolume(musicVolume);
    }
    if (!this.hasExplicitPref && typeof musicEnabled === 'boolean') {
      await this.setEnabled(musicEnabled);
    }
  }

  public async refreshAsset(): Promise<void> {
    this.error = null;

    // 1. Check user-imported real audio in IndexedDB first
    const localStored = await loadBlobFromIdb();
    if (localStored) {
      if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = URL.createObjectURL(localStored.blob);
      this.currentAssetUrl = this.objectUrl;
      this.decodedBuffer = null;
      this.decodedAssetUrl = null;
      this.pauseOffsetSec = 0;

      this.assetName = localStored.name;
      this.sourceKind = 'local-import';
      if (!this.hasExplicitPref) {
        this.enabled = true;
        this.savePrefs();
      }
      this.status = this.enabled ? 'paused' : 'ready';
      this.notify();
      if (this.enabled) {
        void this.play();
      }
      return;
    }

    // 2. Check server-hosted authorized audio asset (/api/audio/theme-status)
    let resolvedUrl: string | null = null;
    let resolvedName: string | null = null;

    try {
      const res = await fetch('/api/audio/theme-status', { cache: 'no-store' });
      const data = (await res.json()) as {
        available?: boolean;
        assetUrl?: string | null;
        fileName?: string;
      };
      if (res.ok && data.available && data.assetUrl) {
        resolvedUrl = data.assetUrl;
        resolvedName = data.fileName || DEFAULT_UPLOADED_ASSET_NAME;
      }
    } catch {
      // Static hosting fallback check below
    }

    // 3. Direct static fallback for the authorized uploaded asset in /assets/aistudio/
    if (!resolvedUrl && typeof window !== 'undefined') {
      try {
        const probe = await fetch(DEFAULT_UPLOADED_ASSET_URL, { method: 'HEAD' });
        if (probe.ok) {
          resolvedUrl = DEFAULT_UPLOADED_ASSET_URL;
          resolvedName = DEFAULT_UPLOADED_ASSET_NAME;
        }
      } catch {
        // leave null
      }
    }

    if (resolvedUrl) {
      this.currentAssetUrl = resolvedUrl;
      this.assetName = resolvedName;
      this.sourceKind = 'server';
      this.pauseOffsetSec = 0;
      if (!this.hasExplicitPref) {
        this.enabled = true;
        this.savePrefs();
      }
      this.status = this.enabled ? 'paused' : 'ready';
      this.notify();
      if (this.enabled) {
        void this.play();
      }
      return;
    }

    this.currentAssetUrl = null;
    this.sourceKind = null;
    this.assetName = null;
    this.status = 'missing_asset';
    this.notify();
  }

  public async importUserAudioFile(file: File): Promise<{ ok: boolean; error?: string }> {
    const validExt = /\.(mp3|wav|ogg|m4a)$/i.test(file.name) || file.type.startsWith('audio/');
    if (!validExt) {
      return { ok: false, error: 'Please select an authorized .mp3 or .wav audio file.' };
    }
    try {
      await saveBlobToIdb(file, file.name);
      this.enabled = true;
      this.savePrefs();
      await this.refreshAsset();
      await this.play();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save audio file locally.',
      };
    }
  }

  public async removeImportedAudio(): Promise<void> {
    this.pause();
    await clearBlobFromIdb();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.decodedBuffer = null;
    this.decodedAssetUrl = null;
    this.pauseOffsetSec = 0;
    if (this.audioEl) {
      this.audioEl.removeAttribute('src');
      this.audioEl.load();
    }
    await this.refreshAsset();
  }

  public async play(): Promise<void> {
    if (this.sourceKind === null || !this.currentAssetUrl) {
      this.status = 'missing_asset';
      this.notify();
      return;
    }

    const seq = ++this.playSeq;
    this.clearPauseTimer();
    const assetUrl = this.currentAssetUrl;
    const ctx = this.ensureWebAudioGraph();

    if (ctx && ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Autoplay restriction — wait for user interaction
      }
    }

    if (seq !== this.playSeq || !this.enabled) return;

    // If AudioContext is suspended due to browser autoplay policy, schedule unlock & pause cleanly
    if (ctx && ctx.state === 'suspended') {
      this.autoplayBlocked = true;
      this.status = 'paused';
      this.bindAutoplayUnlock();
      this.notify();
      return;
    }

    // Prefer gapless sample-accurate AudioBufferSourceNode loop when Web Audio is running
    if (ctx && this.gainNode && ctx.state === 'running') {
      const buffer = await this.loadDecodedBuffer(assetUrl);
      if (seq !== this.playSeq || !this.enabled) return;

      if (buffer && ctx.state === 'running') {
        this.stopActiveSourcesImmediate();
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.loopStart = 0;
        src.loopEnd = buffer.duration;
        src.connect(this.gainNode);

        const safeOffset = buffer.duration > 0 ? this.pauseOffsetSec % buffer.duration : 0;
        const now = ctx.currentTime;
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setValueAtTime(0, now);
        src.start(0, safeOffset);

        this.bufferSource = src;
        this.bufferStartCtxTime = now - safeOffset;
        this.autoplayBlocked = false;
        this.status = 'playing';
        this.error = null;
        this.rampVolume(this.computeTargetGain(), 0.85);
        this.notify();
        return;
      }
    }

    // Fallback to HTMLAudioElement if decodeAudioData fails or Web Audio unavailable
    const el = this.ensureAudioElement();
    if (!el) return;
    if (el.src !== new URL(assetUrl, window.location.origin).href) {
      el.src = assetUrl;
    }

    try {
      this.stopActiveSourcesImmediate();
      await el.play();
      if (seq !== this.playSeq || !this.enabled) {
        el.pause();
        return;
      }
      this.autoplayBlocked = false;
      this.status = 'playing';
      this.error = null;
      this.rampVolume(this.computeTargetGain(), 0.85);
      this.notify();
    } catch {
      this.autoplayBlocked = true;
      this.status = 'paused';
      this.bindAutoplayUnlock();
      this.notify();
    }
  }

  public pause(): void {
    this.playSeq += 1;
    this.clearPauseTimer();

    if (this.bufferSource && this.audioCtx && this.decodedBuffer) {
      const duration = this.decodedBuffer.duration;
      if (duration > 0) {
        this.pauseOffsetSec = (this.audioCtx.currentTime - this.bufferStartCtxTime) % duration;
      }
    }

    this.rampVolume(0, 0.35);
    this.pauseTimer = setTimeout(() => {
      if (!this.enabled) {
        this.stopActiveSourcesImmediate();
      }
    }, 370);

    if (this.sourceKind !== null) {
      this.status = 'paused';
    }
    this.notify();
  }

  public async setEnabled(next: boolean): Promise<void> {
    this.enabled = next;
    this.savePrefs();
    if (!this.initialized) {
      await this.init();
    }
    if (next) {
      await this.play();
    } else {
      this.pause();
    }
    this.notify();
  }

  public async toggle(): Promise<void> {
    await this.setEnabled(!this.enabled);
  }

  public setVolume(nextVol: number): void {
    this.volume = Math.min(0.8, Math.max(0.05, nextVol));
    this.savePrefs();
    if (this.status === 'playing') {
      this.rampVolume(this.computeTargetGain(), 0.25);
    }
    this.notify();
  }

  public setAiSpeaking(speaking: boolean): void {
    if (this.aiSpeaking === speaking) return;
    this.aiSpeaking = speaking;
    if (this.status === 'playing') {
      this.rampVolume(this.computeTargetGain(), speaking ? 0.25 : 0.65);
    }
    this.notify();
  }
}

export const backgroundAudioEngine = new SentexBackgroundAudioEngine();
