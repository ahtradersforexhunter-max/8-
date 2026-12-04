export type SentexView =
  | 'overview'
  | 'voice'
  | 'memory'
  | 'skills'
  | 'visual_hub'
  | 'automation'
  | 'knowledge'
  | 'developer'
  | 'multi_agent'
  | 'security'
  | 'settings';

export type RightTab = 'chats' | 'logs' | 'notes' | 'tasks';

export type SettingsSection =
  | 'general'
  | 'create_assistant'
  | 'model_manager'
  | 'gemini_models'
  | 'api_providers'
  | 'voice_settings'
  | 'connect_whatsapp'
  | 'computer_permissions'
  | 'browser_permissions'
  | 'gallery_permissions'
  | 'memory_management'
  | 'automation_settings'
  | 'security_privacy'
  | 'keyboard_shortcuts'
  | 'backup_restore'
  | 'appearance_themes';

export type ChatMode = 'fast' | 'balanced' | 'deep' | 'vision' | 'search' | 'maps';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  workspaceName?: string;
  activeAssistantId?: string;
  voiceGender: 'male' | 'female';
  voiceName?: string;
  voiceSpeed?: number;
  voicePitch?: number;
  language: 'en' | 'ur' | 'roman-ur';
  wakeWordEnabled?: boolean;
  backgroundVoiceMode?: boolean;
  onboardingCompleted?: boolean;
  preferredName?: string;
  workSummary?: string;
  interests?: string;
  referenceImageDataUrl?: string;
  referenceImageName?: string;
  musicEnabled?: boolean;
  musicVolume?: number;
  autoStartPcRuntime?: boolean;
}

export interface MemoryItem {
  id: string;
  userId: string;
  title: string;
  content: string;
  category: 'personal' | 'preference' | 'project' | 'instruction' | 'work_history' | 'file_ref';
  tier: 'long_term' | 'short_term';
  pinned: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomAssistant {
  id: string;
  userId: string;
  name: string;
  providerName: string;
  modelId: string;
  baseUrl?: string;
  modelType: 'chat' | 'reasoning' | 'vision' | 'coding' | 'voice' | 'image';
  isActive: boolean;
  lastTestedStatus: 'untested' | 'connected' | 'error';
  encryptedApiKey?: string;
  keyHint?: string;
}

export interface GroundingLink {
  type: 'web' | 'maps';
  title: string;
  uri: string;
  snippet?: string;
}

export type SkillAvailabilityStatus =
  | 'ready'
  | 'needs_permission'
  | 'needs_config'
  | 'offline_only'
  | 'unavailable'
  | 'planned';

export interface SkillEntry {
  id: string;
  name: string;
  category: string;
  description: string;
  commandExample: string;
  status: SkillAvailabilityStatus;
  requirementNote?: string;
}

export type VisualPayloadKind =
  | 'gold'
  | 'weather'
  | 'news'
  | 'markets'
  | 'html_preview'
  | 'image_card'
  | 'skills_catalog'
  | 'table';

export interface VisualPayload {
  kind: VisualPayloadKind;
  status: 'live' | 'delayed' | 'unavailable';
  title: string;
  summary: string;
  speakUrduSummary?: string;
  provider: string;
  sourceUrl?: string;
  updatedAt: string;
  timeframe?: '24h' | '7d' | '1m';
  unit?: string;
  metrics?: Array<{ label: string; value: string; sublabel?: string }>;
  series?: Array<{ label: string; value: number }>;
  newsItems?: Array<{
    title: string;
    publisher: string;
    publishedAt: string;
    url: string;
    summary?: string;
  }>;
  htmlCode?: string;
  imageDataUrl?: string;
  skills?: SkillEntry[];
  skillTotalCount?: number;
  skillQuery?: string;
  tableHeaders?: string[];
  tableRows?: string[][];
  error?: string;
}

export interface ChatMessage {
  id: string;
  userId: string;
  threadId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  modelUsed?: string;
  source: 'dashboard' | 'voice' | 'whatsapp';
  attachmentSummary?: string;
  groundingLinks?: GroundingLink[];
  visualPayload?: VisualPayload;
  createdAtLabel?: string;
}

export interface TaskRecord {
  id: string;
  userId: string;
  title: string;
  command: string;
  actionType: 'pc_control' | 'file_manager' | 'browser' | 'automation' | 'whatsapp' | 'research' | 'developer';
  status: 'pending' | 'awaiting_approval' | 'running' | 'completed' | 'failed';
  requiresApproval: boolean;
  progress: number;
  outputSummary?: string;
}

export interface AutomationFlow {
  id: string;
  userId: string;
  name: string;
  triggerType: 'schedule' | 'startup' | 'voice' | 'whatsapp' | 'manual';
  scheduleExpr?: string;
  prompt: string;
  enabled: boolean;
}

export interface KnowledgeNote {
  id: string;
  userId: string;
  title: string;
  content: string;
  docType: 'note' | 'pdf' | 'excel' | 'word' | 'image' | 'web';
  fileName?: string;
}

export interface SecurityLog {
  id: string;
  userId: string;
  category: 'security' | 'pc_control' | 'whatsapp' | 'voice' | 'model';
  action: string;
  status: 'allowed' | 'blocked' | 'approved' | 'executed';
  detail?: string;
  createdAtLabel?: string;
}

export interface WorkspaceSettings {
  userId: string;
  pcControlLevel: 'per_feature' | 'routine_auto_sensitive_approval' | 'full_with_confirmation';
  allowMouseKeyboard: boolean;
  allowFileManager: boolean;
  allowBrowserControl: boolean;
  allowGalleryAccess: boolean;
  allowTerminalExec: boolean;
  requireDeleteApproval: boolean;
  whatsappConnected: boolean;
  whatsappPhone?: string;
  whatsappMode?: 'cloud_api' | 'companion_bridge';
  whatsappTrustedNumbers?: string[];
  whatsappMonitoringEnabled?: boolean;
  emergencyStopActive: boolean;
  appLockEnabled?: boolean;
  appLockHash?: string;
}

export interface SystemTelemetry {
  cpuPercent: number;
  cpuCores: number;
  cpuModel: string;
  usedMemGb: number;
  totalMemGb: number;
  memPercent: number;
  workspaceBytes: number;
  workspaceFileCount: number;
  uptimeSeconds: number;
  platform: string;
  arch: string;
  hostname: string;
  timestamp: number;
}

export interface DynamicGeminiModel {
  id: string;
  displayName: string;
  description: string;
  supportedActions: string[];
  category?: 'chat' | 'tts' | 'transcribe' | 'image' | 'other';
  verified?: boolean;
}

export interface GeminiTtsModelInfo {
  id: string;
  role: 'primary' | 'fallback';
  available: boolean;
  verifiedViaApi: boolean;
  quotaExhausted: boolean;
  lastError: string | null;
}

export type VoiceLifecycleState =
  | 'idle'
  | 'requesting_mic'
  | 'mic_ready'
  | 'connecting_voice'
  | 'connected'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'reconnecting'
  | 'error';

export interface MediaAttachment {
  name: string;
  mimeType: string;
  base64: string;
  previewUrl?: string;
  textSnippet?: string;
}

export type ImageProviderId =
  | 'auto'
  | 'gemini'
  | 'openai'
  | 'together'
  | 'stability'
  | 'huggingface'
  | 'fal';

export interface ImageProviderInfo {
  id: Exclude<ImageProviderId, 'auto'>;
  name: string;
  configured: boolean;
  defaultModel: string;
  supportsEdit: boolean;
  envHint: string;
}

export interface ImageProviderErrorDetail {
  provider: string;
  name?: string;
  status?: number;
  code?: string;
  message: string;
}

export interface AiImageGenerationState {
  status: 'idle' | 'generating' | 'error';
  progress: number;
  prompt?: string;
  provider?: string;
  error?: string;
  providerErrors?: ImageProviderErrorDetail[];
}
