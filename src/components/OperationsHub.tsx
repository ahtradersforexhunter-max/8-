import { useState } from 'react';
import {
  Workflow,
  BookOpen,
  Code2,
  Network,
  ShieldCheck,
  Plus,
  Play,
  Trash2,
  Upload,
  OctagonAlert,
  Sparkles,
} from 'lucide-react';
import type {
  AutomationFlow,
  KnowledgeNote,
  SecurityLog,
  WorkspaceSettings,
} from '../types/sentex';

interface OperationsHubProps {
  initialSection: 'automation' | 'knowledge' | 'developer' | 'multi_agent' | 'security';
  automations: AutomationFlow[];
  notes: KnowledgeNote[];
  logs: SecurityLog[];
  settings: WorkspaceSettings;
  onAddAutomation: (flow: Omit<AutomationFlow, 'id' | 'userId'>) => Promise<void>;
  onToggleAutomation: (id: string, enabled: boolean) => Promise<void>;
  onDeleteAutomation: (id: string) => Promise<void>;
  onRunAutomation: (flow: AutomationFlow) => Promise<void>;
  onAddNote: (note: Omit<KnowledgeNote, 'id' | 'userId'>) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<WorkspaceSettings>) => Promise<void>;
  onRunPrompt: (prompt: string, mode?: 'fast' | 'balanced' | 'deep') => Promise<string>;
}

export function OperationsHub({
  initialSection,
  automations,
  notes,
  logs,
  settings,
  onAddAutomation,
  onToggleAutomation,
  onDeleteAutomation,
  onRunAutomation,
  onAddNote,
  onDeleteNote,
  onUpdateSettings,
  onRunPrompt,
}: OperationsHubProps) {
  const [section, setSection] = useState(initialSection);

  // Automation Studio state
  const [flowName, setFlowName] = useState('');
  const [triggerType, setTriggerType] = useState<AutomationFlow['triggerType']>('schedule');
  const [scheduleExpr, setScheduleExpr] = useState('09:00 Daily');
  const [flowPrompt, setFlowPrompt] = useState('');

  // Knowledge Hub state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteType, setNoteType] = useState<KnowledgeNote['docType']>('note');

  // Developer Mode state
  const [devPrompt, setDevPrompt] = useState('Create a responsive Python script to summarize CSV sales reports.');
  const [devOutput, setDevOutput] = useState('');
  const [devRunning, setDevRunning] = useState(false);

  // Multi-Agent state
  const [agentGoal, setAgentGoal] = useState('');
  const [agentPlan, setAgentPlan] = useState<{
    architect?: string;
    researcher?: string;
    operator?: string;
  }>({});
  const [agentBusy, setAgentBusy] = useState(false);

  const handleUploadDoc = (file?: File) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const detectedType: KnowledgeNote['docType'] =
      ext === 'pdf'
        ? 'pdf'
        : ext === 'csv' || ext === 'xlsx'
          ? 'excel'
          : ext === 'doc' || ext === 'docx'
            ? 'word'
            : file.type.startsWith('image/')
              ? 'image'
              : 'note';

    const reader = new FileReader();
    reader.onload = async () => {
      const raw = String(reader.result || '');
      const textBody = raw.startsWith('data:')
        ? `Uploaded binary file (${file.name}, ${Math.round(file.size / 1024)} KB). Indexed in Knowledge Hub.`
        : raw.slice(0, 18000);
      await onAddNote({
        title: file.name,
        content: textBody || 'Empty document',
        docType: detectedType,
        fileName: file.name,
      });
    };
    if (file.type.startsWith('text/') || ['md', 'csv', 'json', 'txt', 'py', 'js', 'ts'].includes(ext)) {
      reader.readAsText(file);
    } else {
      reader.readAsDataURL(file);
    }
  };

  const handleGenerateCode = async () => {
    if (!devPrompt.trim()) return;
    setDevRunning(true);
    try {
      const res = await onRunPrompt(
        `Developer Mode Request: ${devPrompt}\nProvide clean, production-ready code with clear usage steps.`,
        'deep'
      );
      setDevOutput(res);
    } finally {
      setDevRunning(false);
    }
  };

  const handleRunMultiAgent = async () => {
    if (!agentGoal.trim()) return;
    setAgentBusy(true);
    try {
      const [arch, res, ops] = await Promise.all([
        onRunPrompt(`You are SENTEX Architect Agent. Design the technical plan for: ${agentGoal}`, 'balanced'),
        onRunPrompt(`You are SENTEX Research Agent. Gather key facts, risks, and tools for: ${agentGoal}`, 'balanced'),
        onRunPrompt(`You are SENTEX File & Automation Operator. List concrete step-by-step PC/file actions for: ${agentGoal}`, 'fast'),
      ]);
      setAgentPlan({ architect: arch, researcher: res, operator: ops });
    } finally {
      setAgentBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Navigation Tabs */}
      <div className="sentex-panel rounded-2xl p-2 flex flex-wrap items-center gap-1.5">
        {[
          { id: 'automation', label: 'Automation Studio', icon: Workflow },
          { id: 'knowledge', label: 'Knowledge Hub', icon: BookOpen },
          { id: 'developer', label: 'Developer Mode', icon: Code2 },
          { id: 'multi_agent', label: 'Multi-Agent', icon: Network },
          { id: 'security', label: 'Emergency & Safety', icon: ShieldCheck },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              onClick={() => setSection(item.id as typeof section)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                section === item.id
                  ? 'bg-[#0E4A52] border border-[#00D8E8]/60 text-[#FFFFFF] font-semibold shadow-sm shadow-[#00D8E8]/20'
                  : 'text-[#7CC4CB] hover:bg-[#062126] hover:text-[#FFFFFF]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 text-[#00F0FF]" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 1. Automation Studio */}
      {section === 'automation' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-4 sentex-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
              Create Workflow Routine
            </h3>
            <input
              type="text"
              placeholder="Workflow name (e.g. Morning Brief 9 AM)"
              value={flowName}
              onChange={(e) => setFlowName(e.target.value)}
              className="w-full rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none focus:border-[#00F0FF]"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={triggerType}
                onChange={(e) => setTriggerType(e.target.value as AutomationFlow['triggerType'])}
                className="rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 px-2.5 py-2 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
              >
                <option value="schedule">Scheduled</option>
                <option value="startup">On PC Startup</option>
                <option value="voice">Voice Trigger</option>
                <option value="manual">Manual One-Click</option>
              </select>
              <input
                type="text"
                placeholder="09:00 Daily"
                value={scheduleExpr}
                onChange={(e) => setScheduleExpr(e.target.value)}
                className="rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 px-2.5 py-2 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
              />
            </div>
            <textarea
              rows={4}
              placeholder="Steps SENTEX should execute..."
              value={flowPrompt}
              onChange={(e) => setFlowPrompt(e.target.value)}
              className="w-full rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 p-3 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] resize-none focus:outline-none focus:border-[#00F0FF]"
            />
            <button
              onClick={async () => {
                if (!flowName.trim() || !flowPrompt.trim()) return;
                await onAddAutomation({
                  name: flowName.trim(),
                  triggerType,
                  scheduleExpr,
                  prompt: flowPrompt.trim(),
                  enabled: true,
                });
                setFlowName('');
                setFlowPrompt('');
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#135D67] text-[#FFFFFF] border border-[#00D8E8]/55 text-xs font-semibold"
            >
              <Plus className="w-4 h-4 text-[#00F0FF]" />
              Save Automation Flow
            </button>
          </div>

          <div className="xl:col-span-8 sentex-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
              Active Automation Workflows
            </h3>
            {automations.length === 0 ? (
              <p className="text-xs text-[#7CC4CB] py-8 text-center">
                No workflows created yet. Build your first routine on the left.
              </p>
            ) : (
              <div className="space-y-2.5">
                {automations.map((flow) => (
                  <div
                    key={flow.id}
                    className="rounded-xl bg-[#062126] border border-[#00D8E8]/35 p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1 flex-1 min-w-[200px]">
                      <div className="text-xs font-semibold text-[#FFFFFF]">{flow.name}</div>
                      <div className="text-[11px] text-[#00F0FF]">
                        {flow.triggerType} · {flow.scheduleExpr || 'On demand'}
                      </div>
                      <p className="text-xs text-[#7CC4CB]">{flow.prompt}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onToggleAutomation(flow.id, !flow.enabled)}
                        className={`px-3 py-1 rounded-full text-xs font-medium ${
                          flow.enabled
                            ? 'bg-[#0E4A52] text-[#00F0FF] border border-[#00D8E8]/55'
                            : 'bg-[#020A0C] text-[#5CA3AA] border border-[#00D8E8]/30'
                        }`}
                      >
                        {flow.enabled ? 'Enabled' : 'Paused'}
                      </button>
                      <button
                        onClick={() => onRunAutomation(flow)}
                        className="inline-flex items-center gap-1 px-3.5 py-1 rounded-full bg-[#0E4A52] border border-[#00D8E8]/55 text-[#FFFFFF] text-xs font-semibold hover:bg-[#135D67]"
                      >
                        <Play className="w-3 h-3 text-[#00F0FF]" /> Run Now
                      </button>
                      <button
                        onClick={() => onDeleteAutomation(flow.id)}
                        className="p-1.5 rounded text-[#7CC4CB] hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Knowledge Hub */}
      {section === 'knowledge' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-4 sentex-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
              Add Document or Note
            </h3>
            <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-[#00D8E8]/40 hover:border-[#00F0FF] p-4 cursor-pointer bg-[#020A0C]">
              <Upload className="w-4 h-4 text-[#00F0FF]" />
              <span className="text-xs text-[#7CC4CB]">Upload TXT, MD, CSV, JSON, PDF, Word</span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => handleUploadDoc(e.target.files?.[0])}
              />
            </label>
            <input
              type="text"
              placeholder="Title..."
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              className="w-full rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none focus:border-[#00F0FF]"
            />
            <select
              value={noteType}
              onChange={(e) => setNoteType(e.target.value as KnowledgeNote['docType'])}
              className="w-full rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 px-3 py-2 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
            >
              <option value="note">Knowledge Note</option>
              <option value="pdf">PDF Summary</option>
              <option value="excel">Excel / CSV Data</option>
              <option value="word">Word Document</option>
              <option value="web">Web Research</option>
            </select>
            <textarea
              rows={4}
              placeholder="Document text or insights..."
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              className="w-full rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 p-3 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] resize-none focus:outline-none focus:border-[#00F0FF]"
            />
            <button
              onClick={async () => {
                if (!noteTitle.trim() || !noteContent.trim()) return;
                await onAddNote({
                  title: noteTitle.trim(),
                  content: noteContent.trim(),
                  docType: noteType,
                });
                setNoteTitle('');
                setNoteContent('');
              }}
              className="w-full px-4 py-2 rounded-full bg-[#0E4A52] hover:bg-[#135D67] border border-[#00D8E8]/55 text-[#FFFFFF] text-xs font-semibold"
            >
              Index in Knowledge Hub
            </button>
          </div>

          <div className="xl:col-span-8 sentex-panel rounded-2xl p-4 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
              Indexed Knowledge Base ({notes.length})
            </h3>
            {notes.length === 0 ? (
              <p className="text-xs text-[#7CC4CB] py-8 text-center">
                Upload files or add notes so SENTEX can reference them automatically during chats.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                {notes.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-xl bg-[#062126] border border-[#00D8E8]/35 p-3 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[#FFFFFF]">
                        {n.title}{' '}
                        <span className="text-[11px] font-normal text-[#00F0FF] uppercase ml-1">
                          · {n.docType}
                        </span>
                      </div>
                      <p className="text-xs text-[#7CC4CB] line-clamp-3 whitespace-pre-wrap">
                        {n.content}
                      </p>
                    </div>
                    <button
                      onClick={() => onDeleteNote(n.id)}
                      className="p-1.5 text-[#7CC4CB] hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. Developer Mode */}
      {section === 'developer' && (
        <div className="sentex-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
                SENTEX Developer Mode
              </h3>
              <p className="text-xs text-[#7CC4CB]">
                Generate websites, Python scripts, HTML/CSS/JS modules, and automation code.
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={devPrompt}
              onChange={(e) => setDevPrompt(e.target.value)}
              className="flex-1 rounded-xl bg-[#020A0C] border border-[#00D8E8]/35 px-3.5 py-2.5 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
            />
            <button
              onClick={handleGenerateCode}
              disabled={devRunning}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#0E4A52] hover:bg-[#135D67] border border-[#00D8E8]/55 text-[#FFFFFF] text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 text-[#00F0FF]" />
              {devRunning ? 'Generating Code...' : 'Build Solution'}
            </button>
          </div>
          {devOutput && (
            <pre className="rounded-xl bg-[#020A0C] border border-[#00D8E8]/35 p-4 text-xs text-[#00F0FF] font-mono overflow-x-auto max-h-96 whitespace-pre-wrap">
              {devOutput}
            </pre>
          )}
        </div>
      )}

      {/* 4. Multi-Agent System */}
      {section === 'multi_agent' && (
        <div className="sentex-panel rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
              Multi-Agent Orchestration Grid
            </h3>
            <p className="text-xs text-[#7CC4CB]">
              SENTEX splits complex goals across parallel Coder, Researcher, and File Operator agents.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              placeholder="Enter mission goal (e.g. Launch a weekly client reporting pipeline)..."
              value={agentGoal}
              onChange={(e) => setAgentGoal(e.target.value)}
              className="flex-1 rounded-xl bg-[#020A0C] border border-[#00D8E8]/35 px-3.5 py-2.5 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none focus:border-[#00F0FF]"
            />
            <button
              onClick={handleRunMultiAgent}
              disabled={agentBusy || !agentGoal.trim()}
              className="px-5 py-2.5 rounded-full bg-[#0E4A52] hover:bg-[#135D67] border border-[#00D8E8]/55 text-[#FFFFFF] text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
            >
              {agentBusy ? 'Coordinating Agents...' : 'Deploy Multi-Agent'}
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {[
              { title: 'Architect / Coder Agent', body: agentPlan.architect },
              { title: 'Web & Research Agent', body: agentPlan.researcher },
              { title: 'PC & File Operator Agent', body: agentPlan.operator },
            ].map((card) => (
              <div
                key={card.title}
                className="rounded-xl bg-[#062126] border border-[#00D8E8]/35 p-3.5 space-y-2"
              >
                <h4 className="text-xs font-semibold text-[#00F0FF]">{card.title}</h4>
                <div className="text-xs text-[#7CC4CB] whitespace-pre-wrap max-h-72 overflow-y-auto">
                  {card.body || 'Waiting for mission deployment...'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Emergency Stop & Activity */}
      {section === 'security' && (
        <div className="space-y-4">
          <div className="sentex-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
                Emergency Stop &amp; Autonomous Control
              </h3>
              <p className="text-xs text-[#7CC4CB]">
                Halt all autonomous PC and automation tasks immediately if needed.
              </p>
            </div>
            <button
              onClick={() =>
                onUpdateSettings({ emergencyStopActive: !settings.emergencyStopActive })
              }
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                settings.emergencyStopActive
                  ? 'bg-[#0E4A52] border border-[#00D8E8]/55 text-[#FFFFFF]'
                  : 'bg-red-600 text-white hover:bg-red-500'
              }`}
            >
              <OctagonAlert className="w-4 h-4" />
              {settings.emergencyStopActive ? 'Resume SENTEX Execution' : 'EMERGENCY STOP'}
            </button>
          </div>

          <div className="sentex-panel rounded-2xl p-4 space-y-2">
            <h4 className="font-display text-sm font-semibold text-[#FFFFFF]">
              Recent Activity
            </h4>
            {logs.length === 0 ? (
              <p className="text-xs text-[#7CC4CB] py-6 text-center">No recent events recorded.</p>
            ) : (
              <div className="divide-y divide-[#00D8E8]/20 max-h-80 overflow-y-auto">
                {logs.map((log) => (
                  <div key={log.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="font-semibold text-[#FFFFFF]">{log.action}</span>
                      {log.detail && (
                        <span className="text-[#7CC4CB] ml-2">{log.detail}</span>
                      )}
                    </div>
                    <span className="font-mono-tabular text-[11px] uppercase text-[#00F0FF] shrink-0">
                      {log.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
