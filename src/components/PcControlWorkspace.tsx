import { useCallback, useEffect, useState } from 'react';
import {
  Folder,
  FileText,
  Plus,
  FolderPlus,
  RefreshCw,
  ArrowUp,
  Monitor,
  FileSpreadsheet,
  Globe,
  ShieldAlert,
  Terminal,
  Save,
  Camera,
  ExternalLink,
  HardDrive,
  Zap,
  Code2,
  Play,
  Square,
  CheckCircle2,
} from 'lucide-react';
import type { TaskRecord, WorkspaceSettings } from '../types/sentex';
import {
  callLocalLaptopAgent,
  checkLocalLaptopAgent,
  getDesktopAutoStart,
  isDesktopAppEnvironment,
  openWebUrlWithFeedback,
  setDesktopAutoStart,
  type LaptopAgentHealth,
  type PendingLaptopConfirmation,
} from '../lib/commandExecutor';

interface WorkspaceEntry {
  name: string;
  path: string;
  type: 'folder' | 'file';
  size: number;
  updatedAt?: string;
}

export interface ActiveAutonomousTaskSummary {
  id: string;
  goal: string;
  status: string;
  planSteps: string[];
  currentStepIndex: number;
  history: Array<{
    stepNumber: number;
    action: string;
    status: string;
    detail: string;
  }>;
  summary?: string;
}

interface PcControlWorkspaceProps {
  settings: WorkspaceSettings;
  laptopHealth?: LaptopAgentHealth;
  onRefreshLaptopHealth?: (allowReconnect?: boolean) => Promise<LaptopAgentHealth | void>;
  externalScreenshot?: string | null;
  initialFolder?: string;
  activeAutonomousTask?: ActiveAutonomousTaskSummary | null;
  onRunAutonomousTask?: (goal: string) => void;
  onStopAutonomousTask?: () => void;
  onRequestSensitiveAction?: (conf: PendingLaptopConfirmation) => Promise<void>;
  onDispatchCommand: (
    title: string,
    command: string,
    actionType: TaskRecord['actionType'],
    needsApproval: boolean
  ) => Promise<void>;
  onLogEvent: (action: string, detail: string, result?: string) => void;
  laptopScreenshot: string | null;
  setLaptopScreenshot: (sc: string | null) => void;
}

const QUICK_FOLDERS = [
  'Documents',
  'Pictures',
  'Gallery',
  'Videos',
  'Downloads',
  'Desktop',
  'Code',
];

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function getParentDirectory(path: string): string {
  const parts = path.split('/').filter(Boolean);
  if (parts.length <= 1) return parts[0] || 'Documents';
  parts.pop();
  return parts.join('/');
}

export function PcControlWorkspace({
  settings,
  laptopHealth,
  onRefreshLaptopHealth,
  externalScreenshot,
  initialFolder,
  activeAutonomousTask,
  onRunAutonomousTask,
  onStopAutonomousTask,
  onRequestSensitiveAction,
  onDispatchCommand,
  onLogEvent,
  laptopScreenshot,
  setLaptopScreenshot,
}: PcControlWorkspaceProps) {
  const [currentPath, setCurrentPath] = useState(initialFolder || 'Documents');
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<WorkspaceEntry | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [savingFile, setSavingFile] = useState(false);

  const [newFolderName, setNewFolderName] = useState('');
  const [newFileName, setNewFileName] = useState('');
  const [shellCommandInput, setShellCommandInput] = useState('');
  const [codeLanguage, setCodeLanguage] = useState<'node' | 'python'>('node');
  const [codeInput, setCodeInput] = useState('console.log("SENTEX workspace runner active");');
  const [autoGoalInput, setAutoGoalInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [openedSafeUrl, setOpenedSafeUrl] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'files' | 'browser' | 'terminal'>('files');
  const [agentStatus, setAgentStatus] = useState<LaptopAgentHealth>(
    laptopHealth || {
      online: false,
      status: 'offline',
    }
  );
  const [checkingAgent, setCheckingAgent] = useState(false);
  const [autoStartEnabled, setAutoStartEnabled] = useState(false);

  const inDesktopApp = isDesktopAppEnvironment();

  const refreshAgentStatus = useCallback(async () => {
    setCheckingAgent(true);
    try {
      if (onRefreshLaptopHealth) {
        const h = await onRefreshLaptopHealth(true);
        if (h) setAgentStatus(h);
      } else {
        const h = await checkLocalLaptopAgent();
        setAgentStatus(h);
      }
    } finally {
      setCheckingAgent(false);
    }
  }, [onRefreshLaptopHealth]);

  useEffect(() => {
    if (laptopHealth) {
      setAgentStatus(laptopHealth);
    }
  }, [laptopHealth]);

  useEffect(() => {
    if (inDesktopApp) {
      void getDesktopAutoStart().then(setAutoStartEnabled);
    }
  }, [inDesktopApp]);

  const resolvedConnectionStatus =
    agentStatus.status || (agentStatus.online || inDesktopApp ? 'connected' : 'offline');

  const loadDirectory = useCallback(async (dirPath: string) => {
    setLoadingEntries(true);
    setErrorMsg(null);
    try {
      const res = await callLocalLaptopAgent('list_directory', { path: dirPath });
      const fetchedEntries =
        (res.data?.entries as WorkspaceEntry[]) ||
        (res as unknown as { entries?: WorkspaceEntry[] }).entries;
      if (res.ok && Array.isArray(fetchedEntries)) {
        setEntries(fetchedEntries);
        setCurrentPath(dirPath);
        return;
      }

      const apiRes = await fetch(`/api/pc-agent/files?path=${encodeURIComponent(dirPath)}`, {
        cache: 'no-store',
      });
      const apiData = (await apiRes.json().catch(() => ({}))) as {
        items?: Array<{
          name: string;
          path?: string;
          isDirectory?: boolean;
          size?: number;
          modifiedAt?: string;
        }>;
        error?: string;
      };
      if (apiRes.ok && Array.isArray(apiData.items)) {
        setEntries(
          apiData.items.map((it) => ({
            name: it.name,
            path: it.path || `${dirPath}/${it.name}`,
            type: it.isDirectory ? 'folder' : 'file',
            size: typeof it.size === 'number' ? it.size : 0,
            updatedAt: it.modifiedAt,
          }))
        );
        setCurrentPath(dirPath);
      } else {
        setEntries([]);
        setErrorMsg(apiData.error || `Unable to read folder "${dirPath}".`);
      }
    } catch {
      setEntries([]);
      setErrorMsg(`Unable to reach workspace directory "${dirPath}".`);
    } finally {
      setLoadingEntries(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory(initialFolder || 'Documents');
  }, [initialFolder, loadDirectory]);

  const handleOpenEntry = async (entry: WorkspaceEntry) => {
    setErrorMsg(null);
    if (entry.type === 'folder') {
      await loadDirectory(entry.path);
      setSelectedFile(null);
      setFileContent('');
      return;
    }
    setSelectedFile(entry);
    const res = await callLocalLaptopAgent('read_file', { path: entry.path });
    const contentVal =
      (res.data?.content as string) || (res as unknown as { content?: string }).content;
    if (res.ok && typeof contentVal === 'string') {
      setFileContent(contentVal);
      return;
    }

    try {
      const apiRes = await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'read', targetPath: entry.path }),
      });
      const apiData = (await apiRes.json().catch(() => ({}))) as {
        content?: string;
        error?: string;
      };
      if (apiRes.ok && typeof apiData.content === 'string') {
        setFileContent(apiData.content);
      } else {
        setFileContent('');
        setErrorMsg(apiData.error || `Unable to read file "${entry.name}".`);
      }
    } catch {
      setFileContent('');
      setErrorMsg(`Unable to load contents of "${entry.name}".`);
    }
  };

  const handleSaveFile = async () => {
    if (!selectedFile) return;
    setSavingFile(true);
    setErrorMsg(null);
    try {
      const res = await callLocalLaptopAgent('write_file', {
        path: selectedFile.path,
        content: fileContent,
      });
      if (res.ok) {
        setStatusNote(`Saved changes to ${selectedFile.name}`);
        onLogEvent('File Saved', selectedFile.path, 'executed');
        return;
      }

      if (!inDesktopApp) {
        const apiRes = await fetch('/api/pc-agent/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'write',
            targetPath: selectedFile.path,
            content: fileContent,
          }),
        });
        const apiData = (await apiRes.json().catch(() => ({}))) as { error?: string };
        if (apiRes.ok) {
          setStatusNote(`Saved changes to ${selectedFile.name}`);
          onLogEvent('File Saved', selectedFile.path, 'executed');
          await loadDirectory(currentPath);
          return;
        }
        setErrorMsg(apiData.error || 'Failed to save file.');
      } else {
        setErrorMsg(res.error || 'Failed to write file.');
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error saving file.');
    } finally {
      setSavingFile(false);
    }
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return;
    setErrorMsg(null);
    const targetPath = `${currentPath}/${newFolderName.trim()}`;
    const res = await callLocalLaptopAgent('mkdir', { path: targetPath });
    if (res.ok) {
      setNewFolderName('');
      setStatusNote(`Created folder: ${targetPath}`);
      onLogEvent('Folder Created', targetPath, 'executed');
      await loadDirectory(currentPath);
      return;
    }

    if (!inDesktopApp) {
      const apiRes = await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mkdir', targetPath }),
      });
      const apiData = (await apiRes.json().catch(() => ({}))) as { error?: string };
      if (apiRes.ok) {
        setNewFolderName('');
        setStatusNote(`Created folder: ${targetPath}`);
        onLogEvent('Folder Created', targetPath, 'executed');
        await loadDirectory(currentPath);
        return;
      }
      setErrorMsg(apiData.error || 'Unable to create folder.');
    } else {
      setErrorMsg(res.error || 'Unable to create folder.');
    }
  };

  const handleCreateFile = async () => {
    if (!newFileName.trim()) return;
    setErrorMsg(null);
    const targetPath = `${currentPath}/${newFileName.trim()}`;
    const content = `# ${newFileName.trim()}\n\nCreated via SENTEX PC Control.\n`;
    const res = await callLocalLaptopAgent('write_file', { path: targetPath, content });
    if (res.ok) {
      setNewFileName('');
      setStatusNote(`Created file: ${targetPath}`);
      onLogEvent('File Created', targetPath, 'executed');
      await loadDirectory(currentPath);
      return;
    }

    if (!inDesktopApp) {
      const apiRes = await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', targetPath, content }),
      });
      const apiData = (await apiRes.json().catch(() => ({}))) as { error?: string };
      if (apiRes.ok) {
        setNewFileName('');
        setStatusNote(`Created file: ${targetPath}`);
        onLogEvent('File Created', targetPath, 'executed');
        await loadDirectory(currentPath);
        return;
      }
      setErrorMsg(apiData.error || 'Unable to create file.');
    } else {
      setErrorMsg(res.error || 'Unable to create file.');
    }
  };

  const handleQuickLaptopAction = async (
    title: string,
    action: string,
    params: Record<string, unknown>
  ) => {
    setErrorMsg(null);
    setStatusNote(null);
    if (action === 'screenshot') {
      const res = await callLocalLaptopAgent('screenshot', {}, { approved: true });
      const scBase64 =
        (res.data?.imageBase64 as string) ||
        (res.data?.screenshotBase64 as string) ||
        (res as unknown as { screenshotBase64?: string }).screenshotBase64;
      if (res.ok && scBase64) {
        setLaptopScreenshot(scBase64);
        setStatusNote('Captured live desktop screenshot.');
        onLogEvent('Desktop Screenshot', 'Captured live screen', 'executed');
      } else {
        setErrorMsg(res.error || 'Screen capture requires the installed SENTEX Desktop App.');
      }
      return;
    }
    const res = await callLocalLaptopAgent(action, params, { approved: true });
    if (res.ok) {
      setStatusNote(`Executed: ${title}`);
      onLogEvent('Quick Action', title, 'executed');
    } else {
      setErrorMsg(res.error || `${title} requires the installed SENTEX Desktop App.`);
    }
  };

  const handleCreateExcelReport = async () => {
    setStatusNote(null);
    setErrorMsg(null);
    const targetPath = `${currentPath}/SENTEX_Summary_${Date.now()}.csv`;
    const content = 'Item,Category,Value\nWorkspace,Storage,Active\nEngine,Brain Core,Gemini\n';
    const res = await callLocalLaptopAgent('write_file', { path: targetPath, content });
    if (res.ok) {
      setStatusNote(`Spreadsheet report saved at ${targetPath}`);
      onLogEvent('Spreadsheet Report', targetPath, 'executed');
      await loadDirectory(currentPath);
      return;
    }

    if (!inDesktopApp) {
      const apiRes = await fetch('/api/pc-agent/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', targetPath, content }),
      });
      const apiData = (await apiRes.json().catch(() => ({}))) as { error?: string };
      if (apiRes.ok) {
        setStatusNote(`Spreadsheet report saved at ${targetPath}`);
        onLogEvent('Spreadsheet Report', targetPath, 'executed');
        await loadDirectory(currentPath);
        return;
      }
      setErrorMsg(apiData.error || 'Failed to create spreadsheet report.');
    } else {
      setErrorMsg(res.error || 'Failed to create spreadsheet report.');
    }
  };

  const handleOpenBrowserUrl = async () => {
    if (!urlInput.trim()) return;
    setStatusNote(null);
    setErrorMsg(null);
    setOpenedSafeUrl(null);
    const out = await openWebUrlWithFeedback(urlInput.trim(), 'dashboard');
    if (out.safeUrl) {
      setOpenedSafeUrl(out.safeUrl);
      setStatusNote(
        out.laptopOpened
          ? `Opened in default browser: ${out.safeUrl}`
          : `Validated URL: ${out.safeUrl}`
      );
      onLogEvent('Browser Open', out.safeUrl, 'executed');
      setUrlInput('');
    } else {
      setErrorMsg('Please enter a valid http/https website URL.');
    }
  };

  const handleToggleAutoStart = async () => {
    const next = !autoStartEnabled;
    setAutoStartEnabled(next);
    await setDesktopAutoStart(next);
    setStatusNote(`System startup auto-start is now ${next ? 'Enabled' : 'Disabled'}.`);
  };

  const handleQueueShellCommand = async () => {
    const cmd = shellCommandInput.trim();
    if (!cmd) return;
    const conf: PendingLaptopConfirmation = {
      title: `Confirm Shell: ${cmd.slice(0, 50)}`,
      description: `Run shell command on local computer: ${cmd}`,
      actionType: 'pc_control',
      agentAction: 'run_shell',
      agentParams: { command: cmd },
    };
    setShellCommandInput('');
    if (onRequestSensitiveAction) {
      await onRequestSensitiveAction(conf);
      setStatusNote(
        `Shell command "${cmd}" queued for confirmation. Click "Approve & Execute" above.`
      );
    } else {
      await onDispatchCommand(conf.title, conf.description, 'pc_control', true);
      setStatusNote(`Shell command queued for approval: ${cmd}`);
    }
  };

  const handleQueueRunCode = async () => {
    const code = codeInput.trim();
    if (!code) return;
    const conf: PendingLaptopConfirmation = {
      title: `Confirm ${codeLanguage === 'python' ? 'Python' : 'Node.js'} Execution`,
      description: `Execute ${codeLanguage} script inside workspace Code folder`,
      actionType: 'pc_control',
      agentAction: 'run_code',
      agentParams: { language: codeLanguage, code },
    };
    if (onRequestSensitiveAction) {
      await onRequestSensitiveAction(conf);
      setStatusNote('Code run queued for explicit confirmation. Click "Approve & Execute" above.');
    } else {
      await onDispatchCommand(conf.title, conf.description, 'pc_control', true);
    }
  };

  const parentPath = getParentDirectory(currentPath);
  const displayedScreenshot =
    laptopScreenshot ||
    (externalScreenshot
      ? externalScreenshot.startsWith('data:')
        ? externalScreenshot
        : `data:image/png;base64,${externalScreenshot}`
      : null);

  return (
    <div className="space-y-4">
      {/* Integrated Desktop & Autonomous Laptop Control */}
      <div className="sentex-panel-active rounded-2xl p-4 space-y-3 bg-[#062126]/85 border border-[#00D8E8]/55">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Monitor className="w-5 h-5 text-[#00F0FF]" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-semibold text-[#FFFFFF]">
                  Full Laptop Control &amp; Workspace
                </h2>
                {resolvedConnectionStatus === 'connected' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0E4A52] border border-[#00E676]/50 text-[11px] font-medium text-[#00E676]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#00E676] animate-pulse" />
                    Desktop Ready
                  </span>
                )}
              </div>
              <p className="text-xs text-[#7CC4CB]">
                {resolvedConnectionStatus === 'connected'
                  ? `Host: ${agentStatus.hostname || 'PC'} · Free Disk: ${agentStatus.disk_free_gb ?? '—'} GB`
                  : 'Autonomous planner, files, browser actions, images to Pictures & code runner.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {inDesktopApp && (
              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#0E4A52]/80 border border-[#00D8E8]/40 text-xs text-[#FFFFFF] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoStartEnabled}
                  onChange={() => void handleToggleAutoStart()}
                  className="accent-[#00F0FF]"
                />
                Launch on Startup
              </label>
            )}
            <button
              onClick={() => void refreshAgentStatus()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 hover:border-[#00F0FF] text-xs text-[#FFFFFF] transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#00F0FF] ${checkingAgent ? 'animate-spin' : ''}`}
              />
              Refresh Runtime
            </button>
          </div>
        </div>

        {/* Autonomous Multi-Step Laptop Task Runner */}
        {onRunAutonomousTask && (
          <div className="rounded-xl bg-[#020A0C]/75 border border-[#00D8E8]/40 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#00F0FF]">
                <Zap className="w-3.5 h-3.5" />
                Autonomous Multi-Step Task Agent
              </div>
              {activeAutonomousTask && (
                <span className="px-2 py-0.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 text-[10px] font-mono-tabular text-[#00F0FF] uppercase">
                  {activeAutonomousTask.status.replace('_', ' ')}
                </span>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                placeholder="Give SENTEX a multi-step laptop goal (e.g. Create a project brief in Documents and generate cover art in Pictures)..."
                value={autoGoalInput}
                onChange={(e) => setAutoGoalInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && autoGoalInput.trim() && !settings.emergencyStopActive) {
                    e.preventDefault();
                    onRunAutonomousTask(autoGoalInput.trim());
                    setAutoGoalInput('');
                  }
                }}
                className="flex-1 rounded-full bg-[#062126] border border-[#00D8E8]/40 px-4 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/60 focus:outline-none focus:border-[#00F0FF]"
              />
              {(activeAutonomousTask?.status === 'running' ||
                activeAutonomousTask?.status === 'awaiting_approval') &&
              onStopAutonomousTask ? (
                <button
                  onClick={onStopAutonomousTask}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-red-950/80 border border-red-500/70 text-xs font-semibold text-red-200 whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop Task
                </button>
              ) : (
                <button
                  disabled={!autoGoalInput.trim() || settings.emergencyStopActive}
                  onClick={() => {
                    if (!autoGoalInput.trim()) return;
                    onRunAutonomousTask(autoGoalInput.trim());
                    setAutoGoalInput('');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/65 text-xs font-semibold text-[#FFFFFF] disabled:opacity-45 whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 text-[#00F0FF]" />
                  Run Autonomous Task
                </button>
              )}
            </div>

            {activeAutonomousTask && activeAutonomousTask.planSteps.length > 0 && (
              <div className="space-y-1 pt-1">
                {activeAutonomousTask.planSteps.map((step, idx) => {
                  const done = idx < activeAutonomousTask.history.length || activeAutonomousTask.status === 'completed';
                  return (
                    <div
                      key={`${idx}-${step}`}
                      className="flex items-center gap-2 text-[11px] text-[#7CC4CB]"
                    >
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          done ? 'text-[#00E676]' : 'text-[#00D8E8]/50'
                        }`}
                      />
                      <span className={done ? 'text-[#FFFFFF]' : 'text-[#7CC4CB]'}>{step}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          <button
            onClick={() =>
              void handleQuickLaptopAction('Google Chrome', 'open_app', { name: 'chrome' })
            }
            className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#0E4A52]/75 border border-[#00D8E8]/40 hover:border-[#00F0FF] text-xs text-[#FFFFFF] transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <span>Open Chrome</span>
          </button>
          <button
            onClick={() =>
              void handleQuickLaptopAction('File Explorer', 'open_app', { name: 'explorer' })
            }
            className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#0E4A52]/75 border border-[#00D8E8]/40 hover:border-[#00F0FF] text-xs text-[#FFFFFF] transition-colors"
          >
            <Folder className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <span>File Explorer</span>
          </button>
          <button
            onClick={() => void handleQuickLaptopAction('Capture Screenshot', 'screenshot', {})}
            className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#0E4A52]/75 border border-[#00D8E8]/40 hover:border-[#00F0FF] text-xs text-[#FFFFFF] transition-colors"
          >
            <Camera className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <span>Screenshot</span>
          </button>
          <button
            onClick={() => setActiveTab('files')}
            className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#0E4A52]/75 border border-[#00D8E8]/40 hover:border-[#00F0FF] text-xs text-[#FFFFFF] transition-colors"
          >
            <HardDrive className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <span>Browse Files</span>
          </button>
          <button
            onClick={() => void handleCreateExcelReport()}
            className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#0E4A52]/75 border border-[#00D8E8]/40 hover:border-[#00F0FF] text-xs text-[#FFFFFF] transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <span>Create Report</span>
          </button>
        </div>

        {/* Approval-gated Shell Command */}
        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <div className="flex-1 flex items-center gap-2 rounded-full bg-[#020A0C]/80 border border-[#00D8E8]/40 px-3.5 py-1.5">
            <Terminal className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <input
              type="text"
              placeholder="Run desktop shell command (requires confirmation, e.g. hostname)..."
              value={shellCommandInput}
              onChange={(e) => setShellCommandInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleQueueShellCommand();
                }
              }}
              className="flex-1 bg-transparent text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/60 focus:outline-none"
            />
          </div>
          <button
            onClick={() => void handleQueueShellCommand()}
            disabled={!shellCommandInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 hover:border-[#00F0FF] text-xs font-medium text-[#FFFFFF] disabled:opacity-40 whitespace-nowrap"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            Request Shell Run
          </button>
        </div>

        {displayedScreenshot && (
          <div className="rounded-xl overflow-hidden border border-[#00D8E8]/45 bg-[#020A0C] p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#00F0FF] px-1">
              <span>Live Desktop Screen Capture</span>
              <button
                onClick={() => setLaptopScreenshot(null)}
                className="text-[#7CC4CB] hover:text-[#FFFFFF]"
              >
                Clear
              </button>
            </div>
            <img
              src={displayedScreenshot}
              alt="Desktop Screen Capture"
              className="w-full max-h-64 object-contain rounded-lg border border-[#00D8E8]/35"
            />
          </div>
        )}
      </div>

      {/* Computer Control Engine & Navigation Tabs */}
      <div className="sentex-panel rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#FFFFFF]">
              Computer Control Engine &amp; File Manager
            </h2>
            <p className="text-xs text-[#7CC4CB]">
              Access Documents, Pictures, Gallery, Videos, Downloads, Desktop, and Code tools.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            onClick={() => void loadDirectory('Pictures')}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 hover:border-[#00F0FF] text-left transition-colors"
          >
            <Camera className="w-4 h-4 text-[#00F0FF] shrink-0" />
            <div>
              <div className="text-xs font-semibold text-[#FFFFFF]">Pictures &amp; Gallery</div>
              <div className="text-[10px] text-[#7CC4CB]">Browse saved &amp; generated visuals</div>
            </div>
          </button>

          <button
            onClick={() => setActiveTab('browser')}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 hover:border-[#00F0FF] text-left transition-colors"
          >
            <Globe className="w-4 h-4 text-[#00F0FF] shrink-0" />
            <div>
              <div className="text-xs font-semibold text-[#FFFFFF]">Open URL in Browser</div>
              <div className="text-[10px] text-[#7CC4CB]">Launch websites safely</div>
            </div>
          </button>

          <button
            onClick={() => setActiveTab('terminal')}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-[#062126]/85 border border-[#00D8E8]/35 hover:border-[#00F0FF] text-left transition-colors"
          >
            <Code2 className="w-4 h-4 text-[#00F0FF] shrink-0" />
            <div>
              <div className="text-xs font-semibold text-[#FFFFFF]">Code &amp; Terminal Runner</div>
              <div className="text-[10px] text-[#7CC4CB]">Confirmation-gated execution</div>
            </div>
          </button>
        </div>

        {/* Tab switcher */}
        <div className="flex items-center justify-between border-t border-[#00D8E8]/25 pt-3 flex-wrap gap-2">
          <div className="inline-flex rounded-full bg-[#020A0C] p-1 border border-[#00D8E8]/40">
            {(['files', 'browser', 'terminal'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  activeTab === tab
                    ? 'bg-[#0E4A52] text-[#00F0FF] border border-[#00D8E8]/60 shadow'
                    : 'text-[#7CC4CB] hover:text-[#FFFFFF]'
                }`}
              >
                {tab === 'files'
                  ? 'File Manager'
                  : tab === 'browser'
                    ? 'Browser URL'
                    : 'Code & Terminal'}
              </button>
            ))}
          </div>

          <button
            onClick={() => void loadDirectory(currentPath)}
            className="px-3.5 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/45 hover:border-[#00F0FF] text-xs text-[#00F0FF]"
          >
            Refresh Folder
          </button>
        </div>
      </div>

      {/* Status & Error notes */}
      {statusNote && (
        <div className="rounded-xl bg-[#062126] border border-[#00D8E8]/45 p-3 flex items-center justify-between gap-3 text-xs text-[#00F0FF]">
          <span>{statusNote}</span>
          <button onClick={() => setStatusNote(null)} className="text-[#7CC4CB] hover:text-[#FFFFFF]">
            Dismiss
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl bg-red-950/45 border border-red-800 p-3 flex items-center justify-between gap-3 text-xs text-red-300">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="text-red-400 hover:text-red-200">
            Dismiss
          </button>
        </div>
      )}

      {/* Tab Content: File Manager */}
      {activeTab === 'files' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Directory Explorer */}
          <div className="xl:col-span-7 sentex-panel rounded-2xl p-4 space-y-3">
            {/* Quick Folder Pills */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_FOLDERS.map((folder) => {
                const active = currentPath === folder || currentPath.startsWith(`${folder}/`);
                return (
                  <button
                    key={folder}
                    onClick={() => void loadDirectory(folder)}
                    className={`px-3 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                      active
                        ? 'bg-[#0E4A52] border-[#00F0FF]/70 text-[#00F0FF]'
                        : 'bg-[#020A0C]/80 border-[#00D8E8]/30 text-[#7CC4CB] hover:text-[#FFFFFF] hover:border-[#00D8E8]'
                    }`}
                  >
                    {folder}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <button
                  disabled={!currentPath.includes('/')}
                  onClick={() => void loadDirectory(parentPath)}
                  className="p-1.5 rounded-full bg-[#062126] border border-[#00D8E8]/40 text-[#7CC4CB] disabled:opacity-40 shrink-0"
                  title="Up one folder"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <div className="text-xs font-mono font-medium text-[#FFFFFF] truncate">
                  /{currentPath}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="New folder..."
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  className="flex-1 min-w-0 rounded-full bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-1.5 text-xs text-[#FFFFFF]"
                />
                <button
                  onClick={() => void handleCreateFolder()}
                  disabled={!newFolderName.trim()}
                  className="px-3 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 text-[#00F0FF] hover:border-[#00F0FF] whitespace-nowrap text-xs disabled:opacity-40"
                >
                  <FolderPlus className="w-3.5 h-3.5 inline mr-1" /> Add Folder
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                placeholder="New file (e.g. notes.txt)..."
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                className="flex-1 min-w-0 rounded-full bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-1.5 text-xs text-[#FFFFFF]"
              />
              <button
                onClick={() => void handleCreateFile()}
                disabled={!newFileName.trim()}
                className="px-3 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 text-[#00F0FF] hover:border-[#00F0FF] whitespace-nowrap text-xs disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5 inline mr-1" /> Add File
              </button>
            </div>

            {loadingEntries ? (
              <div className="py-12 text-center text-xs text-[#7CC4CB]">
                Scanning directory...
              </div>
            ) : entries.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#7CC4CB]">Folder is empty.</div>
            ) : (
              <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                {entries.map((ent) => (
                  <div
                    key={ent.path}
                    onClick={() => void handleOpenEntry(ent)}
                    className={`flex items-center justify-between p-2.5 rounded-xl border transition-colors cursor-pointer ${
                      selectedFile?.path === ent.path
                        ? 'bg-[#0E4A52]/70 border-[#00F0FF]'
                        : 'bg-[#062126]/85 border-[#00D8E8]/30 hover:border-[#00F0FF]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {ent.type === 'folder' ? (
                        <Folder className="w-4 h-4 text-[#00F0FF] shrink-0" />
                      ) : (
                        <FileText className="w-4 h-4 text-[#00F0FF] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs text-[#FFFFFF] truncate font-medium">
                          {ent.name}
                        </div>
                        <div className="text-[10px] text-[#7CC4CB]">
                          {ent.type === 'file' ? formatBytes(ent.size) : 'Folder'}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* File Editor Panel */}
          <div className="xl:col-span-5 sentex-panel rounded-2xl p-4 space-y-3 flex flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-[#00D8E8]/25 pb-2">
              <h3 className="font-display text-sm font-semibold text-[#FFFFFF] truncate">
                {selectedFile ? selectedFile.name : 'Select a file to edit'}
              </h3>
              {selectedFile && (
                <button
                  onClick={() => void handleSaveFile()}
                  disabled={savingFile}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/60 text-xs font-semibold text-[#FFFFFF] shadow-sm disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5 text-[#00F0FF]" />{' '}
                  {savingFile ? 'Saving...' : 'Save File'}
                </button>
              )}
            </div>

            {selectedFile ? (
              <textarea
                value={fileContent}
                onChange={(e) => setFileContent(e.target.value)}
                rows={18}
                className="w-full flex-1 rounded-xl bg-[#020A0C] border border-[#00D8E8]/35 p-3 font-mono text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/60 focus:outline-none focus:border-[#00F0FF] resize-none"
              />
            ) : (
              <div className="py-24 text-center text-xs text-[#7CC4CB]">
                Click any file on the left to view and edit its contents.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab Content: Browser URL Launcher */}
      {activeTab === 'browser' && (
        <div className="sentex-panel rounded-2xl p-6 space-y-4 max-w-2xl mx-auto">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#062126] border border-[#00D8E8]/45 flex items-center justify-center text-[#00F0FF]">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-semibold text-[#FFFFFF]">
                Launch URL in Browser
              </h3>
              <p className="text-xs text-[#7CC4CB]">
                Open any website directly or validate links safely
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Enter URL (e.g. https://github.com or google.com)..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleOpenBrowserUrl();
              }}
              className="flex-1 rounded-full bg-[#020A0C] border border-[#00D8E8]/40 px-4 py-2.5 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
            />
            <button
              onClick={() => void handleOpenBrowserUrl()}
              disabled={!urlInput.trim()}
              className="px-5 py-2.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/60 text-xs font-semibold text-[#FFFFFF] disabled:opacity-50"
            >
              Open Browser
            </button>
          </div>

          {openedSafeUrl && (
            <div className="flex items-center justify-between rounded-xl bg-[#020A0C]/80 border border-[#00D8E8]/40 p-3 text-xs">
              <span className="text-[#7CC4CB] truncate mr-2">{openedSafeUrl}</span>
              <a
                href={openedSafeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#0E4A52] text-[#00F0FF] font-semibold shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Visit Link
              </a>
            </div>
          )}
        </div>
      )}

      {/* Tab Content: Code & Terminal Runner */}
      {activeTab === 'terminal' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="sentex-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#062126] border border-[#00D8E8]/45 flex items-center justify-center text-[#00F0FF]">
                <Code2 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
                  Workspace Code Runner
                </h3>
                <p className="text-xs text-[#7CC4CB]">
                  Execute Node.js or Python inside Code/ after confirmation
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              {(['node', 'python'] as const).map((lang) => (
                <button
                  key={lang}
                  onClick={() => setCodeLanguage(lang)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    codeLanguage === lang
                      ? 'bg-[#0E4A52] border-[#00F0FF] text-[#00F0FF]'
                      : 'bg-[#020A0C] border-[#00D8E8]/35 text-[#7CC4CB]'
                  }`}
                >
                  {lang === 'node' ? 'Node.js' : 'Python'}
                </button>
              ))}
            </div>

            <textarea
              rows={6}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 p-3 font-mono text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
            />

            <button
              onClick={() => void handleQueueRunCode()}
              disabled={!codeInput.trim()}
              className="px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/60 text-xs font-semibold text-[#FFFFFF] disabled:opacity-45"
            >
              Request Approval &amp; Run Code
            </button>
          </div>

          <div className="sentex-panel rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#062126] border border-[#00D8E8]/45 flex items-center justify-center text-[#00F0FF]">
                <Terminal className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
                  Desktop Terminal Execution
                </h3>
                <p className="text-xs text-[#7CC4CB]">
                  Runs in Windows Terminal via Desktop App with approval gate
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Enter shell command (e.g. dir or hostname)..."
                value={shellCommandInput}
                onChange={(e) => setShellCommandInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleQueueShellCommand();
                }}
                className="flex-1 rounded-full bg-[#020A0C] border border-[#00D8E8]/40 px-4 py-2 text-xs text-[#FFFFFF] font-mono focus:outline-none focus:border-[#00F0FF]"
              />
              <button
                onClick={() => void handleQueueShellCommand()}
                disabled={!shellCommandInput.trim()}
                className="px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/60 text-xs font-semibold text-[#FFFFFF] disabled:opacity-45"
              >
                Request Run
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
