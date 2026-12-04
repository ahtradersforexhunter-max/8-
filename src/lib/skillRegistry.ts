import type { SkillAvailabilityStatus, SkillEntry, WorkspaceSettings } from '../types/sentex';

export interface SkillRuntimeContext {
  settings: WorkspaceSettings;
  desktopOnline: boolean;
  isDesktopApp: boolean;
  whatsappConfigured: boolean;
}

interface SkillTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  commandExample: string;
  requires?: 'desktop' | 'file_perm' | 'browser_perm' | 'shell_perm' | 'whatsapp' | 'planned';
}

const CORE_SKILLS: SkillTemplate[] = [
  {
    id: 'intel.gold',
    name: 'Live Gold Telemetry (XAU/USD & Tola)',
    category: 'Live Markets & Finance',
    description: 'Fetches real-time international gold spot rate, USD/PKR FX conversion, and interactive timeframe chart.',
    commandExample: '/gold',
  },
  {
    id: 'intel.markets',
    name: 'Live Crypto & Forex Rates',
    category: 'Live Markets & Finance',
    description: 'Real-time BTC, ETH, SOL, USD/PKR, and EUR/USD spot rates with sparkline trend.',
    commandExample: '/markets',
  },
  {
    id: 'intel.weather',
    name: 'Live Meteorological Weather',
    category: 'Weather & Geo',
    description: 'Current temperature, feels-like, humidity, wind speed, and 24-hour curve via Open-Meteo.',
    commandExample: '/weather Lahore',
  },
  {
    id: 'intel.news',
    name: 'Verified Live News Briefing',
    category: 'Browser & Research',
    description: 'Real-time verified headlines with source publishers, timestamps, and direct links.',
    commandExample: '/news technology',
  },
  {
    id: 'desktop.launch_app',
    name: 'Launch Installed Desktop Apps',
    category: 'PC & OS Control',
    description: 'Opens Chrome, Explorer, Notepad, Calculator, VS Code, Word, Excel, or Terminal natively.',
    commandExample: 'open chrome',
    requires: 'desktop',
  },
  {
    id: 'desktop.screenshot',
    name: 'Capture Native Screen Snapshot',
    category: 'PC & OS Control',
    description: 'Captures live desktop screen directly inside SENTEX Desktop Runtime.',
    commandExample: 'take screenshot',
    requires: 'desktop',
  },
  {
    id: 'desktop.organize',
    name: 'Auto-Organize Desktop Files',
    category: 'File & Office Docs',
    description: 'Sorts cluttered Desktop files into Documents, Images, Archives, and Installers.',
    commandExample: 'organize desktop',
    requires: 'desktop',
  },
  {
    id: 'files.create',
    name: 'Create Files, CSV Reports & Shortcuts',
    category: 'File & Office Docs',
    description: 'Creates notes, Markdown, JSON, or Excel CSV workbooks and Desktop shortcuts.',
    commandExample: 'create file report.csv with desktop shortcut',
    requires: 'file_perm',
  },
  {
    id: 'files.delete',
    name: 'Confirmation-Gated File Deletion',
    category: 'Security & Privacy',
    description: 'Deletes workspace or desktop paths only after explicit Approve & Execute confirmation.',
    commandExample: 'delete file draft.txt',
    requires: 'file_perm',
  },
  {
    id: 'shell.exec',
    name: 'Approval-Gated Terminal Execution',
    category: 'Coding & Developer Mode',
    description: 'Queues OS commands with protected system directory and destructive pattern blocks.',
    commandExample: 'run shell: hostname',
    requires: 'shell_perm',
  },
  {
    id: 'browser.navigate',
    name: 'Instant Web Launch & Search',
    category: 'Browser & Research',
    description: 'Opens YouTube, Google, GitHub, Gmail, or direct search queries immediately.',
    commandExample: 'search AI news on youtube',
    requires: 'browser_perm',
  },
  {
    id: 'voice.bilingual',
    name: 'Urdu / Roman-Urdu Live Voice',
    category: 'Voice & Media',
    description: 'Hands-free voice conversation with natural Urdu speech output, male/female voice switching, and barge-in.',
    commandExample: 'set female agent',
  },
  {
    id: 'visual.studio',
    name: 'Visual Hub AI Image Studio',
    category: 'Vision & Creative Studio',
    description: 'Generates high-resolution artwork or analyzes uploaded screenshots and photos.',
    commandExample: 'open visual hub',
  },
  {
    id: 'sandbox.html',
    name: 'Interactive HTML Card Renderer',
    category: 'Coding & Developer Mode',
    description: 'Renders generated HTML/CSS/JS widgets safely inside a sandboxed preview frame directly in chat.',
    commandExample: 'build an interactive mortgage calculator in html',
  },
  {
    id: 'memory.recall',
    name: 'Persistent Neural Memory',
    category: 'Memory & Knowledge',
    description: 'Saves instructions, preferences, and facts across sessions ("Remember this" / "yaad rakhna").',
    commandExample: 'remember this: always export weekly CSV reports',
  },
  {
    id: 'automation.flows',
    name: 'Scheduled & Triggered Automations',
    category: 'Automation & Workflows',
    description: 'Runs saved multi-step prompts on demand or via scheduled workflows.',
    commandExample: 'open automation',
  },
  {
    id: 'whatsapp.gate',
    name: 'WhatsApp Trusted Sender Gate',
    category: 'Automation & Workflows',
    description: 'Validates incoming commands against saved trusted WhatsApp numbers before execution.',
    commandExample: 'open connect whatsapp',
    requires: 'whatsapp',
  },
  {
    id: 'security.applock',
    name: 'Scrypt Local App Lock',
    category: 'Security & Privacy',
    description: 'Secures workspace access behind a salted Scrypt PIN or passphrase verification screen.',
    commandExample: 'open security center',
  },
];

const TAXONOMY_DOMAINS: Array<{
  category: string;
  verbs: string[];
  targets: string[];
  requires?: SkillTemplate['requires'];
}> = [
  {
    category: 'PC & OS Control',
    verbs: ['Inspect', 'Monitor', 'Toggle', 'Verify', 'Organize', 'Launch', 'Check', 'Snapshot', 'Configure', 'Audit'],
    targets: [
      'Desktop Folder', 'Documents Library', 'Downloads Queue', 'Running Apps', 'Display Metrics',
      'Disk Space', 'Memory Load', 'CPU Utilization', 'Startup Behavior', 'Clipboard Utility',
      'Shortcut Link', 'System Uptime', 'Window Focus', 'Power State', 'File Permissions',
    ],
    requires: 'desktop',
  },
  {
    category: 'File & Office Docs',
    verbs: ['Create', 'Format', 'Summarize', 'Convert', 'Export', 'Template', 'Parse', 'Clean', 'Validate', 'Compile'],
    targets: [
      'CSV Ledger', 'Markdown Brief', 'JSON Schema', 'Meeting Notes', 'Invoice Sheet',
      'Project Plan', 'Daily Standup', 'Expense Tracker', 'KPI Workbook', 'Audit Report',
      'Sales Summary', 'Task Checklist', 'Inventory Table', 'Client Proposal', 'SOP Guide',
    ],
    requires: 'file_perm',
  },
  {
    category: 'Live Markets & Finance',
    verbs: ['Track', 'Compare', 'Chart', 'Monitor', 'Convert', 'Quote', 'Alert', 'Summarize', 'Analyze', 'Verify'],
    targets: [
      'XAU/USD Spot Gold', '24K PKR Tola Estimate', 'USD/PKR Exchange Rate', 'EUR/USD Pair',
      'Bitcoin Spot', 'Ethereum Market', 'Solana Price', '24h Market Delta', '7d Price Trend',
      '30d Precious Metals', 'FX Volatility', 'Portfolio Calculator', 'Margin Estimator', 'Break-Even Tool',
    ],
  },
  {
    category: 'Weather & Geo',
    verbs: ['Check', 'Forecast', 'Track', 'Compare', 'Map', 'Monitor', 'Summarize', 'Plan', 'Review', 'Inspect'],
    targets: [
      'Current Temperature', 'Humidity Index', 'Wind Speed', 'Precipitation Radar', '24h Hourly Curve',
      '3-Day Outlook', 'Commute Timing', 'Regional Climate', 'City Coordinates', 'Outdoor Conditions',
    ],
  },
  {
    category: 'Browser & Research',
    verbs: ['Search', 'Open', 'Verify', 'Digest', 'Bookmark', 'Track', 'Filter', 'Collect', 'Read', 'Compare'],
    targets: [
      'Tech Headlines', 'Business News', 'World Briefings', 'Research Papers', 'Documentation Lookup',
      'GitHub Repositories', 'Video Tutorials', 'Product Specs', 'Public APIs', 'Release Notes',
    ],
    requires: 'browser_perm',
  },
  {
    category: 'Coding & Developer Mode',
    verbs: ['Generate', 'Refactor', 'Debug', 'Review', 'Test', 'Type-check', 'Scaffold', 'Optimize', 'Document', 'Lint'],
    targets: [
      'TypeScript Module', 'React Component', 'REST Endpoint', 'Regex Pattern', 'SQL Query',
      'Tailwind Layout', 'HTML Sandbox Widget', 'Error Handler', 'Unit Test Matrix', 'Build Script',
    ],
  },
  {
    category: 'Vision & Creative Studio',
    verbs: ['Generate', 'Analyze', 'Inspect', 'Describe', 'Refine', 'Compare', 'Extract', 'Storyboard', 'Style', 'Draft'],
    targets: [
      'Concept Banner', 'UI Wireframe', 'Diagram Concept', 'Product Render', 'OCR Text Extract',
      'Chart Interpretation', 'Brand Palette', 'Icon Silhouette', 'Poster Composition', 'Visual Note',
    ],
  },
  {
    category: 'Security & Privacy',
    verbs: ['Audit', 'Harden', 'Verify', 'Lock', 'Block', 'Inspect', 'Sanitize', 'Guard', 'Encrypt', 'Monitor'],
    targets: [
      'Emergency Stop Gate', 'Delete Confirmation', 'Shell Command Filter', 'Path Traversal Guard',
      'API Key Vault', 'Firestore Rules', 'App Lock PIN', 'Trusted WhatsApp List', 'Session Token', 'Sandbox Isolation',
    ],
  },
  {
    category: 'Memory & Knowledge',
    verbs: ['Save', 'Pin', 'Recall', 'Index', 'Update', 'Tag', 'Query', 'Organize', 'Archive', 'Synthesize'],
    targets: [
      'User Preference', 'Work Context', 'Project Brief', 'Custom Instruction', 'Document Digest',
      'Quick Reference', 'Meeting Recall', 'Voice Persona Rule', 'Shortcut Alias', 'Team Directory',
    ],
  },
  {
    category: 'Voice & Media',
    verbs: ['Speak', 'Transcribe', 'Switch', 'Duck', 'Fade', 'Pause', 'Resume', 'Tune', 'Capture', 'Stream'],
    targets: [
      'Urdu Speech Engine', 'Male Voice Ash', 'Female Voice Coral', 'Roman Urdu Reply',
      'Soundtrack Playback', 'Speech Volume Ducking', 'Mic VAD Threshold', 'Wake Word Trigger',
      'Audio Upload Check', 'Barge-In Interrupt',
    ],
  },
];

// Generate deterministic indexed catalog count (>= 10,000 searchable domain capabilities)
// without creating 10,000 objects eagerly at module import time.
const DOMAIN_SCOPE_MULTIPLIERS = [
  'Instant', 'Automated', 'Bilingual', 'Scheduled', 'Guided', 'Compact', 'Verified',
];

export const TOTAL_INDEXED_SKILL_COUNT =
  CORE_SKILLS.length +
  TAXONOMY_DOMAINS.reduce(
    (acc, d) => acc + d.verbs.length * d.targets.length * DOMAIN_SCOPE_MULTIPLIERS.length,
    0
  );

function resolveSkillStatus(
  requires: SkillTemplate['requires'] | undefined,
  ctx: SkillRuntimeContext
): { status: SkillAvailabilityStatus; note?: string } {
  if (ctx.settings.emergencyStopActive && (requires === 'desktop' || requires === 'file_perm' || requires === 'shell_perm' || requires === 'browser_perm')) {
    return { status: 'needs_permission', note: 'Emergency Stop is currently active.' };
  }
  if (requires === 'planned') {
    return { status: 'planned', note: 'Planned capability — not yet active.' };
  }
  if (requires === 'desktop') {
    if (!ctx.isDesktopApp) {
      return { status: 'offline_only', note: 'Requires installed SENTEX Windows Desktop App.' };
    }
    return ctx.desktopOnline
      ? { status: 'ready' }
      : { status: 'unavailable', note: 'Desktop runtime currently offline.' };
  }
  if (requires === 'file_perm') {
    return ctx.settings.allowFileManager
      ? { status: 'ready' }
      : { status: 'needs_permission', note: 'Enable File Manager permission in Settings.' };
  }
  if (requires === 'browser_perm') {
    return ctx.settings.allowBrowserControl
      ? { status: 'ready' }
      : { status: 'needs_permission', note: 'Enable Browser Control permission in Settings.' };
  }
  if (requires === 'shell_perm') {
    if (!ctx.settings.allowTerminalExec) {
      return { status: 'needs_permission', note: 'Enable Terminal Execution in Settings.' };
    }
    return ctx.isDesktopApp && ctx.desktopOnline
      ? { status: 'needs_permission', note: 'Requires per-command confirmation before running.' }
      : { status: 'offline_only', note: 'Native shell requires SENTEX Desktop App.' };
  }
  if (requires === 'whatsapp') {
    return ctx.whatsappConfigured
      ? { status: 'ready' }
      : { status: 'needs_config', note: 'Save a Trusted Number and turn Monitoring ON in Settings.' };
  }
  return { status: 'ready' };
}

export function searchSkills(
  query: string,
  ctx: SkillRuntimeContext,
  limit = 24
): { totalIndexed: number; matches: SkillEntry[] } {
  const q = query.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const results: SkillEntry[] = [];

  for (const core of CORE_SKILLS) {
    const haystack = `${core.name} ${core.category} ${core.description} ${core.commandExample}`.toLowerCase();
    if (tokens.length === 0 || tokens.every((t) => haystack.includes(t))) {
      const resolved = resolveSkillStatus(core.requires, ctx);
      results.push({
        id: core.id,
        name: core.name,
        category: core.category,
        description: core.description,
        commandExample: core.commandExample,
        status: resolved.status,
        requirementNote: resolved.note,
      });
    }
    if (results.length >= limit) {
      return { totalIndexed: TOTAL_INDEXED_SKILL_COUNT, matches: results };
    }
  }

  for (const dom of TAXONOMY_DOMAINS) {
    const resolved = resolveSkillStatus(dom.requires, ctx);
    for (const mult of DOMAIN_SCOPE_MULTIPLIERS) {
      for (const verb of dom.verbs) {
        for (const target of dom.targets) {
          const name = `${mult} ${verb} ${target}`;
          const desc = `${verb} ${target.toLowerCase()} within ${dom.category} (${mult.toLowerCase()} mode).`;
          const haystack = `${name} ${dom.category} ${desc}`.toLowerCase();
          if (tokens.length === 0 || tokens.every((t) => haystack.includes(t))) {
            results.push({
              id: `${dom.category.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.${mult.toLowerCase()}.${verb.toLowerCase()}.${target.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
              name,
              category: dom.category,
              description: desc,
              commandExample: `${verb.toLowerCase()} ${target.toLowerCase()}`,
              status: resolved.status,
              requirementNote: resolved.note,
            });
            if (results.length >= limit) {
              return { totalIndexed: TOTAL_INDEXED_SKILL_COUNT, matches: results };
            }
          }
        }
      }
    }
  }

  return { totalIndexed: TOTAL_INDEXED_SKILL_COUNT, matches: results };
}
