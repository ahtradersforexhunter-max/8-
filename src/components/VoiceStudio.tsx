import { useState } from 'react';
import {
  Mic,
  MicOff,
  Trash2,
  Radio,
  Volume2,
  VolumeX,
  Send,
  AlertTriangle,
} from 'lucide-react';
import { BrainCoreSphere } from './BrainCoreSphere';
import {
  normalizeGeminiVoiceName,
  type AudioInputDeviceInfo,
  type MicPermissionState,
  type SpeechRecognitionStatus,
  type TtsDiagnosticsState,
  type VoiceDebugLogEntry,
  type VoiceLifecycleState,
  type VoicePreviewResult,
  type VoiceStage,
  type VoiceTranscriptEntry,
  type WakeState,
} from '../hooks/useSentexVoice';

export type { VoiceTranscriptEntry, VoiceDebugLogEntry };

export interface SharedVoiceController {
  voiceState?: VoiceLifecycleState;
  connected: boolean;
  connecting: boolean;
  muted?: boolean;
  micLive?: boolean;
  audioStreamVerified?: boolean;
  micRms?: number;
  srStatus?: SpeechRecognitionStatus;
  sttPipeline?: string;
  isListening?: boolean;
  aiSpeaking: boolean;
  aiThinking: boolean;
  audioLevel: number;
  errorMsg: string | null;
  interimTranscript?: string;
  neuralTtsStatus?: 'ready' | 'unavailable';
  ttsDiagnostics?: TtsDiagnosticsState;
  transcripts: VoiceTranscriptEntry[];
  debugLogs?: VoiceDebugLogEntry[];
  audioDevices?: AudioInputDeviceInfo[];
  selectedDeviceId?: string;
  setSelectedDeviceId?: (deviceId: string) => void;
  activeMicLabel?: string;
  micPermission?: MicPermissionState;
  wakeState?: WakeState;
  clearTranscripts: () => void;
  startSession: () => Promise<void> | void;
  stopSession: () => void;
  toggleSession: () => void;
  setMuted?: (muted: boolean) => void;
  toggleMute?: () => void;
  speakText?: (
    displayText: string,
    targetVoiceName?: string,
    genderOverride?: 'male' | 'female',
    spokenUrduOverride?: string
  ) => Promise<void>;
  previewVoice?: (
    gender: 'male' | 'female',
    explicitVoiceName?: string
  ) => Promise<VoicePreviewResult>;
  unlockSpeech?: () => void;
  sendVoiceCommand?: (text: string) => Promise<void>;
  logVoiceEvent?: (stage: VoiceStage, message: string, level?: 'info' | 'warn' | 'error') => void;
}

interface VoiceStudioProps {
  voiceGender: 'male' | 'female';
  voiceName?: string;
  language: 'en' | 'ur' | 'roman-ur';
  wakeWordEnabled: boolean;
  brainCoreModel?: string | null;
  brainCoreOk?: boolean;
  onUpdatePrefs: (patch: {
    voiceGender?: 'male' | 'female';
    voiceName?: string;
    voiceSpeed?: number;
    language?: 'en' | 'ur' | 'roman-ur';
    wakeWordEnabled?: boolean;
  }) => void;
  voice: SharedVoiceController;
}

const MALE_VOICE_OPTIONS = [
  { id: 'Charon', label: 'Charon (Male Warm)' },
  { id: 'Fenrir', label: 'Fenrir (Male Expressive)' },
  { id: 'Puck', label: 'Puck (Male Energetic)' },
];

const FEMALE_VOICE_OPTIONS = [
  { id: 'Kore', label: 'Kore (Female Natural)' },
  { id: 'Zephyr', label: 'Zephyr (Female Clear)' },
];

function formatLifecycleLabel(state: VoiceLifecycleState | undefined): string {
  switch (state) {
    case 'requesting_mic':
      return 'Requesting Microphone...';
    case 'mic_ready':
      return 'Microphone Ready · Starting Voice...';
    case 'connecting_voice':
      return 'Starting Voice Session...';
    case 'reconnecting':
      return 'Reconnecting Voice...';
    case 'connected':
      return 'Connected';
    case 'listening':
      return 'Listening';
    case 'processing':
      return 'Thinking...';
    case 'speaking':
      return 'Speaking Reply';
    case 'error':
      return 'Voice Notice';
    default:
      return 'Idle';
  }
}

export function VoiceStudio({
  voiceGender,
  voiceName,
  language,
  wakeWordEnabled,
  onUpdatePrefs,
  voice,
}: VoiceStudioProps) {
  const {
    voiceState = 'idle',
    connected,
    connecting,
    muted = false,
    isListening = false,
    aiSpeaking,
    aiThinking,
    audioLevel,
    errorMsg,
    interimTranscript = '',
    transcripts,
    audioDevices = [],
    selectedDeviceId = '',
    setSelectedDeviceId,
    activeMicLabel = '',
    micPermission = 'unknown',
    wakeState = 'idle',
    clearTranscripts,
    toggleSession,
    toggleMute,
    previewVoice,
    speakText,
    unlockSpeech,
    sendVoiceCommand,
  } = voice;

  const [manualCmd, setManualCmd] = useState('');
  const [previewBusy, setPreviewBusy] = useState<'male' | 'female' | null>(null);
  const [previewStatus, setPreviewStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const activeNormalizedVoice = normalizeGeminiVoiceName(voiceGender, voiceName);
  const voicePool = voiceGender === 'female' ? FEMALE_VOICE_OPTIONS : MALE_VOICE_OPTIONS;

  const handlePreviewGender = async (gender: 'male' | 'female') => {
    const targetVoice =
      gender === voiceGender
        ? activeNormalizedVoice
        : gender === 'female'
          ? 'Kore'
          : 'Charon';
    setPreviewBusy(gender);
    setPreviewStatus(null);
    try {
      if (previewVoice) {
        const res = await previewVoice(gender, targetVoice);
        if (res.ok) {
          setPreviewStatus({
            ok: true,
            message: `Playing ${gender} natural voice (${res.voice || targetVoice})`,
          });
        } else {
          setPreviewStatus({
            ok: false,
            message: res.error || `Unable to play ${gender} voice preview right now.`,
          });
        }
      } else {
        unlockSpeech?.();
        const sample =
          language === 'en'
            ? `Hello! SENTEX ${gender} voice ${targetVoice} is ready.`
            : `Assalam-o-Alaikum! Main SENTEX ka ${gender} voice agent hoon.`;
        await speakText?.(sample, targetVoice, gender);
      }
    } finally {
      setPreviewBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="sentex-panel rounded-2xl p-5 flex flex-col items-center justify-between gap-4">
        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-display font-semibold tracking-wider text-[#00F0FF] uppercase">
              SENTEX Natural Voice
            </span>
            <span className="text-[#7CC4CB]">
              · {voiceGender === 'male' ? `Male (${activeNormalizedVoice})` : `Female (${activeNormalizedVoice})`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="inline-flex rounded-full bg-[#020A0C]/80 border border-[#0E4A52] p-0.5">
              {([
                { id: 'en' as const, label: 'English' },
                { id: 'ur' as const, label: 'Urdu (اردو)' },
                { id: 'roman-ur' as const, label: 'Roman UR' },
              ]).map((langOpt) => (
                <button
                  key={langOpt.id}
                  onClick={() => onUpdatePrefs({ language: langOpt.id })}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                    language === langOpt.id
                      ? 'bg-[#00F0FF]/20 border border-[#00D8E8] text-[#FFFFFF] font-semibold'
                      : 'text-[#7CC4CB] hover:text-[#FFFFFF]'
                  }`}
                >
                  {langOpt.label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-full bg-[#020A0C]/80 border border-[#0E4A52] p-0.5">
              {(['male', 'female'] as const).map((g) => (
                <button
                  key={g}
                  onClick={() =>
                    onUpdatePrefs({
                      voiceGender: g,
                      voiceName: g === 'female' ? 'Kore' : 'Charon',
                    })
                  }
                  className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                    voiceGender === g
                      ? 'bg-[#00F0FF]/25 border border-[#00D8E8] text-[#FFFFFF] font-semibold'
                      : 'text-[#7CC4CB] hover:text-[#FFFFFF]'
                  }`}
                >
                  {g === 'male' ? 'Male' : 'Female'}
                </button>
              ))}
            </div>

            <select
              value={activeNormalizedVoice}
              onChange={(e) => onUpdatePrefs({ voiceName: e.target.value })}
              className="rounded-full bg-[#062126] border border-[#0E4A52] px-3 py-1 text-[11px] text-[#FFFFFF] focus:outline-none focus:border-[#00D8E8]"
              aria-label="Select SENTEX Voice Persona"
            >
              {voicePool.map((vp) => (
                <option key={vp.id} value={vp.id} className="bg-[#020A0C]">
                  {vp.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void handlePreviewGender('male')}
              disabled={previewBusy !== null}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#062126] border border-[#0E4A52] hover:border-[#00D8E8] text-[11px] text-[#FFFFFF] disabled:opacity-50"
            >
              <Volume2 className="w-3 h-3 text-[#00F0FF]" />
              {previewBusy === 'male' ? 'Testing Male...' : 'Preview Male'}
            </button>

            <button
              type="button"
              onClick={() => void handlePreviewGender('female')}
              disabled={previewBusy !== null}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#062126] border border-[#0E4A52] hover:border-[#00D8E8] text-[11px] text-[#FFFFFF] disabled:opacity-50"
            >
              <Volume2 className="w-3 h-3 text-[#00F0FF]" />
              {previewBusy === 'female' ? 'Testing Female...' : 'Preview Female'}
            </button>

            <button
              onClick={() => onUpdatePrefs({ wakeWordEnabled: !wakeWordEnabled })}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-medium transition-colors ${
                wakeWordEnabled
                  ? 'bg-[#00F0FF]/15 border-[#00D8E8] text-[#00F0FF]'
                  : 'bg-[#062126] border-[#0E4A52] text-[#7CC4CB] hover:text-[#FFFFFF]'
              }`}
              title="Toggle between 'Hey SENTEX' wake word mode and continuous always-listen hands-free mode"
            >
              <Radio className="w-3 h-3" />
              {wakeWordEnabled ? 'Wake: Hey SENTEX' : 'Always-Listen Hands-Free'}
            </button>
          </div>
        </div>

        {previewStatus && (
          <div
            className={`w-full rounded-xl px-3 py-2 text-xs flex items-center gap-2 border ${
              previewStatus.ok
                ? 'bg-[#062126]/80 border-[#00D8E8]/50 text-[#00F0FF]'
                : 'bg-red-950/50 border-red-500/50 text-red-200'
            }`}
          >
            {previewStatus.ok ? (
              <Volume2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-300" />
            )}
            <span>{previewStatus.message}</span>
          </div>
        )}

        {/* Microphone Selector */}
        <div className="w-full max-w-lg flex flex-wrap items-center justify-between gap-2 rounded-full bg-[#020A0C]/75 border border-[#0E4A52] px-4 py-2 text-[11px]">
          <div className="flex items-center gap-2 text-[#7CC4CB] min-w-0">
            <Mic className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <span className="truncate">
              {connected && activeMicLabel
                ? `Active Mic: ${activeMicLabel}`
                : micPermission === 'denied'
                  ? 'Mic permission denied — allow access in browser'
                  : 'Select Microphone'}
            </span>
          </div>
          {setSelectedDeviceId && audioDevices.length > 0 && (
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              disabled={connected || connecting}
              className="max-w-[220px] rounded-full bg-[#062126] border border-[#0E4A52] px-3 py-1 text-[11px] text-[#FFFFFF] focus:outline-none focus:border-[#00D8E8] disabled:opacity-60"
              aria-label="Select microphone input device"
            >
              <option value="" className="bg-[#020A0C]">System Default Microphone</option>
              {audioDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId} className="bg-[#020A0C]">
                  {d.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <button
          type="button"
          onClick={() => void toggleSession()}
          disabled={connecting}
          title={connected ? 'Click to stop voice listening' : 'Click to start voice listening'}
          className="rounded-full focus:outline-none focus:ring-2 focus:ring-[#00D8E8]/60 transition-transform hover:scale-[1.03] active:scale-[0.98] cursor-pointer disabled:opacity-60"
        >
          <BrainCoreSphere
            status={
              voiceState === 'error'
                ? 'stopped'
                : connected
                  ? aiSpeaking
                    ? 'speaking'
                    : aiThinking
                      ? 'thinking'
                      : muted
                        ? 'online'
                        : isListening
                          ? 'listening'
                          : 'online'
                  : connecting
                    ? 'thinking'
                    : 'online'
            }
            audioLevel={muted ? 0 : audioLevel}
            size={210}
          />
        </button>

        <div className="text-center space-y-1.5 max-w-md w-full">
          <div className="font-display text-lg font-semibold tracking-widest text-[#FFFFFF]">
            S E N T E X · VOICE
          </div>
          {connected ? (
            <div className="space-y-1.5">
              <div
                className={`text-xs font-medium ${
                  muted ? 'text-amber-300' : 'text-[#00F0FF]'
                }`}
              >
                {aiSpeaking
                  ? 'Speaking reply...'
                  : aiThinking
                    ? 'Thinking & executing...'
                    : muted
                      ? 'Microphone muted'
                      : !isListening
                        ? 'Starting audio...'
                        : wakeWordEnabled && wakeState === 'waiting_for_wake'
                          ? 'Listening for "Hey SENTEX"... (English & Urdu)'
                          : wakeWordEnabled && wakeState === 'awake'
                            ? 'Awake — speak your command now...'
                            : 'Hands-free listening active (English & Urdu)...'}
              </div>
              <div className="w-full h-1.5 rounded-full bg-[#020A0C] overflow-hidden border border-[#0E4A52]">
                <div
                  className="h-full bg-[#00F0FF] transition-all duration-75"
                  style={{ width: `${muted ? 0 : Math.min(100, Math.round(audioLevel * 100))}%` }}
                />
              </div>
              {interimTranscript && (
                <div className="text-xs text-[#FFFFFF] bg-[#062126] border border-[#00D8E8]/50 rounded-xl px-3 py-1.5 italic">
                  Heard: &ldquo;{interimTranscript}&rdquo;
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-[#7CC4CB]">
              {connecting
                ? formatLifecycleLabel(voiceState)
                : 'Click the circle above to start or stop hands-free voice conversation in English & Urdu.'}
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="w-full max-w-lg rounded-xl bg-red-950/50 border border-red-500/50 px-3 py-2 text-xs text-red-200 text-center">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2.5 w-full max-w-lg">
          <button
            onClick={toggleSession}
            disabled={connecting}
            className={`flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full font-semibold text-sm transition-all disabled:opacity-60 whitespace-nowrap ${
              connected
                ? 'bg-red-600/90 hover:bg-red-500 text-white border border-red-400/50'
                : 'bg-[#062126] hover:bg-[#0E4A52] text-[#FFFFFF] border border-[#00D8E8] shadow-[0_0_20px_rgba(0,216,232,0.28)]'
            }`}
          >
            {connected ? <MicOff className="w-4 h-4 text-[#FFFFFF]" /> : <Mic className="w-4 h-4 text-[#00F0FF]" />}
            {connecting
              ? formatLifecycleLabel(voiceState)
              : connected
                ? 'Stop Listening'
                : 'Start Voice Listening'}
          </button>

          {connected && toggleMute && (
            <button
              type="button"
              onClick={toggleMute}
              className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full border text-sm font-semibold transition-colors whitespace-nowrap ${
                muted
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                  : 'bg-[#062126] border-[#0E4A52] hover:border-[#00D8E8] text-[#FFFFFF]'
              }`}
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#00F0FF]" />}
              {muted ? 'Unmute' : 'Mute'}
            </button>
          )}
        </div>

        {sendVoiceCommand && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = manualCmd.trim();
              if (!t) return;
              setManualCmd('');
              unlockSpeech?.();
              void sendVoiceCommand(t);
            }}
            className="w-full max-w-lg flex items-center gap-2 pt-1"
          >
            <input
              type="text"
              value={manualCmd}
              onChange={(e) => setManualCmd(e.target.value)}
              placeholder="Or type a command to speak reply (e.g. Open YouTube)..."
              className="flex-1 rounded-full bg-[#020A0C]/90 border border-[#0E4A52] px-4 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/70 focus:outline-none focus:border-[#00D8E8]"
            />
            <button
              type="submit"
              disabled={!manualCmd.trim()}
              className="px-4 py-2 rounded-full bg-[#062126] border border-[#0E4A52] hover:border-[#00D8E8] text-[#00F0FF] text-xs font-semibold disabled:opacity-40"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        )}
      </div>

      {/* Live Voice Conversation History */}
      <div className="sentex-panel rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
            Voice Conversation History
          </h3>
          {transcripts.length > 0 && (
            <button
              onClick={clearTranscripts}
              className="inline-flex items-center gap-1.5 text-xs text-[#7CC4CB] hover:text-red-400 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Transcript
            </button>
          )}
        </div>

        {transcripts.length === 0 ? (
          <p className="text-xs text-[#7CC4CB] py-4 text-center">
            Click the central circle to speak naturally in English or Urdu. SENTEX responds quickly in natural voice.
          </p>
        ) : (
          <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
            {transcripts.map((t) => (
              <div
                key={t.id}
                className={`rounded-xl px-3 py-2 text-xs flex items-start justify-between gap-3 ${
                  t.speaker === 'user'
                    ? 'bg-[#00F0FF]/10 border border-[#00D8E8]/50 text-[#FFFFFF]'
                    : 'bg-[#062126]/90 border border-[#0E4A52] text-[#FFFFFF]'
                }`}
              >
                <div>
                  <span className="font-semibold text-[#00F0FF] mr-2">
                    {t.speaker === 'user' ? 'You:' : 'SENTEX:'}
                  </span>
                  <span>{t.text}</span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[#7CC4CB] shrink-0">
                  {t.time}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
