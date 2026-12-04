import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CustomAssistant,
  GroundingLink,
  VisualPayload,
  VoiceLifecycleState,
} from '../types/sentex';
import {
  executeAsyncActionTags,
  type CommandExecutionResult,
  type CommandImageGenOutcome,
  type LaptopPermissionFlags,
  type PendingExternalUrl,
  type PendingLaptopConfirmation,
} from '../lib/commandExecutor';

export type { VoiceLifecycleState };

export interface VoiceTranscriptEntry {
  id: string;
  speaker: 'user' | 'sentex';
  text: string;
  time: string;
}

export type VoiceStage =
  | 'MIC'
  | 'SESSION'
  | 'VAD'
  | 'SR'
  | 'TRANSCRIBE'
  | 'CHAT'
  | 'WAKE'
  | 'BRAIN'
  | 'TTS'
  | 'AUDIO';

export type WakeState = 'idle' | 'waiting_for_wake' | 'awake' | 'always_listen';

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export type SpeechRecognitionStatus =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'restarting'
  | 'error'
  | 'unavailable';

export interface TtsDiagnosticsState {
  provider: string;
  model: string;
  voice: string;
  playbackStatus:
    | 'idle'
    | 'synthesizing'
    | 'playing_neural'
    | 'completed'
    | 'autoplay_blocked'
    | 'failed';
  fallbackUsed?: boolean;
  lastQuotaError: string | null;
}

export interface AudioInputDeviceInfo {
  deviceId: string;
  label: string;
}

export interface VoiceDebugLogEntry {
  id: string;
  time: string;
  stage: VoiceStage;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface UnifiedCommandResult {
  replyText: string;
  speakUrduText?: string;
  streamedSpeechUsed?: boolean;
  modelUsed?: string;
  links?: GroundingLink[];
  visualPayload?: VisualPayload;
}

export interface VoicePreviewResult {
  ok: boolean;
  provider?: string;
  model?: string;
  voice?: string;
  error?: string;
}

export interface UseSentexVoiceOptions {
  voiceGender: 'male' | 'female';
  voiceName: string;
  voiceSpeed: number;
  language: 'en' | 'ur' | 'roman-ur';
  wakeWordEnabled: boolean;
  selectedGeminiModel: string;
  customAssistant?: CustomAssistant | null;
  memories?: Array<{ title: string; content: string; category: string }>;
  notes?: Array<{ title: string; content: string }>;
  onUpdatePrefs: (patch: {
    voiceGender?: 'male' | 'female';
    voiceName?: string;
    voiceSpeed?: number;
    language?: 'en' | 'ur' | 'roman-ur';
    wakeWordEnabled?: boolean;
  }) => void;
  onLogEvent: (action: string, detail: string) => void;
  onInterimTranscript?: (text: string) => void;
  onFinalTranscript?: (text: string) => void;
  permissions?: LaptopPermissionFlags;
  onProcessCommand?: (
    text: string,
    streamHooks?: { onSentenceChunk?: (sentence: string) => void }
  ) => Promise<UnifiedCommandResult | null>;
  onExecuteDirectCommand?: (text: string) => Promise<CommandExecutionResult | null>;
  onPendingExternalUrl?: (action: PendingExternalUrl) => void;
  onPendingConfirmation?: (confirmation: PendingLaptopConfirmation) => void;
  onLaptopScreenshot?: (base64: string) => void;
  onGenerateImage?: (prompt: string) => Promise<CommandImageGenOutcome>;
  onAiSpeakingChange?: (speaking: boolean) => void;
  onConversationTurn?: (
    userText: string,
    assistantText: string,
    modelUsed?: string,
    links?: GroundingLink[],
    visualPayload?: VisualPayload
  ) => void;
}

// 44-byte silent WAV used synchronously on user gesture to unlock HTMLAudioElement autoplay
const SILENT_WAV_DATA_URL =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const TARGET_CAPTURE_SAMPLE_RATE = 16000;
const PRE_ROLL_MAX_SAMPLES = Math.floor(TARGET_CAPTURE_SAMPLE_RATE * 0.45);
const MAX_UTTERANCE_SAMPLES = TARGET_CAPTURE_SAMPLE_RATE * 15;
const AWAKE_WINDOW_MS = 16000;

const MALE_GEMINI_VOICES = new Map<string, string>([
  ['charon', 'Charon'],
  ['fenrir', 'Fenrir'],
  ['puck', 'Puck'],
]);

const FEMALE_GEMINI_VOICES = new Map<string, string>([
  ['kore', 'Kore'],
  ['zephyr', 'Zephyr'],
]);

export function normalizeGeminiVoiceName(
  gender: 'male' | 'female',
  rawVoiceName?: string
): string {
  const lower = (rawVoiceName || '').trim().toLowerCase();
  if (lower === 'ash' || lower === 'onyx' || lower === 'cedar' || lower === 'echo' || lower === 'fable' || lower === 'ballad' || lower === 'verse') {
    return 'Charon';
  }
  if (lower === 'coral' || lower === 'nova' || lower === 'marin' || lower === 'shimmer' || lower === 'alloy' || lower === 'sage') {
    return 'Kore';
  }
  if (gender === 'female') {
    return FEMALE_GEMINI_VOICES.get(lower) || 'Kore';
  }
  return MALE_GEMINI_VOICES.get(lower) || 'Charon';
}

function safeErrorText(err: unknown, fallback = 'Unable to connect voice session right now.'): string {
  if (!err) return fallback;
  let raw = '';
  if (typeof err === 'string') {
    raw = err;
  } else if (err instanceof Error) {
    raw = err.message || '';
  } else if (typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string') raw = rec.message;
    else if (typeof rec.error === 'string') raw = rec.error;
  }
  const clean = raw.split('\n')[0].trim();
  if (
    !clean ||
    clean.includes('[object Object]') ||
    /(GEMINI_API_KEY|API_KEY|HTTP \d{3}|RESOURCE_EXHAUSTED|stack|\/app\/)/i.test(clean)
  ) {
    return fallback;
  }
  return clean.slice(0, 180);
}

function mapMicErrorMessage(err: unknown): string {
  const rec = (err && typeof err === 'object' ? (err as { name?: string; message?: string }) : {}) || {};
  const name = (rec.name || '').toLowerCase();
  const raw = (rec.message || '').toLowerCase();
  if (name.includes('notallowed') || name.includes('permissiondenied') || raw.includes('permission')) {
    return 'Microphone permission denied. Allow microphone access in your browser and try again.';
  }
  if (name.includes('notfound') || name.includes('devicesnotfound') || raw.includes('requested device not found')) {
    return 'No microphone device detected. Connect or enable a microphone and try again.';
  }
  if (name.includes('notreadable') || name.includes('trackstart') || raw.includes('could not start audio')) {
    return 'Microphone is busy or blocked by another application. Close other audio apps and retry.';
  }
  return safeErrorText(err, 'Microphone access is required to start live voice conversation.');
}

function extractWakeCommand(rawText: string): { matched: boolean; command: string } {
  const trimmed = rawText.trim();
  if (!trimmed) return { matched: false, command: '' };

  const enWakeRegex =
    /(?:^|[\s,;.!?])(?:(?:hey|hi|ok|okay|hello|he|hay|aye)\s+)?(?:zoric|zorik|zorich|zorek|sentex|syntax|centex|saintex|sentax|sentecs|sentics|sentech|synex)\b[\s,:;.!?-]*(.*)$/i;
  const enMatch = trimmed.match(enWakeRegex);
  if (enMatch) {
    return {
      matched: true,
      command: (enMatch[1] || '').trim(),
    };
  }

  const urWakeRegex = /(?:اے\s+|ہے\s+|ہیلو\s+|اوکے\s+)?(?:زورک|سینٹیکس)[\s،,:;.!?-]*(.*)$/;
  const urMatch = trimmed.match(urWakeRegex);
  if (urMatch) {
    return {
      matched: true,
      command: (urMatch[1] || '').trim(),
    };
  }

  return { matched: false, command: trimmed };
}

function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[\[OPEN_URL:[^\]]+\]\]/gi, '')
    .replace(/\[\[OPEN_APP:[^\]]+\]\]/gi, '')
    .replace(/\[\[MKDIR:[^\]]+\]\]/gi, '')
    .replace(/\[\[CREATE_FILE:[^\]]+\]\]/gi, '')
    .replace(/\[\[CREATE_SHORTCUT:[^\]]+\]\]/gi, '')
    .replace(/\[\[DELETE_PATH:[^\]]+\]\]/gi, '')
    .replace(/\[\[RUN_SHELL:[^\]]+\]\]/gi, '')
    .replace(/\[\[KEY_TYPE:[^\]]+\]\]/gi, '')
    .replace(/\[\[HOTKEY:[^\]]+\]\]/gi, '')
    .replace(/\[\[SCREENSHOT\]\]/gi, '')
    .replace(/\[\[SPEAK_URDU:[^\]]+\]\]/gi, '')
    .replace(/\[\[GENERATE_IMAGE:[^\]]+\]\]/gi, '')
    .replace(/\[\[GEN_IMAGE:[^\]]+\]\]/gi, '')
    .replace(/[*_~`#>]/g, ' ')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSpeechChunks(text: string, maxChars = 190): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const rawParts = normalized.split(/(?<=[.!?؟۔\n])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const part of rawParts) {
    const p = part.trim();
    if (!p) continue;
    if (p.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const words = p.split(/\s+/);
      let line = '';
      for (const w of words) {
        if ((line + ' ' + w).trim().length > maxChars) {
          if (line) chunks.push(line);
          line = w;
        } else {
          line = (line + ' ' + w).trim();
        }
      }
      if (line) chunks.push(line);
      continue;
    }

    if ((current + ' ' + p).trim().length > maxChars) {
      if (current) chunks.push(current);
      current = p;
    } else {
      current = (current + ' ' + p).trim();
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function selectLocalSpeechVoice(
  voices: SpeechSynthesisVoice[],
  gender: 'male' | 'female',
  wantsUrdu: boolean
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const femaleHint = /(female|woman|zira|samantha|victoria|karen|aria|jenny|sonia|natasha|uzma|salma|heera|kalpana|hazel|susan|libby|maisie|google uk english female)/i;
  const maleHint = /(male|man|david|mark|daniel|george|ryan|guy|christopher|asad|salman|hemant|ravi|george|oliver|google uk english male)/i;

  const langMatched = wantsUrdu
    ? voices.filter((v) => /^(ur|hi|pa)/i.test(v.lang))
    : voices.filter((v) => /^en/i.test(v.lang));
  const pool = langMatched.length > 0 ? langMatched : voices;

  const targetRx = gender === 'female' ? femaleHint : maleHint;
  const oppositeRx = gender === 'female' ? maleHint : femaleHint;

  const exactGender = pool.find((v) => targetRx.test(v.name));
  if (exactGender) return exactGender;
  const nonOpposite = pool.find((v) => !oppositeRx.test(v.name));
  return nonOpposite || pool[0] || voices[0];
}

function downsampleTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === TARGET_CAPTURE_SAMPLE_RATE || inputSampleRate <= 0) {
    return input;
  }
  const ratio = inputSampleRate / TARGET_CAPTURE_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count += 1;
    }
    result[i] = count > 0 ? sum / count : input[Math.min(input.length - 1, start)];
  }
  return result;
}

function encodePcmChunksToWavBase64(chunks: Float32Array[], sampleRate = TARGET_CAPTURE_SAMPLE_RATE): string {
  let totalSamples = 0;
  for (const c of chunks) {
    totalSamples += c.length;
  }
  if (totalSamples === 0) return '';

  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const blockSize = 0x8000;
  for (let i = 0; i < bytes.length; i += blockSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + blockSize));
  }
  return btoa(binary);
}

function dataUrlToBytes(dataUrl: string): { mimeType: string; bytes: Uint8Array } | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch?.[1] || 'audio/mpeg';
  const binaryStr = atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return { mimeType, bytes };
}

export function useSentexVoice(options: UseSentexVoiceOptions) {
  const [voiceState, setVoiceState] = useState<VoiceLifecycleState>('idle');
  const [connected, setConnected] = useState(false);
  const [muted, setMutedState] = useState(false);
  const [micLive, setMicLive] = useState(false);
  const [audioStreamVerified, setAudioStreamVerified] = useState(false);
  const [micRms, setMicRms] = useState(0);
  const [srStatus, setSrStatus] = useState<SpeechRecognitionStatus>('idle');
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [transcripts, setTranscripts] = useState<VoiceTranscriptEntry[]>([]);
  const [debugLogs, setDebugLogs] = useState<VoiceDebugLogEntry[]>([]);

  const [neuralTtsStatus, setNeuralTtsStatus] = useState<'ready' | 'unavailable'>('ready');
  const [ttsDiagnostics, setTtsDiagnostics] = useState<TtsDiagnosticsState>({
    provider: 'Google Gemini TTS',
    model: 'gemini-3.8-flash-tts',
    voice: normalizeGeminiVoiceName(options.voiceGender, options.voiceName),
    playbackStatus: 'idle',
    fallbackUsed: false,
    lastQuotaError: null,
  });

  const [audioDevices, setAudioDevices] = useState<AudioInputDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceIdState] = useState<string>(() => {
    try {
      return localStorage.getItem('sentex_mic_device_id') || '';
    } catch {
      return '';
    }
  });
  const [activeMicLabel, setActiveMicLabel] = useState<string>('');
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [wakeState, setWakeState] = useState<WakeState>('idle');

  const activeSessionRef = useRef(false);
  const isStartingRef = useRef(false);
  const userStoppedRef = useRef(false);
  const mutedRef = useRef(false);
  const micLiveRef = useRef(false);
  const audioFramesCountRef = useRef(0);
  const lastLevelLogAtRef = useRef(0);
  const isSpeakingRef = useRef(false);
  const speakingStartedAtRef = useRef(0);
  const bargeInFramesRef = useRef(0);
  const isProcessingTurnRef = useRef(false);
  const inFlightTranscribeRef = useRef(false);
  const speechSessionTokenRef = useRef(0);
  const awakeUntilRef = useRef(0);
  const sessionGenerationRef = useRef(0);

  // Local Microphone & VAD refs
  const streamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const captureSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserNodeRef = useRef<AnalyserNode | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);

  const preRollChunksRef = useRef<Float32Array[]>([]);
  const preRollSampleCountRef = useRef(0);
  const utterancePcmChunksRef = useRef<Float32Array[]>([]);
  const utteranceSampleCountRef = useRef(0);
  const speechDetectedRef = useRef(false);
  const speechStartAtRef = useRef(0);
  const lastVoiceAtRef = useRef(0);
  const noiseFloorRef = useRef(0.0018);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Browser SpeechRecognition caption helper refs
  const speechRecRef = useRef<any>(null);
  const recStartingRef = useRef(false);
  const recRunningRef = useRef(false);
  const recRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const srDisabledRef = useRef(false);
  const srErrorCountRef = useRef(0);
  const srLangFallbackIdxRef = useRef(0);
  const lastSrHandledAtRef = useRef(0);
  const lastSrInterimAtRef = useRef(0);
  const lastSrInterimLoggedRef = useRef('');
  const lastTurnSubmittedAtRef = useRef(0);
  const lastSubmittedTextRef = useRef('');
  const postSpeechGuardUntilRef = useRef(0);
  const transcribeCooldownUntilRef = useRef(0);

  // Playback pipeline refs (/api/ai/tts WAV output)
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const activeBufferSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackLevelTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const unlockedAudioElRef = useRef<HTMLAudioElement | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);
  const cloudTtsCooldownUntilRef = useRef(0);
  const voiceHistoryRef = useRef<Array<{ role: 'user' | 'assistant'; content: string }>>([]);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const selectedDeviceIdRef = useRef(selectedDeviceId);
  selectedDeviceIdRef.current = selectedDeviceId;

  const connecting =
    voiceState === 'requesting_mic' ||
    voiceState === 'mic_ready' ||
    voiceState === 'connecting_voice' ||
    voiceState === 'reconnecting';

  const logStage = useCallback(
    (stage: VoiceStage, message: string, level: 'info' | 'warn' | 'error' = 'info') => {
      const prefix = `[SENTEX VOICE][${stage}]`;
      if (level === 'error') {
        console.error(`${prefix} ${message}`);
      } else if (level === 'warn') {
        console.warn(`${prefix} ${message}`);
      } else {
        console.info(`${prefix} ${message}`);
      }
      const time = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setDebugLogs((prev) => [
        ...prev.slice(-39),
        { id: `${Date.now()}-${Math.random()}`, time, stage, level, message },
      ]);
    },
    []
  );

  const refreshAudioDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label?.trim() || `Microphone ${idx + 1}`,
        }));
      setAudioDevices(inputs);
    } catch {
      // ignore enumeration errors when permission is not yet granted
    }
  }, []);

  useEffect(() => {
    void refreshAudioDevices();

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((perm) => {
          setMicPermission(perm.state as MicPermissionState);
          perm.onchange = () => {
            setMicPermission(perm.state as MicPermissionState);
          };
        })
        .catch(() => {
          setMicPermission('unknown');
        });
    }

    const onDeviceChange = () => {
      void refreshAudioDevices();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [refreshAudioDevices]);

  const setSelectedDeviceId = useCallback((deviceId: string) => {
    selectedDeviceIdRef.current = deviceId;
    setSelectedDeviceIdState(deviceId);
    try {
      localStorage.setItem('sentex_mic_device_id', deviceId);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!connected) {
      setWakeState('idle');
      return;
    }
    if (!options.wakeWordEnabled) {
      setWakeState('always_listen');
    } else if (Date.now() <= awakeUntilRef.current) {
      setWakeState('awake');
    } else {
      setWakeState('waiting_for_wake');
    }
  }, [connected, options.wakeWordEnabled]);

  useEffect(() => {
    if (!connected || !options.wakeWordEnabled) return;
    const timer = setInterval(() => {
      if (!isSpeakingRef.current && !isProcessingTurnRef.current) {
        setWakeState(Date.now() <= awakeUntilRef.current ? 'awake' : 'waiting_for_wake');
      }
    }, 800);
    return () => clearInterval(timer);
  }, [connected, options.wakeWordEnabled]);

  useEffect(() => {
    optionsRef.current.onAiSpeakingChange?.(aiSpeaking);
  }, [aiSpeaking]);

  const resetCaptureBuffers = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    utterancePcmChunksRef.current = [];
    utteranceSampleCountRef.current = 0;
    speechDetectedRef.current = false;
  }, []);

  const clearPreRoll = useCallback(() => {
    preRollChunksRef.current = [];
    preRollSampleCountRef.current = 0;
  }, []);

  const unlockSpeech = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
          playbackCtxRef.current = new AudioCtx();
        }
        const ctx = playbackCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const silentBuf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(ctx.destination);
        src.start(0);
      }
    } catch {
      // ignore
    }

    try {
      if (!unlockedAudioElRef.current) {
        unlockedAudioElRef.current = new Audio();
      }
      const el = unlockedAudioElRef.current;
      el.src = SILENT_WAV_DATA_URL;
      el.volume = 0.01;
      void el.play().catch(() => {});
    } catch {
      // ignore
    }
  }, []);

  const playReadyChime = useCallback(() => {
    try {
      const ctx = captureCtxRef.current || playbackCtxRef.current;
      if (!ctx || ctx.state !== 'running') return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(680, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1020, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.04, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.1);
    } catch {
      // ignore
    }
  }, []);

  const stopRecognizerNow = useCallback(() => {
    if (recRestartTimerRef.current) {
      clearTimeout(recRestartTimerRef.current);
      recRestartTimerRef.current = null;
    }
    recStartingRef.current = false;
    recRunningRef.current = false;
    const oldRec = speechRecRef.current;
    speechRecRef.current = null;
    if (oldRec) {
      try {
        oldRec.onstart = null;
        oldRec.onresult = null;
        oldRec.onerror = null;
        oldRec.onend = null;
        oldRec.abort?.();
      } catch {
        // ignore
      }
    }
    if (!activeSessionRef.current || userStoppedRef.current) {
      setSrStatus('idle');
    }
  }, []);

  const stopPlaybackQueue = useCallback(() => {
    speechSessionTokenRef.current += 1;
    isSpeakingRef.current = false;
    if (playbackLevelTimerRef.current) {
      clearInterval(playbackLevelTimerRef.current);
      playbackLevelTimerRef.current = null;
    }
    if (activeBufferSourceRef.current) {
      try {
        activeBufferSourceRef.current.onended = null;
        activeBufferSourceRef.current.stop();
        activeBufferSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      activeBufferSourceRef.current = null;
    }
    if (unlockedAudioElRef.current) {
      try {
        unlockedAudioElRef.current.onended = null;
        unlockedAudioElRef.current.onerror = null;
        unlockedAudioElRef.current.pause();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (activeBlobUrlRef.current) {
      try {
        URL.revokeObjectURL(activeBlobUrlRef.current);
      } catch {
        // ignore
      }
      activeBlobUrlRef.current = null;
    }
    setAiSpeaking(false);
    setAudioLevel(0);
  }, []);

  const appendTranscript = useCallback((speaker: 'user' | 'sentex', text: string) => {
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean || clean.includes('[object Object]')) return;
    setTranscripts((prev) => {
      const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return [...prev, { id: `${Date.now()}-${Math.random()}`, speaker, text: clean, time: now }];
    });
  }, []);

  const handleTurnConversationRef = useRef<
    (spokenText: string, sourceTag?: 'sr' | 'transcribe' | 'manual') => Promise<void>
  >(async () => {});

  const scheduleRecognizerStart = useCallback(
    (delayMs = 180) => {
      if (recRestartTimerRef.current) {
        clearTimeout(recRestartTimerRef.current);
        recRestartTimerRef.current = null;
      }
      if (
        srDisabledRef.current ||
        userStoppedRef.current ||
        mutedRef.current ||
        !activeSessionRef.current ||
        isSpeakingRef.current ||
        isProcessingTurnRef.current ||
        recRunningRef.current ||
        recStartingRef.current
      ) {
        return;
      }

      const SpeechRec =
        (window as unknown as Record<string, any>).SpeechRecognition ||
        (window as unknown as Record<string, any>).webkitSpeechRecognition;
      if (!SpeechRec) {
        srDisabledRef.current = true;
        setSrStatus('unavailable');
        logStage(
          'SR',
          'Browser SpeechRecognition unavailable — Gemini STT (VAD fallback) active',
          'warn'
        );
        return;
      }

      recRestartTimerRef.current = setTimeout(() => {
        recRestartTimerRef.current = null;
        if (
          srDisabledRef.current ||
          userStoppedRef.current ||
          mutedRef.current ||
          !activeSessionRef.current ||
          isSpeakingRef.current ||
          isProcessingTurnRef.current ||
          recRunningRef.current ||
          recStartingRef.current
        ) {
          return;
        }

        if (speechRecRef.current) {
          stopRecognizerNow();
        }

        const rec = new SpeechRec();
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;

        const langPreference = optionsRef.current.language;
        const langChain =
          langPreference === 'en'
            ? ['en-US', 'en-GB']
            : langPreference === 'ur'
              ? ['ur-PK', 'ur-IN', 'en-IN', 'en-US']
              : ['en-IN', 'ur-PK', 'en-US'];
        const chosenLang =
          langChain[Math.min(srLangFallbackIdxRef.current, langChain.length - 1)] || 'en-US';
        rec.lang = chosenLang;

        let processedFinalUpTo = -1;
        setSrStatus('starting');

        rec.onstart = () => {
          if (speechRecRef.current !== rec) return;
          recStartingRef.current = false;
          recRunningRef.current = true;
          srErrorCountRef.current = 0;
          setSrStatus('listening');
          logStage('SR', `SpeechRecognition active (lang=${rec.lang})`);
        };

        rec.onresult = (event: {
          resultIndex?: number;
          results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
        }) => {
          srErrorCountRef.current = 0;
          if (
            isSpeakingRef.current ||
            isProcessingTurnRef.current ||
            userStoppedRef.current ||
            mutedRef.current ||
            Date.now() < postSpeechGuardUntilRef.current
          ) {
            return;
          }

          const rawStartIdx =
            typeof event.resultIndex === 'number' ? event.resultIndex : event.results.length - 1;
          const scanFrom = Math.max(0, Math.min(rawStartIdx, processedFinalUpTo + 1));

          let interim = '';
          let finalText = '';
          for (let i = scanFrom; i < event.results.length; i++) {
            const res = event.results[i];
            const seg = res?.[0]?.transcript || '';
            if (res?.isFinal) {
              if (i > processedFinalUpTo) {
                finalText += ' ' + seg;
                processedFinalUpTo = i;
              }
            } else {
              interim += ' ' + seg;
            }
          }

          const cleanInterim = interim.replace(/\s+/g, ' ').trim();
          const cleanFinal = finalText.replace(/\s+/g, ' ').trim();

          if (cleanInterim) {
            lastSrInterimAtRef.current = Date.now();
            setInterimTranscript(cleanInterim);
            optionsRef.current.onInterimTranscript?.(cleanInterim);
            if (cleanInterim !== lastSrInterimLoggedRef.current) {
              lastSrInterimLoggedRef.current = cleanInterim;
              logStage('SR', `Interim transcript: "${cleanInterim.slice(0, 80)}"`);
            }
          } else if (!cleanFinal) {
            setInterimTranscript('');
            optionsRef.current.onInterimTranscript?.('');
          }

          if (cleanFinal) {
            setInterimTranscript('');
            lastSrInterimAtRef.current = 0;
            lastSrInterimLoggedRef.current = '';
            lastSrHandledAtRef.current = Date.now();
            resetCaptureBuffers();
            clearPreRoll();

            logStage('SR', `Final transcript: "${cleanFinal.slice(0, 90)}"`);
            optionsRef.current.onFinalTranscript?.(cleanFinal);
            void handleTurnConversationRef.current(cleanFinal, 'sr');
          }
        };

        rec.onerror = (ev: { error?: string; message?: string }) => {
          recStartingRef.current = false;
          recRunningRef.current = false;
          const code = ev?.error || 'unknown';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            srDisabledRef.current = true;
            setSrStatus('error');
            setMicPermission('denied');
            logStage('SR', `SpeechRecognition permission blocked (${code})`, 'error');
            return;
          }
          if (code === 'language-not-supported') {
            srLangFallbackIdxRef.current += 1;
            setSrStatus('restarting');
            logStage('SR', `Locale ${rec.lang} unsupported, trying fallback locale`, 'warn');
            return;
          }
          if (code === 'no-speech' || code === 'aborted') {
            setSrStatus('restarting');
            return;
          }
          srErrorCountRef.current += 1;
          setSrStatus('restarting');
          logStage(
            'SR',
            `SpeechRecognition transient error (${code}, attempt ${srErrorCountRef.current})`,
            'warn'
          );
        };

        rec.onend = () => {
          recStartingRef.current = false;
          recRunningRef.current = false;
          if (speechRecRef.current === rec) {
            speechRecRef.current = null;
          }
          if (
            !srDisabledRef.current &&
            !userStoppedRef.current &&
            !mutedRef.current &&
            activeSessionRef.current &&
            !isSpeakingRef.current &&
            !isProcessingTurnRef.current
          ) {
            setSrStatus('restarting');
            const backoffDelay =
              srErrorCountRef.current > 0
                ? Math.min(4000, 350 * Math.pow(1.45, Math.min(srErrorCountRef.current, 6)))
                : 160;
            scheduleRecognizerStart(Math.round(backoffDelay));
          } else {
            setSrStatus('idle');
          }
        };

        try {
          speechRecRef.current = rec;
          recStartingRef.current = true;
          rec.start();
          setTimeout(() => {
            if (
              speechRecRef.current === rec &&
              recStartingRef.current &&
              !recRunningRef.current &&
              activeSessionRef.current &&
              !userStoppedRef.current
            ) {
              recStartingRef.current = false;
              setSrStatus('unavailable');
              logStage(
                'SR',
                `SpeechRecognition (${rec.lang}) did not start — relying on Gemini STT (VAD)`,
                'warn'
              );
            }
          }, 3500);
        } catch (startErr) {
          recStartingRef.current = false;
          recRunningRef.current = false;
          speechRecRef.current = null;
          srErrorCountRef.current += 1;
          setSrStatus('restarting');
          logStage('SR', `SpeechRecognition start retry (${safeErrorText(startErr)})`, 'warn');
          scheduleRecognizerStart(Math.min(3500, 450 * srErrorCountRef.current));
        }
      }, delayMs);
    },
    [clearPreRoll, logStage, resetCaptureBuffers, stopRecognizerNow]
  );

  useEffect(() => {
    srLangFallbackIdxRef.current = 0;
    if (
      activeSessionRef.current &&
      !userStoppedRef.current &&
      !mutedRef.current &&
      !isSpeakingRef.current &&
      !isProcessingTurnRef.current &&
      !srDisabledRef.current
    ) {
      logStage('SR', `Language switched to ${options.language} — reinitializing recognizer`);
      stopRecognizerNow();
      scheduleRecognizerStart(120);
    }
  }, [options.language, logStage, scheduleRecognizerStart, stopRecognizerNow]);

  const resumeListening = useCallback(() => {
    if (
      !userStoppedRef.current &&
      !mutedRef.current &&
      activeSessionRef.current &&
      !isSpeakingRef.current &&
      !isProcessingTurnRef.current
    ) {
      srErrorCountRef.current = 0;
      setVoiceState('listening');
      if (optionsRef.current.wakeWordEnabled) {
        setWakeState(Date.now() <= awakeUntilRef.current ? 'awake' : 'waiting_for_wake');
      } else {
        setWakeState('always_listen');
      }
      logStage('MIC', 'Resuming live hands-free listening');
      scheduleRecognizerStart(200);
    }
  }, [logStage, scheduleRecognizerStart]);

  const playAudioViaHtmlElement = useCallback(
    async (bytes: Uint8Array, mimeType: string, token: number, rate: number): Promise<boolean> => {
      if (speechSessionTokenRef.current !== token) return true;
      if (!unlockedAudioElRef.current) {
        unlockedAudioElRef.current = new Audio();
      }
      const el = unlockedAudioElRef.current;
      const safeCopy = new Uint8Array(bytes);
      const blob = new Blob([safeCopy], { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      activeBlobUrlRef.current = blobUrl;

      return await new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          el.onended = null;
          el.onerror = null;
          if (activeBlobUrlRef.current === blobUrl) {
            URL.revokeObjectURL(blobUrl);
            activeBlobUrlRef.current = null;
          }
          resolve(ok);
        };

        const timer = setTimeout(() => done(true), 24000);
        el.onended = () => done(true);
        el.onerror = () => done(false);
        el.src = blobUrl;
        el.volume = 1;
        el.playbackRate = rate;
        el.play().catch(() => done(false));
      });
    },
    []
  );

  const playAudioDataUrls = useCallback(
    async (dataUrls: string[], token: number, rate: number): Promise<boolean> => {
      if (!dataUrls.length) return false;

      let ctx = playbackCtxRef.current;
      if (typeof window !== 'undefined' && (!ctx || ctx.state === 'closed')) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          ctx = new AudioCtx();
          playbackCtxRef.current = ctx;
        }
      }
      if (ctx && ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      for (const srcUrl of dataUrls) {
        if (speechSessionTokenRef.current !== token) {
          return true;
        }

        const decodedPayload = dataUrlToBytes(srcUrl);
        if (!decodedPayload || decodedPayload.bytes.length < 44) {
          logStage('AUDIO', 'Received empty or malformed audio payload from Gemini TTS', 'warn');
          return false;
        }

        let chunkPlayed = false;

        if (ctx && ctx.state === 'running') {
          try {
            const arrayBuf = new Uint8Array(decodedPayload.bytes).buffer;
            const audioBuffer = await ctx.decodeAudioData(arrayBuf);

            chunkPlayed = await new Promise<boolean>((resolve) => {
              if (speechSessionTokenRef.current !== token) {
                resolve(true);
                return;
              }
              const source = ctx!.createBufferSource();
              const gain = ctx!.createGain();
              const analyser = ctx!.createAnalyser();
              analyser.fftSize = 256;
              gain.gain.value = 1;

              source.buffer = audioBuffer;
              source.playbackRate.value = rate;
              source.connect(gain);
              gain.connect(analyser);
              analyser.connect(ctx!.destination);
              activeBufferSourceRef.current = source;

              const freqData = new Uint8Array(analyser.frequencyBinCount);
              if (playbackLevelTimerRef.current) {
                clearInterval(playbackLevelTimerRef.current);
              }
              playbackLevelTimerRef.current = setInterval(() => {
                if (speechSessionTokenRef.current !== token) return;
                analyser.getByteFrequencyData(freqData);
                let sum = 0;
                for (let i = 0; i < freqData.length; i++) sum += freqData[i];
                const avg = sum / Math.max(1, freqData.length) / 255;
                setAudioLevel(Math.min(1, avg * 2.1));
              }, 60);

              let settled = false;
              const finish = (ok: boolean) => {
                if (settled) return;
                settled = true;
                clearTimeout(safetyTimer);
                if (playbackLevelTimerRef.current) {
                  clearInterval(playbackLevelTimerRef.current);
                  playbackLevelTimerRef.current = null;
                }
                setAudioLevel(0);
                if (activeBufferSourceRef.current === source) {
                  activeBufferSourceRef.current = null;
                }
                try {
                  source.onended = null;
                  source.disconnect();
                } catch {
                  // ignore
                }
                resolve(ok);
              };

              const expectedMs = Math.ceil((audioBuffer.duration / Math.max(0.5, rate)) * 1000) + 2500;
              const safetyTimer = setTimeout(() => finish(true), expectedMs);
              source.onended = () => finish(true);
              source.start(0);
            });
          } catch (decodeErr) {
            logStage('AUDIO', `WebAudio decode fallback: ${safeErrorText(decodeErr)}`, 'warn');
            chunkPlayed = false;
          }
        }

        if (!chunkPlayed && speechSessionTokenRef.current === token) {
          logStage('AUDIO', 'Trying Blob URL HTMLAudioElement playback');
          chunkPlayed = await playAudioViaHtmlElement(
            decodedPayload.bytes,
            decodedPayload.mimeType,
            token,
            rate
          );
        }

        if (!chunkPlayed) {
          return false;
        }
      }
      return true;
    },
    [logStage, playAudioViaHtmlElement]
  );

  // Reliable browser-local TTS fallback so SENTEX never goes silent when cloud TTS is unavailable
  const speakViaBrowserFallback = useCallback(
    async (
      textToSpeak: string,
      effectiveGender: 'male' | 'female',
      language: 'en' | 'ur' | 'roman-ur',
      token: number
    ): Promise<boolean> => {
      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        speechSessionTokenRef.current !== token
      ) {
        return false;
      }

      const synth = window.speechSynthesis;
      let voices = synth.getVoices();
      if (voices.length === 0) {
        voices = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
          const timer = setTimeout(() => resolve(synth.getVoices()), 250);
          const onChange = () => {
            clearTimeout(timer);
            synth.removeEventListener?.('voiceschanged', onChange);
            resolve(synth.getVoices());
          };
          synth.addEventListener?.('voiceschanged', onChange);
        });
      }

      if (speechSessionTokenRef.current !== token) return true;

      const wantsUrdu = /[\u0600-\u06FF]/.test(textToSpeak) || language === 'ur';
      const chosenSystemVoice = selectLocalSpeechVoice(voices, effectiveGender, wantsUrdu);
      const chunks = splitSpeechChunks(textToSpeak, 190);
      if (chunks.length === 0) return true;

      setTtsDiagnostics({
        provider: 'Device Speech',
        model: 'local-fallback',
        voice: `${effectiveGender} (${chosenSystemVoice?.name || 'System Default'})`,
        playbackStatus: 'playing_neural',
        fallbackUsed: true,
        lastQuotaError: null,
      });

      const rate = Math.min(1.25, Math.max(0.85, optionsRef.current.voiceSpeed || 1));
      const pitch = effectiveGender === 'female' ? 1.12 : 0.86;

      try {
        synth.cancel();
      } catch {
        // ignore
      }

      for (const chunk of chunks) {
        if (speechSessionTokenRef.current !== token) return true;
        await new Promise<void>((resolve) => {
          let settled = false;
          let pulseTimer: ReturnType<typeof setInterval> | null = null;
          let safetyTimer: ReturnType<typeof setTimeout> | null = null;

          const finish = () => {
            if (settled) return;
            settled = true;
            if (safetyTimer) clearTimeout(safetyTimer);
            if (pulseTimer) clearInterval(pulseTimer);
            setAudioLevel(0);
            resolve();
          };

          try {
            const utter = new SpeechSynthesisUtterance(chunk);
            if (chosenSystemVoice) {
              utter.voice = chosenSystemVoice;
              utter.lang = chosenSystemVoice.lang;
            } else {
              utter.lang = wantsUrdu ? 'ur-PK' : 'en-US';
            }
            utter.rate = rate;
            utter.pitch = pitch;
            utter.volume = 1;

            utter.onstart = () => {
              pulseTimer = setInterval(() => {
                if (speechSessionTokenRef.current !== token) return;
                setAudioLevel(0.28 + Math.random() * 0.25);
              }, 95);
            };
            utter.onend = finish;
            utter.onerror = finish;

            const estimatedMs = Math.max(3500, Math.min(20000, chunk.length * 95));
            safetyTimer = setTimeout(finish, estimatedMs);
            synth.speak(utter);
          } catch {
            finish();
          }
        });
      }

      setTtsDiagnostics((prev) => ({ ...prev, playbackStatus: 'completed' }));
      return true;
    },
    []
  );

  // Fetch neural TTS audio bytes without immediately playing so chunks can be pipelined
  const synthesizeNeuralSpeechAudio = useCallback(
    async (
      textToSpeak: string,
      effectiveGender: 'male' | 'female',
      voiceToUse: string
    ): Promise<{
      ok: boolean;
      audioChunks?: string[];
      providerName?: string;
      modelUsed?: string;
      voiceName?: string;
      fallbackUsed?: boolean;
      error?: string;
      status?: number;
    }> => {
      if (Date.now() < cloudTtsCooldownUntilRef.current) {
        return { ok: false, error: 'Using device voice fallback.' };
      }

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        const res = await fetch('/api/ai/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: textToSpeak.slice(0, 1200),
            language: optionsRef.current.language,
            voiceGender: effectiveGender,
            voiceName: voiceToUse,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);

        const data = (await res.json().catch(() => ({}))) as {
          audioDataUrl?: string;
          audioChunks?: string[];
          audioBytes?: number;
          providerName?: string;
          modelUsed?: string;
          voiceName?: string;
          fallbackUsed?: boolean;
          reason?: string;
          error?: string;
        };

        const list =
          data.audioChunks && data.audioChunks.length > 0
            ? data.audioChunks
            : data.audioDataUrl
              ? [data.audioDataUrl]
              : [];

        if (!res.ok || list.length === 0 || (typeof data.audioBytes === 'number' && data.audioBytes < 64)) {
          if (res.status === 429 || res.status === 503 || res.status === 403) {
            cloudTtsCooldownUntilRef.current = Date.now() + 45_000;
          }
          setNeuralTtsStatus('unavailable');
          return {
            ok: false,
            status: res.status,
            error: safeErrorText(data.error || data.reason, 'Neural voice is busy right now.'),
          };
        }

        cloudTtsCooldownUntilRef.current = 0;
        setNeuralTtsStatus('ready');
        return {
          ok: true,
          audioChunks: list,
          providerName: data.providerName || 'SENTEX Neural Voice',
          modelUsed: data.modelUsed || 'gemini-3.8-flash-tts',
          voiceName: data.voiceName || voiceToUse,
          fallbackUsed: Boolean(data.fallbackUsed),
        };
      } catch {
        return { ok: false, error: 'Neural voice temporarily unavailable.' };
      }
    },
    []
  );

  // Speak single utterance via Neural TTS with automatic seamless local device speech fallback
  const speakViaGeminiTts = useCallback(
    async (
      textToSpeak: string,
      effectiveGender: 'male' | 'female',
      voiceToUse: string,
      token: number
    ): Promise<{
      ok: boolean;
      error?: string;
      provider?: string;
      model?: string;
      voice?: string;
      fallbackUsed?: boolean;
    }> => {
      setTtsDiagnostics({
        provider: 'SENTEX Neural Voice',
        model: 'neural-voice',
        voice: `${effectiveGender} (${voiceToUse})`,
        playbackStatus: 'synthesizing',
        fallbackUsed: false,
        lastQuotaError: null,
      });

      const synth = await synthesizeNeuralSpeechAudio(textToSpeak, effectiveGender, voiceToUse);
      if (synth.ok && synth.audioChunks?.length && speechSessionTokenRef.current === token) {
        const providerLabel = synth.providerName || 'SENTEX Neural Voice';
        const voiceLabel = synth.voiceName || voiceToUse;
        setTtsDiagnostics({
          provider: providerLabel,
          model: synth.modelUsed || 'neural-voice',
          voice: `${effectiveGender} (${voiceLabel})`,
          playbackStatus: 'playing_neural',
          fallbackUsed: Boolean(synth.fallbackUsed),
          lastQuotaError: null,
        });

        const played = await playAudioDataUrls(
          synth.audioChunks,
          token,
          Math.min(1.25, Math.max(0.85, optionsRef.current.voiceSpeed || 1))
        );
        if (played) {
          setTtsDiagnostics((prev) => ({ ...prev, playbackStatus: 'completed' }));
          return {
            ok: true,
            provider: providerLabel,
            model: synth.modelUsed,
            voice: voiceLabel,
            fallbackUsed: synth.fallbackUsed,
          };
        }
      }

      if (speechSessionTokenRef.current !== token) {
        return { ok: true };
      }

      // Reliable local TTS fallback — never stops the assistant
      logStage('TTS', 'Switching seamlessly to local device voice fallback');
      const localPlayed = await speakViaBrowserFallback(
        textToSpeak,
        effectiveGender,
        optionsRef.current.language,
        token
      );
      if (localPlayed) {
        return {
          ok: true,
          provider: 'Device Speech',
          model: 'local-fallback',
          voice: `${effectiveGender} system voice`,
          fallbackUsed: true,
        };
      }

      return {
        ok: false,
        error: synth.error || 'Unable to play audio in this browser session.',
      };
    },
    [logStage, playAudioDataUrls, speakViaBrowserFallback, synthesizeNeuralSpeechAudio]
  );

  // Pipelined sentence-by-sentence streaming speech queue for ultra-fast voice replies
  const createStreamingSpeechSession = useCallback(
    (genderOverride?: 'male' | 'female', targetVoiceName?: string) => {
      const token = ++speechSessionTokenRef.current;
      const effectiveGender: 'male' | 'female' =
        genderOverride || optionsRef.current.voiceGender || 'male';
      const voiceToUse = normalizeGeminiVoiceName(
        effectiveGender,
        targetVoiceName || optionsRef.current.voiceName
      );
      const speedRate = Math.min(1.25, Math.max(0.85, optionsRef.current.voiceSpeed || 1));

      let chain: Promise<void> = Promise.resolve();
      let enqueuedCount = 0;
      let startedSpeaking = false;

      const ensureSpeakingState = () => {
        if (startedSpeaking || speechSessionTokenRef.current !== token) return;
        startedSpeaking = true;
        isSpeakingRef.current = true;
        speakingStartedAtRef.current = Date.now();
        bargeInFramesRef.current = 0;
        setAiSpeaking(true);
        if (activeSessionRef.current) {
          setVoiceState('speaking');
        }
        resetCaptureBuffers();
        clearPreRoll();
      };

      const enqueueChunk = (rawChunk: string) => {
        const clean = cleanTextForSpeech(rawChunk);
        if (!clean || speechSessionTokenRef.current !== token) return;
        enqueuedCount += 1;
        ensureSpeakingState();

        // Start fetching neural TTS immediately in background while earlier sentences play
        const prefetchPromise = synthesizeNeuralSpeechAudio(clean, effectiveGender, voiceToUse);

        chain = chain.then(async () => {
          if (speechSessionTokenRef.current !== token) return;
          const synth = await prefetchPromise;
          if (speechSessionTokenRef.current !== token) return;

          if (synth.ok && synth.audioChunks?.length) {
            setTtsDiagnostics({
              provider: synth.providerName || 'SENTEX Neural Voice',
              model: synth.modelUsed || 'neural-voice',
              voice: `${effectiveGender} (${synth.voiceName || voiceToUse})`,
              playbackStatus: 'playing_neural',
              fallbackUsed: Boolean(synth.fallbackUsed),
              lastQuotaError: null,
            });
            const played = await playAudioDataUrls(synth.audioChunks, token, speedRate);
            if (played) return;
          }

          if (speechSessionTokenRef.current !== token) return;
          await speakViaBrowserFallback(clean, effectiveGender, optionsRef.current.language, token);
        });
      };

      const finish = async (): Promise<boolean> => {
        try {
          await chain;
        } finally {
          if (startedSpeaking && speechSessionTokenRef.current === token) {
            isSpeakingRef.current = false;
            postSpeechGuardUntilRef.current = Date.now() + 450;
            clearPreRoll();
            resetCaptureBuffers();
            setAiSpeaking(false);
            setAudioLevel(0);
            if (optionsRef.current.wakeWordEnabled) {
              awakeUntilRef.current = Date.now() + AWAKE_WINDOW_MS;
            }
            if (activeSessionRef.current && !userStoppedRef.current && !mutedRef.current) {
              resumeListening();
            }
          }
        }
        return enqueuedCount > 0;
      };

      return {
        token,
        hasQueued: () => enqueuedCount > 0,
        enqueueChunk,
        finish,
      };
    },
    [
      clearPreRoll,
      playAudioDataUrls,
      resetCaptureBuffers,
      resumeListening,
      speakViaBrowserFallback,
      synthesizeNeuralSpeechAudio,
    ]
  );

  const speakText = useCallback(
    async (
      displayText: string,
      targetVoiceName?: string,
      genderOverride?: 'male' | 'female',
      spokenUrduOverride?: string
    ) => {
      const clean = cleanTextForSpeech(displayText);
      const cleanUrdu = spokenUrduOverride ? cleanTextForSpeech(spokenUrduOverride) : undefined;
      const textToSpeak = (cleanUrdu || clean).trim();
      if (!textToSpeak) return;

      const token = ++speechSessionTokenRef.current;
      const effectiveGender: 'male' | 'female' =
        genderOverride || optionsRef.current.voiceGender || 'male';
      const voiceToUse = normalizeGeminiVoiceName(
        effectiveGender,
        targetVoiceName || optionsRef.current.voiceName
      );

      isSpeakingRef.current = true;
      speakingStartedAtRef.current = Date.now();
      bargeInFramesRef.current = 0;
      setAiSpeaking(true);
      if (activeSessionRef.current) {
        setVoiceState('speaking');
      }
      resetCaptureBuffers();
      clearPreRoll();

      try {
        if (speechSessionTokenRef.current === token) {
          const outcome = await speakViaGeminiTts(
            textToSpeak,
            effectiveGender,
            voiceToUse,
            token
          );
          if (!outcome.ok && outcome.error) {
            // TTS issues stay non-fatal and must never block mic listening or chat
            logStage('TTS', `Fallback speech notice: ${outcome.error}`, 'warn');
          }
        }
      } catch (ttsErr) {
        logStage('TTS', `Non-fatal speech error: ${safeErrorText(ttsErr)}`, 'warn');
      } finally {
        if (speechSessionTokenRef.current === token) {
          isSpeakingRef.current = false;
          postSpeechGuardUntilRef.current = Date.now() + 450;
          clearPreRoll();
          resetCaptureBuffers();
          setAiSpeaking(false);
          setAudioLevel(0);
          if (optionsRef.current.wakeWordEnabled) {
            awakeUntilRef.current = Date.now() + AWAKE_WINDOW_MS;
          }
          if (activeSessionRef.current && !userStoppedRef.current && !mutedRef.current) {
            resumeListening();
          }
        }
      }
    },
    [clearPreRoll, resetCaptureBuffers, resumeListening, speakViaGeminiTts]
  );

  // Dedicated Voice Sample Preview for Male or Female (with automatic local fallback)
  const previewVoice = useCallback(
    async (gender: 'male' | 'female', explicitVoiceName?: string): Promise<VoicePreviewResult> => {
      unlockSpeech();
      const targetVoice = normalizeGeminiVoiceName(gender, explicitVoiceName);
      const lang = optionsRef.current.language;
      const sampleText =
        lang === 'en'
          ? gender === 'female'
            ? `Hello! I am SENTEX, your natural female voice assistant.`
            : `Hello! I am SENTEX, your natural male voice assistant.`
          : gender === 'female'
            ? `السلام علیکم! میں سینٹیکس کی فیمیل وائس اسسٹنٹ ہوں۔`
            : `السلام علیکم! میں سینٹیکس کا میل وائس اسسٹنٹ ہوں۔`;

      const token = ++speechSessionTokenRef.current;
      isSpeakingRef.current = true;
      setAiSpeaking(true);
      logStage('TTS', `Previewing ${gender} voice (${targetVoice})`);
      try {
        const res = await speakViaGeminiTts(sampleText, gender, targetVoice, token);
        if (!res.ok && res.error) {
          setErrorMsg(res.error);
        } else {
          setErrorMsg(null);
        }
        return res;
      } finally {
        if (speechSessionTokenRef.current === token) {
          isSpeakingRef.current = false;
          setAiSpeaking(false);
          setAudioLevel(0);
          if (activeSessionRef.current && !userStoppedRef.current && !mutedRef.current) {
            resumeListening();
          }
        }
      }
    },
    [logStage, resumeListening, speakViaGeminiTts, unlockSpeech]
  );

  const applyVoiceControlCommand = useCallback(
    async (rawText: string): Promise<boolean> => {
      const lower = rawText.toLowerCase().trim();
      const isEnglish = optionsRef.current.language === 'en';
      if (
        lower.includes('set male agent') ||
        lower.includes('male agent') ||
        lower.includes('male voice') ||
        lower.includes('ladke ki awaz') ||
        lower.includes('mard ki awaz') ||
        rawText.includes('میل ایجنٹ') ||
        rawText.includes('مرد کی آواز')
      ) {
        optionsRef.current.onUpdatePrefs({ voiceGender: 'male', voiceName: 'Charon' });
        optionsRef.current.onLogEvent('Voice Agent Switched', 'Male Agent (Charon) activated');
        const reply = isEnglish
          ? 'Male voice agent (Charon) activated. How can I help?'
          : 'Male voice agent activate ho gaya hai. Hukum dijiye.';
        const speakUr = 'میل وائس ایجنٹ آن ہو گیا ہے۔ حکم دیجیے۔';
        appendTranscript('sentex', reply);
        optionsRef.current.onConversationTurn?.(rawText, reply, 'voice-control');
        await speakText(reply, 'Charon', 'male', speakUr);
        return true;
      }
      if (
        lower.includes('set female agent') ||
        lower.includes('female agent') ||
        lower.includes('female voice') ||
        lower.includes('ladki ki awaz') ||
        lower.includes('aurat ki awaz') ||
        rawText.includes('فیمیل ایجنٹ') ||
        rawText.includes('لڑکی کی آواز')
      ) {
        optionsRef.current.onUpdatePrefs({ voiceGender: 'female', voiceName: 'Kore' });
        optionsRef.current.onLogEvent('Voice Agent Switched', 'Female Agent (Kore) activated');
        const reply = isEnglish
          ? 'Female voice agent (Kore) activated. How can I help?'
          : 'Female voice agent activate ho gaya hai. Hukum dijiye.';
        const speakUr = 'فیمیل وائس ایجنٹ آن ہو گیا ہے۔ حکم دیجیے۔';
        appendTranscript('sentex', reply);
        optionsRef.current.onConversationTurn?.(rawText, reply, 'voice-control');
        await speakText(reply, 'Kore', 'female', speakUr);
        return true;
      }
      if (lower.includes('roman urdu')) {
        optionsRef.current.onUpdatePrefs({ language: 'roman-ur' });
        const reply = 'Roman Urdu mode active ho gaya hai. Bataiye kya kaam hai?';
        const speakUr = 'رومن اردو موڈ آن ہو گیا ہے۔ بتائیے کیا کام کرنا ہے؟';
        appendTranscript('sentex', reply);
        optionsRef.current.onConversationTurn?.(rawText, reply, 'voice-control');
        await speakText(reply, undefined, undefined, speakUr);
        return true;
      }
      if (
        lower.includes('urdu bolo') ||
        lower.includes('speak urdu') ||
        lower.includes('switch to urdu') ||
        rawText.includes('اردو بولو')
      ) {
        optionsRef.current.onUpdatePrefs({ language: 'ur' });
        const reply = 'اردو وائس موڈ آن ہو گیا ہے۔ بتائیے کیا کام کرنا ہے؟';
        appendTranscript('sentex', reply);
        optionsRef.current.onConversationTurn?.(rawText, reply, 'voice-control');
        await speakText(reply, undefined, undefined, reply);
        return true;
      }
      if (
        lower.includes('chup') ||
        lower.includes('stop talking') ||
        lower.includes('bas karo') ||
        lower.includes('khamosh') ||
        lower.includes('be quiet') ||
        lower.includes('shut up') ||
        rawText.includes('چپ') ||
        rawText.includes('خاموش')
      ) {
        stopPlaybackQueue();
        const reply = 'Theek hai, main chup hoon.';
        const speakUr = 'ٹھیک ہے، میں خاموش ہوں۔';
        appendTranscript('sentex', reply);
        optionsRef.current.onConversationTurn?.(rawText, reply, 'voice-control');
        await speakText(reply, undefined, undefined, speakUr);
        return true;
      }
      if (lower.includes('switch to english') || lower.includes('speak english')) {
        optionsRef.current.onUpdatePrefs({ language: 'en' });
        const reply = 'English voice mode activated.';
        appendTranscript('sentex', reply);
        optionsRef.current.onConversationTurn?.(rawText, reply, 'voice-control');
        await speakText(reply);
        return true;
      }
      return false;
    },
    [appendTranscript, speakText, stopPlaybackQueue]
  );

  const handleTurnConversation = useCallback(
    async (
      spokenText: string,
      sourceTag: 'sr' | 'transcribe' | 'manual' = 'sr'
    ) => {
      const raw = spokenText.trim();
      if (!raw || userStoppedRef.current) return;
      if (sourceTag === 'manual' && isSpeakingRef.current) {
        stopPlaybackQueue();
      }
      if (isProcessingTurnRef.current) return;

      const normalized = raw.toLowerCase();
      if (
        sourceTag !== 'manual' &&
        Date.now() - lastTurnSubmittedAtRef.current < 2600 &&
        lastSubmittedTextRef.current === normalized
      ) {
        logStage('CHAT', `Duplicate voice submission prevented: "${raw.slice(0, 60)}"`);
        return;
      }

      let commandText = raw;

      if (sourceTag !== 'manual' && optionsRef.current.wakeWordEnabled) {
        const parsed = extractWakeCommand(raw);
        const isAwake = Date.now() <= awakeUntilRef.current;

        if (parsed.matched) {
          awakeUntilRef.current = Date.now() + AWAKE_WINDOW_MS;
          setWakeState('awake');
          playReadyChime();

          if (!parsed.command) {
            logStage('WAKE', 'Wake phrase heard — awaiting command');
            optionsRef.current.onInterimTranscript?.('');
            isProcessingTurnRef.current = true;
            resetCaptureBuffers();
            clearPreRoll();
            try {
              const ack =
                optionsRef.current.language === 'en'
                  ? 'Yes, I am listening.'
                  : 'Ji, main sun raha hoon, hukum dijiye.';
              const ackUr = 'جی، میں سن رہا ہوں، حکم دیجیے۔';
              appendTranscript('sentex', ack);
              await speakText(ack, undefined, undefined, ackUr);
            } finally {
              isProcessingTurnRef.current = false;
              resumeListening();
            }
            return;
          }
          commandText = parsed.command;
          logStage('WAKE', `Wake phrase + command extracted: "${commandText.slice(0, 80)}"`);
        } else if (!isAwake) {
          logStage('WAKE', `Ambient speech skipped without wake phrase: "${raw.slice(0, 60)}"`);
          optionsRef.current.onInterimTranscript?.('');
          return;
        }
      } else if (sourceTag !== 'manual' && !optionsRef.current.wakeWordEnabled) {
        const parsed = extractWakeCommand(raw);
        if (parsed.matched && parsed.command) {
          commandText = parsed.command;
        }
      }

      lastTurnSubmittedAtRef.current = Date.now();
      lastSubmittedTextRef.current = normalized;

      isProcessingTurnRef.current = true;
      setVoiceState('processing');
      resetCaptureBuffers();
      clearPreRoll();
      logStage('BRAIN', `Processing voice request (${sourceTag})`);

      try {
        appendTranscript('user', commandText);

        if (await applyVoiceControlCommand(commandText)) {
          return;
        }

        // Single Unified Brain Core command path with low-latency sentence-chunked streaming speech
        if (optionsRef.current.onProcessCommand) {
          setAiThinking(true);
          const streamSpeech = createStreamingSpeechSession();
          const unified = await optionsRef.current.onProcessCommand(commandText, {
            onSentenceChunk: (sentence) => {
              setAiThinking(false);
              streamSpeech.enqueueChunk(sentence);
            },
          });
          setAiThinking(false);
          if (unified) {
            const reply = unified.replyText || 'Ji, bataiye.';
            appendTranscript('sentex', reply);
            voiceHistoryRef.current = [
              ...voiceHistoryRef.current.slice(-8),
              { role: 'user', content: commandText },
              { role: 'assistant', content: reply },
            ];
            // Release turn processing lock before TTS finishes so user can interrupt or speak next turn freely
            isProcessingTurnRef.current = false;
            if (streamSpeech.hasQueued() || unified.streamedSpeechUsed) {
              await streamSpeech.finish();
            } else {
              await speakText(reply, undefined, undefined, unified.speakUrduText);
            }
            return;
          }
        }

        const directResult = await optionsRef.current.onExecuteDirectCommand?.(commandText);
        if (directResult?.handled) {
          if (directResult.pendingExternalUrl) {
            optionsRef.current.onPendingExternalUrl?.(directResult.pendingExternalUrl);
          }
          if (directResult.pendingConfirmation) {
            optionsRef.current.onPendingConfirmation?.(directResult.pendingConfirmation);
          }
          if (directResult.screenshotBase64) {
            optionsRef.current.onLaptopScreenshot?.(directResult.screenshotBase64);
          }
          const reply = directResult.replyText || 'Kaam mukammal ho gaya hai.';
          appendTranscript('sentex', reply);
          voiceHistoryRef.current = [
            ...voiceHistoryRef.current.slice(-8),
            { role: 'user', content: commandText },
            { role: 'assistant', content: reply },
          ];
          optionsRef.current.onConversationTurn?.(
            commandText,
            reply,
            'instant-action',
            directResult.links,
            directResult.visualPayload
          );
          await speakText(reply, undefined, undefined, directResult.speakUrduText);
          return;
        }

        setAiThinking(true);
        const recentHistory = voiceHistoryRef.current.slice(-10);
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: [...recentHistory, { role: 'user', content: commandText }],
            model: optionsRef.current.selectedGeminiModel || 'gemini-4-hydrogen',
            mode: 'fast',
            voiceMode: true,
            language: optionsRef.current.language,
            memories: optionsRef.current.memories || [],
            notes: optionsRef.current.notes || [],
            customAssistant: optionsRef.current.customAssistant || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          text?: string;
          modelUsed?: string;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(safeErrorText(data.error, 'Unable to get a response right now.'));
        }
        const rawReply = safeErrorText(data.text || data.error, 'Ji, hukum dijiye.');
        const {
          cleanText,
          speakUrduText,
          links,
          pendingExternalUrl,
          pendingConfirmation,
          screenshotBase64,
          visualPayload,
        } = await executeAsyncActionTags(
          rawReply,
          'voice',
          optionsRef.current.permissions,
          optionsRef.current.onGenerateImage
        );
        if (pendingExternalUrl) optionsRef.current.onPendingExternalUrl?.(pendingExternalUrl);
        if (pendingConfirmation) optionsRef.current.onPendingConfirmation?.(pendingConfirmation);
        if (screenshotBase64) optionsRef.current.onLaptopScreenshot?.(screenshotBase64);

        const reply = cleanText || 'Ji, bataiye.';
        appendTranscript('sentex', reply);
        voiceHistoryRef.current = [
          ...voiceHistoryRef.current.slice(-8),
          { role: 'user', content: commandText },
          { role: 'assistant', content: reply },
        ];
        optionsRef.current.onConversationTurn?.(
          commandText,
          reply,
          data.modelUsed,
          links,
          visualPayload
        );
        setAiThinking(false);
        isProcessingTurnRef.current = false;
        await speakText(reply, undefined, undefined, speakUrduText);
      } catch (err) {
        setAiThinking(false);
        const msg = safeErrorText(err, 'Unable to reach SENTEX assistant right now.');
        logStage('BRAIN', `Assistant error: ${msg}`, 'error');
        setErrorMsg(msg);
      } finally {
        isProcessingTurnRef.current = false;
        if (!isSpeakingRef.current && activeSessionRef.current && !userStoppedRef.current) {
          resumeListening();
        }
      }
    },
    [
      appendTranscript,
      applyVoiceControlCommand,
      clearPreRoll,
      createStreamingSpeechSession,
      logStage,
      playReadyChime,
      resetCaptureBuffers,
      resumeListening,
      speakText,
    ]
  );
  handleTurnConversationRef.current = handleTurnConversation;

  const transcribeCapturedPcm = useCallback(
    async (chunksToTranscribe: Float32Array[]) => {
      if (
        inFlightTranscribeRef.current ||
        userStoppedRef.current ||
        !activeSessionRef.current ||
        isProcessingTurnRef.current ||
        isSpeakingRef.current
      ) {
        return;
      }

      if (Date.now() - lastSrHandledAtRef.current < 1500) {
        return;
      }
      if (Date.now() < transcribeCooldownUntilRef.current) {
        return;
      }

      let sampleCount = 0;
      let sumSq = 0;
      let peak = 0;
      for (const c of chunksToTranscribe) {
        sampleCount += c.length;
        for (let i = 0; i < c.length; i++) {
          const s = c[i];
          const abs = Math.abs(s);
          if (abs > peak) peak = abs;
          sumSq += s * s;
        }
      }
      const capturedRms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
      if (sampleCount < TARGET_CAPTURE_SAMPLE_RATE * 0.3 || (capturedRms < 0.0014 && peak < 0.007)) {
        return;
      }

      inFlightTranscribeRef.current = true;
      logStage(
        'TRANSCRIBE',
        `Gemini STT transcribing ${(sampleCount / TARGET_CAPTURE_SAMPLE_RATE).toFixed(2)}s audio (rms=${capturedRms.toFixed(4)})`
      );

      try {
        const audioBase64 = encodePcmChunksToWavBase64(chunksToTranscribe, TARGET_CAPTURE_SAMPLE_RATE);
        if (!audioBase64) return;

        const tRes = await fetch('/api/ai/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: 'audio/wav',
            language: optionsRef.current.language,
          }),
        });

        const tData = (await tRes.json().catch(() => ({}))) as {
          transcript?: string;
          modelUsed?: string;
          providerUsed?: string;
          error?: string;
          code?: string;
        };

        if (Date.now() - lastSrHandledAtRef.current < 1600) {
          return;
        }

        if (!tRes.ok) {
          transcribeCooldownUntilRef.current =
            tRes.status === 429 || tData.code === 'RESOURCE_EXHAUSTED'
              ? Date.now() + 12000
              : Date.now() + 10000;
          logStage('TRANSCRIBE', `Skipped (${tRes.status}): ${safeErrorText(tData.error)}`, 'warn');
          return;
        }

        const text = (tData.transcript || '').trim();
        if (
          text &&
          !/^(\d{1,2}:\d{2}(:\d{2})?|\[[^\]]+\]|<[^>]+>|\([^)]+\)|\.+|""|''|silence|noise|inaudible|no speech)$/i.test(
            text
          )
        ) {
          logStage(
            'TRANSCRIBE',
            `Gemini STT transcript (${tData.modelUsed || 'gemini-3.5-transcribe'}): "${text.slice(0, 90)}"`
          );
          optionsRef.current.onFinalTranscript?.(text);
          await handleTurnConversationRef.current(text, 'transcribe');
        }
      } catch (err) {
        logStage('TRANSCRIBE', `Network error: ${safeErrorText(err)}`, 'warn');
      } finally {
        inFlightTranscribeRef.current = false;
      }
    },
    [logStage]
  );

  const flushUtteranceForTranscription = useCallback(() => {
    const captured = utterancePcmChunksRef.current.slice();
    resetCaptureBuffers();
    if (!captured.length) return;

    const srBusy = !srDisabledRef.current && Date.now() - lastSrInterimAtRef.current < 1600;
    // Give live Browser SpeechRecognition priority before calling REST /api/ai/transcribe
    const waitMs = srBusy ? 1400 : 220;
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      void transcribeCapturedPcm(captured);
    }, waitMs);
  }, [resetCaptureBuffers, transcribeCapturedPcm]);

  const startPcmVadPipeline = useCallback(
    (stream: MediaStream, ctx: AudioContext) => {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      captureSourceRef.current = source;
      analyserNodeRef.current = analyser;
      processorNodeRef.current = processor;
      silentGainRef.current = silentGain;

      audioFramesCountRef.current = 0;
      setAudioStreamVerified(false);
      clearPreRoll();
      resetCaptureBuffers();

      processor.onaudioprocess = (ev) => {
        if (userStoppedRef.current) return;

        const track = streamRef.current?.getAudioTracks()[0];
        const trackActuallyLive = Boolean(
          track && track.readyState === 'live' && track.enabled && !track.muted
        );
        if (trackActuallyLive !== micLiveRef.current) {
          micLiveRef.current = trackActuallyLive;
          setMicLive(trackActuallyLive);
        }

        if (mutedRef.current || !trackActuallyLive) {
          setAudioLevel(0);
          setMicRms(0);
          return;
        }

        const rawChannel = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < rawChannel.length; i++) {
          sumSq += rawChannel[i] * rawChannel[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, rawChannel.length));
        setMicRms(rms);

        audioFramesCountRef.current += 1;
        if (audioFramesCountRef.current === 1) {
          setAudioStreamVerified(true);
          logStage(
            'MIC',
            `Audio stream verified: ${ctx.sampleRate}Hz, frame=${rawChannel.length}, rms=${rms.toFixed(5)}`
          );
        }

        if (!activeSessionRef.current) return;

        // Echo-safe voice barge-in interruption: deliberate human speech cancels active TTS and resumes capture immediately
        if (isSpeakingRef.current) {
          const speakElapsed = Date.now() - speakingStartedAtRef.current;
          if (!isProcessingTurnRef.current && speakElapsed > 380 && rms > 0.048) {
            bargeInFramesRef.current += 1;
            if (bargeInFramesRef.current >= 3) {
              bargeInFramesRef.current = 0;
              postSpeechGuardUntilRef.current = 0;
              stopPlaybackQueue();
              setVoiceState('listening');
              scheduleRecognizerStart(40);
              logStage('AUDIO', 'Voice playback interrupted by user speech');
            } else {
              return;
            }
          } else {
            bargeInFramesRef.current = 0;
            return;
          }
        }

        if (
          isProcessingTurnRef.current ||
          inFlightTranscribeRef.current ||
          Date.now() < postSpeechGuardUntilRef.current
        ) {
          return;
        }

        setAudioLevel(Math.min(1, rms * 12));

        const now = Date.now();
        if (rms > 0.008 && now - lastLevelLogAtRef.current > 4500) {
          lastLevelLogAtRef.current = now;
          const db = Math.round(20 * Math.log10(Math.max(1e-6, rms)));
          logStage('MIC', `Active input level: rms=${rms.toFixed(4)} (${db} dBFS)`);
        }

        const downsampled = downsampleTo16k(rawChannel, ctx.sampleRate);

        if (!speechDetectedRef.current) {
          noiseFloorRef.current = Math.min(
            0.008,
            Math.max(0.0008, noiseFloorRef.current * 0.92 + rms * 0.08)
          );
        }
        const speechThreshold = Math.min(0.015, Math.max(0.0022, noiseFloorRef.current * 2.2));

        if (!speechDetectedRef.current) {
          preRollChunksRef.current.push(downsampled);
          preRollSampleCountRef.current += downsampled.length;
          while (
            preRollSampleCountRef.current > PRE_ROLL_MAX_SAMPLES &&
            preRollChunksRef.current.length > 1
          ) {
            const dropped = preRollChunksRef.current.shift();
            if (dropped) preRollSampleCountRef.current -= dropped.length;
          }

          if (rms > speechThreshold) {
            speechDetectedRef.current = true;
            speechStartAtRef.current = now;
            lastVoiceAtRef.current = now;
            utterancePcmChunksRef.current = [...preRollChunksRef.current, downsampled];
            utteranceSampleCountRef.current = preRollSampleCountRef.current + downsampled.length;
            clearPreRoll();
            logStage('VAD', `Speech onset detected (rms=${rms.toFixed(4)})`);
          }
        } else {
          utterancePcmChunksRef.current.push(downsampled);
          utteranceSampleCountRef.current += downsampled.length;

          if (rms > speechThreshold) {
            lastVoiceAtRef.current = now;
          }

          const silentMs = now - lastVoiceAtRef.current;
          const durationMs = now - speechStartAtRef.current;

          if (
            (silentMs > 850 && durationMs > 280) ||
            utteranceSampleCountRef.current >= MAX_UTTERANCE_SAMPLES
          ) {
            logStage('VAD', `Speech ended (${durationMs}ms)`);
            flushUtteranceForTranscription();
          }
        }
      };

      source.connect(analyser);
      analyser.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
    },
    [clearPreRoll, flushUtteranceForTranscription, logStage, resetCaptureBuffers]
  );

  const cleanupMediaPipeline = useCallback(() => {
    stopPlaybackQueue();
    stopRecognizerNow();
    resetCaptureBuffers();
    clearPreRoll();

    try {
      processorNodeRef.current?.disconnect();
      analyserNodeRef.current?.disconnect();
      captureSourceRef.current?.disconnect();
      silentGainRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorNodeRef.current = null;
    analyserNodeRef.current = null;
    captureSourceRef.current = null;
    silentGainRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.onmute = null;
        t.onunmute = null;
        t.stop();
      });
      streamRef.current = null;
    }

    if (captureCtxRef.current) {
      captureCtxRef.current.close().catch(() => {});
      captureCtxRef.current = null;
    }
  }, [clearPreRoll, resetCaptureBuffers, stopPlaybackQueue, stopRecognizerNow]);

  const stopSession = useCallback(
    (preserveErrorState = false) => {
      sessionGenerationRef.current += 1;
      isStartingRef.current = false;
      userStoppedRef.current = true;
      activeSessionRef.current = false;
      mutedRef.current = false;
      micLiveRef.current = false;
      audioFramesCountRef.current = 0;
      isProcessingTurnRef.current = false;
      awakeUntilRef.current = 0;

      cleanupMediaPipeline();

      setConnected(false);
      setMutedState(false);
      setMicLive(false);
      setAudioStreamVerified(false);
      setMicRms(0);
      setSrStatus('idle');
      setActiveMicLabel('');
      setWakeState('idle');
      setAiThinking(false);
      setAudioLevel(0);
      setInterimTranscript('');
      optionsRef.current.onInterimTranscript?.('');
      if (!preserveErrorState) {
        setVoiceState('idle');
        setErrorMsg(null);
      }
      logStage('MIC', preserveErrorState ? 'Voice session stopped due to error' : 'Voice Assistant turned OFF');
    },
    [cleanupMediaPipeline, logStage]
  );

  useEffect(() => {
    return () => {
      stopSession(false);
    };
  }, [stopSession]);

  const setMuted = useCallback(
    (nextMuted: boolean) => {
      mutedRef.current = nextMuted;
      setMutedState(nextMuted);

      if (streamRef.current) {
        streamRef.current.getAudioTracks().forEach((track) => {
          track.enabled = !nextMuted;
        });
      }

      if (nextMuted) {
        stopRecognizerNow();
        resetCaptureBuffers();
        clearPreRoll();
        setInterimTranscript('');
        optionsRef.current.onInterimTranscript?.('');
        setAudioLevel(0);
        setMicRms(0);
        setSrStatus('idle');
        if (activeSessionRef.current) setVoiceState('connected');
        logStage('MIC', 'Microphone muted — capture paused');
      } else {
        logStage('MIC', 'Microphone unmuted — capture resumed');
        if (activeSessionRef.current) {
          resumeListening();
        }
      }
    },
    [clearPreRoll, logStage, resetCaptureBuffers, resumeListening, stopRecognizerNow]
  );

  const toggleMute = useCallback(() => {
    setMuted(!mutedRef.current);
  }, [setMuted]);

  const startSessionRef = useRef<() => Promise<void>>(async () => {});

  const startSession = useCallback(async () => {
    if (isStartingRef.current || activeSessionRef.current || connected || connecting) return;
    isStartingRef.current = true;
    unlockSpeech();
    cleanupMediaPipeline();

    const gen = ++sessionGenerationRef.current;
    userStoppedRef.current = false;
    srDisabledRef.current = false;
    srErrorCountRef.current = 0;
    srLangFallbackIdxRef.current = 0;
    transcribeCooldownUntilRef.current = 0;
    isProcessingTurnRef.current = false;
    mutedRef.current = false;
    awakeUntilRef.current = 0;
    audioFramesCountRef.current = 0;
    setAudioStreamVerified(false);
    setMicRms(0);
    setMutedState(false);
    voiceHistoryRef.current = [];
    setErrorMsg(null);
    setVoiceState('requesting_mic');
    logStage('MIC', 'Requesting microphone permission & audio stream...');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access is not supported in this browser.');
      }

      const preferredId = selectedDeviceIdRef.current;
      const baseConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio:
            preferredId && preferredId !== 'default'
              ? { ...baseConstraints, deviceId: { exact: preferredId } }
              : baseConstraints,
        });
      } catch (deviceErr) {
        if (preferredId && preferredId !== 'default') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: baseConstraints });
        } else {
          throw deviceErr;
        }
      }

      if (gen !== sessionGenerationRef.current || userStoppedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      setMicPermission('granted');
      logStage('MIC', 'Microphone permission granted');
      void refreshAudioDevices();

      const tracks = stream.getAudioTracks();
      const liveTrack = tracks.find((t) => t.readyState === 'live');
      if (!liveTrack) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('No live audio input track was returned by the microphone.');
      }

      liveTrack.onmute = () => {
        micLiveRef.current = false;
        setMicLive(false);
        logStage('MIC', 'Microphone muted by OS/browser', 'warn');
      };
      liveTrack.onunmute = () => {
        if (activeSessionRef.current && !mutedRef.current) {
          micLiveRef.current = true;
          setMicLive(true);
          logStage('MIC', 'Microphone track unmuted & capturing');
        }
      };
      liveTrack.onended = () => {
        if (!activeSessionRef.current || userStoppedRef.current) return;
        micLiveRef.current = false;
        setMicLive(false);
        const msg = 'Microphone disconnected. Check your audio input and turn Voice ON again.';
        logStage('MIC', msg, 'error');
        setVoiceState('error');
        setErrorMsg(msg);
        stopSession(true);
      };

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      if (ctx.state !== 'running') {
        stream.getTracks().forEach((t) => t.stop());
        await ctx.close().catch(() => {});
        throw new Error('Audio input engine could not start. Click Voice ON again.');
      }

      streamRef.current = stream;
      captureCtxRef.current = ctx;

      const label = liveTrack.label || 'Default Microphone';
      setActiveMicLabel(label);
      const trackIsLive = liveTrack.readyState === 'live' && liveTrack.enabled && !liveTrack.muted;
      micLiveRef.current = trackIsLive;
      setMicLive(trackIsLive);
      logStage('MIC', `Audio track open: ${label} (sampleRate=${ctx.sampleRate}Hz)`);

      startPcmVadPipeline(stream, ctx);
      setVoiceState('mic_ready');

      if (gen !== sessionGenerationRef.current || userStoppedRef.current) {
        return;
      }

      const mappedVoice = normalizeGeminiVoiceName(
        optionsRef.current.voiceGender,
        optionsRef.current.voiceName
      );

      activeSessionRef.current = true;
      isSpeakingRef.current = false;
      setConnected(true);
      setVoiceState('listening');
      setWakeState(optionsRef.current.wakeWordEnabled ? 'waiting_for_wake' : 'always_listen');

      playReadyChime();
      scheduleRecognizerStart(60);
      logStage('SESSION', `Gemini Voice ON (voice=${mappedVoice}, gender=${optionsRef.current.voiceGender})`);
      optionsRef.current.onLogEvent(
        'Voice Assistant ON',
        `Gemini Voice (${optionsRef.current.voiceGender} · ${mappedVoice}) · Mic: ${label}`
      );

      const greetDisplay = optionsRef.current.wakeWordEnabled
        ? optionsRef.current.language === 'en'
          ? 'SENTEX Voice ON — say "Hey SENTEX" followed by your command.'
          : 'SENTEX Voice ON — "Hey SENTEX" keh kar apna hukum bolein.'
        : optionsRef.current.language === 'en'
          ? 'SENTEX Voice ON — hands-free listening active.'
          : 'SENTEX Voice ON — main sun raha hoon, hukum bolein.';
      appendTranscript('sentex', greetDisplay);
    } catch (err) {
      const msg = mapMicErrorMessage(err);
      if (msg.toLowerCase().includes('denied')) {
        setMicPermission('denied');
      }
      logStage('SESSION', msg, 'error');
      setErrorMsg(msg);
      setVoiceState('error');
      stopSession(true);
    } finally {
      isStartingRef.current = false;
    }
  }, [
    appendTranscript,
    cleanupMediaPipeline,
    connected,
    connecting,
    logStage,
    playReadyChime,
    refreshAudioDevices,
    scheduleRecognizerStart,
    startPcmVadPipeline,
    stopSession,
    unlockSpeech,
  ]);
  startSessionRef.current = startSession;

  const toggleSession = useCallback(() => {
    if (connected || connecting) {
      stopSession(false);
    } else {
      void startSession();
    }
  }, [connected, connecting, startSession, stopSession]);

  const isListening =
    connected && micLive && audioStreamVerified && !muted && !aiSpeaking && !aiThinking;

  const sttPipeline =
    srStatus === 'unavailable' ? 'Cloud Voice Recognition' : 'Hybrid Speech Recognition';

  return {
    voiceState,
    connected,
    connecting,
    muted,
    micLive,
    audioStreamVerified,
    micRms,
    srStatus,
    sttPipeline,
    isListening,
    aiSpeaking,
    aiThinking,
    audioLevel,
    errorMsg,
    interimTranscript,
    neuralTtsStatus,
    ttsDiagnostics,
    transcripts,
    debugLogs,
    audioDevices,
    selectedDeviceId,
    setSelectedDeviceId,
    refreshAudioDevices,
    activeMicLabel,
    micPermission,
    wakeState,
    clearTranscripts: () => setTranscripts([]),
    startSession,
    stopSession: () => stopSession(false),
    toggleSession,
    setMuted,
    toggleMute,
    speakText,
    previewVoice,
    unlockSpeech,
    sendVoiceCommand: (text: string) => handleTurnConversation(text, 'manual'),
    logVoiceEvent: logStage,
  };
}
