import { useMemo, useState } from 'react';
import {
  Activity,
  Code2,
  ExternalLink,
  Eye,
  Newspaper,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { VisualPayload, WorkspaceSettings } from '../types/sentex';
import { fetchLiveIntelligence, isDesktopAppEnvironment } from '../lib/commandExecutor';
import { searchSkills, TOTAL_INDEXED_SKILL_COUNT } from '../lib/skillRegistry';

interface DynamicVisualCardProps {
  payload: VisualPayload;
  settings?: WorkspaceSettings;
  desktopOnline?: boolean;
  onQuickCommand?: (cmd: string) => void;
}

function buildHardenedSandboxSrcDoc(rawHtml: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:;">`;
  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${cspMeta}`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${cspMeta}<style>body{margin:0;padding:12px;background:#062126;color:#FFFFFF;font-family:system-ui,sans-serif;}</style></head><body>${rawHtml}</body></html>`;
}

export function extractHtmlFenceFromMarkdown(content: string): string | null {
  const match = content.match(/```html\s*([\s\S]*?)```/i);
  return match?.[1]?.trim() || null;
}

export function DynamicVisualCard({
  payload: initialPayload,
  settings,
  desktopOnline = false,
  onQuickCommand,
}: DynamicVisualCardProps) {
  const [payload, setPayload] = useState<VisualPayload>(initialPayload);
  const [loadingTf, setLoadingTf] = useState(false);
  const [htmlViewMode, setHtmlViewMode] = useState<'preview' | 'code'>('preview');
  const [skillFilter, setSkillFilter] = useState(initialPayload.skillQuery || '');

  const handleTimeframeSwitch = async (tf: '24h' | '7d' | '1m') => {
    if (payload.kind !== 'gold' && payload.kind !== 'markets') return;
    setLoadingTf(true);
    try {
      const updated = await fetchLiveIntelligence(payload.kind, undefined, tf);
      setPayload(updated);
    } finally {
      setLoadingTf(false);
    }
  };

  const chartGeometry = useMemo(() => {
    const pts = payload.series || [];
    if (pts.length < 2) return null;
    const w = 260;
    const h = 68;
    const vals = pts.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const range = Math.max(0.0001, max - min);
    const coords = pts.map((p, idx) => {
      const x = (idx / Math.max(1, pts.length - 1)) * w;
      const normalized = (p.value - min) / range;
      const y = h - 8 - normalized * (h - 16);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return {
      line: coords.join(' '),
      area: `0,${h} ${coords.join(' ')} ${w},${h}`,
      minLabel: pts[0]?.label,
      maxLabel: pts[pts.length - 1]?.label,
      low: min,
      high: max,
    };
  }, [payload.series]);

  const filteredSkills = useMemo(() => {
    if (payload.kind !== 'skills_catalog') return payload.skills || [];
    if (!skillFilter.trim() && payload.skills?.length) return payload.skills;
    const ctx = {
      settings: settings || {
        userId: 'local',
        pcControlLevel: 'full_with_confirmation' as const,
        allowMouseKeyboard: true,
        allowFileManager: true,
        allowBrowserControl: true,
        allowGalleryAccess: true,
        allowTerminalExec: true,
        requireDeleteApproval: true,
        whatsappConnected: false,
        emergencyStopActive: false,
      },
      desktopOnline,
      isDesktopApp: isDesktopAppEnvironment(),
      whatsappConfigured: Boolean(
        settings?.whatsappMonitoringEnabled && (settings?.whatsappTrustedNumbers?.length || 0) > 0
      ),
    };
    return searchSkills(skillFilter, ctx, 20).matches;
  }, [desktopOnline, payload.kind, payload.skills, settings, skillFilter]);

  const statusTone =
    payload.status === 'live'
      ? 'bg-[#020A0C] text-[#00E676] border-[#00D8E8]/35'
      : payload.status === 'delayed'
        ? 'bg-[#020A0C] text-[#00F0FF] border-[#00D8E8]/35'
        : 'bg-[#020A0C] text-amber-400 border-[#00D8E8]/35';

  if (payload.kind === 'image_card' && payload.imageDataUrl) {
    return (
      <div className="mt-2 rounded-xl bg-[#062126] border border-[#00D8E8]/35 overflow-hidden p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#FFFFFF] truncate">
            <Sparkles className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            {payload.title || 'Generated Visual'}
          </span>
          <a
            href={payload.imageDataUrl}
            download={`sentex_image_${Date.now()}.png`}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/45 hover:border-[#00F0FF] text-[10px] text-[#00F0FF] shrink-0"
          >
            Download PNG
          </a>
        </div>
        <img
          src={payload.imageDataUrl}
          alt={payload.title || 'SENTEX generated image'}
          referrerPolicy="no-referrer"
          className="w-full max-h-72 rounded-lg border border-[#00D8E8]/30 object-contain bg-[#020A0C]"
        />
        <div className="flex items-center justify-between text-[9px] text-[#7CC4CB]">
          <span>{payload.provider}</span>
          <span>{payload.summary}</span>
        </div>
      </div>
    );
  }

  if (payload.kind === 'table' && payload.tableHeaders && payload.tableRows) {
    return (
      <div className="mt-2 rounded-xl bg-[#062126] border border-[#00D8E8]/35 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#FFFFFF]">{payload.title}</span>
          <span className="text-[9px] uppercase text-[#00F0FF]">{payload.provider}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-[#00D8E8]/35 text-[#00F0FF]">
                {payload.tableHeaders.map((h) => (
                  <th key={h} className="py-1.5 px-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {payload.tableRows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-[#00D8E8]/20 text-[#FFFFFF]">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="py-1.5 px-2">{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (payload.kind === 'html_preview' && payload.htmlCode) {
    return (
      <div className="mt-2 rounded-xl bg-[#062126] border border-[#00D8E8]/35 overflow-hidden space-y-2 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#FFFFFF]">
            <Sparkles className="w-3.5 h-3.5 text-[#00F0FF]" />
            {payload.title || 'Interactive HTML Preview'}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setHtmlViewMode('preview')}
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] ${
                htmlViewMode === 'preview'
                  ? 'bg-[#0E4A52] border border-[#00D8E8]/55 text-[#FFFFFF] font-semibold'
                  : 'bg-[#020A0C] text-[#7CC4CB]'
              }`}
            >
              <Eye className="w-3 h-3" /> Preview
            </button>
            <button
              onClick={() => setHtmlViewMode('code')}
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] ${
                htmlViewMode === 'code'
                  ? 'bg-[#0E4A52] border border-[#00D8E8]/55 text-[#FFFFFF] font-semibold'
                  : 'bg-[#020A0C] text-[#7CC4CB]'
              }`}
            >
              <Code2 className="w-3 h-3" /> Code
            </button>
          </div>
        </div>
        {htmlViewMode === 'preview' ? (
          <iframe
            sandbox="allow-scripts"
            srcDoc={buildHardenedSandboxSrcDoc(payload.htmlCode)}
            title={payload.title || 'Sandboxed HTML Widget'}
            className="w-full h-64 rounded-lg border border-[#00D8E8]/35 bg-[#020A0C]"
          />
        ) : (
          <pre className="max-h-64 overflow-auto rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 p-2 text-[10px] font-mono text-[#00F0FF]">
            {payload.htmlCode}
          </pre>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-xl bg-[#062126] border border-[#00D8E8]/35 p-3 space-y-2.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {payload.kind === 'news' ? (
            <Newspaper className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
          ) : payload.kind === 'gold' || payload.kind === 'markets' ? (
            <TrendingUp className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
          ) : (
            <Activity className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
          )}
          <span className="font-display text-xs font-semibold text-[#FFFFFF] truncate">
            {payload.title}
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase ${statusTone}`}
        >
          {payload.status}
        </span>
      </div>

      {/* Timeframe selector for live gold/markets */}
      {(payload.kind === 'gold' || payload.kind === 'markets') && (
        <div className="flex items-center gap-1">
          {(['24h', '7d', '1m'] as const).map((tf) => (
            <button
              key={tf}
              disabled={loadingTf}
              onClick={() => void handleTimeframeSwitch(tf)}
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono-tabular transition-colors ${
                (payload.timeframe || '7d') === tf
                  ? 'bg-[#0E4A52] border border-[#00D8E8]/55 text-[#FFFFFF] font-semibold'
                  : 'bg-[#020A0C] border border-[#00D8E8]/30 text-[#7CC4CB] hover:border-[#00F0FF]'
              }`}
            >
              {tf}
            </button>
          ))}
          {loadingTf && <span className="text-[10px] text-[#00F0FF] ml-1">Updating...</span>}
        </div>
      )}

      {/* Metrics grid */}
      {payload.metrics && payload.metrics.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          {payload.metrics.map((m) => (
            <div
              key={m.label}
              className="rounded-lg bg-[#020A0C] border border-[#00D8E8]/30 px-2.5 py-1.5"
            >
              <div className="text-[10px] text-[#7CC4CB] truncate">{m.label}</div>
              <div className="font-mono-tabular text-xs font-semibold text-[#FFFFFF] truncate">
                {m.value}
              </div>
              {m.sublabel && <div className="text-[9px] text-[#00F0FF] truncate">{m.sublabel}</div>}
            </div>
          ))}
        </div>
      )}

      {/* Sparkline / Chart */}
      {chartGeometry && (
        <div className="rounded-lg bg-[#020A0C] border border-[#00D8E8]/30 p-2 space-y-1">
          <svg viewBox="0 0 260 68" className="w-full h-16 overflow-visible">
            <defs>
              <linearGradient id="sentexCardGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#00F0FF" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#00F0FF" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <polygon points={chartGeometry.area} fill="url(#sentexCardGrad)" />
            <polyline fill="none" stroke="#00F0FF" strokeWidth="1.8" points={chartGeometry.line} />
          </svg>
          <div className="flex justify-between text-[9px] font-mono-tabular text-[#7CC4CB]">
            <span>{chartGeometry.minLabel}</span>
            <span>
              Range: {chartGeometry.low} – {chartGeometry.high} {payload.unit || ''}
            </span>
            <span>{chartGeometry.maxLabel}</span>
          </div>
        </div>
      )}

      {/* News items */}
      {payload.newsItems && payload.newsItems.length > 0 && (
        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
          {payload.newsItems.map((item, idx) => (
            <a
              key={`${item.url}-${idx}`}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="block rounded-lg bg-[#020A0C] border border-[#00D8E8]/30 hover:border-[#00F0FF] p-2 transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] font-medium text-[#FFFFFF] leading-snug">
                  {item.title}
                </span>
                <ExternalLink className="w-3 h-3 text-[#00F0FF] shrink-0 mt-0.5" />
              </div>
              <div className="flex items-center justify-between text-[9px] text-[#7CC4CB] mt-1">
                <span className="text-[#00F0FF] font-medium">{item.publisher}</span>
                <span>{item.publishedAt}</span>
              </div>
            </a>
          ))}
        </div>
      )}

      {/* Skills catalog browser */}
      {payload.kind === 'skills_catalog' && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 rounded-lg bg-[#020A0C] border border-[#00D8E8]/30 px-2.5 py-1">
            <Search className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
            <input
              type="text"
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value)}
              placeholder={`Search ${(payload.skillTotalCount || TOTAL_INDEXED_SKILL_COUNT).toLocaleString()}+ skills...`}
              className="flex-1 bg-transparent text-[11px] text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none"
            />
          </div>
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
            {filteredSkills.map((sk) => (
              <div
                key={sk.id}
                className="rounded-lg bg-[#020A0C] border border-[#00D8E8]/30 p-2 flex items-start justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-semibold text-[#FFFFFF]">{sk.name}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[9px] uppercase font-medium border ${
                        sk.status === 'ready'
                          ? 'bg-[#062126] text-[#00E676] border-[#00D8E8]/35'
                          : sk.status === 'needs_permission'
                            ? 'bg-[#062126] text-amber-300 border-[#00D8E8]/35'
                            : 'bg-[#062126] text-[#7CC4CB] border-[#00D8E8]/35'
                      }`}
                    >
                      {sk.status.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#7CC4CB]">{sk.description}</div>
                  {sk.requirementNote && (
                    <div className="text-[9px] text-amber-400">{sk.requirementNote}</div>
                  )}
                </div>
                {onQuickCommand && (
                  <button
                    onClick={() => onQuickCommand(sk.commandExample)}
                    className="px-2.5 py-1 rounded-full bg-[#0E4A52] border border-[#00D8E8]/40 text-[10px] text-[#00F0FF] hover:bg-[#135D67] hover:text-[#FFFFFF] shrink-0 font-medium transition-colors"
                  >
                    Try
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Footer Attribution */}
      <div className="pt-1 border-t border-[#00D8E8]/30 flex flex-wrap items-center justify-between gap-2 text-[9px] text-[#7CC4CB]">
        <span>
          Source: <strong className="text-[#00F0FF]">{payload.provider}</strong>
        </span>
        <div className="flex items-center gap-2">
          <span>{new Date(payload.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          {payload.sourceUrl && (
            <a
              href={payload.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 text-[#00F0FF] hover:underline font-medium"
            >
              Verify <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
