import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Maximize2,
  RotateCw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AiImageGenerationState,
  ImageProviderId,
  ImageProviderInfo,
} from '../types/sentex';
import type { MediaItem } from './VisualHubStudio';

interface AiImageDisplayCardProps {
  images: MediaItem[];
  genState: AiImageGenerationState;
  providers: ImageProviderInfo[];
  selectedProvider: ImageProviderId;
  onSelectProvider: (provider: ImageProviderId) => void;
  onOpenVisualHub: () => void;
}

export function AiImageDisplayCard({
  images,
  genState,
  providers,
  selectedProvider,
  onSelectProvider,
  onOpenVisualHub,
}: AiImageDisplayCardProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [images.length, images[0]?.id]);

  useEffect(() => {
    if (!fullScreenOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullScreenOpen(false);
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        setActiveIndex((idx) => (idx + 1) % images.length);
        setZoom(1);
        setRotation(0);
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        setActiveIndex((idx) => (idx - 1 + images.length) % images.length);
        setZoom(1);
        setRotation(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullScreenOpen, images.length]);

  const activeImage = images[activeIndex] || images[0] || null;
  const configuredProviders = providers.filter((p) => p.configured);

  return (
    <>
      <div className="sentex-panel rounded-2xl p-4 flex flex-col justify-between gap-2.5 relative overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[#00F0FF] shrink-0" />
            <span className="text-xs font-display font-semibold tracking-wider text-[#FFFFFF] uppercase truncate">
              VISUAL HUB · AI IMAGES
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <select
              value={selectedProvider}
              onChange={(e) => onSelectProvider(e.target.value as ImageProviderId)}
              title="Image generation provider"
              className="rounded-lg bg-[#020A0C] border border-[#00D8E8]/35 hover:border-[#00F0FF] px-2 py-1 text-[10px] text-[#00F0FF] focus:outline-none max-w-[130px]"
            >
              <option value="auto">
                Auto Fallback ({configuredProviders.length} ready)
              </option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.configured ? '✓' : ''}
                </option>
              ))}
            </select>

            <button
              onClick={onOpenVisualHub}
              className="px-2 py-1 rounded-lg bg-[#062126] border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[10px] font-mono-tabular text-[#00F0FF] font-semibold"
              title="Open AI Creation in Visual Hub"
            >
              {images.length}
            </button>
          </div>
        </div>

        {/* Live Progress Bar while Generating */}
        {genState.status === 'generating' && (
          <div className="rounded-xl bg-[#020A0C] border border-[#00F0FF]/50 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#00F0FF]">
                <span className="w-2 h-2 rounded-full bg-[#00F0FF] animate-ping" />
                Generating image{genState.provider ? ` (${genState.provider})` : ''}...
              </span>
              <span className="font-mono-tabular text-[#00F0FF] font-semibold">
                {Math.min(96, Math.max(8, Math.round(genState.progress)))}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#062126] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] transition-all duration-300"
                style={{ width: `${Math.min(96, Math.max(8, genState.progress))}%` }}
              />
            </div>
            {genState.prompt && (
              <div className="text-[10px] text-[#7CC4CB] truncate">
                Prompt: &ldquo;{genState.prompt}&rdquo;
              </div>
            )}
          </div>
        )}

        {/* Real Error State */}
        {genState.status === 'error' && genState.error && (
          <div className="rounded-xl bg-red-950/50 border border-red-500/45 p-2.5 space-y-1">
            <div className="flex items-start gap-2 text-[11px] text-red-200">
              <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
              <span className="leading-snug">{genState.error}</span>
            </div>
            {genState.providerErrors && genState.providerErrors.length > 1 && (
              <div className="pl-5 space-y-0.5 text-[10px] text-red-300/85">
                {genState.providerErrors.map((pe, idx) => (
                  <div key={`${pe.provider}-${idx}`} className="truncate">
                    • {pe.name || pe.provider}: {pe.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Active Generated Image Preview */}
        {activeImage ? (
          <div className="rounded-xl bg-[#020A0C] border border-[#00D8E8]/35 overflow-hidden space-y-2 p-2">
            <div className="relative group rounded-lg overflow-hidden bg-[#020A0C] border border-[#00D8E8]/30 flex items-center justify-center h-36">
              <img
                src={activeImage.url}
                alt={activeImage.description || activeImage.name}
                onClick={() => {
                  setZoom(1);
                  setRotation(0);
                  setFullScreenOpen(true);
                }}
                className="w-full h-full object-contain cursor-zoom-in"
              />

              <div className="absolute top-2 right-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setRotation(0);
                    setFullScreenOpen(true);
                  }}
                  className="p-1.5 rounded-lg bg-[#062126]/90 border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[#FFFFFF]"
                  title="Full-screen preview"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-[#00F0FF]" />
                </button>
                <a
                  href={activeImage.url}
                  download={activeImage.name || `sentex_ai_${activeImage.id}.png`}
                  className="p-1.5 rounded-lg bg-[#062126]/90 border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[#FFFFFF]"
                  title="Download image"
                >
                  <Download className="w-3.5 h-3.5 text-[#00F0FF]" />
                </a>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#FFFFFF] truncate">
                  {activeImage.description || activeImage.name}
                </div>
                <div className="text-[9px] text-[#7CC4CB] truncate">
                  {new Date(activeImage.createdAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  {activeImage.tags?.length ? ` · ${activeImage.tags.slice(0, 2).join(' · ')}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenVisualHub}
                className="text-[10px] text-[#00F0FF] hover:underline whitespace-nowrap shrink-0"
              >
                Gallery →
              </button>
            </div>

            {images.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-[#00D8E8]/25">
                {images.slice(0, 10).map((img, idx) => (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`w-10 h-10 rounded-lg overflow-hidden border shrink-0 transition-all ${
                      idx === activeIndex
                        ? 'border-[#00F0FF] ring-1 ring-[#00F0FF]'
                        : 'border-[#00D8E8]/30 opacity-70 hover:opacity-100'
                    }`}
                    title={img.description || img.name}
                  >
                    <img
                      src={img.url}
                      alt={img.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          genState.status !== 'generating' && (
            <div className="rounded-xl bg-[#020A0C]/75 border border-dashed border-[#00D8E8]/35 p-4 text-center space-y-1.5">
              <ImageIcon className="w-5 h-5 text-[#00F0FF]/80 mx-auto" />
              <div className="text-xs font-medium text-[#FFFFFF]">
                No AI images generated yet
              </div>
              <p className="text-[11px] text-[#7CC4CB]">
                Ask SENTEX in chat or voice to generate an image — results appear here and persist across restarts.
              </p>
            </div>
          )
        )}
      </div>

      {fullScreenOpen && activeImage && (
        <div
          className="fixed inset-0 z-50 bg-[#020A0C]/95 backdrop-blur-md flex flex-col"
          onClick={() => setFullScreenOpen(false)}
        >
          <div
            className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#00D8E8]/35 bg-[#062126]/90"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#FFFFFF] truncate">
                {activeImage.description || activeImage.name}
              </div>
              <div className="text-[10px] text-[#7CC4CB]">
                {activeIndex + 1} of {images.length} · {new Date(activeImage.createdAt).toLocaleString()}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                className="p-2 rounded-lg bg-[#062126] border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[#FFFFFF]"
                title="Zoom Out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-[11px] font-mono-tabular text-[#00F0FF] px-1.5">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                className="p-2 rounded-lg bg-[#062126] border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[#FFFFFF]"
                title="Zoom In"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="p-2 rounded-lg bg-[#062126] border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[#FFFFFF]"
                title="Rotate 90°"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              <a
                href={activeImage.url}
                download={activeImage.name || `sentex_ai_${activeImage.id}.png`}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#0E4A52] hover:bg-[#135D67] border border-[#00D8E8]/50 text-[#FFFFFF] text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5 text-[#00F0FF]" />
                Download
              </a>
              <button
                type="button"
                onClick={() => setFullScreenOpen(false)}
                className="p-2 rounded-lg bg-[#062126] border border-[#00D8E8]/35 hover:border-red-400 text-[#FFFFFF]"
                title="Close viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 relative flex items-center justify-center overflow-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            {images.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setActiveIndex((idx) => (idx - 1 + images.length) % images.length);
                  setZoom(1);
                  setRotation(0);
                }}
                className="absolute left-4 p-2.5 rounded-full bg-[#062126]/90 border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[#FFFFFF]"
                title="Previous image"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={activeImage.url}
              alt={activeImage.description || activeImage.name}
              style={{
                transform: `scale(${zoom}) rotate(${rotation}deg)`,
              }}
              className="max-w-full max-h-[82vh] object-contain rounded-xl border border-[#00D8E8]/35 transition-transform duration-150"
            />

            {images.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setActiveIndex((idx) => (idx + 1) % images.length);
                  setZoom(1);
                  setRotation(0);
                }}
                className="absolute right-4 p-2.5 rounded-full bg-[#062126]/90 border border-[#00D8E8]/35 hover:border-[#00F0FF] text-[#FFFFFF]"
                title="Next image"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
