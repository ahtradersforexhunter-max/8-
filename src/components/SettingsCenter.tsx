import { useEffect, useState } from 'react';
import {
  Bot,
  Cpu,
  Sliders,
  Volume2,
  Brain,
  Workflow,
  Keyboard,
  DatabaseBackup,
  Palette,
  RefreshCw,
  Upload,
  Sparkles,
} from 'lucide-react';
import type {
  CustomAssistant,
  DynamicGeminiModel,
  GeminiTtsModelInfo,
  SettingsSection,
  UserProfile,
  WorkspaceSettings,
} from '../types/sentex';
import { VoiceStudio, type SharedVoiceController } from './VoiceStudio';
import { compressReferenceImageToDataUrl } from './OnboardingModal';
import {
  getDesktopAutoStart,
  isDesktopAppEnvironment,
  setDesktopAutoStart,
} from '../lib/commandExecutor';

interface SettingsCenterProps {
  initialSection?: SettingsSection;
  profile: UserProfile;
  settings: WorkspaceSettings;
  assistants: CustomAssistant[];
  selectedGeminiModel: string;
  onSelectGeminiModel: (modelId: string) => void;
  geminiModels: DynamicGeminiModel[];
  geminiTtsModels?: GeminiTtsModelInfo[];
  loadingGeminiModels: boolean;
  geminiModelsError?: string | null;
  onRefreshGeminiModels: () => void;
  brainCoreModel?: string | null;
  brainCoreOk?: boolean;
  onUpdateProfile: (patch: Partial<UserProfile>) => Promise<void>;
  onUpdateSettings?: (patch: Partial<WorkspaceSettings>) => Promise<void>;
  onCreateAssistant: (assistant: {
    name: string;
    providerName: string;
    modelId: string;
    baseUrl: string;
    modelType: CustomAssistant['modelType'];
    apiKey: string;
  }) => Promise<void>;
  onActivateAssistant: (id: string | null) => Promise<void>;
  onDeleteAssistant?: (id: string) => Promise<void>;
  onSendWhatsAppCommand?: (senderNumber: string, text: string) => Promise<void>;
  onExportBackup: () => void;
  onLogEvent: (action: string, detail: string) => void;
  onReopenOnboarding?: () => void;
  onLockConfigured?: () => void;
  onLockNow?: () => void;
  voice: SharedVoiceController;
}

const VISIBLE_SECTIONS: SettingsSection[] = [
  'general',
  'create_assistant',
  'model_manager',
  'voice_settings',
  'memory_management',
  'automation_settings',
  'keyboard_shortcuts',
  'backup_restore',
  'appearance_themes',
];

const SECTION_NAV: Array<{
  id: SettingsSection;
  label: string;
  icon: typeof Sliders;
}> = [
  { id: 'general', label: '1. General Settings', icon: Sliders },
  { id: 'create_assistant', label: '2. Create Your Assistant', icon: Bot },
  { id: 'model_manager', label: '3. AI Model Manager', icon: Cpu },
  { id: 'voice_settings', label: '4. Voice Settings', icon: Volume2 },
  { id: 'memory_management', label: '5. Memory Management', icon: Brain },
  { id: 'automation_settings', label: '6. Automation Settings', icon: Workflow },
  { id: 'keyboard_shortcuts', label: '7. Keyboard Shortcuts', icon: Keyboard },
  { id: 'backup_restore', label: '8. Backup & Restore', icon: DatabaseBackup },
  { id: 'appearance_themes', label: '9. Appearance & Themes', icon: Palette },
];

export function SettingsCenter({
  initialSection = 'general',
  profile,
  assistants,
  selectedGeminiModel,
  onSelectGeminiModel,
  geminiModels,
  loadingGeminiModels,
  onRefreshGeminiModels,
  brainCoreModel,
  brainCoreOk,
  onUpdateProfile,
  onCreateAssistant,
  onActivateAssistant,
  onExportBackup,
  onLogEvent,
  onReopenOnboarding,
  voice,
}: SettingsCenterProps) {
  const safeInitial = VISIBLE_SECTIONS.includes(initialSection) ? initialSection : 'general';
  const [activeSection, setActiveSection] = useState<SettingsSection>(safeInitial);

  // Assistant form state
  const [asstName, setAsstName] = useState('');
  const [providerName, setProviderName] = useState('');
  const [modelId, setModelId] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [modelType, setModelType] = useState<CustomAssistant['modelType']>('chat');
  const [apiKey, setApiKey] = useState('');
  const [savingAsst, setSavingAsst] = useState(false);

  // Ref image state
  const [refImgError, setRefImgError] = useState<string | null>(null);

  // Desktop auto-start
  const [desktopAutoStart, setDesktopAutoStartState] = useState(profile.autoStartPcRuntime || false);
  const inDesktop = isDesktopAppEnvironment();

  useEffect(() => {
    if (inDesktop) {
      void getDesktopAutoStart().then(setDesktopAutoStartState);
    }
  }, [inDesktop]);

  const handleSaveAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!asstName.trim() || !modelId.trim()) return;
    setSavingAsst(true);
    try {
      await onCreateAssistant({
        name: asstName.trim(),
        providerName: providerName.trim() || 'Custom',
        modelId: modelId.trim(),
        baseUrl: baseUrl.trim() || 'https://api.openai.com/v1',
        modelType,
        apiKey: apiKey.trim(),
      });
      setAsstName('');
      setProviderName('');
      setModelId('');
      setApiKey('');
      onLogEvent('Assistant Created', asstName.trim());
    } finally {
      setSavingAsst(false);
    }
  };

  const handleUploadReferenceImage = async (file?: File) => {
    if (!file) return;
    setRefImgError(null);
    if (!file.type.startsWith('image/')) {
      setRefImgError('Please choose an image file.');
      return;
    }
    try {
      const dataUrl = await compressReferenceImageToDataUrl(file);
      await onUpdateProfile({
        referenceImageDataUrl: dataUrl,
        referenceImageName: file.name,
      });
      onLogEvent('Personal Reference Image Updated', file.name);
    } catch {
      setRefImgError('Could not process image file.');
    }
  };

  const activeCustom = assistants.find((a) => a.isActive);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left Navigation Sidebar */}
      <div className="xl:col-span-4 sentex-panel rounded-2xl p-3 space-y-1 max-h-[720px] overflow-y-auto">
        <div className="px-3 py-2 font-display text-xs font-semibold text-[#FFFFFF] uppercase tracking-wider">
          Settings &amp; Modules
        </div>
        {SECTION_NAV.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveSection(item.id)}
              className={`w-full flex items-center gap-2.5 px-3.5 py-2 rounded-full text-xs font-medium transition-colors text-left ${
                active
                  ? 'bg-[#0E4A52] border border-[#00F0FF]/70 text-[#00F0FF] font-semibold'
                  : 'text-[#7CC4CB] hover:bg-[#0E4A52]/50 hover:text-[#FFFFFF] border border-transparent'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#00F0FF]' : 'text-[#00D8E8]'}`}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Right Active Settings Panel */}
      <div className="xl:col-span-8 sentex-panel rounded-2xl p-5 space-y-5 bg-[#062126]/85 border border-[#00D8E8]/40">
        {/* 1. General Settings */}
        {activeSection === 'general' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
                General Settings
              </h3>
              {onReopenOnboarding && (
                <button
                  onClick={onReopenOnboarding}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#00D8E8]/45 bg-[#0E4A52] hover:border-[#00F0FF] text-xs font-medium text-[#FFFFFF]"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#00F0FF]" />
                  Run Onboarding Setup
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#7CC4CB]">Operator Display Name</label>
                <input
                  value={profile.displayName}
                  onChange={(e) => void onUpdateProfile({ displayName: e.target.value })}
                  className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#7CC4CB]">Workspace Name</label>
                <input
                  value={profile.workspaceName || 'SENTEX'}
                  onChange={(e) => void onUpdateProfile({ workspaceName: e.target.value })}
                  className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#7CC4CB]">Primary Work Focus</label>
                <input
                  value={profile.workSummary || ''}
                  placeholder="e.g. Coding, research, automation"
                  onChange={(e) => void onUpdateProfile({ workSummary: e.target.value })}
                  className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#7CC4CB]">Tracked Interests</label>
                <input
                  value={profile.interests || ''}
                  placeholder="e.g. Gold XAU/USD, Lahore weather, AI tech"
                  onChange={(e) => void onUpdateProfile({ interests: e.target.value })}
                  className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
                />
              </div>
            </div>

            {/* Optional Personal Reference Image */}
            <div className="rounded-xl bg-[#020A0C]/75 border border-[#00D8E8]/35 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#FFFFFF]">
                    Personal Reference Image (Optional)
                  </div>
                  <div className="text-[11px] text-[#7CC4CB]">
                    Upload, preview, or replace a reference image for your workspace.
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/60 text-[#FFFFFF] text-xs font-semibold cursor-pointer shadow-sm">
                  <Upload className="w-3.5 h-3.5 text-[#00F0FF]" />
                  {profile.referenceImageDataUrl ? 'Replace' : 'Upload'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleUploadReferenceImage(e.target.files?.[0])}
                  />
                </label>
              </div>
              {refImgError && <div className="text-xs text-red-400">{refImgError}</div>}
              {profile.referenceImageDataUrl && (
                <div className="flex items-center gap-3 pt-1">
                  <img
                    src={profile.referenceImageDataUrl}
                    alt="Personal Reference"
                    className="w-16 h-16 rounded-xl object-cover border border-[#00F0FF]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-[#FFFFFF] truncate">
                      {profile.referenceImageName || 'Personal Reference Image'}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {inDesktop && (
              <label className="flex items-center justify-between rounded-xl bg-[#020A0C]/75 border border-[#00D8E8]/35 p-3.5 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-[#FFFFFF]">
                    Launch SENTEX Desktop Runtime on Windows Startup
                  </div>
                  <div className="text-[11px] text-[#7CC4CB]">
                    Automatically start integrated native PC control when Windows boots.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={desktopAutoStart}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setDesktopAutoStartState(next);
                    const res = await setDesktopAutoStart(next);
                    await onUpdateProfile({ autoStartPcRuntime: res.autoStartEnabled });
                  }}
                  className="accent-[#00F0FF]"
                />
              </label>
            )}

            <p className="text-xs text-[#7CC4CB]">
              Active Assistant Engine:{' '}
              <span className="text-[#00F0FF] font-semibold">
                {activeCustom
                  ? `${activeCustom.name} (${activeCustom.providerName} · ${activeCustom.modelId})`
                  : `Built-in Google Gemini Brain Core (${brainCoreModel || selectedGeminiModel || 'gemini-4-hydrogen'})`}
              </span>
            </p>
          </div>
        )}

        {/* 2. Create Your Assistant */}
        {activeSection === 'create_assistant' && (
          <div className="space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
                Create Your Assistant — Custom AI Models
              </h3>
              <p className="text-xs text-[#7CC4CB] mt-0.5">
                Built-in Google Gemini Brain Core is active by default. Add a custom assistant below to switch seamlessly.
              </p>
            </div>

            <form onSubmit={handleSaveAssistant} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#7CC4CB]">Assistant Name</label>
                  <input
                    required
                    placeholder="e.g. SENTEX Coder Pro"
                    value={asstName}
                    onChange={(e) => setAsstName(e.target.value)}
                    className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#7CC4CB]">Provider Name</label>
                  <input
                    required
                    placeholder="e.g. OpenAI, Groq, OpenRouter, Ollama"
                    value={providerName}
                    onChange={(e) => setProviderName(e.target.value)}
                    className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#7CC4CB]">Model ID</label>
                  <input
                    required
                    placeholder="e.g. gpt-4o, llama-3.3-70b-versatile"
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#7CC4CB]">Model Type</label>
                  <select
                    value={modelType}
                    onChange={(e) => setModelType(e.target.value as CustomAssistant['modelType'])}
                    className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
                  >
                    <option value="chat">Chat &amp; Assistant</option>
                    <option value="coding">Coding Engine</option>
                    <option value="vision">Vision &amp; Analysis</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-[#7CC4CB]">Provider Base URL</label>
                <input
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-[#7CC4CB]">API Key (Encrypted)</label>
                <input
                  type="password"
                  placeholder="sk-..."
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
                />
              </div>

              <button
                type="submit"
                disabled={savingAsst || !asstName.trim() || !modelId.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/65 text-xs font-semibold text-[#FFFFFF] disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#00F0FF]" />{' '}
                {savingAsst ? 'Saving...' : 'Save & Activate Assistant'}
              </button>
            </form>

            <div className="space-y-2 pt-3 border-t border-[#00D8E8]/25">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-[#FFFFFF]">
                  Configured Custom Assistants
                </h4>
                {activeCustom && (
                  <button
                    onClick={() => void onActivateAssistant(null)}
                    className="px-3 py-1 rounded-full bg-[#020A0C] border border-[#00D8E8]/40 text-[11px] text-[#00F0FF]"
                  >
                    Use Default Gemini
                  </button>
                )}
              </div>
              {assistants.length === 0 ? (
                <div className="text-xs text-[#7CC4CB]">
                  No custom assistants created yet. Gemini Brain Core is active.
                </div>
              ) : (
                <div className="space-y-2">
                  {assistants.map((ast) => (
                    <div
                      key={ast.id}
                      className={`flex items-center justify-between p-3 rounded-xl border ${
                        ast.isActive
                          ? 'bg-[#0E4A52]/70 border-[#00F0FF]'
                          : 'bg-[#020A0C]/75 border-[#00D8E8]/35'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#FFFFFF] flex items-center gap-2">
                          <span>{ast.name}</span>
                          {ast.isActive && (
                            <span className="px-2 py-0.5 rounded-full text-[9px] bg-[#00F0FF]/20 text-[#00F0FF] border border-[#00F0FF]/40 uppercase font-bold">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#7CC4CB]">
                          {ast.providerName} · {ast.modelId} ({ast.modelType})
                        </div>
                      </div>

                      {!ast.isActive && (
                        <button
                          onClick={() => void onActivateAssistant(ast.id)}
                          className="px-3 py-1 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 text-xs text-[#00F0FF] hover:border-[#00F0FF]"
                        >
                          Activate
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 3. AI Model Manager */}
        {activeSection === 'model_manager' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
                  AI Model Manager (Google Gemini Core)
                </h3>
                <p className="text-xs text-[#7CC4CB]">
                  Select your default Gemini Brain Core model across chat, voice commands, search grounding, and deep reasoning.
                </p>
              </div>
              <button
                onClick={onRefreshGeminiModels}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 hover:border-[#00F0FF] text-xs text-[#FFFFFF]"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#00F0FF] ${loadingGeminiModels ? 'animate-spin' : ''}`}
                />{' '}
                Refresh
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                {
                  id: 'gemini-4-hydrogen',
                  title: 'Gemini 4 Hydrogen (Default)',
                  sub: 'Balanced Intelligence & Search/Maps Grounding',
                },
                {
                  id: 'gemini-3.1-flash-lite',
                  title: 'Gemini 3.1 Flash Lite',
                  sub: 'Ultra-low latency voice & fast routing',
                },
                {
                  id: 'gemini-4-neon',
                  title: 'Gemini 4 Neon',
                  sub: 'Multimodal vision & document analysis',
                },
                {
                  id: 'gemini-4-carbon',
                  title: 'Gemini 4 Carbon',
                  sub: 'Deep reasoning & complex coding',
                },
              ].map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => onSelectGeminiModel(preset.id)}
                  className={`p-3.5 rounded-xl border text-left transition-colors ${
                    selectedGeminiModel === preset.id
                      ? 'bg-[#0E4A52] border-[#00F0FF] text-[#FFFFFF] shadow-[0_0_16px_rgba(0,240,255,0.2)]'
                      : 'bg-[#020A0C]/75 border-[#00D8E8]/35 text-[#7CC4CB] hover:text-[#FFFFFF]'
                  }`}
                >
                  <div className="text-xs font-semibold">{preset.title}</div>
                  <div className="text-[11px] opacity-80 mt-0.5">{preset.sub}</div>
                </button>
              ))}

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
                .slice(0, 4)
                .map((m) => (
                  <button
                    key={m.id}
                    onClick={() => onSelectGeminiModel(m.id)}
                    className={`p-3.5 rounded-xl border text-left transition-colors ${
                      selectedGeminiModel === m.id
                        ? 'bg-[#0E4A52] border-[#00F0FF] text-[#FFFFFF] shadow-[0_0_16px_rgba(0,240,255,0.2)]'
                        : 'bg-[#020A0C]/75 border-[#00D8E8]/35 text-[#7CC4CB] hover:text-[#FFFFFF]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{m.displayName || m.id}</div>
                    <div className="text-[11px] opacity-80 mt-0.5 truncate">{m.id}</div>
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* 4. Voice Settings */}
        {activeSection === 'voice_settings' && (
          <div className="space-y-4">
            <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
              Voice Settings &amp; Studio
            </h3>
            <VoiceStudio
              voiceGender={profile.voiceGender}
              voiceName={profile.voiceName}
              language={profile.language}
              wakeWordEnabled={Boolean(profile.wakeWordEnabled)}
              brainCoreModel={brainCoreModel || selectedGeminiModel || 'gemini-4-hydrogen'}
              brainCoreOk={Boolean(brainCoreOk)}
              onUpdatePrefs={(patch) => void onUpdateProfile(patch)}
              voice={voice}
            />
          </div>
        )}

        {/* 5. Memory Management */}
        {activeSection === 'memory_management' && (
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
              Memory Management
            </h3>
            <p className="text-xs text-[#7CC4CB]">
              SENTEX automatically injects pinned and recent memories into Brain Core prompts and detects phrases like &ldquo;Remember this&rdquo;.
            </p>
            <button
              onClick={onExportBackup}
              className="px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/60 text-[#FFFFFF] text-xs font-semibold"
            >
              Export All Memories &amp; Workspace Data
            </button>
          </div>
        )}

        {/* 6. Automation Settings */}
        {activeSection === 'automation_settings' && (
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
              Automation Settings
            </h3>
            <p className="text-xs text-[#7CC4CB]">
              Scheduled routines and multi-step autonomous tasks obey Emergency Stop and require confirmation before deleting files, running code, or payments.
            </p>
          </div>
        )}

        {/* 7. Keyboard Shortcuts */}
        {activeSection === 'keyboard_shortcuts' && (
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
              Keyboard Shortcuts
            </h3>
            <div className="divide-y divide-[#00D8E8]/25 text-xs">
              {[
                ['Ctrl + Enter', 'Send Prompt in Chat'],
                ['Shift + Enter', 'Insert New Line in Chat'],
                ['Alt + V', 'Toggle Voice Listening'],
              ].map(([key, desc]) => (
                <div key={key} className="py-2.5 flex justify-between items-center">
                  <span className="text-[#7CC4CB]">{desc}</span>
                  <kbd className="font-mono px-2.5 py-0.5 rounded-full bg-[#020A0C] border border-[#00D8E8]/40 text-[#00F0FF]">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 8. Backup & Restore */}
        {activeSection === 'backup_restore' && (
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
              Backup &amp; Restore
            </h3>
            <p className="text-xs text-[#7CC4CB]">
              Download a full JSON snapshot of your SENTEX memories, custom assistants, tasks, automations, and notes.
            </p>
            <button
              onClick={onExportBackup}
              className="px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/60 text-[#FFFFFF] text-xs font-semibold"
            >
              Download Complete Backup (.json)
            </button>
          </div>
        )}

        {/* 9. Appearance & Themes */}
        {activeSection === 'appearance_themes' && (
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
              Appearance &amp; Themes
            </h3>
            <p className="text-xs text-[#7CC4CB]">
              Official SENTEX Dark-Mode Teal neural workspace theme active.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
