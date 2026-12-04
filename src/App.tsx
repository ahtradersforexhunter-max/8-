import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Menu,
  Camera,
  FolderOpen,
  Copy,
  Zap,
  Star,
  Cpu,
  HardDrive,
  Brain,
  Sparkles,
  Boxes,
  Settings as SettingsIcon,
  Play,
  ArrowRight,
  Image as ImageIcon,
  GitBranch,
  CheckCircle2,
  Plus,
  Send,
  Maximize2,
  Minimize2,
  Volume2,
  MapPin,
  Globe,
  LogIn,
  LogOut,
  ShieldAlert,
  ArrowLeft,
  Paperclip,
  X,
  Wrench,
  SlidersHorizontal,
  BookOpen,
  Code2,
  Network,
  Mic,
  Check,
  Trash2,
  ExternalLink,
  Lock,
  Video,
  Clock,
  LayoutGrid,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase';
import type {
  AiImageGenerationState,
  AutomationFlow,
  ChatMessage,
  ChatMode,
  CustomAssistant,
  DynamicGeminiModel,
  GeminiTtsModelInfo,
  ImageProviderErrorDetail,
  ImageProviderId,
  ImageProviderInfo,
  KnowledgeNote,
  MediaAttachment,
  MemoryItem,
  RightTab,
  SecurityLog,
  SentexView,
  SettingsSection,
  SystemTelemetry,
  TaskRecord,
  UserProfile,
  VisualPayload,
  WorkspaceSettings,
} from './types/sentex';
import { BrainCoreSphere } from './components/BrainCoreSphere';
import { VoiceStudio } from './components/VoiceStudio';
import { MemoryCenter } from './components/MemoryCenter';
import { PcControlWorkspace } from './components/PcControlWorkspace';
import {
  VisualHubStudio,
  type MediaItem,
  type VisualHubSection,
} from './components/VisualHubStudio';
import { OperationsHub } from './components/OperationsHub';
import { SettingsCenter } from './components/SettingsCenter';
import { DynamicVisualCard, extractHtmlFenceFromMarkdown } from './components/DynamicVisualCard';
import { OnboardingModal } from './components/OnboardingModal';
import {
  normalizeGeminiVoiceName,
  useSentexVoice,
  type VoiceStage,
} from './hooks/useSentexVoice';
import {
  callLocalLaptopAgent,
  checkLocalLaptopAgent,
  executeAsyncActionTags,
  executeDirectCommand,
  extractAndRunActionTags,
  isDesktopAppEnvironment,
  openWebUrlWithFeedback,
  stripActionTags,
  type CommandImageGenOutcome,
  type LaptopAgentHealth,
  type PendingExternalUrl,
  type PendingLaptopConfirmation,
} from './lib/commandExecutor';

interface AutonomousStepHistoryEntry {
  stepNumber: number;
  action: string;
  params: Record<string, unknown>;
  status: 'executed' | 'failed' | 'blocked' | 'rejected';
  detail: string;
  timestamp: string;
}

interface ActiveAutonomousTask {
  id: string;
  goal: string;
  status: 'running' | 'awaiting_approval' | 'completed' | 'stopped' | 'failed';
  planSteps: string[];
  currentStepIndex: number;
  history: AutonomousStepHistoryEntry[];
  summary?: string;
  updatedAt: string;
}

function makeId(prefix = 'id'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeFirestorePatch<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(obj).forEach(([k, v]) => {
    if (v !== undefined) {
      out[k] = v;
    }
  });
  return out;
}

function safeUiText(val: unknown, fallback = 'Unable to reach SENTEX AI backend.'): string {
  if (!val) return fallback;
  if (typeof val === 'string') {
    return val.includes('[object Object]') ? fallback : val;
  }
  if (val instanceof Error) {
    const msg = val.message || fallback;
    return msg.includes('[object Object]') ? fallback : msg;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message.trim() && !obj.message.includes('[object Object]')) {
      return obj.message;
    }
    if (typeof obj.error === 'string' && obj.error.trim() && !obj.error.includes('[object Object]')) {
      return obj.error;
    }
  }
  return fallback;
}

const DEFAULT_PROFILE: UserProfile = {
  uid: 'local',
  displayName: 'Operator',
  email: 'local@sentex.ai',
  workspaceName: 'SENTEX',
  voiceGender: 'male',
  voiceName: 'Charon',
  voiceSpeed: 1,
  voicePitch: 1,
  language: 'roman-ur',
  wakeWordEnabled: false,
  backgroundVoiceMode: false,
  onboardingCompleted: false,
  preferredName: '',
  workSummary: '',
  interests: '',
  referenceImageDataUrl: '',
  referenceImageName: '',
  autoStartPcRuntime: false,
};

const DEFAULT_SETTINGS: WorkspaceSettings = {
  userId: 'local',
  pcControlLevel: 'full_with_confirmation',
  allowMouseKeyboard: true,
  allowFileManager: true,
  allowBrowserControl: true,
  allowGalleryAccess: true,
  allowTerminalExec: true,
  requireDeleteApproval: true,
  whatsappConnected: false,
  whatsappPhone: '',
  whatsappMode: 'companion_bridge',
  whatsappTrustedNumbers: [],
  whatsappMonitoringEnabled: false,
  emergencyStopActive: false,
  appLockEnabled: false,
  appLockHash: '',
};

function SentexHexLogo({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <img
      src="/assets/aistudio/logo_original_same_shape_blue_e5137619.png"
      alt="SENTEX"
      style={{
        filter:
          'hue-rotate(-78deg) saturate(1.45) brightness(1.15) drop-shadow(0 0 8px rgba(0, 230, 118, 0.45))',
      }}
      className={`${className} object-contain`}
    />
  );
}

export default function App() {
  // Auth & Firebase State
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Navigation & UI Layout State
  const [activeView, setActiveView] = useState<SentexView>('overview');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('create_assistant');
  const [visualHubSection, setVisualHubSection] = useState<VisualHubSection>('gallery');
  const [visualHubMenuOpen, setVisualHubMenuOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>('chats');
  const [chatMaximized, setChatMaximized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dockPopup, setDockPopup] = useState<'tools' | 'control' | null>(null);

  // Domain Data State
  const [profile, setProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [settings, setSettings] = useState<WorkspaceSettings>(DEFAULT_SETTINGS);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [assistants, setAssistants] = useState<CustomAssistant[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome_msg',
      userId: 'local',
      threadId: 'default_thread',
      role: 'assistant',
      content:
        'SENTEX AI v2.0 online hai. Voice ya chat mein hukum dijiye — websites kholna, laptop apps chalana, files banana ya koi bhi sawal poochna, main Urdu mein bolunga aur yahan Roman Urdu mein likhunga.',
      modelUsed: 'gemini-4-hydrogen',
      source: 'dashboard',
      createdAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [automations, setAutomations] = useState<AutomationFlow[]>([]);
  const [notes, setNotes] = useState<KnowledgeNote[]>([]);
  const [logs, setLogs] = useState<SecurityLog[]>([]);

  // Telemetry & Real Backend Health State
  const [telemetry, setTelemetry] = useState<SystemTelemetry>({
    cpuPercent: 0,
    cpuCores: 4,
    cpuModel: 'Host CPU',
    usedMemGb: 0,
    totalMemGb: 0,
    memPercent: 0,
    workspaceBytes: 0,
    workspaceFileCount: 0,
    uptimeSeconds: 0,
    platform: 'linux',
    arch: 'x64',
    hostname: 'sentex-node',
    timestamp: Date.now(),
  });
  const [telemetryLive, setTelemetryLive] = useState(false);
  const [backendHealth, setBackendHealth] = useState<{
    checked: boolean;
    ok: boolean;
    geminiConfigured: boolean;
    geminiImageConfigured: boolean;
    resolvedChatModel: string | null;
    ttsPrimaryModel: string | null;
    ttsFallbackModel: string | null;
    ttsPrimaryListed: boolean;
    ttsFallbackListed: boolean;
    ttsVerificationError: string | null;
  }>({
    checked: false,
    ok: false,
    geminiConfigured: false,
    geminiImageConfigured: false,
    resolvedChatModel: 'gemini-4-hydrogen',
    ttsPrimaryModel: 'gemini-3.8-flash-tts',
    ttsFallbackModel: 'gemini-3.8-flash-lite-tts',
    ttsPrimaryListed: false,
    ttsFallbackListed: false,
    ttsVerificationError: null,
  });
  const [cpuHistory, setCpuHistory] = useState<number[]>([18, 22, 20, 24, 19, 25, 22, 20]);

  // Dynamic Gemini Models State
  const [geminiModels, setGeminiModels] = useState<DynamicGeminiModel[]>([]);
  const [geminiTtsModels, setGeminiTtsModels] = useState<GeminiTtsModelInfo[]>([]);
  const [loadingGeminiModels, setLoadingGeminiModels] = useState(false);
  const [geminiModelsError, setGeminiModelsError] = useState<string | null>(null);

  // Chat Composer State
  const [chatInput, setChatInput] = useState('');
  const [chatMode, setChatMode] = useState<ChatMode>('balanced');
  const [selectedGeminiModel, setSelectedGeminiModel] = useState<string>('gemini-4-hydrogen');
  const [sendingChat, setSendingChat] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [threadId, setThreadId] = useState('default_thread');
  const [mediaAttachment, setMediaAttachment] = useState<MediaAttachment | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [mediaStandby, setMediaStandby] = useState(true);
  const [pendingLaunch, setPendingLaunch] = useState<PendingExternalUrl | null>(null);
  const [laptopHealth, setLaptopHealth] = useState<LaptopAgentHealth>({
    online: false,
    status: 'offline',
  });
  const [laptopScreenshotPreview, setLaptopScreenshotPreview] = useState<string | null>(null);
  const [pcExplorerFolder, setPcExplorerFolder] = useState<string>('Documents');
  const [activeAutonomousTask, setActiveAutonomousTask] = useState<ActiveAutonomousTask | null>(null);
  const [pendingApprovalBanner, setPendingApprovalBanner] = useState<{
    taskId: string;
    confirmation: PendingLaptopConfirmation;
  } | null>(null);
  const [executingApproval, setExecutingApproval] = useState(false);

  // Visual Hub AI Image Generation & Persistence State
  const [imageProviders, setImageProviders] = useState<ImageProviderInfo[]>([]);
  const [selectedImageProvider, setSelectedImageProvider] = useState<ImageProviderId>('auto');
  const [aiImageGenState, setAiImageGenState] = useState<AiImageGenerationState>({
    status: 'idle',
    progress: 0,
  });
  const [visualHubRefreshKey, setVisualHubRefreshKey] = useState(0);

  // Onboarding & App Lock State
  const [forceOnboardingOpen, setForceOnboardingOpen] = useState(false);
  const [profileSynced, setProfileSynced] = useState(false);
  const [localOnboardingDismissed, setLocalOnboardingDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('sentex_local_onboarding_v1') === '1';
    } catch {
      return false;
    }
  });
  const [appUnlocked, setAppUnlocked] = useState(false);
  const [lockPinEntry, setLockPinEntry] = useState('');
  const [lockError, setLockError] = useState<string | null>(null);
  const [verifyingLock, setVerifyingLock] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const sendingChatRef = useRef(false);
  const localLinksByMsgRef = useRef<Map<string, ChatMessage['groundingLinks']>>(new Map());
  const localVisualPayloadsByMsgRef = useRef<Map<string, VisualPayload>>(new Map());
  const pendingLaptopActionsRef = useRef<Map<string, PendingLaptopConfirmation>>(new Map());
  const autonomousCancelRef = useRef(false);
  const autonomousResumeTaskRef = useRef<{ taskId: string; task: ActiveAutonomousTask } | null>(null);
  const runAutonomousTaskRef = useRef<
    (goal: string, resumeFrom?: ActiveAutonomousTask) => Promise<void>
  >(async () => {});
  const lastVoiceSyncedDraftRef = useRef<string>('');
  const lastChatLogRef = useRef<string>('');
  const voiceLogFnRef = useRef<
    ((stage: VoiceStage, message: string, level?: 'info' | 'warn' | 'error') => void) | null
  >(null);

  // Load image providers & active autonomous task on startup
  useEffect(() => {
    let active = true;
    fetch('/api/ai/image-providers', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { providers?: ImageProviderInfo[] }) => {
        if (active && Array.isArray(d.providers)) {
          setImageProviders(d.providers);
        }
      })
      .catch(() => null);

    fetch('/api/pc-agent/active-task', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { task?: ActiveAutonomousTask | null }) => {
        if (active && d.task && (d.task.status === 'running' || d.task.status === 'awaiting_approval')) {
          setActiveAutonomousTask({ ...d.task, status: 'stopped' });
        }
      })
      .catch(() => null);

    return () => {
      active = false;
    };
  }, []);

  const activeCustomAssistant = useMemo(
    () => assistants.find((a) => a.isActive) || null,
    [assistants]
  );

  // Startup Firestore check & Auth listener
  useEffect(() => {
    testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setProfileSynced(false);
      setAuthReady(true);
      if (u && u.emailVerified) {
        const userRef = doc(db, 'users', u.uid);
        const settingsRef = doc(db, 'users', u.uid, 'settings', 'workspace');
        try {
          const userSnap = await getDoc(userRef);
          if (!userSnap.exists()) {
            await setDoc(userRef, {
              uid: u.uid,
              displayName: u.displayName || u.email?.split('@')[0] || 'Operator',
              email: u.email || 'user@sentex.ai',
              workspaceName: 'SENTEX',
              voiceGender: 'male',
              voiceName: 'Charon',
              voiceSpeed: 1,
              voicePitch: 1,
              language: 'roman-ur',
              wakeWordEnabled: false,
              backgroundVoiceMode: false,
              onboardingCompleted: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Existing profile handled via listener
        }
        try {
          const settingsSnap = await getDoc(settingsRef);
          if (!settingsSnap.exists()) {
            await setDoc(settingsRef, {
              userId: u.uid,
              pcControlLevel: 'full_with_confirmation',
              allowMouseKeyboard: true,
              allowFileManager: true,
              allowBrowserControl: true,
              allowGalleryAccess: true,
              allowTerminalExec: true,
              requireDeleteApproval: true,
              whatsappConnected: false,
              whatsappTrustedNumbers: [],
              whatsappMonitoringEnabled: false,
              emergencyStopActive: false,
              appLockEnabled: false,
              appLockHash: '',
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Existing settings handled by listener
        }
      }
    });
    return () => unsub();
  }, []);

  // Firestore real-time listeners (strictly gated on authReady && user)
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data() as UserProfile;
            setProfile({
              uid: d.uid,
              displayName: d.displayName || 'Operator',
              email: d.email || user.email || '',
              workspaceName: d.workspaceName || 'SENTEX',
              activeAssistantId: d.activeAssistantId,
              voiceGender: d.voiceGender || 'male',
              voiceName: normalizeGeminiVoiceName(d.voiceGender || 'male', d.voiceName),
              voiceSpeed: d.voiceSpeed ?? 1,
              voicePitch: d.voicePitch ?? 1,
              language: d.language || 'en',
              wakeWordEnabled: Boolean(d.wakeWordEnabled),
              backgroundVoiceMode: Boolean(d.backgroundVoiceMode),
              onboardingCompleted: Boolean(d.onboardingCompleted),
              preferredName: d.preferredName || '',
              workSummary: d.workSummary || '',
              interests: d.interests || '',
              referenceImageDataUrl: d.referenceImageDataUrl || '',
              referenceImageName: d.referenceImageName || '',
              autoStartPcRuntime: Boolean(d.autoStartPcRuntime),
            });
          }
          setProfileSynced(true);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid, 'settings', 'workspace'),
        (snap) => {
          if (snap.exists()) {
            setSettings(snap.data() as WorkspaceSettings);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/settings/workspace`)
      )
    );

    const bindCollection = <T,>(
      colName: string,
      setter: (items: T[]) => void,
      orderField = 'createdAt'
    ) => {
      const path = `users/${uid}/${colName}`;
      const q = query(
        collection(db, 'users', uid, colName),
        where('userId', '==', uid),
        orderBy(orderField, 'desc')
      );
      unsubs.push(
        onSnapshot(
          q,
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...d.data(),
            })) as T[];
            setter(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, path)
        )
      );
    };

    bindCollection<MemoryItem>('memories', setMemories);
    bindCollection<CustomAssistant>('assistants', setAssistants);
    bindCollection<TaskRecord>('tasks', setTasks);
    bindCollection<AutomationFlow>('automations', setAutomations);
    bindCollection<KnowledgeNote>('notes', setNotes);
    bindCollection<SecurityLog>('logs', setLogs);

    const msgQ = query(
      collection(db, 'users', uid, 'messages'),
      where('userId', '==', uid),
      orderBy('createdAt', 'asc')
    );
    unsubs.push(
      onSnapshot(
        msgQ,
        (snap) => {
          if (!snap.empty) {
            const rows = snap.docs.map((d) => {
              const data = d.data() as Record<string, unknown>;
              const existingLinks = data.groundingLinks as ChatMessage['groundingLinks'] | undefined;
              const cachedLinks = localLinksByMsgRef.current.get(d.id);
              const cachedVisual = localVisualPayloadsByMsgRef.current.get(d.id);
              return {
                id: d.id,
                ...data,
                ...(existingLinks || cachedLinks ? { groundingLinks: existingLinks || cachedLinks } : {}),
                ...(cachedVisual ? { visualPayload: cachedVisual } : {}),
              } as ChatMessage;
            });
            setMessages(rows);
          }
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/messages`)
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user]);

  // Live System Telemetry & Backend Health polling
  useEffect(() => {
    let active = true;
    const fetchTelemetry = async () => {
      try {
        const res = await fetch('/api/system/telemetry', { cache: 'no-store' });
        if (!res.ok) {
          if (active) setTelemetryLive(false);
          return;
        }
        const data = (await res.json()) as SystemTelemetry;
        if (!active) return;
        setTelemetry(data);
        setTelemetryLive(true);
        setCpuHistory((prev) => [...prev.slice(-11), data.cpuPercent]);
      } catch {
        if (active) setTelemetryLive(false);
      }
    };
    const fetchHealth = async () => {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (!res.ok) {
          if (active) {
            setBackendHealth({
              checked: true,
              ok: false,
              geminiConfigured: false,
              geminiImageConfigured: false,
              resolvedChatModel: null,
              ttsPrimaryModel: 'gemini-3.8-flash-tts',
              ttsFallbackModel: 'gemini-3.8-flash-lite-tts',
              ttsPrimaryListed: false,
              ttsFallbackListed: false,
              ttsVerificationError: `Backend returned ${res.status}`,
            });
          }
          return;
        }
        const data = (await res.json()) as {
          ok?: boolean;
          geminiConfigured?: boolean;
          geminiImageConfigured?: boolean;
          resolvedChatModel?: string | null;
          ttsPrimaryModel?: string | null;
          ttsFallbackModel?: string | null;
          ttsModelsVerification?: {
            ok?: boolean;
            primaryListed?: boolean;
            fallbackListed?: boolean;
            error?: string | null;
          };
        };
        if (!active) return;
        setBackendHealth({
          checked: true,
          ok: Boolean(data.ok),
          geminiConfigured: Boolean(data.geminiConfigured),
          geminiImageConfigured: Boolean(data.geminiImageConfigured),
          resolvedChatModel: data.resolvedChatModel || 'gemini-4-hydrogen',
          ttsPrimaryModel: data.ttsPrimaryModel || 'gemini-3.8-flash-tts',
          ttsFallbackModel: data.ttsFallbackModel || 'gemini-3.8-flash-lite-tts',
          ttsPrimaryListed: Boolean(data.ttsModelsVerification?.primaryListed),
          ttsFallbackListed: Boolean(data.ttsModelsVerification?.fallbackListed),
          ttsVerificationError: data.ttsModelsVerification?.error || null,
        });
      } catch {
        if (active) {
          setBackendHealth({
            checked: true,
            ok: false,
            geminiConfigured: false,
            geminiImageConfigured: false,
            resolvedChatModel: null,
            ttsPrimaryModel: 'gemini-3.8-flash-tts',
            ttsFallbackModel: 'gemini-3.8-flash-lite-tts',
            ttsPrimaryListed: false,
            ttsFallbackListed: false,
            ttsVerificationError: 'Backend unreachable',
          });
        }
      }
    };
    void fetchTelemetry();
    void fetchHealth();
    const timer = setInterval(fetchTelemetry, 3500);
    const healthTimer = setInterval(fetchHealth, 12000);
    return () => {
      active = false;
      clearInterval(timer);
      clearInterval(healthTimer);
    };
  }, []);

  // Integrated Desktop Runtime Heartbeat (Electron IPC or Web Sandbox fallback)
  const refreshLaptopHealth = useCallback(async (allowReconnect = false) => {
    const info = await checkLocalLaptopAgent({ allowReconnect });
    setLaptopHealth(info);
    return info;
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleLoop = async (allowReconnect = false) => {
      const info = await refreshLaptopHealth(allowReconnect);
      if (!active) return;
      const st = info.status || (info.online ? 'connected' : 'offline');
      const nextDelay =
        st === 'connected'
          ? 5000
          : st === 'reconnecting'
            ? Math.min(6000, 1500 * Math.pow(2, Math.max(0, (info.reconnectAttempt || 1) - 1)))
            : 10000;
      timer = setTimeout(() => {
        void scheduleLoop(false);
      }, nextDelay);
    };

    void scheduleLoop(true);

    const onWake = () => {
      if (document.visibilityState === 'visible') {
        void refreshLaptopHealth(true);
      }
    };
    const onOnline = () => {
      void refreshLaptopHealth(true);
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onWake);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [refreshLaptopHealth]);

  // Dynamic Gemini Model Discovery on startup
  const refreshGeminiModels = useCallback(async (force = false) => {
    setLoadingGeminiModels(true);
    setGeminiModelsError(null);
    try {
      const res = await fetch(`/api/models/gemini${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
      const data = (await res.json()) as {
        models?: DynamicGeminiModel[];
        ttsModels?: GeminiTtsModelInfo[];
        error?: string;
      };
      if (Array.isArray(data.models)) {
        setGeminiModels(data.models);
      }
      if (Array.isArray(data.ttsModels)) {
        setGeminiTtsModels(data.ttsModels);
      }
      if (!res.ok) {
        setGeminiModelsError(data.error || 'Could not load Gemini models');
      }
    } catch (err) {
      setGeminiModelsError(err instanceof Error ? err.message : 'Gemini model lookup failed');
    } finally {
      setLoadingGeminiModels(false);
    }
  }, []);

  useEffect(() => {
    void refreshGeminiModels(false);
  }, [refreshGeminiModels]);

  const voiceToggleRef = useRef<() => void>(() => {});

  // Keyboard shortcuts (Alt+V Voice Toggle)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        voiceToggleRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auto-scroll chat
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, rightTab]);

  // Logging helper
  const logEvent = async (
    action: string,
    detail = '',
    category: SecurityLog['category'] = 'security',
    status: SecurityLog['status'] = 'executed'
  ) => {
    const id = makeId('log');
    const localEntry: SecurityLog = {
      id,
      userId: user?.uid || 'local',
      category,
      action,
      status,
      detail,
      createdAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    if (!user) {
      setLogs((prev) => [localEntry, ...prev]);
      return;
    }
    try {
      await setDoc(doc(db, 'users', user.uid, 'logs', id), {
        userId: user.uid,
        category,
        action,
        status,
        detail: detail.slice(0, 1000),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/logs/${id}`);
    }
  };

  // Profile & Settings updaters
  const handleUpdateProfile = async (patch: Partial<UserProfile>) => {
    const cleanPatch = sanitizeFirestorePatch(patch as Record<string, unknown>);
    if (cleanPatch.onboardingCompleted === true && !user) {
      setLocalOnboardingDismissed(true);
      try {
        window.localStorage.setItem('sentex_local_onboarding_v1', '1');
      } catch {
        // ignore storage errors
      }
    }
    setProfile((prev) => ({ ...prev, ...(cleanPatch as Partial<UserProfile>) }));
    if (!user || Object.keys(cleanPatch).length === 0) return;
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        ...cleanPatch,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleUpdateSettings = async (patch: Partial<WorkspaceSettings>) => {
    const cleanPatch = sanitizeFirestorePatch(patch as Record<string, unknown>);
    setSettings((prev) => ({ ...prev, ...(cleanPatch as Partial<WorkspaceSettings>) }));
    if (!user || Object.keys(cleanPatch).length === 0) return;
    try {
      await updateDoc(doc(db, 'users', user.uid, 'settings', 'workspace'), {
        ...cleanPatch,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/settings/workspace`);
    }
  };

  // Memory CRUD
  const handleAddMemory = async (item: Omit<MemoryItem, 'id' | 'userId'>) => {
    const id = makeId('mem');
    if (!user) {
      setMemories((prev) => [{ id, userId: 'local', ...item }, ...prev]);
      return;
    }
    try {
      await setDoc(doc(db, 'users', user.uid, 'memories', id), {
        userId: user.uid,
        title: item.title.slice(0, 160),
        content: item.content.slice(0, 4000),
        category: item.category,
        tier: item.tier,
        pinned: item.pinned,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/memories/${id}`);
    }
  };

  const handleUpdateMemory = async (id: string, patch: Partial<MemoryItem>) => {
    if (!user) {
      setMemories((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
      return;
    }
    try {
      await updateDoc(doc(db, 'users', user.uid, 'memories', id), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/memories/${id}`);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    if (!user) {
      setMemories((prev) => prev.filter((m) => m.id !== id));
      return;
    }
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'memories', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/memories/${id}`);
    }
  };

  // Custom Assistant CRUD + Switching Rules
  const handleCreateAssistant = async (input: {
    name: string;
    providerName: string;
    modelId: string;
    baseUrl: string;
    modelType: CustomAssistant['modelType'];
    apiKey: string;
  }) => {
    let encryptedApiKey = '';
    let keyHint = '';
    if (input.apiKey) {
      const encRes = await fetch('/api/custom-ai/encrypt-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: input.apiKey }),
      });
      if (encRes.ok) {
        const encData = (await encRes.json()) as { encryptedApiKey: string; keyHint: string };
        encryptedApiKey = encData.encryptedApiKey;
        keyHint = encData.keyHint;
      }
    }

    const id = makeId('asst');
    const newAsst: CustomAssistant = {
      id,
      userId: user?.uid || 'local',
      name: input.name,
      providerName: input.providerName,
      modelId: input.modelId,
      baseUrl: input.baseUrl,
      modelType: input.modelType,
      isActive: true, // Auto-activate newly added custom assistant
      lastTestedStatus: 'connected',
      encryptedApiKey,
      keyHint,
    };

    if (!user) {
      setAssistants((prev) => [newAsst, ...prev.map((a) => ({ ...a, isActive: false }))]);
      logEvent('Custom Assistant Activated', `${input.name} (${input.modelId})`, 'model');
      return;
    }

    try {
      const batch = writeBatch(db);
      for (const existing of assistants) {
        if (existing.isActive) {
          batch.update(doc(db, 'users', user.uid, 'assistants', existing.id), {
            isActive: false,
            updatedAt: serverTimestamp(),
          });
        }
      }
      batch.set(doc(db, 'users', user.uid, 'assistants', id), {
        userId: user.uid,
        name: newAsst.name,
        providerName: newAsst.providerName,
        modelId: newAsst.modelId,
        baseUrl: newAsst.baseUrl,
        modelType: newAsst.modelType,
        isActive: true,
        lastTestedStatus: 'connected',
        ...(encryptedApiKey ? { encryptedApiKey } : {}),
        ...(keyHint ? { keyHint } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      logEvent('Custom Assistant Activated', `${input.name} (${input.modelId})`, 'model');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/assistants`);
    }
  };

  const handleActivateAssistant = async (targetId: string | null) => {
    if (!user) {
      setAssistants((prev) => prev.map((a) => ({ ...a, isActive: a.id === targetId })));
      return;
    }
    try {
      const batch = writeBatch(db);
      for (const a of assistants) {
        const shouldBeActive = targetId !== null && a.id === targetId;
        if (a.isActive !== shouldBeActive) {
          batch.update(doc(db, 'users', user.uid, 'assistants', a.id), {
            isActive: shouldBeActive,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/assistants`);
    }
  };

  const handleDeleteAssistant = async (id: string) => {
    if (!user) {
      setAssistants((prev) => prev.filter((a) => a.id !== id));
      return;
    }
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'assistants', id));
      logEvent('Custom Assistant Removed', 'Reverting to OpenAI Brain Core if none active', 'model');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/assistants/${id}`);
    }
  };

  // Tasks & Computer Control Dispatch
  const handleDispatchTask = async (
    title: string,
    command: string,
    actionType: TaskRecord['actionType'],
    requiresApproval: boolean,
    pendingConfirmation?: PendingLaptopConfirmation
  ): Promise<string | undefined> => {
    if (settings.emergencyStopActive) {
      logEvent('Task Blocked by Emergency Stop', title, 'security', 'blocked');
      return undefined;
    }
    const id = makeId('task');
    const status: TaskRecord['status'] = requiresApproval ? 'awaiting_approval' : 'completed';
    const progress = requiresApproval ? 25 : 100;
    const outputSummary = requiresApproval
      ? 'Paused awaiting explicit user authorization.'
      : `Executed: ${command}`;

    if (requiresApproval && pendingConfirmation) {
      pendingLaptopActionsRef.current.set(id, pendingConfirmation);
      setPendingApprovalBanner({ taskId: id, confirmation: pendingConfirmation });
    }

    if (!user) {
      setTasks((prev) => [
        { id, userId: 'local', title, command, actionType, status, requiresApproval, progress, outputSummary },
        ...prev,
      ]);
      logEvent(title, outputSummary, 'pc_control', requiresApproval ? 'blocked' : 'executed');
      return id;
    }
    try {
      await setDoc(doc(db, 'users', user.uid, 'tasks', id), {
        userId: user.uid,
        title: title.slice(0, 200),
        command: command.slice(0, 2000),
        actionType,
        status,
        requiresApproval,
        progress,
        outputSummary,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      logEvent(title, outputSummary, 'pc_control', requiresApproval ? 'blocked' : 'executed');
      return id;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/tasks/${id}`);
      return id;
    }
  };

  const handleApproveTask = async (task: TaskRecord, approve: boolean) => {
    const pendingAction = pendingLaptopActionsRef.current.get(task.id);
    pendingLaptopActionsRef.current.delete(task.id);
    setPendingApprovalBanner((curr) => (curr?.taskId === task.id ? null : curr));

    let newStatus: TaskRecord['status'] = approve ? 'completed' : 'failed';
    let newProgress = approve ? 100 : task.progress;
    let outputSummary = approve
      ? `Approved by user and executed: ${task.command}`
      : 'Rejected by user security policy.';

    const resumeEntry =
      autonomousResumeTaskRef.current?.taskId === task.id
        ? autonomousResumeTaskRef.current.task
        : null;
    if (resumeEntry) {
      autonomousResumeTaskRef.current = null;
    }

    if (approve && pendingAction) {
      setExecutingApproval(true);
      try {
        let execRes: { ok: boolean; data?: Record<string, unknown>; error?: string };

        if (pendingAction.agentAction === 'delete_path' && !isDesktopAppEnvironment()) {
          const sbDel = await fetch('/api/pc-agent/file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'delete',
              targetPath: String(pendingAction.agentParams.path || ''),
              approved: true,
            }),
          });
          const sbData = (await sbDel.json().catch(() => ({}))) as Record<string, unknown>;
          execRes = sbDel.ok
            ? { ok: true, data: sbData }
            : { ok: false, error: typeof sbData.error === 'string' ? sbData.error : 'Delete failed.' };
        } else if (pendingAction.agentAction === 'run_code') {
          const codeRes = await fetch('/api/pc-agent/run-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...pendingAction.agentParams, approved: true }),
          });
          const codeData = (await codeRes.json().catch(() => ({}))) as Record<string, unknown>;
          execRes = codeData.ok
            ? { ok: true, data: codeData }
            : { ok: false, error: String(codeData.stderr || codeData.error || 'Code run failed.') };
        } else {
          execRes = await callLocalLaptopAgent(
            pendingAction.agentAction,
            pendingAction.agentParams,
            { approved: true }
          );
        }

        if (execRes.ok) {
          newStatus = 'completed';
          newProgress = 100;
          if (typeof execRes.data?.deleted === 'string') {
            outputSummary = `Confirmed & deleted: ${execRes.data.deleted}`;
          } else if (execRes.data && 'stdout' in execRes.data) {
            const outText = String(execRes.data.stdout || execRes.data.stderr || '(no output)').trim();
            outputSummary = `Exit ${execRes.data.returncode ?? 0}: ${outText.slice(0, 600)}`;
          } else {
            outputSummary = `Confirmed & executed (${pendingAction.agentAction}).`;
          }
          await persistMessage({
            threadId,
            role: 'assistant',
            content: outputSummary,
            modelUsed: 'desktop-runtime',
            source: 'dashboard',
          });
          if (resumeEntry) {
            const nextTask: ActiveAutonomousTask = {
              ...resumeEntry,
              status: 'running',
              history: [
                ...resumeEntry.history,
                {
                  stepNumber: resumeEntry.history.length + 1,
                  action: pendingAction.agentAction,
                  params: pendingAction.agentParams,
                  status: 'executed',
                  detail: outputSummary,
                  timestamp: new Date().toISOString(),
                },
              ],
              updatedAt: new Date().toISOString(),
            };
            void runAutonomousTaskRef.current(nextTask.goal, nextTask);
          }
        } else {
          newStatus = 'failed';
          newProgress = task.progress;
          outputSummary = `Execution unavailable: ${
            execRes.error || 'Native desktop runtime requires the installed SENTEX Desktop App.'
          }`;
          await persistMessage({
            threadId,
            role: 'assistant',
            content: outputSummary,
            modelUsed: 'desktop-runtime',
            source: 'dashboard',
          });
          if (resumeEntry) {
            const nextTask: ActiveAutonomousTask = {
              ...resumeEntry,
              status: 'running',
              history: [
                ...resumeEntry.history,
                {
                  stepNumber: resumeEntry.history.length + 1,
                  action: pendingAction.agentAction,
                  params: pendingAction.agentParams,
                  status: 'failed',
                  detail: outputSummary,
                  timestamp: new Date().toISOString(),
                },
              ],
              updatedAt: new Date().toISOString(),
            };
            void runAutonomousTaskRef.current(nextTask.goal, nextTask);
          }
        }
      } finally {
        setExecutingApproval(false);
      }
    } else if (approve && !pendingAction) {
      newStatus = 'failed';
      newProgress = task.progress;
      outputSummary = 'Task action payload expired or missing. Please re-issue the command.';
      await persistMessage({
        threadId,
        role: 'assistant',
        content: outputSummary,
        modelUsed: 'security-policy',
        source: 'dashboard',
      });
    } else if (!approve) {
      await persistMessage({
        threadId,
        role: 'assistant',
        content: `Action rejected: ${task.title}`,
        modelUsed: 'security-policy',
        source: 'dashboard',
      });
      if (resumeEntry) {
        const stoppedTask: ActiveAutonomousTask = {
          ...resumeEntry,
          status: 'stopped',
          summary: `Stopped because "${task.title}" was rejected by user.`,
          updatedAt: new Date().toISOString(),
        };
        setActiveAutonomousTask(stoppedTask);
        void fetch('/api/pc-agent/active-task', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task: null }),
        }).catch(() => null);
      }
    }

    if (!user) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id ? { ...t, status: newStatus, progress: newProgress, outputSummary } : t
        )
      );
      logEvent(
        task.title,
        outputSummary,
        'pc_control',
        newStatus === 'completed' ? 'approved' : 'blocked'
      );
      return;
    }
    try {
      await updateDoc(doc(db, 'users', user.uid, 'tasks', task.id), {
        status: newStatus,
        progress: newProgress,
        outputSummary: outputSummary.slice(0, 1000),
        updatedAt: serverTimestamp(),
      });
      logEvent(
        task.title,
        outputSummary,
        'pc_control',
        newStatus === 'completed' ? 'approved' : 'blocked'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/tasks/${task.id}`);
    }
  };

  // Automations CRUD
  const handleAddAutomation = async (flow: Omit<AutomationFlow, 'id' | 'userId'>) => {
    const id = makeId('flow');
    if (!user) {
      setAutomations((prev) => [{ id, userId: 'local', ...flow }, ...prev]);
      return;
    }
    try {
      await setDoc(doc(db, 'users', user.uid, 'automations', id), {
        userId: user.uid,
        ...flow,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/automations/${id}`);
    }
  };

  const handleToggleAutomation = async (id: string, enabled: boolean) => {
    if (!user) {
      setAutomations((prev) => prev.map((a) => (a.id === id ? { ...a, enabled } : a)));
      return;
    }
    try {
      await updateDoc(doc(db, 'users', user.uid, 'automations', id), {
        enabled,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/automations/${id}`);
    }
  };

  const handleDeleteAutomation = async (id: string) => {
    if (!user) {
      setAutomations((prev) => prev.filter((a) => a.id !== id));
      return;
    }
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'automations', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/automations/${id}`);
    }
  };

  // Notes / Knowledge Hub CRUD
  const handleAddNote = async (note: Omit<KnowledgeNote, 'id' | 'userId'>) => {
    const id = makeId('note');
    if (!user) {
      setNotes((prev) => [{ id, userId: 'local', ...note }, ...prev]);
      return;
    }
    try {
      await setDoc(doc(db, 'users', user.uid, 'notes', id), {
        userId: user.uid,
        ...note,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/notes/${id}`);
    }
  };

  const handleDeleteNote = async (id: string) => {
    if (!user) {
      setNotes((prev) => prev.filter((n) => n.id !== id));
      return;
    }
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'notes', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/notes/${id}`);
    }
  };

  // Persist Chat Message
  const persistMessage = async (msg: Omit<ChatMessage, 'id' | 'userId'>) => {
    const id = makeId('msg');
    if (msg.groundingLinks && msg.groundingLinks.length > 0) {
      localLinksByMsgRef.current.set(id, msg.groundingLinks);
    }
    if (msg.visualPayload) {
      localVisualPayloadsByMsgRef.current.set(id, msg.visualPayload);
    }
    const localMsg: ChatMessage = {
      id,
      userId: user?.uid || 'local',
      ...msg,
      createdAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    if (!user) {
      setMessages((prev) => [...prev, localMsg]);
      return;
    }
    setMessages((prev) => [...prev, localMsg]);
    // Persist to Firestore asynchronously so UI & chat latency stay instant
    void setDoc(doc(db, 'users', user.uid, 'messages', id), {
      userId: user.uid,
      threadId: msg.threadId,
      role: msg.role,
      content: msg.content.slice(0, 20000),
      ...(msg.modelUsed ? { modelUsed: msg.modelUsed } : {}),
      source: msg.source,
      ...(msg.attachmentSummary ? { attachmentSummary: msg.attachmentSummary } : {}),
      createdAt: serverTimestamp(),
    }).catch((err) => {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/messages/${id}`);
    });
  };

  const generateAiImageToVisualHub = useCallback(
    async (
      prompt: string,
      opts?: {
        aspectRatio?: string;
        imageSize?: string;
        model?: string;
        provider?: ImageProviderId;
      }
    ): Promise<CommandImageGenOutcome> => {
      const trimmed = prompt.trim();
      if (!trimmed) {
        return { ok: false, prompt: '', error: 'Image prompt is required.' };
      }

      const activeProvider = opts?.provider || selectedImageProvider;
      setAiImageGenState({
        status: 'generating',
        progress: 14,
        prompt: trimmed,
        provider: activeProvider === 'auto' ? 'Auto Fallback' : activeProvider,
      });

      const progressTimer = setInterval(() => {
        setAiImageGenState((curr) =>
          curr.status === 'generating'
            ? { ...curr, progress: Math.min(88, curr.progress + 9) }
            : curr
        );
      }, 650);

      try {
        const res = await fetch('/api/ai/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: trimmed,
            aspectRatio: opts?.aspectRatio || '16:9',
            imageSize: opts?.imageSize || '1K',
            model: opts?.model || 'gemini-3.1-flash-lite-image',
            provider: activeProvider,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          imageDataUrl?: string;
          providerName?: string;
          modelUsed?: string;
          error?: string;
          providerErrors?: ImageProviderErrorDetail[];
        };

        clearInterval(progressTimer);

        if (!res.ok || !data.imageDataUrl) {
          const msg = data.error || `Image generation failed (${res.status}).`;
          setAiImageGenState({
            status: 'error',
            progress: 0,
            prompt: trimmed,
            error: msg,
            providerErrors: data.providerErrors,
          });
          return { ok: false, prompt: trimmed, error: msg };
        }

        const [header, b64] = data.imageDataUrl.split(',');
        const mime = header?.match(/data:(.*?);/)?.[1] || 'image/png';
        const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
        const safeStem = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28) || 'sentex_ai';
        const finalFileName = `${safeStem}_${Date.now()}.${ext}`;

        // Save automatically into Pictures folder (both workspace Pictures & Windows Pictures when in Desktop)
        await fetch('/api/pc-agent/save-picture', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageDataUrl: data.imageDataUrl, fileName: finalFileName }),
        }).catch(() => null);
        if (isDesktopAppEnvironment()) {
          await callLocalLaptopAgent(
            'save_image',
            { folder: 'Pictures', fileName: finalFileName, imageBase64: data.imageDataUrl },
            { approved: true }
          ).catch(() => null);
        }

        const uploadRes = await fetch('/api/visual-hub/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                name: finalFileName,
                mimeType: mime,
                dataBase64: b64,
                type: 'ai_generated',
                tags: ['AI Generated', 'Pictures', data.providerName || data.modelUsed || 'AI'],
                description: trimmed,
              },
            ],
          }),
        });
        const uploadData = (await uploadRes.json().catch(() => ({}))) as { items?: MediaItem[] };
        if (uploadRes.ok && uploadData.items?.length) {
          setVisualHubRefreshKey((k) => k + 1);
        }

        setAiImageGenState({
          status: 'idle',
          progress: 100,
        });
        void logEvent(
          'AI Image Saved to Pictures & Gallery',
          `${trimmed} (${data.providerName || data.modelUsed || activeProvider})`,
          'model'
        );

        return {
          ok: true,
          prompt: trimmed,
          providerName: data.providerName,
          modelUsed: data.modelUsed,
          imageDataUrl: data.imageDataUrl,
        };
      } catch (err) {
        clearInterval(progressTimer);
        const msg = err instanceof Error ? err.message : 'Unable to reach image generation backend.';
        setAiImageGenState({
          status: 'error',
          progress: 0,
          prompt: trimmed,
          error: msg,
        });
        return { ok: false, prompt: trimmed, error: msg };
      }
    },
    [selectedImageProvider]
  );

  const stopAutonomousTask = useCallback(() => {
    autonomousCancelRef.current = true;
    setActiveAutonomousTask((prev) =>
      prev ? { ...prev, status: 'stopped', summary: 'Stopped by user.', updatedAt: new Date().toISOString() } : null
    );
    void fetch('/api/pc-agent/active-task', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: null }),
    }).catch(() => null);
  }, []);

  const runAutonomousTask = useCallback(
    async (goal: string, resumeFrom?: ActiveAutonomousTask) => {
      if (settings.emergencyStopActive) {
        await persistMessage({
          threadId,
          role: 'assistant',
          content: 'Emergency Stop is active. Turn off Emergency Stop before running autonomous tasks.',
          modelUsed: 'security-policy',
          source: 'dashboard',
        });
        return;
      }

      autonomousCancelRef.current = false;
      const syncServerTask = (taskObj: ActiveAutonomousTask | null) => {
        void fetch('/api/pc-agent/active-task', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task: taskObj }),
        }).catch(() => null);
      };

      let currentTask: ActiveAutonomousTask = resumeFrom
        ? { ...resumeFrom, status: 'running', updatedAt: new Date().toISOString() }
        : {
            id: makeId('auto'),
            goal,
            status: 'running',
            planSteps: ['Inspecting laptop state & planning steps'],
            currentStepIndex: 0,
            history: [],
            updatedAt: new Date().toISOString(),
          };
      setActiveAutonomousTask(currentTask);
      syncServerTask(currentTask);

      const MAX_STEPS = 10;
      try {
        while (currentTask.history.length < MAX_STEPS) {
          if (autonomousCancelRef.current || settings.emergencyStopActive) {
            currentTask = {
              ...currentTask,
              status: 'stopped',
              summary: 'Autonomous task stopped by Emergency Stop.',
              updatedAt: new Date().toISOString(),
            };
            setActiveAutonomousTask(currentTask);
            syncServerTask(null);
            await persistMessage({
              threadId,
              role: 'assistant',
              content: 'Autonomous laptop task stopped.',
              modelUsed: 'autonomous-agent',
              source: 'dashboard',
            });
            return;
          }

          let latestScreen: string | undefined;
          if (isDesktopAppEnvironment()) {
            const sc = await callLocalLaptopAgent('screenshot', {}, { approved: true });
            if (sc.ok && typeof sc.data?.imageBase64 === 'string') {
              latestScreen = sc.data.imageBase64;
              setLaptopScreenshotPreview(latestScreen);
            }
          }

          const planRes = await fetch('/api/pc-agent/autonomous-step', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              goal: currentTask.goal,
              history: currentTask.history,
              screenshotBase64: latestScreen,
              desktopOnline: isDesktopAppEnvironment() && laptopHealth.online,
              platform: laptopHealth.platform || 'win32',
              language: profile.language,
            }),
          });

          const plan = (await planRes.json().catch(() => ({}))) as {
            done?: boolean;
            planSteps?: string[];
            stepDescription?: string;
            action?: string;
            params?: Record<string, unknown>;
            requiresConfirmation?: boolean;
            confirmationReason?: string;
            blocked?: boolean;
            blockReason?: string;
            finalSummary?: string;
            error?: string;
          };

          if (!planRes.ok) {
            throw new Error(plan.error || 'Autonomous planner request failed.');
          }

          const updatedSteps =
            Array.isArray(plan.planSteps) && plan.planSteps.length > 0
              ? plan.planSteps
              : currentTask.planSteps;
          const action = String(plan.action || 'done').trim();
          const params = plan.params || {};

          if (plan.blocked) {
            const reason = plan.blockReason || plan.finalSummary || 'Blocked by security policy.';
            currentTask = {
              ...currentTask,
              status: 'failed',
              planSteps: updatedSteps,
              summary: reason,
              updatedAt: new Date().toISOString(),
            };
            setActiveAutonomousTask(currentTask);
            syncServerTask(null);
            await persistMessage({
              threadId,
              role: 'assistant',
              content: reason,
              modelUsed: 'security-policy',
              source: 'dashboard',
            });
            return;
          }

          if (plan.done || action === 'done') {
            const summary = plan.finalSummary || 'Autonomous task completed.';
            currentTask = {
              ...currentTask,
              status: 'completed',
              planSteps: updatedSteps,
              currentStepIndex: updatedSteps.length,
              summary,
              updatedAt: new Date().toISOString(),
            };
            setActiveAutonomousTask(currentTask);
            syncServerTask(null);
            await persistMessage({
              threadId,
              role: 'assistant',
              content: summary,
              modelUsed: 'autonomous-agent',
              source: 'dashboard',
            });
            void logEvent('Autonomous Task Completed', `${currentTask.goal} (${currentTask.history.length} steps)`, 'pc_control', 'executed');
            return;
          }

          if (plan.requiresConfirmation) {
            const pausedTask: ActiveAutonomousTask = {
              ...currentTask,
              status: 'awaiting_approval',
              planSteps: updatedSteps,
              currentStepIndex: currentTask.history.length,
              summary: plan.confirmationReason || plan.stepDescription,
              updatedAt: new Date().toISOString(),
            };
            setActiveAutonomousTask(pausedTask);
            syncServerTask(pausedTask);
            const taskId = await handleDispatchTask(
              `Confirm Step: ${plan.stepDescription || action}`,
              plan.confirmationReason || `Action ${action} requires approval before running.`,
              action === 'delete_path' ? 'file_manager' : 'pc_control',
              true,
              {
                title: `Confirm Step: ${plan.stepDescription || action}`,
                description: plan.confirmationReason || `Approve running ${action}`,
                actionType: action === 'delete_path' ? 'file_manager' : 'pc_control',
                agentAction: action,
                agentParams: params,
              }
            );
            if (taskId) {
              autonomousResumeTaskRef.current = { taskId, task: pausedTask };
            }
            return;
          }

          // Execute safe autonomous step honestly
          let stepStatus: 'executed' | 'failed' = 'executed';
          let stepDetail = '';

          if (action === 'screenshot') {
            const sc = await callLocalLaptopAgent('screenshot', {}, { approved: true });
            if (sc.ok && typeof sc.data?.imageBase64 === 'string') {
              setLaptopScreenshotPreview(sc.data.imageBase64);
              stepDetail = 'Captured laptop screen for inspection.';
            } else {
              stepStatus = 'failed';
              stepDetail = sc.error || 'Desktop screen capture requires the SENTEX Desktop App.';
            }
          } else if (action === 'open_url') {
            const out = await openWebUrlWithFeedback(String(params.url || ''), 'dashboard');
            if (out.safeUrl) {
              stepDetail = `Opened ${out.safeUrl}`;
            } else {
              stepStatus = 'failed';
              stepDetail = 'Invalid URL provided.';
            }
          } else if (action === 'search_web') {
            const q = String(params.query || '').trim();
            const r = await fetch(`/api/intel/live?kind=research&q=${encodeURIComponent(q)}`, {
              cache: 'no-store',
            }).catch(() => null);
            if (r && r.ok) {
              const d = (await r.json().catch(() => ({}))) as { summary?: string };
              stepDetail = d.summary || `Completed web search for "${q}".`;
            } else {
              stepStatus = 'failed';
              stepDetail = `Web search failed for "${q}".`;
            }
          } else if (action === 'download_file') {
            const r = await fetch('/api/pc-agent/download', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(params),
            });
            const d = (await r.json().catch(() => ({}))) as {
              ok?: boolean;
              path?: string;
              fileName?: string;
              base64?: string;
              mimeType?: string;
              error?: string;
            };
            if (r.ok && d.ok) {
              if (isDesktopAppEnvironment() && d.base64 && d.fileName) {
                await callLocalLaptopAgent(
                  'save_image',
                  {
                    folder: String(params.folder || 'Downloads'),
                    fileName: d.fileName,
                    imageBase64: `data:${d.mimeType || 'application/octet-stream'};base64,${d.base64}`,
                  },
                  { approved: true }
                );
              }
              stepDetail = `Downloaded ${d.fileName} to ${d.path}.`;
            } else {
              stepStatus = 'failed';
              stepDetail = d.error || 'Download failed.';
            }
          } else if (action === 'generate_image_to_pictures') {
            const imgRes = await generateAiImageToVisualHub(String(params.prompt || currentTask.goal));
            if (imgRes.ok) {
              stepDetail = `Generated image and saved to Pictures (${imgRes.providerName || 'AI Image'}).`;
            } else {
              stepStatus = 'failed';
              stepDetail = imgRes.error || 'Image generation failed.';
            }
          } else if (
            action === 'mkdir' ||
            action === 'write_file' ||
            action === 'read_file' ||
            action === 'move_path' ||
            action === 'copy_path' ||
            action === 'list_dir'
          ) {
            const ipcAction = action === 'list_dir' ? 'list_directory' : action;
            const dRes = await callLocalLaptopAgent(ipcAction, params, { approved: true });
            if (dRes.ok) {
              stepDetail = `${action} succeeded: ${JSON.stringify(dRes.data || {}).slice(0, 220)}`;
            } else if (!isDesktopAppEnvironment()) {
              // Workspace backend execution
              if (action === 'list_dir') {
                const fRes = await fetch(
                  `/api/pc-agent/files?path=${encodeURIComponent(String(params.path || 'Documents'))}`
                );
                const fData = (await fRes.json().catch(() => ({}))) as { items?: unknown[]; error?: string };
                if (fRes.ok) {
                  stepDetail = `Listed ${(fData.items || []).length} items in ${params.path || 'Documents'}.`;
                } else {
                  stepStatus = 'failed';
                  stepDetail = fData.error || 'Directory listing failed.';
                }
              } else {
                const mapAct =
                  action === 'write_file'
                    ? 'write'
                    : action === 'read_file'
                      ? 'read'
                      : action === 'move_path'
                        ? 'move'
                        : action === 'copy_path'
                          ? 'copy'
                          : 'mkdir';
                const fRes = await fetch('/api/pc-agent/file', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: mapAct,
                    targetPath: String(params.path || params.source || ''),
                    newPath: params.destination ? String(params.destination) : undefined,
                    content: params.content ? String(params.content) : undefined,
                  }),
                });
                const fData = (await fRes.json().catch(() => ({}))) as { error?: string; content?: string };
                if (fRes.ok) {
                  stepDetail =
                    mapAct === 'read'
                      ? `Read ${params.path}: ${(fData.content || '').slice(0, 200)}`
                      : `Workspace ${action} succeeded.`;
                } else {
                  stepStatus = 'failed';
                  stepDetail = fData.error || `Workspace ${action} failed.`;
                }
              }
            } else {
              stepStatus = 'failed';
              stepDetail = dRes.error || `Desktop ${action} failed.`;
            }
          } else {
            const dRes = await callLocalLaptopAgent(action, params, { approved: true });
            if (dRes.ok) {
              stepDetail = `${action} completed on laptop.`;
            } else {
              stepStatus = 'failed';
              stepDetail = dRes.error || `${action} requires the installed SENTEX Desktop App.`;
            }
          }

          currentTask = {
            ...currentTask,
            planSteps: updatedSteps,
            currentStepIndex: Math.min(updatedSteps.length, currentTask.history.length + 1),
            history: [
              ...currentTask.history,
              {
                stepNumber: currentTask.history.length + 1,
                action,
                params,
                status: stepStatus,
                detail: stepDetail,
                timestamp: new Date().toISOString(),
              },
            ],
            updatedAt: new Date().toISOString(),
          };
          setActiveAutonomousTask(currentTask);
          syncServerTask(currentTask);
          void logEvent(`Auto Step ${currentTask.history.length}: ${action}`, stepDetail, 'pc_control', stepStatus === 'executed' ? 'executed' : 'blocked');
        }

        currentTask = {
          ...currentTask,
          status: 'completed',
          summary: `Completed ${currentTask.history.length} autonomous step(s) for "${currentTask.goal}".`,
          updatedAt: new Date().toISOString(),
        };
        setActiveAutonomousTask(currentTask);
        syncServerTask(null);
      } catch (err) {
        const msg = safeUiText(err, 'Autonomous task encountered an error.');
        currentTask = {
          ...currentTask,
          status: 'failed',
          summary: msg,
          updatedAt: new Date().toISOString(),
        };
        setActiveAutonomousTask(currentTask);
        syncServerTask(null);
        await persistMessage({
          threadId,
          role: 'assistant',
          content: msg,
          modelUsed: 'autonomous-agent',
          source: 'dashboard',
        });
      }
    },
    [generateAiImageToVisualHub, laptopHealth.online, laptopHealth.platform, profile.language, settings.emergencyStopActive, threadId]
  );
  runAutonomousTaskRef.current = runAutonomousTask;

  const runImmediateCommand = async (
    commandText: string,
    source: ChatMessage['source']
  ) => {
    const result = await executeDirectCommand(commandText, {
      language: profile.language,
      source,
      allowBrowserControl: settings.allowBrowserControl,
      allowFileManager: settings.allowFileManager,
      allowTerminalExec: settings.allowTerminalExec,
      allowMouseKeyboard: settings.allowMouseKeyboard,
      emergencyStopActive: settings.emergencyStopActive,
      settings,
      desktopOnline: laptopHealth.online,
      onNavigateView: (view, sec) => {
        if (sec) setSettingsSection(sec);
        setActiveView(view);
      },
      onStopVoice: () => {
        voiceToggleRef.current();
      },
      onClearChat: () => {
        setThreadId(makeId('thread'));
        setRightTab('chats');
      },
      onGenerateImage: (prompt) => generateAiImageToVisualHub(prompt),
    });
    if (result.handled) {
      if (result.pendingConfirmation) {
        await handleDispatchTask(
          result.taskTitle || result.pendingConfirmation.title,
          result.taskDetail || result.pendingConfirmation.description,
          source === 'whatsapp' ? 'whatsapp' : result.pendingConfirmation.actionType,
          true,
          result.pendingConfirmation
        );
      } else if (result.taskTitle) {
        await handleDispatchTask(
          result.taskTitle,
          result.taskDetail || commandText,
          source === 'whatsapp' ? 'whatsapp' : result.actionType || 'pc_control',
          false
        );
      }
      if (result.screenshotBase64) {
        setLaptopScreenshotPreview(result.screenshotBase64);
        setActiveView('skills');
      }
      if (result.openFolder && result.openFolder !== 'Gallery') {
        setPcExplorerFolder(result.openFolder);
      }
    }
    return result;
  };

  const processVoiceCommandRef = useRef<
    (
      text: string,
      streamHooks?: { onSentenceChunk?: (sentence: string) => void }
    ) => Promise<{
      replyText: string;
      speakUrduText?: string;
      modelUsed?: string;
      links?: ChatMessage['groundingLinks'];
      visualPayload?: VisualPayload;
      streamedSpeechUsed?: boolean;
    } | null>
  >(async () => null);

  // Shared Inline + Voice Studio Controller (All Languages + Spoken Output)
  const voice = useSentexVoice({
    voiceGender: profile.voiceGender,
    voiceName: normalizeGeminiVoiceName(profile.voiceGender, profile.voiceName),
    voiceSpeed: profile.voiceSpeed || 1,
    language: profile.language,
    wakeWordEnabled: Boolean(profile.wakeWordEnabled),
    selectedGeminiModel: selectedGeminiModel || 'gemini-4-hydrogen',
    customAssistant: activeCustomAssistant,
    memories: memories.map((m) => ({
      title: m.title,
      content: m.content,
      category: m.category,
    })),
    notes: notes.map((n) => ({ title: n.title, content: n.content })),
    permissions: {
      allowBrowserControl: settings.allowBrowserControl,
      allowFileManager: settings.allowFileManager,
      allowTerminalExec: settings.allowTerminalExec,
      allowMouseKeyboard: settings.allowMouseKeyboard,
      emergencyStopActive: settings.emergencyStopActive,
    },
    onUpdatePrefs: handleUpdateProfile,
    onLogEvent: (a, d) => {
      void logEvent(a, d, 'voice');
    },
    onInterimTranscript: (interimText) => {
      const cleaned = interimText.trim();
      if (cleaned) {
        setRightTab('chats');
        setChatInput((prev) => {
          if (!prev || prev === lastVoiceSyncedDraftRef.current) {
            lastVoiceSyncedDraftRef.current = cleaned;
            return cleaned;
          }
          return prev;
        });
        if (cleaned !== lastChatLogRef.current) {
          lastChatLogRef.current = cleaned;
          voiceLogFnRef.current?.('CHAT', `Chat input synced (interim): "${cleaned.slice(0, 80)}"`);
        }
      } else {
        setChatInput((prev) => {
          if (prev && prev === lastVoiceSyncedDraftRef.current) {
            lastVoiceSyncedDraftRef.current = '';
            return '';
          }
          return prev;
        });
        lastChatLogRef.current = '';
      }
    },
    onFinalTranscript: (finalText) => {
      const cleaned = finalText.trim();
      setRightTab('chats');
      setChatInput((prev) => {
        if (!prev || prev === lastVoiceSyncedDraftRef.current) {
          lastVoiceSyncedDraftRef.current = '';
          return '';
        }
        return prev;
      });
      lastChatLogRef.current = '';
      if (cleaned) {
        voiceLogFnRef.current?.(
          'CHAT',
          `Final voice transcript synced to chat message & Brain Core: "${cleaned.slice(0, 90)}"`
        );
      }
    },
    onProcessCommand: (text, streamHooks) => processVoiceCommandRef.current(text, streamHooks),
    onExecuteDirectCommand: (text) => runImmediateCommand(text, 'voice'),
    onGenerateImage: (prompt) => generateAiImageToVisualHub(prompt),
    onPendingExternalUrl: (action) => setPendingLaunch(action),
    onPendingConfirmation: (conf) => {
      void handleDispatchTask(conf.title, conf.description, conf.actionType, true, conf);
    },
    onLaptopScreenshot: (b64) => {
      setLaptopScreenshotPreview(b64);
      setActiveView('skills');
    },
    onConversationTurn: (userText, assistantText, modelUsed, links, visualPayload) => {
      setRightTab('chats');
      const { cleanText } = stripActionTags(assistantText);
      void persistMessage({
        threadId,
        role: 'user',
        content: userText,
        source: 'voice',
      });
      void persistMessage({
        threadId,
        role: 'assistant',
        content: cleanText || assistantText,
        modelUsed,
        source: 'voice',
        groundingLinks: links && links.length > 0 ? links : undefined,
        visualPayload,
      });
    },
  });
  voiceToggleRef.current = voice.toggleSession;
  voiceLogFnRef.current = voice.logVoiceEvent;

  // Run one-off AI prompt (for Developer Mode, Multi-Agent, Automation runs)
  const runStandalonePrompt = async (
    prompt: string,
    mode: ChatMode = 'balanced'
  ): Promise<string> => {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: prompt }],
        model: selectedGeminiModel || 'gemini-4-hydrogen',
        mode,
        language: profile.language,
        memories: memories.map((m) => ({
          title: m.title,
          content: m.content,
          category: m.category,
        })),
        notes: notes.map((n) => ({ title: n.title, content: n.content })),
        customAssistant: activeCustomAssistant || undefined,
      }),
    });
    const data = (await res.json()) as { text?: string; error?: string };
    if (!res.ok) throw new Error(data.error || 'AI execution failed');
    const execRes = await executeAsyncActionTags(
      data.text || '',
      'dashboard',
      {
        allowBrowserControl: settings.allowBrowserControl,
        allowFileManager: settings.allowFileManager,
        allowTerminalExec: settings.allowTerminalExec,
        allowMouseKeyboard: settings.allowMouseKeyboard,
        emergencyStopActive: settings.emergencyStopActive,
      },
      (imgPrompt) => generateAiImageToVisualHub(imgPrompt)
    );
    if (execRes.pendingExternalUrl) setPendingLaunch(execRes.pendingExternalUrl);
    if (execRes.pendingConfirmation) {
      await handleDispatchTask(
        execRes.pendingConfirmation.title,
        execRes.pendingConfirmation.description,
        execRes.pendingConfirmation.actionType,
        true,
        execRes.pendingConfirmation
      );
    }
    if (execRes.screenshotBase64) {
      setLaptopScreenshotPreview(execRes.screenshotBase64);
      setActiveView('skills');
    }
    return execRes.cleanText;
  };

  // Unified Brain Core Engine (Shared by both Text Chat and Voice Assistant)
  const executeBrainCoreCommand = async (
    rawText: string,
    source: ChatMessage['source'],
    streamHooks?: { onSentenceChunk?: (sentence: string) => void }
  ): Promise<{
    replyText: string;
    speakUrduText?: string;
    modelUsed?: string;
    links?: ChatMessage['groundingLinks'];
    visualPayload?: VisualPayload;
    streamedSpeechUsed?: boolean;
  }> => {
    const text = rawText.trim();
    setRightTab('chats');

    const lower = text.toLowerCase();
    if (
      lower.includes('set male agent') ||
      lower.includes('set female agent') ||
      lower === 'male agent' ||
      lower === 'female agent'
    ) {
      const nextGender: 'male' | 'female' = lower.includes('female') ? 'female' : 'male';
      const nextVoice = nextGender === 'female' ? 'Kore' : 'Charon';
      await handleUpdateProfile({ voiceGender: nextGender, voiceName: nextVoice });
      await logEvent('Voice Agent Switched', `${nextGender} agent (${nextVoice})`, 'voice');
      await persistMessage({ threadId, role: 'user', content: text, source });
      const switchReply =
        profile.language === 'en'
          ? nextGender === 'female'
            ? 'Female voice agent (Kore) is now active.'
            : 'Male voice agent (Charon) is now active.'
          : nextGender === 'female'
            ? 'Female voice agent (Kore) activate ho gaya hai.'
            : 'Male voice agent (Charon) activate ho gaya hai.';
      const activeModelLabel = selectedGeminiModel || 'gemini-4-hydrogen';
      await persistMessage({
        threadId,
        role: 'assistant',
        content: switchReply,
        modelUsed: activeModelLabel,
        source,
      });
      return { replyText: switchReply, modelUsed: activeModelLabel };
    }

    // Immediate single-command execution (websites, searches, folders, files, laptop apps, navigation)
    const directResult = await runImmediateCommand(text, source);
    if (directResult.handled) {
      if (directResult.pendingExternalUrl) {
        setPendingLaunch(directResult.pendingExternalUrl);
      }
      await persistMessage({ threadId, role: 'user', content: text, source });
      const directReply = directResult.replyText || 'Kaam mukammal ho gaya.';
      await persistMessage({
        threadId,
        role: 'assistant',
        content: directReply,
        modelUsed: 'instant-action',
        source,
        groundingLinks: directResult.links,
        visualPayload: directResult.visualPayload,
      });
      if (directResult.autonomousGoal) {
        void runAutonomousTask(directResult.autonomousGoal);
      }
      return {
        replyText: directReply,
        speakUrduText: directResult.speakUrduText,
        modelUsed: 'instant-action',
        links: directResult.links,
        visualPayload: directResult.visualPayload,
      };
    }

    // Auto-capture "Remember this" / "yaad rakhna"
    if (
      lower.includes('remember this') ||
      lower.includes('yaad rakhna') ||
      lower.includes('save to memory')
    ) {
      const cleaned = text
        .replace(/sentex[,\s]*/i, '')
        .replace(/remember this[:\s]*/i, '')
        .replace(/ye baat yaad rakhna[:\s]*/i, '')
        .replace(/yaad rakhna[:\s]*/i, '')
        .trim();
      if (cleaned) {
        await handleAddMemory({
          title: cleaned.slice(0, 56),
          content: cleaned,
          category: 'instruction',
          tier: 'long_term',
          pinned: true,
        });
      }
    }

    const attachmentToSend = source === 'voice' ? null : mediaAttachment;
    if (source !== 'voice') {
      setMediaAttachment(null);
    }

    await persistMessage({
      threadId,
      role: 'user',
      content: text,
      source,
      attachmentSummary: attachmentToSend ? `Attached: ${attachmentToSend.name}` : undefined,
    });

    // Optional geolocation for Google Maps mode
    let location: { latitude: number; longitude: number } | undefined;
    if (chatMode === 'maps' && navigator.geolocation) {
      location = await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) =>
            resolve({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            }),
          () => resolve(undefined),
          { timeout: 2500 }
        );
      });
    }

    const history = messages
      .filter((m) => m.threadId === threadId)
      .slice(-12)
      .map((m) => ({
        role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: m.content,
      }));

    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [...history, { role: 'user', content: text }],
        model: selectedGeminiModel || 'gemini-4-hydrogen',
        mode: source === 'voice' && chatMode === 'deep' ? 'fast' : chatMode,
        voiceMode: source === 'voice',
        stream: true,
        language: profile.language,
        memories: memories.map((m) => ({
          title: m.title,
          content: m.content,
          category: m.category,
        })),
        notes: notes.map((n) => ({ title: n.title, content: n.content })),
        location,
        attachment: attachmentToSend
          ? {
              data: attachmentToSend.base64,
              mimeType: attachmentToSend.mimeType,
              name: attachmentToSend.name,
            }
          : undefined,
        customAssistant: activeCustomAssistant || undefined,
      }),
    });

    type ChatApiPayload = {
      text?: string;
      modelUsed?: string;
      groundingLinks?: ChatMessage['groundingLinks'];
      visualPayload?: VisualPayload;
      error?: string;
    };

    let data: ChatApiPayload = {};
    const contentType = res.headers.get('content-type') || '';

    let streamedSpeechUsed = false;
    let sentenceBuffer = '';
    const canStreamVoiceChunks = Boolean(streamHooks?.onSentenceChunk) && profile.language !== 'roman-ur';

    if (res.ok && contentType.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let accumulated = '';
      setStreamingReply('');

      const flushReadySentences = (forceAll = false) => {
        if (!canStreamVoiceChunks || !streamHooks?.onSentenceChunk) return;
        const fenceCount = (accumulated.match(/```/g) || []).length;
        if (fenceCount % 2 === 1 && !forceAll) return;
        const openTags = (accumulated.match(/\[\[/g) || []).length;
        const closeTags = (accumulated.match(/\]\]/g) || []).length;
        if (openTags > closeTags && !forceAll) return;

        if (forceAll) {
          const finalClean = stripActionTags(sentenceBuffer).cleanText.trim();
          if (finalClean) {
            streamHooks.onSentenceChunk(finalClean);
            streamedSpeechUsed = true;
          }
          sentenceBuffer = '';
          return;
        }

        while (true) {
          const match = sentenceBuffer.match(/^([\s\S]*?[.!?؟۔\n])(?:\s+|$)/);
          if (!match) break;
          const chunk = stripActionTags(match[1]).cleanText.trim();
          sentenceBuffer = sentenceBuffer.slice(match[0].length);
          if (chunk.length >= 6) {
            streamHooks.onSentenceChunk(chunk);
            streamedSpeechUsed = true;
          }
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          const lines = sseBuffer.split(/\r?\n/);
          sseBuffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr || jsonStr === '[DONE]') continue;
            let ev: Record<string, any> | null = null;
            try {
              ev = JSON.parse(jsonStr) as Record<string, any>;
            } catch {
              continue;
            }
            if (ev.type === 'delta' && typeof ev.delta === 'string') {
              accumulated += ev.delta;
              sentenceBuffer += ev.delta;
              setStreamingReply(accumulated);
              flushReadySentences(false);
            } else if (ev.type === 'done') {
              data = {
                text: typeof ev.text === 'string' ? ev.text : accumulated,
                modelUsed: typeof ev.modelUsed === 'string' ? ev.modelUsed : undefined,
                groundingLinks: Array.isArray(ev.groundingLinks) ? ev.groundingLinks : undefined,
                visualPayload: ev.visualPayload as VisualPayload | undefined,
              };
            } else if (ev.type === 'error') {
              throw new Error(typeof ev.error === 'string' ? ev.error : 'AI response stream failed.');
            }
          }
        }
        flushReadySentences(true);
      } finally {
        setStreamingReply('');
      }

      if (!data.text && accumulated) {
        data.text = accumulated;
      }
    } else {
      data = (await res.json().catch(() => ({}))) as ChatApiPayload;
      if (!res.ok) {
        throw new Error(data.error || `AI service returned HTTP ${res.status}`);
      }
    }

    const {
      cleanText,
      speakUrduText,
      links: actionLinks,
      pendingExternalUrl,
      pendingConfirmation,
      screenshotBase64,
      autonomousGoal,
      openFolder,
      visualPayload,
    } = await executeAsyncActionTags(
      data.text || '',
      source,
      {
        allowBrowserControl: settings.allowBrowserControl,
        allowFileManager: settings.allowFileManager,
        allowTerminalExec: settings.allowTerminalExec,
        allowMouseKeyboard: settings.allowMouseKeyboard,
        emergencyStopActive: settings.emergencyStopActive,
      },
      (imgPrompt) => {
        // Run image generation asynchronously in background so text response & voice reply are never delayed
        void generateAiImageToVisualHub(imgPrompt).then((outcome) => {
          if (outcome.ok) {
            void persistMessage({
              threadId,
              role: 'assistant',
              content: `Image ready for "${imgPrompt}" and saved to Pictures & Visual Hub.`,
              modelUsed: outcome.modelUsed || 'image-gen',
              source,
            });
          }
        });
        return Promise.resolve({
          ok: true,
          prompt: imgPrompt,
          providerName: 'Visual Hub (generating in background)',
        });
      }
    );
    if (pendingExternalUrl) {
      setPendingLaunch(pendingExternalUrl);
    }
    if (pendingConfirmation) {
      await handleDispatchTask(
        pendingConfirmation.title,
        pendingConfirmation.description,
        source === 'whatsapp' ? 'whatsapp' : pendingConfirmation.actionType,
        true,
        pendingConfirmation
      );
    }
    if (screenshotBase64) {
      setLaptopScreenshotPreview(screenshotBase64);
      setActiveView('skills');
    }
    if (openFolder) {
      if (openFolder === 'Gallery') {
        setVisualHubSection('gallery');
        setActiveView('visual_hub');
      } else {
        setPcExplorerFolder(openFolder);
        setActiveView('skills');
      }
    }
    if (autonomousGoal) {
      void runAutonomousTask(autonomousGoal);
    }
    const combinedLinks = [
      ...(data.groundingLinks || []),
      ...actionLinks,
    ];
    const resolvedVisualPayload = visualPayload || data.visualPayload;

    const id = makeId('msg');
    if (combinedLinks.length > 0) {
      localLinksByMsgRef.current.set(id, combinedLinks);
    }
    if (resolvedVisualPayload) {
      localVisualPayloadsByMsgRef.current.set(id, resolvedVisualPayload);
    }
    const replyContent = cleanText || 'Done.';
    const assistantMsg: ChatMessage = {
      id,
      userId: user?.uid || 'local',
      threadId,
      role: 'assistant',
      content: replyContent,
      modelUsed: data.modelUsed,
      source,
      groundingLinks: combinedLinks.length > 0 ? combinedLinks : undefined,
      visualPayload: resolvedVisualPayload,
      createdAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, assistantMsg]);
    if (user) {
      void setDoc(doc(db, 'users', user.uid, 'messages', id), {
        userId: user.uid,
        threadId,
        role: 'assistant',
        content: assistantMsg.content.slice(0, 20000),
        ...(assistantMsg.modelUsed ? { modelUsed: assistantMsg.modelUsed } : {}),
        source,
        createdAt: serverTimestamp(),
      }).catch((err) => {
        handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/messages/${id}`);
      });
    }

    return {
      replyText: replyContent,
      speakUrduText,
      modelUsed: data.modelUsed,
      links: combinedLinks.length > 0 ? combinedLinks : undefined,
      visualPayload: resolvedVisualPayload,
      streamedSpeechUsed,
    };
  };

  processVoiceCommandRef.current = async (voiceText: string, streamHooks) => {
    setSendingChat(true);
    try {
      return await executeBrainCoreCommand(voiceText, 'voice', streamHooks);
    } catch (err) {
      await persistMessage({
        threadId,
        role: 'assistant',
        content: safeUiText(err, 'Unable to reach SENTEX AI backend.'),
        source: 'voice',
      });
      throw err;
    } finally {
      setSendingChat(false);
    }
  };

  // Main Chat Send Handler
  const handleSendChat = async (
    overrideText?: string,
    source: ChatMessage['source'] = 'dashboard'
  ) => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || sendingChat || sendingChatRef.current) return;
    sendingChatRef.current = true;
    if (!overrideText) setChatInput('');

    if (voice.connected && !voice.muted) {
      voice.unlockSpeech();
    }

    setSendingChat(true);
    try {
      const outcome = await executeBrainCoreCommand(text, source);
      if (voice.connected && !voice.muted && outcome.replyText && !outcome.streamedSpeechUsed) {
        void voice.speakText(outcome.replyText, undefined, undefined, outcome.speakUrduText);
      }
    } catch (err) {
      await persistMessage({
        threadId,
        role: 'assistant',
        content: safeUiText(err, 'Unable to reach SENTEX AI backend.'),
        source,
      });
    } finally {
      sendingChatRef.current = false;
      setSendingChat(false);
    }
  };

  // Speak a chat message aloud in Urdu (or configured language) with male/female voice
  const handleSpeakMessage = async (msg: ChatMessage) => {
    voice.unlockSpeech();
    setSpeakingMessageId(msg.id);
    try {
      const { cleanText, speakUrduText } = extractAndRunActionTags(msg.content);
      await voice.speakText(cleanText || msg.content, undefined, undefined, speakUrduText);
    } finally {
      setSpeakingMessageId(null);
    }
  };

  // Media Link File Drop / Upload Handler
  const handleMediaFile = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const [header, b64] = dataUrl.split(',');
      const mime = header?.match(/data:(.*?);/)?.[1] || file.type || 'application/octet-stream';
      setMediaAttachment({
        name: file.name,
        mimeType: mime,
        base64: b64 || '',
        previewUrl: mime.startsWith('image/') ? dataUrl : undefined,
      });
      setMediaStandby(false);
    };
    reader.readAsDataURL(file);
  };

  // Export full backup JSON
  const handleExportBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      profile,
      settings,
      memories,
      assistants: assistants.map(({ encryptedApiKey: _omit, ...rest }) => rest),
      automations,
      notes,
      tasks,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sentex_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Build SVG CPU waveform polyline
  const cpuChartPoints = useMemo(() => {
    const vals = cpuHistory.length > 1 ? cpuHistory : [30, 35];
    const w = 220;
    const h = 48;
    const step = w / Math.max(1, vals.length - 1);
    const pts = vals.map((v, i) => {
      const x = i * step;
      const y = h - Math.min(h - 4, Math.max(4, (v / 100) * h));
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return {
      line: pts.join(' '),
      area: `0,${h} ${pts.join(' ')} ${w},${h}`,
    };
  }, [cpuHistory]);

  const threadMessages = messages.filter((m) => m.threadId === threadId);

  return (
    <div className="min-h-screen bg-[#020A0C] sentex-grid-bg text-[#FFFFFF] flex flex-col overflow-x-hidden">
      {/* TOP NAVIGATION BAR */}
      <header className="h-14 px-4 border-b border-[#00D8E8]/25 bg-[#020A0C]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setMenuOpen((o) => !o)}
            className="p-2 rounded-full hover:bg-[#0E4A52]/70 text-[#00F0FF] transition-colors"
            aria-label="Open SENTEX modules menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            onClick={() => setActiveView('overview')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <SentexHexLogo className="w-7 h-7" />
            <span className="font-display text-lg font-bold tracking-wider text-[#FFFFFF]">
              {profile.workspaceName || 'SENTEX'}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-[#0E4A52]/80 border border-[#00D8E8]/50 text-[10px] font-mono-tabular font-semibold text-[#00F0FF]">
              v2.0
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {settings.emergencyStopActive && (
            <button
              onClick={() => void handleUpdateSettings({ emergencyStopActive: false })}
              title="Click to resume after Emergency Stop"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-950/80 border border-red-500/70 text-xs font-semibold text-red-200 whitespace-nowrap hover:bg-red-900/80 transition-colors"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              EMERGENCY STOP · RESUME
            </button>
          )}

          {backendHealth.ok && backendHealth.geminiConfigured && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#062126]/80 border border-[#00E676]/40 text-[11px] font-medium text-[#00E676] whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-[#00E676]" />
              Ready
            </span>
          )}

          {user ? (
            <button
              onClick={signOutUser}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#00D8E8]/45 bg-[#0E4A52]/80 hover:border-red-400 text-xs text-[#FFFFFF] whitespace-nowrap transition-colors"
              title={`Signed in as ${user.email}`}
            >
              <LogOut className="w-3.5 h-3.5 text-[#00F0FF]" />
              <span className="hidden md:inline max-w-[110px] truncate">{profile.displayName}</span>
            </button>
          ) : (
            <button
              onClick={signInWithGoogle}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/70 text-[#FFFFFF] text-xs font-semibold shadow-[0_0_18px_rgba(0,216,232,0.28)] transition-all whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5 text-[#00F0FF]" />
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Slide-out Module Drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 flex">
          <div className="w-72 bg-[#062126]/95 backdrop-blur-xl border-r border-[#00D8E8]/45 p-4 space-y-1.5 shadow-2xl overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#00D8E8]/25">
              <div className="flex items-center gap-2">
                <SentexHexLogo className="w-5 h-5" />
                <span className="font-display text-sm font-semibold text-[#FFFFFF]">
                  SENTEX OS Modules
                </span>
              </div>
              <button
                onClick={() => setMenuOpen(false)}
                className="p-1 text-[#7CC4CB] hover:text-[#FFFFFF]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {[
              { id: 'overview', label: 'Intelligence Workspace', icon: Cpu },
              { id: 'voice', label: 'Voice Conversation (Live)', icon: Mic },
              { id: 'memory', label: 'Memory Center', icon: Brain },
              { id: 'skills', label: 'PC Control & File Manager', icon: FolderOpen },
            ].map((nav) => {
              const Icon = nav.icon;
              return (
                <button
                  key={nav.id}
                  onClick={() => {
                    setActiveView(nav.id as SentexView);
                    setMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2 rounded-full text-xs transition-colors ${
                    activeView === nav.id
                      ? 'bg-[#0E4A52] border border-[#00F0FF]/70 text-[#00F0FF] font-semibold'
                      : 'text-[#7CC4CB] hover:bg-[#0E4A52]/60 hover:text-[#FFFFFF]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {nav.label}
                </button>
              );
            })}

            {/* VISUAL HUB SIDEBAR SECTION */}
            <div className="pt-2 pb-1">
              <button
                onClick={() => setVisualHubMenuOpen((o) => !o)}
                className="w-full flex items-center justify-between px-3 py-1.5 rounded-full text-[11px] font-display font-bold tracking-wider uppercase text-[#00F0FF] hover:bg-[#0E4A52]/50"
              >
                <span className="inline-flex items-center gap-2">
                  <ImageIcon className="w-3.5 h-3.5" />
                  VISUAL HUB
                </span>
                {visualHubMenuOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>

              {visualHubMenuOpen && (
                <div className="mt-1 ml-2 pl-2 border-l border-[#00D8E8]/30 space-y-1">
                  {[
                    { id: 'gallery' as VisualHubSection, label: 'Gallery', icon: LayoutGrid },
                    { id: 'images' as VisualHubSection, label: 'Images', icon: ImageIcon },
                    { id: 'videos' as VisualHubSection, label: 'Videos', icon: Video },
                    { id: 'ai_creation' as VisualHubSection, label: 'AI Creation', icon: Sparkles },
                    { id: 'recent' as VisualHubSection, label: 'Recent Media', icon: Clock },
                    { id: 'favorites' as VisualHubSection, label: 'Favorites', icon: Star },
                  ].map((sub) => {
                    const SubIcon = sub.icon;
                    const isSubActive =
                      activeView === 'visual_hub' && visualHubSection === sub.id;
                    return (
                      <button
                        key={sub.id}
                        onClick={() => {
                          setVisualHubSection(sub.id);
                          setActiveView('visual_hub');
                          setMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-full text-xs transition-colors ${
                          isSubActive
                            ? 'bg-[#0E4A52] border border-[#00F0FF]/65 text-[#FFFFFF] font-semibold'
                            : 'text-[#7CC4CB] hover:bg-[#0E4A52]/60 hover:text-[#FFFFFF]'
                        }`}
                      >
                        <SubIcon className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
                        {sub.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-[#00D8E8]/25 space-y-1">
              {[
                { id: 'automation', label: 'Automation Studio', icon: GitBranch },
                { id: 'knowledge', label: 'Knowledge Hub', icon: BookOpen },
                { id: 'developer', label: 'Developer Mode', icon: Code2 },
                { id: 'multi_agent', label: 'Multi-Agent Grid', icon: Network },
                { id: 'settings', label: 'Settings', icon: SettingsIcon },
              ].map((nav) => {
                const Icon = nav.icon;
                return (
                  <button
                    key={nav.id}
                    onClick={() => {
                      setActiveView(nav.id as SentexView);
                      setMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3.5 py-2 rounded-full text-xs transition-colors ${
                      activeView === nav.id
                        ? 'bg-[#0E4A52] border border-[#00F0FF]/70 text-[#00F0FF] font-semibold'
                        : 'text-[#7CC4CB] hover:bg-[#0E4A52]/60 hover:text-[#FFFFFF]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {nav.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex-1 bg-[#020A0C]/75 backdrop-blur-[2px]" onClick={() => setMenuOpen(false)} />
        </div>
      )}

      {/* VOICE QUICK-LAUNCH BAR */}
      {pendingLaunch && (
        <div className="mx-3 mt-3 px-4 py-2.5 rounded-2xl bg-[#062126] border border-[#00D8E8]/55 shadow-sm flex flex-wrap items-center justify-between gap-3 z-20">
          <div className="flex items-center gap-2.5 text-xs text-[#FFFFFF]">
            <Globe className="w-4 h-4 text-[#00F0FF] shrink-0" />
            <span>
              Ready to open{' '}
              <strong className="text-[#00F0FF]">{pendingLaunch.title}</strong>:
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={pendingLaunch.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setPendingLaunch(null)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/60 text-[#FFFFFF] text-xs font-semibold transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#00F0FF]" />
              Open {pendingLaunch.title}
            </a>
            <button
              onClick={() => setPendingLaunch(null)}
              className="p-1.5 rounded-full text-[#7CC4CB] hover:text-[#FFFFFF]"
              aria-label="Dismiss quick launch bar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* SENSITIVE LAPTOP ACTION CONFIRMATION BAR */}
      {pendingApprovalBanner && (
        <div className="mx-3 mt-3 px-4 py-2.5 rounded-2xl bg-amber-950/65 border border-amber-500/55 shadow-sm flex flex-wrap items-center justify-between gap-3 z-20">
          <div className="flex items-center gap-2.5 text-xs text-amber-100">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong className="text-amber-300">{pendingApprovalBanner.confirmation.title}:</strong>{' '}
              {pendingApprovalBanner.confirmation.description}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              disabled={executingApproval}
              onClick={() => {
                const matched = tasks.find((t) => t.id === pendingApprovalBanner.taskId) || {
                  id: pendingApprovalBanner.taskId,
                  userId: user?.uid || 'local',
                  title: pendingApprovalBanner.confirmation.title,
                  command: pendingApprovalBanner.confirmation.description,
                  actionType: pendingApprovalBanner.confirmation.actionType,
                  status: 'awaiting_approval' as const,
                  requiresApproval: true,
                  progress: 25,
                };
                void handleApproveTask(matched, true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/70 text-white text-xs font-semibold transition-colors disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5 text-[#00F0FF]" />
              {executingApproval ? 'Executing...' : 'Approve & Execute'}
            </button>
            <button
              disabled={executingApproval}
              onClick={() => {
                const matched = tasks.find((t) => t.id === pendingApprovalBanner.taskId) || {
                  id: pendingApprovalBanner.taskId,
                  userId: user?.uid || 'local',
                  title: pendingApprovalBanner.confirmation.title,
                  command: pendingApprovalBanner.confirmation.description,
                  actionType: pendingApprovalBanner.confirmation.actionType,
                  status: 'awaiting_approval' as const,
                  requiresApproval: true,
                  progress: 25,
                };
                void handleApproveTask(matched, false);
              }}
              className="px-3.5 py-1.5 rounded-full bg-[#020A0C] border border-amber-500/40 hover:bg-amber-900/40 text-xs text-amber-200 transition-colors"
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {/* ACTIVE AUTONOMOUS LAPTOP TASK BANNER */}
      {activeAutonomousTask && (
        <div className="mx-3 mt-3 px-4 py-2.5 rounded-2xl bg-[#062126]/90 border border-[#00D8E8]/60 shadow-[0_0_20px_rgba(0,216,232,0.14)] flex flex-wrap items-center justify-between gap-3 z-20">
          <div className="flex-1 min-w-[220px] space-y-1">
            <div className="flex items-center gap-2 text-xs">
              {activeAutonomousTask.status === 'completed' ? (
                <CheckCircle2 className="w-4 h-4 text-[#00E676] shrink-0" />
              ) : (
                <Zap className="w-4 h-4 text-[#00F0FF] shrink-0" />
              )}
              <span className="font-semibold text-[#FFFFFF] truncate">
                Autonomous Task: {activeAutonomousTask.goal}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 text-[10px] font-mono-tabular uppercase text-[#00F0FF]">
                {activeAutonomousTask.status.replace('_', ' ')} ·{' '}
                {Math.min(activeAutonomousTask.history.length, Math.max(1, activeAutonomousTask.planSteps.length))}/
                {Math.max(1, activeAutonomousTask.planSteps.length)}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#020A0C] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] transition-all"
                style={{
                  width: `${
                    activeAutonomousTask.status === 'completed'
                      ? 100
                      : Math.min(
                          95,
                          Math.max(
                            12,
                            Math.round(
                              (activeAutonomousTask.history.length /
                                Math.max(1, activeAutonomousTask.planSteps.length)) *
                                100
                            )
                          )
                        )
                  }%`,
                }}
              />
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(activeAutonomousTask.status === 'running' ||
              activeAutonomousTask.status === 'awaiting_approval') ? (
              <button
                onClick={stopAutonomousTask}
                className="px-3.5 py-1.5 rounded-full bg-red-950/80 border border-red-500/60 hover:bg-red-900/80 text-xs font-semibold text-red-200 transition-colors"
              >
                Stop Task
              </button>
            ) : (
              <button
                onClick={() => setActiveAutonomousTask(null)}
                className="px-3 py-1 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 text-xs text-[#FFFFFF]"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {/* MAIN 3-COLUMN WORKSPACE */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 min-h-0">
        {/* LEFT SIDEBAR: MEDIA LINK & SYSTEM FEED */}
        {!chatMaximized && (
          <aside className="lg:col-span-3 xl:col-span-2 sentex-panel rounded-2xl p-3.5 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              {/* MEDIA LINK */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-display font-semibold tracking-wider text-[#FFFFFF]">
                    <Sparkles className="w-3.5 h-3.5 text-[#00F0FF]" />
                    MEDIA LINK
                  </div>
                  <button
                    onClick={() => {
                      setVisualHubSection('gallery');
                      setActiveView('visual_hub');
                    }}
                    className="text-xs text-[#7CC4CB] hover:text-[#00F0FF]"
                    title="Open Visual Hub"
                  >
                    •••
                  </button>
                </div>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleMediaFile(e.dataTransfer.files?.[0]);
                  }}
                  className="rounded-xl border border-[#00D8E8]/35 bg-[#062126]/85 p-3 space-y-2.5"
                >
                  <button
                    type="button"
                    onClick={() => mediaInputRef.current?.click()}
                    className="w-full py-4 flex flex-col items-center justify-center gap-1.5 text-center rounded-lg border border-dashed border-[#00D8E8]/40 hover:border-[#00F0FF] transition-colors bg-[#020A0C]/60"
                  >
                    {mediaAttachment?.previewUrl ? (
                      <img
                        src={mediaAttachment.previewUrl}
                        alt={mediaAttachment.name}
                        referrerPolicy="no-referrer"
                        className="h-16 w-full object-contain rounded"
                      />
                    ) : (
                      <Camera className="w-7 h-7 text-[#00F0FF]" />
                    )}
                    <span className="text-[11px] text-[#7CC4CB] truncate max-w-full px-2">
                      {mediaAttachment ? mediaAttachment.name : 'or drag & drop'}
                    </span>
                  </button>

                  <input
                    ref={mediaInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => handleMediaFile(e.target.files?.[0])}
                  />

                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      onClick={() => {
                        if (mediaAttachment) {
                          setVisualHubSection('gallery');
                          setActiveView('visual_hub');
                        } else {
                          setMediaStandby((s) => !s);
                        }
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/55 text-[11px] font-semibold text-[#FFFFFF] hover:bg-[#13606B] whitespace-nowrap shadow-[0_0_12px_rgba(0,216,232,0.22)]"
                    >
                      <Play className="w-3 h-3 fill-current text-[#00F0FF]" />
                      {mediaAttachment ? 'READY' : mediaStandby ? 'STANDBY' : 'ACTIVE'}
                    </button>
                    <button
                      onClick={() => setActiveView('skills')}
                      className="p-1.5 rounded-full bg-[#062126] border border-[#00D8E8]/40 text-[#7CC4CB] hover:text-[#FFFFFF] hover:border-[#00F0FF]"
                      title="Open File Manager"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        if (mediaAttachment) {
                          navigator.clipboard?.writeText(mediaAttachment.name);
                        }
                      }}
                      className="p-1.5 rounded-full bg-[#062126] border border-[#00D8E8]/40 text-[#7CC4CB] hover:text-[#FFFFFF] hover:border-[#00F0FF]"
                      title="Copy attachment reference"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* SYSTEM FEED */}
              <div className="space-y-2.5 pt-2 border-t border-[#00D8E8]/25">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-display font-semibold tracking-wider text-[#FFFFFF]">
                    <Zap className="w-3.5 h-3.5 text-[#00F0FF]" />
                    SYSTEM FEED
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                      telemetryLive ? 'text-[#00E676]' : 'text-[#7CC4CB]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        telemetryLive ? 'bg-[#00E676]' : 'bg-[#7CC4CB]'
                      }`}
                    />
                    {telemetryLive ? 'LIVE' : 'STANDBY'}
                  </span>
                </div>

                {/* Processor Activity */}
                <div className="rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-[#00F0FF] font-semibold">
                    <span className="inline-flex items-center gap-1">
                      <Star className="w-3 h-3 text-[#00F0FF]" /> PROCESSOR ACTIVITY
                    </span>
                  </div>
                  <div>
                    <div className="font-display text-2xl font-bold text-[#FFFFFF] font-mono-tabular">
                      {telemetryLive ? `${telemetry.cpuPercent}%` : '—'}
                    </div>
                    <div className="text-[10px] tracking-wider text-[#7CC4CB] uppercase">
                      CPU USAGE · {telemetry.cpuCores} CORES
                    </div>
                  </div>

                  {/* Glowing Teal SVG CPU Area Waveform */}
                  <svg viewBox="0 0 220 48" className="w-full h-11 overflow-visible">
                    <defs>
                      <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#00F0FF" stopOpacity="0.45" />
                        <stop offset="100%" stopColor="#0E4A52" stopOpacity="0.06" />
                      </linearGradient>
                    </defs>
                    <polygon points={cpuChartPoints.area} fill="url(#cpuGrad)" />
                    <polyline
                      fill="none"
                      stroke="#00F0FF"
                      strokeWidth="2"
                      points={cpuChartPoints.line}
                    />
                  </svg>

                  <div className="flex items-center justify-between text-[10px] text-[#7CC4CB]">
                    <span>Normal Range</span>
                    <span className="font-mono-tabular text-[#00F0FF] font-medium">10% – 70%</span>
                  </div>
                </div>

                {/* Memory Bar */}
                <div className="rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-[#FFFFFF] font-medium">
                      <Cpu className="w-3.5 h-3.5 text-[#00F0FF]" />
                      Memory
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#FFFFFF]">
                      {telemetryLive ? `${telemetry.memPercent}%` : '—'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#7CC4CB]">
                    {telemetry.usedMemGb} / {telemetry.totalMemGb} GB
                  </div>
                  <div className="h-1.5 rounded-full bg-[#020A0C] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] transition-all"
                      style={{ width: `${telemetry.memPercent}%` }}
                    />
                  </div>
                </div>

                {/* Storage / Workspace Bar */}
                <div className="rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-[#FFFFFF] font-medium">
                      <HardDrive className="w-3.5 h-3.5 text-[#00F0FF]" />
                      Storage
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#00F0FF]">
                      {telemetry.workspaceFileCount} files
                    </span>
                  </div>
                  <div className="text-[11px] font-mono-tabular text-[#7CC4CB]">
                    {(telemetry.workspaceBytes / 1024).toFixed(1)} KB Workspace active
                  </div>
                  <div className="h-1.5 rounded-full bg-[#020A0C] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0E4A52] to-[#00F0FF]"
                      style={{
                        width: `${Math.min(100, Math.max(12, telemetry.workspaceFileCount * 8))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-[#00D8E8]/25 flex items-center justify-between text-[11px] text-[#7CC4CB]">
              <span>{profile.workspaceName || 'SENTEX'}</span>
              <span className="font-mono-tabular text-[#00F0FF] font-semibold">v2.0</span>
            </div>
          </aside>
        )}

        {/* CENTER WORKSPACE */}
        {!chatMaximized && (
          <section className="lg:col-span-5 xl:col-span-6 flex flex-col gap-3 min-w-0">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                {activeView !== 'overview' && (
                  <button
                    onClick={() => setActiveView('overview')}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#0E4A52] border border-[#00D8E8]/55 hover:border-[#00F0FF] text-xs font-medium text-[#FFFFFF]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 text-[#00F0FF]" />
                    Workspace
                  </button>
                )}
                <h1 className="font-display text-sm font-semibold tracking-[0.16em] text-[#FFFFFF] uppercase">
                  INTELLIGENCE WORKSPACE
                </h1>
              </div>
              <div className="text-xs text-[#7CC4CB] truncate max-w-[260px]">
                Engine:{' '}
                <span className="text-[#00F0FF] font-semibold">
                  {activeCustomAssistant
                    ? activeCustomAssistant.name
                    : `Gemini (${selectedGeminiModel || backendHealth.resolvedChatModel || 'gemini-4-hydrogen'})`}
                </span>
              </div>
            </div>

            {activeView === 'overview' && (
              <div className="flex-1 flex flex-col gap-3">
                {/* FEATURED AI MODULES + NEURAL LINES + BRAIN CORE */}
                <div className="sentex-panel rounded-2xl p-4 relative overflow-hidden">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center relative z-10">
                    {/* Featured AI Modules */}
                    <div className="md:col-span-5 space-y-2.5">
                      <div className="text-[11px] font-semibold tracking-wider text-[#FFFFFF] uppercase">
                        FEATURED AI MODULES
                      </div>

                      {[
                        {
                          id: 'memory' as SentexView,
                          title: 'Memory',
                          desc: 'Store & recall data',
                          icon: Brain,
                          highlight: true,
                        },
                        {
                          id: 'voice' as SentexView,
                          title: 'Soul',
                          desc: 'Live voice & reasoning',
                          icon: Sparkles,
                        },
                        {
                          id: 'skills' as SentexView,
                          title: 'Skills',
                          desc: 'PC & quick actions',
                          icon: Boxes,
                        },
                        {
                          id: 'settings' as SentexView,
                          title: 'Settings',
                          desc: 'Configure system',
                          icon: SettingsIcon,
                        },
                      ].map((mod) => {
                        const Icon = mod.icon;
                        return (
                          <button
                            key={mod.id}
                            onClick={() => {
                              if (mod.id === 'settings') {
                                setSettingsSection('create_assistant');
                              }
                              setActiveView(mod.id);
                            }}
                            className={`w-full flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-all ${
                              mod.highlight
                                ? 'sentex-panel-active'
                                : 'bg-[#062126]/85 border-[#00D8E8]/35 hover:border-[#00F0FF] hover:bg-[#0E4A52]/65'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-9 h-9 rounded-lg bg-[#0E4A52]/80 border border-[#00D8E8]/50 flex items-center justify-center text-[#00F0FF] shrink-0">
                                <Icon className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#FFFFFF]">
                                  {mod.title}
                                </div>
                                <div className="text-[11px] text-[#7CC4CB] truncate">
                                  {mod.desc}
                                </div>
                              </div>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
                          </button>
                        );
                      })}
                    </div>

                    {/* Glowing Teal Circuit Connectors (Desktop) */}
                    <div className="hidden md:flex md:col-span-1 items-center justify-center h-full">
                      <svg viewBox="0 0 60 220" className="w-full h-52 overflow-visible" aria-hidden="true">
                        <path d="M0 28 C 28 28, 28 110, 60 110" fill="none" stroke="#0E4A52" strokeWidth="1.6" strokeOpacity="0.85" />
                        <path d="M0 28 C 28 28, 28 110, 60 110" fill="none" stroke="#00F0FF" strokeWidth="1.8" className="sentex-circuit-trace" />
                        <path d="M0 82 C 26 82, 26 110, 60 110" fill="none" stroke="#0E4A52" strokeWidth="1.4" strokeOpacity="0.85" />
                        <path d="M0 138 C 26 138, 26 110, 60 110" fill="none" stroke="#0E4A52" strokeWidth="1.4" strokeOpacity="0.85" />
                        <path d="M0 192 C 28 192, 28 110, 60 110" fill="none" stroke="#0E4A52" strokeWidth="1.4" strokeOpacity="0.85" />
                        <circle cx="38" cy="110" r="4.5" fill="#00F0FF" />
                      </svg>
                    </div>

                    {/* BRAIN CORE */}
                    <div className="md:col-span-6 sentex-panel-active rounded-2xl p-6 flex items-center justify-center min-h-[268px]">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveView('overview');
                          setRightTab('chats');
                          setTimeout(() => {
                            chatInputRef.current?.focus();
                            chatInputRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'nearest',
                            });
                          }, 20);
                        }}
                        aria-label="Open SENTEX Chat"
                        title="Click to open SENTEX Chat"
                        className="rounded-full p-2 focus:outline-none focus:ring-2 focus:ring-[#00F0FF]/60 transition-transform duration-200 hover:scale-[1.04] active:scale-[0.98] cursor-pointer"
                      >
                        <BrainCoreSphere
                          status={
                            settings.emergencyStopActive
                              ? 'stopped'
                              : voice.connected
                                ? voice.aiSpeaking
                                  ? 'speaking'
                                  : voice.aiThinking
                                    ? 'thinking'
                                    : voice.isListening
                                      ? 'listening'
                                      : 'online'
                                : sendingChat
                                  ? 'thinking'
                                  : backendHealth.ok && backendHealth.geminiConfigured
                                    ? 'online'
                                    : 'stopped'
                          }
                          audioLevel={voice.muted ? 0 : voice.audioLevel}
                          size={210}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeView === 'voice' && (
              <VoiceStudio
                voiceGender={profile.voiceGender}
                voiceName={normalizeGeminiVoiceName(profile.voiceGender, profile.voiceName)}
                language={profile.language}
                wakeWordEnabled={Boolean(profile.wakeWordEnabled)}
                brainCoreModel={selectedGeminiModel || backendHealth.resolvedChatModel || 'gemini-4-hydrogen'}
                brainCoreOk={backendHealth.ok && backendHealth.geminiConfigured}
                onUpdatePrefs={handleUpdateProfile}
                voice={voice}
              />
            )}

            {activeView === 'memory' && (
              <MemoryCenter
                memories={memories}
                onAddMemory={handleAddMemory}
                onUpdateMemory={handleUpdateMemory}
                onDeleteMemory={handleDeleteMemory}
              />
            )}

            {activeView === 'skills' && (
              <PcControlWorkspace
                settings={settings}
                laptopHealth={laptopHealth}
                onRefreshLaptopHealth={refreshLaptopHealth}
                externalScreenshot={laptopScreenshotPreview}
                laptopScreenshot={laptopScreenshotPreview}
                setLaptopScreenshot={setLaptopScreenshotPreview}
                initialFolder={pcExplorerFolder}
                activeAutonomousTask={activeAutonomousTask}
                onRunAutonomousTask={(goal) => void runAutonomousTask(goal)}
                onStopAutonomousTask={stopAutonomousTask}
                onRequestSensitiveAction={async (conf) => {
                  await handleDispatchTask(conf.title, conf.description, conf.actionType, true, conf);
                }}
                onDispatchCommand={async (title, cmd, act, req) => {
                  await handleDispatchTask(title, cmd, act, req);
                }}
                onLogEvent={(a, d, st) => logEvent(a, d, 'pc_control', st as any)}
              />
            )}

            {activeView === 'visual_hub' && (
              <VisualHubStudio
                activeSection={visualHubSection}
                onSectionChange={setVisualHubSection}
                providers={imageProviders}
                selectedProvider={selectedImageProvider}
                onSelectProvider={setSelectedImageProvider}
                aiGenState={aiImageGenState}
                onGenerateAiImage={generateAiImageToVisualHub}
                externalMediaRefreshKey={visualHubRefreshKey}
                onSendImageToChat={(b64, mime, name, analysis) => {
                  setMediaAttachment({
                    name,
                    mimeType: mime,
                    base64: b64,
                    previewUrl: `data:${mime};base64,${b64}`,
                  });
                  if (analysis) {
                    setChatInput(`Regarding ${name}: `);
                  }
                  setRightTab('chats');
                }}
                onLogEvent={(a, d) => logEvent(a, d, 'model')}
              />
            )}

            {(activeView === 'automation' ||
              activeView === 'knowledge' ||
              activeView === 'developer' ||
              activeView === 'multi_agent' ||
              activeView === 'security') && (
              <OperationsHub
                initialSection={activeView}
                automations={automations}
                notes={notes}
                logs={logs}
                settings={settings}
                onAddAutomation={handleAddAutomation}
                onToggleAutomation={handleToggleAutomation}
                onDeleteAutomation={handleDeleteAutomation}
                onRunAutomation={async (flow) => {
                  await handleDispatchTask(
                    `Automation: ${flow.name}`,
                    flow.prompt,
                    'automation',
                    false
                  );
                  const out = await runStandalonePrompt(flow.prompt, 'balanced');
                  await persistMessage({
                    threadId,
                    role: 'assistant',
                    content: `[Automation "${flow.name}" Executed]\n\n${out}`,
                    source: 'dashboard',
                  });
                }}
                onAddNote={handleAddNote}
                onDeleteNote={handleDeleteNote}
                onUpdateSettings={handleUpdateSettings}
                onRunPrompt={runStandalonePrompt}
              />
            )}

            {activeView === 'settings' && (
              <SettingsCenter
                initialSection={settingsSection}
                profile={profile}
                settings={settings}
                assistants={assistants}
                selectedGeminiModel={selectedGeminiModel}
                onSelectGeminiModel={setSelectedGeminiModel}
                geminiModels={geminiModels}
                geminiTtsModels={geminiTtsModels}
                loadingGeminiModels={loadingGeminiModels}
                geminiModelsError={geminiModelsError}
                onRefreshGeminiModels={() => void refreshGeminiModels(true)}
                brainCoreModel={backendHealth.resolvedChatModel}
                brainCoreOk={backendHealth.ok && backendHealth.geminiConfigured}
                onUpdateProfile={handleUpdateProfile}
                onUpdateSettings={handleUpdateSettings}
                onCreateAssistant={handleCreateAssistant}
                onActivateAssistant={handleActivateAssistant}
                onDeleteAssistant={handleDeleteAssistant}
                onSendWhatsAppCommand={async (sender, cmd) => {
                  await logEvent('WhatsApp Command Executed', `${sender}: ${cmd}`, 'whatsapp', 'executed');
                  await handleSendChat(cmd, 'whatsapp');
                }}
                onExportBackup={handleExportBackup}
                onLogEvent={(a, d) => logEvent(a, d, 'security')}
                onReopenOnboarding={() => setForceOnboardingOpen(true)}
                onLockConfigured={() => setAppUnlocked(true)}
                onLockNow={() => setAppUnlocked(false)}
                voice={voice}
              />
            )}
          </section>
        )}

        {/* RIGHT SIDEBAR: CHATS, LOGS, NOTES, TASKS */}
        <aside
          className={`${
            chatMaximized ? 'lg:col-span-12' : 'lg:col-span-4 xl:col-span-4'
          } sentex-panel rounded-2xl p-3.5 flex flex-col justify-between gap-3 min-h-[520px] max-h-[calc(100vh-128px)]`}
        >
          {/* Tabs Header */}
          <div className="flex items-center justify-between border-b border-[#00D8E8]/25 pb-2">
            <div className="flex items-center gap-3">
              {(['chats', 'logs', 'notes', 'tasks'] as RightTab[]).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setRightTab(tab)}
                  className={`pb-1.5 text-xs font-display font-semibold uppercase tracking-wider transition-colors border-b-2 ${
                    rightTab === tab
                      ? 'text-[#FFFFFF] border-[#00F0FF]'
                      : 'text-[#7CC4CB] border-transparent hover:text-[#FFFFFF]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <button
              onClick={() => {
                setThreadId(makeId('thread'));
                setRightTab('chats');
              }}
              className="p-1.5 rounded-full hover:bg-[#0E4A52]/70 text-[#00F0FF]"
              title="Start new conversation thread"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Tab Body */}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto space-y-2.5 pr-1">
            {rightTab === 'chats' && (
              <>
                {threadMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl p-3 text-xs space-y-1.5 ${
                      msg.role === 'user'
                        ? 'bg-[#0E4A52]/55 border border-[#00D8E8]/45 ml-6'
                        : 'bg-[#062126]/90 border border-[#00D8E8]/30 mr-2'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[#FFFFFF]">
                        {msg.role === 'assistant' ? (
                          <>
                            <SentexHexLogo className="w-4 h-4" />
                            <span>SENTEX</span>
                            {msg.modelUsed && (
                              <span className="text-[10px] font-normal text-[#00F0FF]">
                                · {msg.modelUsed}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-[#00F0FF]">You</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {msg.role === 'assistant' && (
                          <button
                            onClick={() => handleSpeakMessage(msg)}
                            disabled={speakingMessageId === msg.id}
                            className="p-1 rounded-full text-[#00F0FF] hover:bg-[#0E4A52]/60"
                            title="Speak reply"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <span className="font-mono-tabular text-[10px] text-[#7CC4CB]">
                          {msg.createdAtLabel || ''}
                        </span>
                      </div>
                    </div>

                    {msg.attachmentSummary && (
                      <div className="text-[11px] text-[#00F0FF]">{msg.attachmentSummary}</div>
                    )}

                    <div className="text-[#FFFFFF] leading-relaxed whitespace-pre-wrap break-words">
                      {msg.content}
                    </div>

                    {(() => {
                      const resolvedVisual =
                        msg.visualPayload || localVisualPayloadsByMsgRef.current.get(msg.id);
                      const htmlFence =
                        msg.role === 'assistant' && !resolvedVisual
                          ? extractHtmlFenceFromMarkdown(msg.content)
                          : null;
                      if (resolvedVisual) {
                        return (
                          <DynamicVisualCard
                            payload={resolvedVisual}
                            settings={settings}
                            desktopOnline={laptopHealth.online}
                            onQuickCommand={(cmd) => void handleSendChat(cmd)}
                          />
                        );
                      }
                      if (htmlFence) {
                        return (
                          <DynamicVisualCard
                            payload={{
                              kind: 'html_preview',
                              status: 'live',
                              title: 'Interactive Preview',
                              summary: '',
                              provider: 'SENTEX Sandbox',
                              updatedAt: new Date().toISOString(),
                              htmlCode: htmlFence,
                            }}
                            settings={settings}
                            desktopOnline={laptopHealth.online}
                          />
                        );
                      }
                      return null;
                    })()}

                    {msg.groundingLinks && msg.groundingLinks.length > 0 && (
                      <div className="pt-1.5 border-t border-[#00D8E8]/25 space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-[#00F0FF] font-semibold">
                          Verified Sources
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.groundingLinks.map((link, idx) => (
                            <a
                              key={idx}
                              href={link.uri}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#020A0C] border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[11px] text-[#00F0FF] max-w-full truncate"
                            >
                              {link.type === 'maps' ? (
                                <MapPin className="w-3 h-3 text-[#00F0FF] shrink-0" />
                              ) : (
                                <Globe className="w-3 h-3 text-[#00F0FF] shrink-0" />
                              )}
                              <span className="truncate">{link.title}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                {sendingChat && (
                  <div className="rounded-xl bg-[#062126] border border-[#00D8E8]/45 p-3 text-xs text-[#00F0FF] whitespace-pre-wrap break-words">
                    {streamingReply || 'SENTEX is thinking...'}
                  </div>
                )}
              </>
            )}

            {rightTab === 'logs' && (
              <div className="space-y-2">
                {logs.length === 0 ? (
                  <p className="text-xs text-[#7CC4CB] py-6 text-center">No activity logs yet.</p>
                ) : (
                  logs.map((l) => (
                    <div
                      key={l.id}
                      className="rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 p-2.5 text-xs space-y-0.5"
                    >
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-[#FFFFFF]">{l.action}</span>
                        <span className="font-mono-tabular text-[10px] text-[#00F0FF] uppercase font-semibold">
                          {l.status}
                        </span>
                      </div>
                      {l.detail && <div className="text-[11px] text-[#7CC4CB]">{l.detail}</div>}
                    </div>
                  ))
                )}
              </div>
            )}

            {rightTab === 'notes' && (
              <div className="space-y-2">
                {notes.length === 0 ? (
                  <p className="text-xs text-[#7CC4CB] py-6 text-center">
                    No Knowledge Hub notes yet. Open Knowledge Hub to add documents.
                  </p>
                ) : (
                  notes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#FFFFFF]">{n.title}</span>
                        <button
                          onClick={() => handleDeleteNote(n.id)}
                          className="text-[#7CC4CB] hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <p className="text-[11px] text-[#7CC4CB] line-clamp-3">{n.content}</p>
                    </div>
                  ))
                )}
              </div>
            )}

            {rightTab === 'tasks' && (
              <div className="space-y-2">
                {tasks.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 p-3 text-xs space-y-2"
                  >
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold text-[#FFFFFF]">{t.title}</span>
                      <span className="font-mono-tabular text-[10px] uppercase text-[#00F0FF] font-semibold">
                        {t.status.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#020A0C] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#0E4A52] to-[#00F0FF]"
                        style={{ width: `${t.progress}%` }}
                      />
                    </div>
                    {t.status === 'awaiting_approval' && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleApproveTask(t, true)}
                          className="px-3 py-1 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/60 text-white text-[11px] font-semibold"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleApproveTask(t, false)}
                          className="px-3 py-1 rounded-full bg-[#020A0C] border border-[#00D8E8]/35 text-[11px] text-[#7CC4CB]"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Chat Composer */}
          <div className="space-y-2 pt-2 border-t border-[#00D8E8]/25">
            {voice.connected && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#062126] border border-[#00D8E8]/45 px-2.5 py-1 text-xs">
                <span className="truncate text-[#00F0FF] flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      voice.muted ? 'bg-amber-400' : 'bg-[#00E676] animate-pulse'
                    }`}
                  />
                  {voice.interimTranscript
                    ? `Listening: "${voice.interimTranscript}"`
                    : voice.aiSpeaking
                      ? 'Speaking reply...'
                      : voice.aiThinking
                        ? 'Thinking...'
                        : voice.muted
                          ? 'Microphone muted'
                          : 'Listening...'}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={voice.toggleMute}
                    className="px-2 py-0.5 rounded-full bg-[#020A0C] border border-[#00D8E8]/35 text-[10px] text-[#7CC4CB] hover:text-[#FFFFFF]"
                  >
                    {voice.muted ? 'Unmute' : 'Mute'}
                  </button>
                  <button
                    type="button"
                    onClick={voice.stopSession}
                    className="px-2 py-0.5 rounded-full bg-red-950/70 border border-red-500/40 text-[10px] text-red-200 hover:bg-red-900/70"
                  >
                    Stop
                  </button>
                </div>
              </div>
            )}

            {voice.errorMsg && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-red-950/60 border border-red-500/40 px-2.5 py-1 text-[11px] text-red-200">
                <span className="truncate">{voice.errorMsg}</span>
              </div>
            )}

            {mediaAttachment && (
              <div className="flex items-center justify-between rounded-xl bg-[#062126] border border-[#00D8E8]/50 px-2.5 py-1 text-xs">
                <span className="truncate text-[#00F0FF]">Attached: {mediaAttachment.name}</span>
                <button
                  onClick={() => setMediaAttachment(null)}
                  className="text-[#7CC4CB] hover:text-[#FFFFFF]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="rounded-2xl bg-[#062126]/90 border border-[#00D8E8]/40 focus-within:border-[#00F0FF] p-2.5 space-y-2">
              <textarea
                ref={chatInputRef}
                rows={2}
                placeholder="Message SENTEX..."
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey || !e.shiftKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleSendChat();
                  }
                }}
                className="w-full bg-transparent text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/60 focus:outline-none resize-none"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => mediaInputRef.current?.click()}
                    className="p-1.5 rounded-full hover:bg-[#0E4A52]/70 text-[#00F0FF]"
                    title="Attach image or file"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() => voice.toggleSession()}
                    className={`p-1.5 rounded-full transition-colors ${
                      voice.connected
                        ? 'bg-[#00F0FF]/20 text-[#00F0FF] border border-[#00F0FF]/50 animate-pulse'
                        : 'hover:bg-[#0E4A52]/70 text-[#7CC4CB] hover:text-[#00F0FF]'
                    }`}
                    title={voice.connected ? 'Stop voice listening' : 'Start voice listening'}
                  >
                    <Mic className="w-4 h-4" />
                  </button>

                  <select
                    value={`${selectedGeminiModel}|${chatMode}`}
                    onChange={(e) => {
                      const [m, modeVal] = e.target.value.split('|');
                      setSelectedGeminiModel(m || 'gemini-4-hydrogen');
                      setChatMode((modeVal as ChatMode) || 'balanced');
                    }}
                    className="max-w-[205px] rounded-full bg-[#020A0C] border border-[#00D8E8]/40 px-2.5 py-1 text-[11px] text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
                    title="Select Gemini Brain Core model & mode"
                  >
                    <option value="gemini-4-hydrogen|balanced">Gemini 4 Hydrogen · Balanced</option>
                    <option value="gemini-3.1-flash-lite|fast">Gemini 3.1 Flash Lite · Fast</option>
                    <option value="gemini-4-neon|vision">Gemini 4 Neon · Vision</option>
                    <option value="gemini-4-carbon|deep">Gemini 4 Carbon · Deep</option>
                    <option value="gemini-4-hydrogen|search">Gemini · Live Web Search</option>
                    <option value="gemini-4-hydrogen|maps">Gemini · Maps Places</option>
                    {geminiModels
                      .filter(
                        (m) =>
                          m.category === 'chat' &&
                          ![
                            'gemini-4-hydrogen',
                            'gemini-3.1-flash-lite',
                            'gemini-4-neon',
                            'gemini-4-carbon',
                            'gemini-3.7-flash',
                            'gemini-3.8-flash',
                          ].includes(m.id)
                      )
                      .slice(0, 10)
                      .map((m) => (
                        <option key={m.id} value={`${m.id}|balanced`}>
                          {m.id}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleSendChat()}
                    disabled={sendingChat || !chatInput.trim()}
                    className="p-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/60 text-white disabled:opacity-40 transition-all shadow-[0_0_12px_rgba(0,216,232,0.3)]"
                    aria-label="Send message"
                  >
                    <Send className="w-4 h-4 text-[#00F0FF]" />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#7CC4CB] px-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={chatMaximized}
                  onChange={(e) => setChatMaximized(e.target.checked)}
                  className="accent-[#00D8E8]"
                />
                {chatMaximized ? (
                  <Minimize2 className="w-3 h-3 text-[#00F0FF]" />
                ) : (
                  <Maximize2 className="w-3 h-3 text-[#00F0FF]" />
                )}
                Maximized
              </label>

              <span
                className={`inline-flex items-center gap-1.5 font-medium ${
                  backendHealth.ok && backendHealth.geminiConfigured
                    ? 'text-[#00E676]'
                    : 'text-[#7CC4CB]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    backendHealth.ok && backendHealth.geminiConfigured
                      ? 'bg-[#00E676]'
                      : 'bg-[#7CC4CB]'
                  }`}
                />
                {backendHealth.ok && backendHealth.geminiConfigured
                  ? `Ready · ${selectedGeminiModel || backendHealth.resolvedChatModel || 'gemini-4-hydrogen'}`
                  : 'Standby'}
              </span>
            </div>
          </div>
        </aside>
      </main>

      {/* BOTTOM CONTROL DOCK */}
      <footer className="relative h-12 px-4 border-t border-[#00D8E8]/25 bg-[#020A0C]/90 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setDockPopup((p) => (p === 'tools' ? null : 'tools'))}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#0E4A52]/80 hover:bg-[#13606B] border border-[#00D8E8]/40 text-xs font-semibold tracking-wider text-[#FFFFFF] uppercase whitespace-nowrap transition-colors"
          >
            <Wrench className="w-3.5 h-3.5 text-[#00F0FF]" />
            TOOLS
          </button>

          <button
            onClick={() => setDockPopup((p) => (p === 'control' ? null : 'control'))}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#0E4A52]/80 hover:bg-[#13606B] border border-[#00D8E8]/40 text-xs font-semibold tracking-wider text-[#FFFFFF] uppercase whitespace-nowrap transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#00F0FF]" />
            CONTROL
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#7CC4CB] whitespace-nowrap">
          <span className="font-display font-semibold text-[#FFFFFF]">SENTEX</span>
          <span>· Built for what&apos;s next</span>
          <SentexHexLogo className="w-4 h-4" />
        </div>

        {/* Dock Popup Menu */}
        {dockPopup && (
          <div className="absolute bottom-14 left-4 z-40 sentex-panel-active rounded-2xl p-2 w-64 space-y-1 shadow-2xl">
            {dockPopup === 'tools' ? (
              [
                { label: 'Visual Hub · Gallery & AI Tools', view: 'visual_hub' as SentexView, vh: 'gallery' as VisualHubSection },
                { label: 'Knowledge Hub (Docs/PDF)', view: 'knowledge' as SentexView },
                { label: 'Developer Mode (Code)', view: 'developer' as SentexView },
                { label: 'Multi-Agent Orchestrator', view: 'multi_agent' as SentexView },
              ].map((item) => (
                <button
                  key={item.label}
                  onClick={() => {
                    if ('vh' in item && item.vh) setVisualHubSection(item.vh);
                    setActiveView(item.view);
                    setDockPopup(null);
                  }}
                  className="w-full text-left px-3.5 py-2 rounded-full text-xs text-[#FFFFFF] hover:bg-[#0E4A52] hover:text-[#00F0FF] font-medium transition-colors"
                >
                  {item.label}
                </button>
              ))
            ) : (
              <>
                {[
                  { label: 'PC Control & File Manager', view: 'skills' as SentexView },
                  { label: 'Automation Studio', view: 'automation' as SentexView },
                  { label: 'Create Your Assistant', view: 'settings' as SentexView, sec: 'create_assistant' as SettingsSection },
                ].map((item) => (
                  <button
                    key={item.label}
                    onClick={() => {
                      if (item.sec) setSettingsSection(item.sec);
                      setActiveView(item.view);
                      setDockPopup(null);
                    }}
                    className="w-full text-left px-3.5 py-2 rounded-full text-xs text-[#FFFFFF] hover:bg-[#0E4A52] hover:text-[#00F0FF] font-medium transition-colors"
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  onClick={() => {
                    const nextStop = !settings.emergencyStopActive;
                    if (nextStop) stopAutonomousTask();
                    void handleUpdateSettings({ emergencyStopActive: nextStop });
                    setDockPopup(null);
                  }}
                  className={`w-full text-left px-3.5 py-2 rounded-full text-xs font-semibold transition-colors ${
                    settings.emergencyStopActive
                      ? 'bg-[#00E676]/20 text-[#00E676] hover:bg-[#00E676]/30'
                      : 'bg-red-950/70 text-red-300 hover:bg-red-900/80'
                  }`}
                >
                  {settings.emergencyStopActive ? 'Resume System (Turn Off Stop)' : 'Emergency Stop'}
                </button>
              </>
            )}
          </div>
        )}
      </footer>

      {/* ONE-TIME ONBOARDING MODAL */}
      {(forceOnboardingOpen ||
        (authReady &&
          !(settings.appLockEnabled && settings.appLockHash && !appUnlocked) &&
          !profile.onboardingCompleted &&
          (user ? profileSynced : !localOnboardingDismissed))) && (
        <OnboardingModal
          profile={profile}
          onUpdateProfile={handleUpdateProfile}
          onClose={() => {
            setForceOnboardingOpen(false);
            if (!user) {
              setLocalOnboardingDismissed(true);
              try {
                window.localStorage.setItem('sentex_local_onboarding_v1', '1');
              } catch {
                // ignore storage errors
              }
            }
          }}
        />
      )}

      {/* SCRYPT APP LOCK GATE */}
      {settings.appLockEnabled && settings.appLockHash && !appUnlocked && (
        <div className="fixed inset-0 z-50 bg-[#020A0C]/95 backdrop-blur-md flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!lockPinEntry.trim() || verifyingLock) return;
              setVerifyingLock(true);
              setLockError(null);
              try {
                const res = await fetch('/api/security/lock/verify', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    pin: lockPinEntry,
                    storedHash: settings.appLockHash,
                  }),
                });
                const data = (await res.json()) as { valid?: boolean };
                if (data.valid) {
                  setAppUnlocked(true);
                  setLockPinEntry('');
                } else {
                  setLockError('Incorrect PIN or passphrase.');
                }
              } catch {
                setLockError('Unable to verify App Lock right now.');
              } finally {
                setVerifyingLock(false);
              }
            }}
            className="sentex-panel-active rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#062126] border border-[#00D8E8]/50 flex items-center justify-center">
                <Lock className="w-5 h-5 text-[#00F0FF]" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[#FFFFFF]">SENTEX Locked</h2>
                <p className="text-[11px] text-[#7CC4CB]">
                  Enter your workspace PIN or passphrase to unlock.
                </p>
              </div>
            </div>
            <input
              type="password"
              autoFocus
              value={lockPinEntry}
              onChange={(e) => setLockPinEntry(e.target.value)}
              placeholder="PIN / Passphrase..."
              className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/45 px-3 py-2.5 text-sm text-[#FFFFFF] placeholder:text-[#7CC4CB]/60 focus:outline-none focus:border-[#00F0FF]"
            />
            {lockError && <div className="text-xs text-red-400">{lockError}</div>}
            <button
              type="submit"
              disabled={verifyingLock || !lockPinEntry.trim()}
              className="w-full py-2.5 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/65 text-white text-xs font-semibold disabled:opacity-50"
            >
              {verifyingLock ? 'Verifying...' : 'Unlock SENTEX'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
