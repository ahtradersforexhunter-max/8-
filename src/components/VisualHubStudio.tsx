import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Image as ImageIcon,
  Video,
  Upload,
  Sparkles,
  Search,
  Grid,
  LayoutGrid,
  Trash2,
  Download,
  Star,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  RotateCw,
  FolderOpen,
  Check,
  X,
  Wand2,
  ScanSearch,
  Eye,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Sliders,
  MessageSquare,
  Send,
  FileText,
  Clock,
  RefreshCw,
  AlertCircle,
  CheckSquare,
  Square,
  Maximize,
  Scan,
} from 'lucide-react';
import type {
  AiImageGenerationState,
  ImageProviderErrorDetail,
  ImageProviderId,
  ImageProviderInfo,
} from '../types/sentex';
import type { CommandImageGenOutcome } from '../lib/commandExecutor';

export type VisualHubSection =
  | 'gallery'
  | 'images'
  | 'videos'
  | 'ai_creation'
  | 'recent'
  | 'favorites'
  | 'uploaded'
  | 'library'
  | 'ai_tools';

export type AiVisualToolKind =
  | 'generate'
  | 'edit'
  | 'bg_remove'
  | 'enhance'
  | 'analyze'
  | 'describe'
  | 'vision_chat';

export interface MediaItem {
  id: string;
  name: string;
  fileName?: string;
  type: 'image' | 'video' | 'ai_generated' | 'upload';
  url: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: number;
  favorite: boolean;
  tags?: string[];
  description?: string;
}

interface StagedUploadFile {
  id: string;
  file: File;
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl: string;
  dataBase64: string;
  isVideo: boolean;
}

interface VisualHubStudioProps {
  activeSection?: VisualHubSection;
  onSectionChange?: (section: VisualHubSection) => void;
  onSendImageToChat: (base64: string, mimeType: string, name: string, analysis?: string) => void;
  onLogEvent: (action: string, detail: string) => void;
  providers?: ImageProviderInfo[];
  selectedProvider?: ImageProviderId;
  onSelectProvider?: (provider: ImageProviderId) => void;
  aiGenState?: AiImageGenerationState;
  onGenerateAiImage?: (
    prompt: string,
    opts?: {
      aspectRatio?: string;
      imageSize?: string;
      model?: string;
      provider?: ImageProviderId;
    }
  ) => Promise<CommandImageGenOutcome>;
  externalMediaRefreshKey?: number;
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_EXT_REGEX = /\.(jpg|jpeg|png|webp|gif|mp4|webm|mov)$/i;
const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25MB

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function urlToBase64(url: string): Promise<{ base64: string; mimeType: string }> {
  if (url.startsWith('data:')) {
    const [header, b64] = url.split(',');
    const mime = header?.match(/data:(.*?);/)?.[1] || 'image/png';
    return { base64: b64 || '', mimeType: mime };
  }
  const res = await fetch(url);
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
  const [header, b64] = dataUrl.split(',');
  return {
    base64: b64 || '',
    mimeType: header?.match(/data:(.*?);/)?.[1] || blob.type || 'image/png',
  };
}

export function VisualHubStudio({
  activeSection,
  onSectionChange,
  onSendImageToChat,
  onLogEvent,
  providers: externalProviders,
  selectedProvider: externalSelectedProvider,
  onSelectProvider,
  aiGenState: externalAiGenState,
  onGenerateAiImage,
  externalMediaRefreshKey,
}: VisualHubStudioProps) {
  const [internalTab, setInternalTab] = useState<VisualHubSection>(activeSection || 'gallery');
  const activeTab = activeSection ?? internalTab;
  const setActiveTab = (next: VisualHubSection) => {
    setInternalTab(next);
    onSectionChange?.(next);
  };

  // Persistent Backend Media Library
  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  // Gallery Filter / Search / Layout
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [filterType, setFilterType] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'grid' | 'masonry'>('grid');
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Staged Pre-Upload Queue & Progress
  const [stagedFiles, setStagedFiles] = useState<StagedUploadFile[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Fullscreen Media Viewer
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [fitMode, setFitMode] = useState<'fit' | 'original'>('fit');
  const [rotation, setRotation] = useState<number>(0);
  const [isNativeFullScreen, setIsNativeFullScreen] = useState(false);
  const viewerContainerRef = useRef<HTMLDivElement>(null);

  // AI Visual Tools Suite
  const [aiTool, setAiTool] = useState<AiVisualToolKind>('generate');
  const [toolTargetId, setToolTargetId] = useState<string>('');
  const [toolLocalImage, setToolLocalImage] = useState<{
    name: string;
    mimeType: string;
    base64: string;
    previewUrl: string;
  } | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '1:1' | '4:3' | '9:16'>('16:9');
  const [imageSize, setImageSize] = useState<'1K' | '2K'>('1K');
  const [genModel, setGenModel] = useState('gemini-3.1-flash-lite-image');
  const [localProviders, setLocalProviders] = useState<ImageProviderInfo[]>([]);
  const [localSelectedProvider, setLocalSelectedProvider] = useState<ImageProviderId>('auto');
  const [toolBusy, setToolBusy] = useState(false);
  const [toolError, setToolError] = useState<string | null>(null);
  const [toolProviderErrors, setToolProviderErrors] = useState<ImageProviderErrorDetail[]>([]);
  const [toolResultImage, setToolResultImage] = useState<string | null>(null);
  const [toolResultText, setToolResultText] = useState<string>('');
  const [visionChatMessages, setVisionChatMessages] = useState<
    Array<{ role: 'user' | 'assistant'; text: string }>
  >([]);
  const [visionChatInput, setVisionChatInput] = useState('');
  const toolUploadInputRef = useRef<HTMLInputElement>(null);

  const effectiveProviders = externalProviders ?? localProviders;
  const effectiveProvider = externalSelectedProvider ?? localSelectedProvider;
  const setEffectiveProvider = (next: ImageProviderId) => {
    if (onSelectProvider) onSelectProvider(next);
    else setLocalSelectedProvider(next);
  };
  const isGeneratingFromParent = externalAiGenState?.status === 'generating';

  const fetchMediaLibrary = useCallback(async () => {
    setLoadingLibrary(true);
    setLibraryError(null);
    try {
      const res = await fetch('/api/visual-hub/media', { cache: 'no-store' });
      const data = (await res.json()) as { items?: MediaItem[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to load media library');
      setMediaList(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setLibraryError(err instanceof Error ? err.message : 'Unable to load backend media storage.');
    } finally {
      setLoadingLibrary(false);
    }
  }, []);

  useEffect(() => {
    void fetchMediaLibrary();
  }, [fetchMediaLibrary, externalMediaRefreshKey]);

  useEffect(() => {
    if (externalProviders) return;
    let active = true;
    fetch('/api/ai/image-providers', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { providers?: ImageProviderInfo[] }) => {
        if (active && Array.isArray(d.providers)) {
          setLocalProviders(d.providers);
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [externalProviders]);

  // Stage files with validation + preview before uploading
  const stageFilesForPreview = useCallback((files: FileList | File[]) => {
    setUploadError(null);
    const incoming = Array.from(files);
    if (incoming.length === 0) return;

    const errors: string[] = [];

    incoming.forEach((file) => {
      const validMime =
        ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase()) ||
        ALLOWED_VIDEO_TYPES.has(file.type.toLowerCase());
      const validExt = ALLOWED_EXT_REGEX.test(file.name);

      if (!validMime && !validExt) {
        errors.push(`${file.name}: Unsupported format. Use JPG, JPEG, PNG, WEBP, GIF, MP4, WEBM, or MOV.`);
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        errors.push(`${file.name}: File exceeds 25 MB maximum size.`);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const [, b64] = dataUrl.split(',');
        const isVideo =
          file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name);
        setStagedFiles((prev) => [
          ...prev,
          {
            id: `stage_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            file,
            name: file.name,
            mimeType: file.type || (isVideo ? 'video/mp4' : 'image/png'),
            sizeBytes: file.size,
            previewUrl: dataUrl,
            dataBase64: b64 || '',
            isVideo,
          },
        ]);
      };
      reader.onerror = () => {
        setUploadError(`Could not read ${file.name}.`);
      };
      reader.readAsDataURL(file);
    });

    if (errors.length > 0) {
      setUploadError(errors.join(' '));
    }
  }, []);

  const handleUploadStagedFiles = useCallback(async () => {
    if (stagedFiles.length === 0 || uploading) return;
    setUploading(true);
    setUploadProgress(5);
    setUploadError(null);

    try {
      const payload = JSON.stringify({
        files: stagedFiles.map((s) => ({
          name: s.name,
          mimeType: s.mimeType,
          dataBase64: s.dataBase64,
          type: s.isVideo ? 'video' : 'upload',
        })),
      });

      const responseData = await new Promise<{ items?: MediaItem[]; error?: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/visual-hub/upload');
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            const pct = Math.min(95, Math.max(8, Math.round((evt.loaded / evt.total) * 95)));
            setUploadProgress(pct);
          }
        };
        xhr.onload = () => {
          try {
            const parsed = JSON.parse(xhr.responseText || '{}') as { items?: MediaItem[]; error?: string };
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(parsed);
            } else {
              reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
            }
          } catch {
            reject(new Error('Invalid server response during upload'));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading files.'));
        xhr.send(payload);
      });

      setUploadProgress(100);
      const uploadedItems = responseData.items || [];
      setMediaList((prev) => [...uploadedItems, ...prev]);
      setStagedFiles([]);
      onLogEvent('Media Uploaded', `${uploadedItems.length} file(s) stored in SENTEX Gallery`);
      setTimeout(() => setUploadProgress(null), 500);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
      setUploadProgress(null);
    } finally {
      setUploading(false);
    }
  }, [onLogEvent, stagedFiles, uploading]);

  const handleToggleFavorite = async (item: MediaItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const nextFav = !item.favorite;
    setMediaList((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, favorite: nextFav } : m))
    );
    try {
      const res = await fetch(`/api/visual-hub/media/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: nextFav }),
      });
      if (!res.ok) throw new Error('Failed to update favorite');
    } catch {
      // Revert if failed
      setMediaList((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, favorite: !nextFav } : m))
      );
    }
  };

  const executeDeleteConfirmed = async () => {
    if (!confirmDeleteIds || confirmDeleteIds.length === 0) return;
    setDeleting(true);
    try {
      const res = await fetch('/api/visual-hub/media', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: confirmDeleteIds }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to delete files');

      const delSet = new Set(confirmDeleteIds);
      setMediaList((prev) => prev.filter((m) => !delSet.has(m.id)));
      setSelectedIds((prev) => prev.filter((id) => !delSet.has(id)));
      onLogEvent('Media Deleted', `${confirmDeleteIds.length} item(s) removed from Gallery`);
      setConfirmDeleteIds(null);
    } catch (err) {
      setLibraryError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const saveGeneratedDataUrlToBackend = useCallback(
    async (dataUrl: string, namePrefix: string, description: string, tags: string[]) => {
      const [header, b64] = dataUrl.split(',');
      const mime = header?.match(/data:(.*?);/)?.[1] || 'image/png';
      const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
      const safeStem = namePrefix.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28) || 'ai_visual';
      const res = await fetch('/api/visual-hub/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: [
            {
              name: `${safeStem}_${Date.now()}.${ext}`,
              mimeType: mime,
              dataBase64: b64,
              type: 'ai_generated',
              tags,
              description,
            },
          ],
        }),
      });
      const data = (await res.json()) as { items?: MediaItem[] };
      if (res.ok && data.items?.length) {
        setMediaList((prev) => [...data.items!, ...prev]);
      }
    },
    []
  );

  // Resolve active source image for AI Visual Tools
  const selectedToolLibraryItem = useMemo(
    () => mediaList.find((m) => m.id === toolTargetId) || null,
    [mediaList, toolTargetId]
  );

  const imageItemsOnly = useMemo(
    () => mediaList.filter((m) => m.type !== 'video' && !m.mimeType.startsWith('video/')),
    [mediaList]
  );

  const filteredMedia = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mediaList
      .filter((item) => {
        if (q) {
          const hit =
            item.name.toLowerCase().includes(q) ||
            item.description?.toLowerCase().includes(q) ||
            item.tags?.some((t) => t.toLowerCase().includes(q));
          if (!hit) return false;
        }

        if (activeTab === 'images') {
          return item.type !== 'video' && !item.mimeType.startsWith('video/');
        }
        if (activeTab === 'videos') {
          return item.type === 'video' || item.mimeType.startsWith('video/');
        }
        if (activeTab === 'ai_creation') {
          return item.type === 'ai_generated';
        }
        if (activeTab === 'uploaded') {
          return item.type === 'upload';
        }
        if (activeTab === 'recent') {
          return Date.now() - item.createdAt < 72 * 3600 * 1000;
        }
        if (activeTab === 'favorites') {
          return item.favorite;
        }

        if (filterType === 'upload') return item.type === 'upload';
        if (filterType === 'ai_generated') return item.type === 'ai_generated';
        if (filterType === 'video') return item.type === 'video' || item.mimeType.startsWith('video/');
        if (filterType === 'png') return item.mimeType.includes('png');
        if (filterType === 'jpg') return item.mimeType.includes('jpeg') || item.mimeType.includes('jpg');
        if (filterType === 'webp') return item.mimeType.includes('webp');
        if (filterType === 'gif') return item.mimeType.includes('gif');
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'newest') return b.createdAt - a.createdAt;
        if (sortBy === 'oldest') return a.createdAt - b.createdAt;
        return a.name.localeCompare(b.name);
      });
  }, [activeTab, filterType, mediaList, searchQuery, sortBy]);

  const activeViewerItem =
    viewerIndex !== null && filteredMedia[viewerIndex] ? filteredMedia[viewerIndex] : null;

  // Viewer keyboard navigation
  useEffect(() => {
    if (viewerIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setViewerIndex(null);
      } else if (e.key === 'ArrowRight') {
        setViewerIndex((idx) =>
          idx !== null && idx < filteredMedia.length - 1 ? idx + 1 : 0
        );
        setZoomLevel(1);
        setRotation(0);
        setFitMode('fit');
      } else if (e.key === 'ArrowLeft') {
        setViewerIndex((idx) =>
          idx !== null && idx > 0 ? idx - 1 : Math.max(0, filteredMedia.length - 1)
        );
        setZoomLevel(1);
        setRotation(0);
        setFitMode('fit');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredMedia.length, viewerIndex]);

  const toggleBrowserFullScreen = async () => {
    try {
      if (!document.fullscreenElement && viewerContainerRef.current) {
        await viewerContainerRef.current.requestFullscreen();
        setIsNativeFullScreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsNativeFullScreen(false);
      }
    } catch {
      // ignore if iframe blocks fullscreen
    }
  };

  const getActiveToolSourceBase64 = async (): Promise<{
    base64: string;
    mimeType: string;
    name: string;
  } | null> => {
    if (toolLocalImage) {
      return {
        base64: toolLocalImage.base64,
        mimeType: toolLocalImage.mimeType,
        name: toolLocalImage.name,
      };
    }
    if (selectedToolLibraryItem) {
      const converted = await urlToBase64(selectedToolLibraryItem.url);
      return {
        base64: converted.base64,
        mimeType: converted.mimeType,
        name: selectedToolLibraryItem.name,
      };
    }
    return null;
  };

  const handleRunAiTool = async (overrideTool?: AiVisualToolKind) => {
    const activeTool = overrideTool ?? aiTool;
    setToolBusy(true);
    setToolError(null);
    setToolProviderErrors([]);
    setToolResultImage(null);
    setToolResultText('');

    try {
      if (activeTool === 'generate') {
        if (!aiPrompt.trim()) throw new Error('Enter a prompt to generate an image.');
        if (onGenerateAiImage) {
          const outcome = await onGenerateAiImage(aiPrompt.trim(), {
            aspectRatio,
            imageSize,
            model: genModel,
            provider: effectiveProvider,
          });
          if (!outcome.ok) {
            throw new Error(outcome.error || 'Image generation failed.');
          }
          if (outcome.imageDataUrl) {
            setToolResultImage(outcome.imageDataUrl);
          }
          await fetchMediaLibrary();
          return;
        }

        const res = await fetch('/api/ai/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: aiPrompt.trim(),
            aspectRatio,
            imageSize,
            model: genModel,
            provider: effectiveProvider,
          }),
        });
        const data = (await res.json()) as {
          imageDataUrl?: string;
          providerName?: string;
          modelUsed?: string;
          error?: string;
          providerErrors?: ImageProviderErrorDetail[];
        };
        if (!res.ok || !data.imageDataUrl) {
          if (Array.isArray(data.providerErrors)) {
            setToolProviderErrors(data.providerErrors);
          }
          throw new Error(data.error || 'Image generation failed');
        }
        setToolResultImage(data.imageDataUrl);
        await saveGeneratedDataUrlToBackend(
          data.imageDataUrl,
          aiPrompt,
          `AI Generated: ${aiPrompt.trim()}`,
          ['AI Generated', data.providerName || data.modelUsed || genModel]
        );
        onLogEvent('AI Image Generated', `${aiPrompt.trim()} (${data.providerName || data.modelUsed || genModel})`);
        return;
      }

      const source = await getActiveToolSourceBase64();
      if (!source) {
        throw new Error('Select an image from your gallery or upload a photo first.');
      }

      if (activeTool === 'edit' || activeTool === 'bg_remove' || activeTool === 'enhance') {
        const promptToUse =
          activeTool === 'bg_remove'
            ? 'Remove the entire background cleanly around the main subject and place it on a pure, crisp transparent/studio-clean solid backdrop with sharp subject edges.'
            : activeTool === 'enhance'
              ? 'Enhance and upscale this photo: sharpen fine details, improve lighting, color balance, dynamic range, and clarity while preserving natural realism.'
              : aiPrompt.trim();

        if (!promptToUse) throw new Error('Enter editing instructions.');

        const res = await fetch('/api/ai/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: promptToUse,
            aspectRatio,
            imageSize,
            model: genModel,
            provider: effectiveProvider,
            sourceImageBase64: source.base64,
            sourceMimeType: source.mimeType,
          }),
        });
        const data = (await res.json()) as {
          imageDataUrl?: string;
          error?: string;
          providerErrors?: ImageProviderErrorDetail[];
        };
        if (!res.ok || !data.imageDataUrl) {
          if (Array.isArray(data.providerErrors)) {
            setToolProviderErrors(data.providerErrors);
          }
          throw new Error(data.error || 'Image processing failed');
        }
        setToolResultImage(data.imageDataUrl);
        const label =
          activeTool === 'bg_remove' ? 'bg_removed' : activeTool === 'enhance' ? 'enhanced' : 'edited';
        await saveGeneratedDataUrlToBackend(
          data.imageDataUrl,
          `${label}_${source.name}`,
          `AI ${label}: ${source.name}`,
          ['AI Visual Tool', label]
        );
        onLogEvent(`AI ${label}`, source.name);
        return;
      }

      if (activeTool === 'analyze' || activeTool === 'describe') {
        const analyzePrompt =
          activeTool === 'describe'
            ? 'Provide a rich, vivid image description, alt-text caption, visual style summary, color palette, and 6 descriptive tags for this image.'
            : aiPrompt.trim() ||
              'Analyze this image thoroughly: identify objects, extract visible text/data, layout, and provide actionable insights.';

        const res = await fetch('/api/ai/analyze-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: source.base64,
            mimeType: source.mimeType,
            prompt: analyzePrompt,
            model: 'gemini-4-neon',
          }),
        });
        const data = (await res.json()) as { text?: string; error?: string };
        if (!res.ok) throw new Error(data.error || 'Vision analysis failed');
        setToolResultText(data.text || '');
        onLogEvent(activeTool === 'describe' ? 'Image Described' : 'Image Analyzed', source.name);
      }
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'AI Visual Tool failed.');
    } finally {
      setToolBusy(false);
    }
  };

  const handleVisionChatSend = async () => {
    const q = visionChatInput.trim();
    if (!q || toolBusy) return;
    setVisionChatInput('');
    setToolError(null);
    setToolBusy(true);
    setVisionChatMessages((prev) => [...prev, { role: 'user', text: q }]);

    try {
      const source = await getActiveToolSourceBase64();
      if (!source) {
        throw new Error('Select or upload an image first to chat with AI Vision.');
      }

      const history = visionChatMessages.map((m) => ({
        role: m.role,
        content: m.text,
      }));

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [...history, { role: 'user', content: q }],
          model: 'gemini-4-neon',
          mode: 'vision',
          language: 'en',
          attachment: {
            data: source.base64,
            mimeType: source.mimeType,
            name: source.name,
          },
        }),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Vision chat failed');
      setVisionChatMessages((prev) => [
        ...prev,
        { role: 'assistant', text: data.text || 'No response.' },
      ]);
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'Vision chat failed');
    } finally {
      setToolBusy(false);
    }
  };

  const stats = useMemo(() => {
    const images = mediaList.filter((m) => m.type !== 'video' && !m.mimeType.startsWith('video/')).length;
    const videos = mediaList.filter((m) => m.type === 'video' || m.mimeType.startsWith('video/')).length;
    const aiGen = mediaList.filter((m) => m.type === 'ai_generated').length;
    const favs = mediaList.filter((m) => m.favorite).length;
    return { total: mediaList.length, images, videos, aiGen, favs };
  }, [mediaList]);

  const showToolsPanel = activeTab === 'ai_tools';

  return (
    <div className="space-y-4">
      {/* Header + Stats + Primary Actions */}
      <div className="sentex-panel rounded-2xl p-4 md:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0E4A52]/30 to-[#00F0FF]/20 border border-[#00F0FF]/50 flex items-center justify-center text-[#00F0FF] shadow-[0_0_20px_rgba(0,240,255,0.2)]">
            <ImageIcon className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base md:text-lg font-bold text-[#FFFFFF] tracking-wide">
                SENTEX Visual Hub &amp; Media Gallery
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-[#020A0C] border border-[#0D4B55] text-[10px] font-mono-tabular text-[#00F0FF]">
                {stats.total} FILES
              </span>
            </div>
            <p className="text-xs text-[#7CC4CB]">
              {stats.images} Images · {stats.videos} Videos · {stats.aiGen} AI Created · {stats.favs} Favorites
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0E4A52] to-[#00D8E8] hover:from-[#0B3E45] hover:to-[#0E4A52] text-[#FFFFFF] text-xs font-semibold shadow-[0_4px_16px_rgba(0,216,232,0.3)] border border-[#00F0FF]/40 transition-all cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Upload Photos / Videos
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp,.gif,.mp4,.webm,.mov,image/*,video/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) stageFilesForPreview(e.target.files);
              e.target.value = '';
            }}
          />

          <button
            onClick={() => {
              setAiTool('generate');
              setActiveTab('ai_tools');
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#062126] hover:border-[#00F0FF] text-[#00F0FF] text-xs font-semibold border border-[#0D4B55] transition-all cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            AI Visual Tools
          </button>

          <button
            onClick={() => void fetchMediaLibrary()}
            className="p-2 rounded-xl bg-[#062126] border border-[#0D4B55] hover:border-[#00F0FF] text-[#7CC4CB] hover:text-[#FFFFFF]"
            title="Refresh backend storage"
          >
            <RefreshCw className={`w-4 h-4 ${loadingLibrary ? 'animate-spin text-[#00F0FF]' : ''}`} />
          </button>
        </div>
      </div>

      {/* Drag & Drop Upload Zone + Pre-Upload Preview Queue */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={() => setIsDraggingOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            stageFilesForPreview(e.dataTransfer.files);
          }
        }}
        className={`sentex-panel rounded-2xl p-4 transition-all border-2 border-dashed ${
          isDraggingOver
            ? 'border-[#00F0FF] bg-[#062126]/90 shadow-[0_0_25px_rgba(0,240,255,0.2)]'
            : 'border-[#0D4B55]/70 hover:border-[#00F0FF]/60'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#020A0C] border border-[#0D4B55] flex items-center justify-center text-[#00F0FF]">
              <Upload className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-semibold text-[#FFFFFF]">
                Drag &amp; Drop Multiple Photos or Videos Here
              </div>
              <div className="text-[11px] text-[#7CC4CB]">
                Supports JPG, JPEG, PNG, WEBP, GIF, MP4, WEBM, MOV (max 25 MB per file) · Stored securely in SENTEX Gallery
              </div>
            </div>
          </div>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded-lg bg-[#020A0C] border border-[#0D4B55] hover:border-[#00F0FF] text-xs text-[#00F0FF] font-medium"
          >
            Select Files
          </button>
        </div>

        {uploadError && (
          <div className="mt-3 rounded-xl bg-red-950/50 border border-red-500/40 px-3 py-2 text-xs text-red-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span className="flex-1">{uploadError}</span>
            <button onClick={() => setUploadError(null)} className="text-red-300 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {uploadProgress !== null && (
          <div className="mt-3 rounded-xl bg-[#020A0C] border border-[#00F0FF]/40 p-2.5 flex items-center gap-3">
            <div className="flex-1 bg-[#020A0C] rounded-full h-2 overflow-hidden">
              <div
                className="bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] h-2 transition-all duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <span className="text-xs font-mono-tabular text-[#00F0FF]">
              Uploading... {uploadProgress}%
            </span>
          </div>
        )}

        {/* Pre-Upload Preview Queue */}
        {stagedFiles.length > 0 && (
          <div className="mt-4 pt-3 border-t border-[#0D4B55]/60 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#00F0FF]">
                Ready to Upload ({stagedFiles.length} file{stagedFiles.length > 1 ? 's' : ''} previewed)
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setStagedFiles([])}
                  className="px-3 py-1.5 rounded-lg bg-[#020A0C] border border-[#0D4B55] text-xs text-[#7CC4CB] hover:text-white"
                >
                  Clear Queue
                </button>
                <button
                  onClick={() => void handleUploadStagedFiles()}
                  disabled={uploading}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] text-[#FFFFFF] text-xs font-semibold shadow-md shadow-[#0E4A52]/30 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploading ? 'Uploading...' : `Upload All (${stagedFiles.length})`}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
              {stagedFiles.map((sf) => (
                <div
                  key={sf.id}
                  className="relative rounded-xl bg-[#020A0C] border border-[#0D4B55] overflow-hidden p-1.5 space-y-1"
                >
                  <button
                    onClick={() => setStagedFiles((prev) => prev.filter((x) => x.id !== sf.id))}
                    className="absolute top-2 right-2 z-10 w-5 h-5 rounded-full bg-[#020A0C]/80 border border-[#0D4B55] text-[#FFFFFF] flex items-center justify-center hover:bg-red-600"
                    title="Remove from upload queue"
                  >
                    <X className="w-3 h-3" />
                  </button>
                  <div className="aspect-video rounded-lg overflow-hidden bg-[#020A0C] flex items-center justify-center">
                    {sf.isVideo ? (
                      <Video className="w-6 h-6 text-[#00F0FF]" />
                    ) : (
                      <img
                        src={sf.previewUrl}
                        alt={sf.name}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="text-[10px] text-[#FFFFFF] truncate">{sf.name}</div>
                  <div className="text-[9px] text-[#7CC4CB]">{formatBytes(sf.sizeBytes)}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0D4B55]/60 pb-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {[
            { id: 'gallery', label: 'Photos Gallery', icon: LayoutGrid },
            { id: 'images', label: 'Images', icon: ImageIcon },
            { id: 'videos', label: 'Videos', icon: Video },
            { id: 'uploaded', label: 'Uploaded Files', icon: Upload },
            { id: 'ai_creation', label: 'AI Generated', icon: Sparkles },
            { id: 'ai_tools', label: 'AI Visual Tools', icon: Wand2 },
            { id: 'recent', label: 'Recent Media', icon: Clock },
            { id: 'favorites', label: 'Favorites', icon: Star },
            { id: 'library', label: 'Media Library', icon: FolderOpen },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as VisualHubSection)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-[#0E4A52]/30 to-[#00F0FF]/25 text-[#00F0FF] border border-[#00F0FF]/60 shadow-[0_0_15px_rgba(0,240,255,0.15)]'
                    : 'bg-[#062126]/70 text-[#7CC4CB] hover:text-[#FFFFFF] border border-[#0D4B55]/50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Search, Filter, Sort & Layout Controls */}
        {!showToolsPanel && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5CA3AA] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-[#062126] border border-[#0D4B55] rounded-xl pl-8 pr-3 py-1.5 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none focus:border-[#00F0FF] w-40 sm:w-48"
              />
            </div>

            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="bg-[#062126] border border-[#0D4B55] rounded-xl px-2.5 py-1.5 text-xs text-[#7CC4CB] focus:outline-none focus:border-[#00F0FF]"
              title="Filter by media type"
            >
              <option value="all">All Types</option>
              <option value="upload">Uploaded</option>
              <option value="ai_generated">AI Generated</option>
              <option value="video">Videos</option>
              <option value="png">PNG</option>
              <option value="jpg">JPG / JPEG</option>
              <option value="webp">WEBP</option>
              <option value="gif">GIF</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'newest' | 'oldest' | 'name')}
              className="bg-[#062126] border border-[#0D4B55] rounded-xl px-2.5 py-1.5 text-xs text-[#7CC4CB] focus:outline-none focus:border-[#00F0FF]"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="name">Name (A-Z)</option>
            </select>

            <div className="flex items-center bg-[#062126] border border-[#0D4B55] rounded-xl p-0.5">
              <button
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded-lg ${viewMode === 'grid' ? 'bg-[#0E4A52] text-white' : 'text-[#7CC4CB]'}`}
                title="Grid Layout"
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setViewMode('masonry')}
                className={`p-1.5 rounded-lg ${viewMode === 'masonry' ? 'bg-[#0E4A52] text-white' : 'text-[#7CC4CB]'}`}
                title="Masonry Layout"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {libraryError && (
        <div className="rounded-xl bg-red-950/40 border border-red-500/40 px-4 py-2.5 text-xs text-red-200">
          {libraryError}
        </div>
      )}

      {/* AI VISUAL TOOLS PANEL */}
      {activeTab === 'ai_tools' ? (
        <div className="space-y-4">
          <div className="sentex-panel rounded-2xl p-2 flex flex-wrap gap-1.5">
            {[
              { id: 'generate', label: 'AI Image Generation', icon: Sparkles },
              { id: 'edit', label: 'Image Editing', icon: Wand2 },
              { id: 'bg_remove', label: 'Background Removal', icon: Eraser },
              { id: 'enhance', label: 'Image Enhancement', icon: Sliders },
              { id: 'analyze', label: 'Image Analysis', icon: ScanSearch },
              { id: 'describe', label: 'Image Description', icon: FileText },
              { id: 'vision_chat', label: 'AI Vision Chat', icon: MessageSquare },
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => {
                    setAiTool(t.id as AiVisualToolKind);
                    setToolError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                    aiTool === t.id
                      ? 'bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] text-[#FFFFFF] font-semibold'
                      : 'text-[#7CC4CB] hover:bg-[#062126] hover:text-[#FFFFFF]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Tool Controls */}
            <div className="lg:col-span-5 sentex-panel rounded-2xl p-4 space-y-3">
              {aiTool !== 'generate' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#FFFFFF]">Source Image</span>
                    <button
                      onClick={() => toolUploadInputRef.current?.click()}
                      className="text-[11px] text-[#00F0FF] hover:underline"
                    >
                      + Upload Local Photo
                    </button>
                    <input
                      ref={toolUploadInputRef}
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.gif,image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          const dataUrl = String(reader.result || '');
                          const [hdr, b64] = dataUrl.split(',');
                          setToolLocalImage({
                            name: file.name,
                            mimeType: hdr?.match(/data:(.*?);/)?.[1] || file.type || 'image/png',
                            base64: b64 || '',
                            previewUrl: dataUrl,
                          });
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </div>

                  <select
                    value={toolLocalImage ? '__local__' : toolTargetId}
                    onChange={(e) => {
                      setToolLocalImage(null);
                      setToolTargetId(e.target.value);
                    }}
                    className="w-full rounded-xl bg-[#020A0C] border border-[#0D4B55] px-3 py-2 text-xs text-[#FFFFFF] focus:outline-none focus:border-[#00F0FF]"
                  >
                    <option value="">-- Choose from Visual Hub Gallery --</option>
                    {toolLocalImage && (
                      <option value="__local__">Local Upload: {toolLocalImage.name}</option>
                    )}
                    {imageItemsOnly.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>

                  {(toolLocalImage || selectedToolLibraryItem) && (
                    <div className="rounded-xl bg-[#020A0C] border border-[#0D4B55] p-2 flex items-center justify-center">
                      <img
                        src={toolLocalImage?.previewUrl || selectedToolLibraryItem?.url}
                        alt="Selected source"
                        className="max-h-40 rounded-lg object-contain"
                      />
                    </div>
                  )}
                </div>
              )}

              {aiTool !== 'vision_chat' && (
                <>
                  {aiTool !== 'bg_remove' && aiTool !== 'enhance' && aiTool !== 'describe' && (
                    <textarea
                      rows={4}
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder={
                        aiTool === 'generate'
                          ? 'Describe the visual you want Gemini to generate...'
                          : aiTool === 'edit'
                            ? 'Describe how to edit this photo (e.g. change sky to sunset, add neon lighting)...'
                            : 'Ask what to analyze or extract from this image...'
                      }
                      className="w-full rounded-xl bg-[#020A0C] border border-[#0D4B55] p-3 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none focus:border-[#00F0FF] resize-none"
                    />
                  )}

                  {(aiTool === 'generate' ||
                    aiTool === 'edit' ||
                    aiTool === 'bg_remove' ||
                    aiTool === 'enhance') && (
                    <div className="space-y-2">
                      <div className="space-y-1">
                        <label className="text-[11px] text-[#7CC4CB]">Image Provider</label>
                        <select
                          value={effectiveProvider}
                          onChange={(e) => setEffectiveProvider(e.target.value as ImageProviderId)}
                          className="w-full rounded-xl bg-[#020A0C] border border-[#0D4B55] px-2.5 py-2 text-xs text-[#FFFFFF]"
                        >
                          <option value="auto">
                            Auto Fallback ({effectiveProviders.filter((p) => p.configured).length} configured)
                          </option>
                          {effectiveProviders.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} {p.configured ? '✓ Ready' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {(effectiveProvider === 'auto' || effectiveProvider === 'gemini') && (
                          <div className="space-y-1">
                            <label className="text-[11px] text-[#7CC4CB]">Gemini Model</label>
                            <select
                              value={genModel}
                              onChange={(e) => setGenModel(e.target.value)}
                              className="w-full rounded-xl bg-[#020A0C] border border-[#0D4B55] px-2.5 py-2 text-xs text-[#FFFFFF]"
                            >
                              <option value="gemini-3.1-flash-lite-image">gemini-3.1-flash-lite-image</option>
                              <option value="gemini-nano-banana-2.1">gemini-nano-banana-2.1</option>
                              <option value="gemini-3-pro-image">gemini-3-pro-image</option>
                            </select>
                          </div>
                        )}
                        <div className={`space-y-1 ${effectiveProvider !== 'auto' && effectiveProvider !== 'gemini' ? 'col-span-2' : ''}`}>
                          <label className="text-[11px] text-[#7CC4CB]">Aspect Ratio</label>
                          <select
                            value={aspectRatio}
                            onChange={(e) =>
                              setAspectRatio(e.target.value as '16:9' | '1:1' | '4:3' | '9:16')
                            }
                            className="w-full rounded-xl bg-[#020A0C] border border-[#0D4B55] px-2.5 py-2 text-xs text-[#FFFFFF]"
                          >
                            <option value="16:9">16:9 Landscape</option>
                            <option value="1:1">1:1 Square</option>
                            <option value="4:3">4:3 Standard</option>
                            <option value="9:16">9:16 Portrait</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  )}

                  {(effectiveProvider === 'auto' || effectiveProvider === 'gemini') &&
                    (genModel === 'gemini-nano-banana-2.1' || genModel === 'gemini-3-pro-image') &&
                    aiTool === 'generate' && (
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#7CC4CB]">Resolution</span>
                        <div className="flex gap-1.5">
                          {(['1K', '2K'] as const).map((sz) => (
                            <button
                              key={sz}
                              onClick={() => setImageSize(sz)}
                              className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                                imageSize === sz
                                  ? 'bg-[#0E4A52] text-white'
                                  : 'bg-[#020A0C] border border-[#0D4B55] text-[#7CC4CB]'
                              }`}
                            >
                              {sz}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                  {(isGeneratingFromParent || (toolBusy && aiTool === 'generate')) && (
                    <div className="rounded-xl bg-[#020A0C] border border-[#00F0FF]/50 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-[#00F0FF] font-semibold">
                        <span>Generating image...</span>
                        <span className="font-mono-tabular">
                          {Math.round(externalAiGenState?.progress || 45)}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#062126] overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] transition-all duration-300"
                          style={{ width: `${Math.min(96, Math.max(10, externalAiGenState?.progress || 45))}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {(toolError || (externalAiGenState?.status === 'error' && externalAiGenState.error)) && (
                    <div className="rounded-xl bg-red-950/50 border border-red-500/40 px-3 py-2 text-xs text-red-200 space-y-1">
                      <div>{toolError || externalAiGenState?.error}</div>
                      {(toolProviderErrors.length > 0
                        ? toolProviderErrors
                        : externalAiGenState?.providerErrors || []
                      ).map((pe, idx) => (
                        <div key={`${pe.provider}-${idx}`} className="text-[11px] text-red-300/85">
                          • {pe.name || pe.provider}: {pe.message}
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    onClick={() => void handleRunAiTool()}
                    disabled={toolBusy || isGeneratingFromParent}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] text-[#FFFFFF] text-xs font-semibold shadow-[0_4px_20px_rgba(0,216,232,0.3)] hover:opacity-95 disabled:opacity-50"
                  >
                    <Wand2 className="w-4 h-4" />
                    {toolBusy || isGeneratingFromParent
                      ? 'Generating Image...'
                      : aiTool === 'generate'
                        ? 'Generate Image'
                        : aiTool === 'edit'
                          ? 'Apply AI Edit'
                          : aiTool === 'bg_remove'
                            ? 'Remove Background'
                            : aiTool === 'enhance'
                              ? 'Enhance Image'
                              : aiTool === 'analyze'
                                ? 'Analyze Image'
                                : 'Generate Description'}
                  </button>
                </>
              )}

              {aiTool === 'vision_chat' && (
                <div className="space-y-2">
                  <p className="text-xs text-[#7CC4CB]">
                    Select any photo above and chat directly with Gemini Vision on the right.
                  </p>
                  {(toolLocalImage || selectedToolLibraryItem) && (
                    <button
                      onClick={async () => {
                        const src = await getActiveToolSourceBase64();
                        if (src) onSendImageToChat(src.base64, src.mimeType, src.name);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-[#062126] border border-[#00F0FF]/40 text-xs font-semibold text-[#00F0FF] hover:bg-[#062126]"
                    >
                      Attach to Main SENTEX Chat
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Tool Output / Vision Chat Panel */}
            <div className="lg:col-span-7 sentex-panel rounded-2xl p-4 flex flex-col min-h-[340px]">
              {aiTool === 'vision_chat' ? (
                <div className="flex flex-col flex-1 justify-between gap-3">
                  <div className="text-xs font-semibold text-[#00F0FF] uppercase tracking-wider">
                    AI Vision Chat
                  </div>
                  {toolError && (
                    <div className="rounded-xl bg-red-950/50 border border-red-500/40 px-3 py-2 text-xs text-red-200">
                      {toolError}
                    </div>
                  )}
                  <div className="flex-1 max-h-72 overflow-y-auto space-y-2 pr-1">
                    {visionChatMessages.length === 0 ? (
                      <div className="py-14 text-center text-xs text-[#7CC4CB]">
                        Ask any question about the selected image (text extraction, objects, design feedback, code from screenshot).
                      </div>
                    ) : (
                      visionChatMessages.map((m, idx) => (
                        <div
                          key={idx}
                          className={`rounded-xl p-3 text-xs whitespace-pre-wrap ${
                            m.role === 'user'
                              ? 'bg-[#0E4A52]/20 border border-[#00F0FF]/40 ml-8 text-[#FFFFFF]'
                              : 'bg-[#020A0C] border border-[#0D4B55] mr-4 text-[#FFFFFF]'
                          }`}
                        >
                          <div className="font-semibold text-[#00F0FF] mb-1">
                            {m.role === 'user' ? 'You' : 'SENTEX Vision'}
                          </div>
                          {m.text}
                        </div>
                      ))
                    )}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleVisionChatSend();
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={visionChatInput}
                      onChange={(e) => setVisionChatInput(e.target.value)}
                      placeholder="Ask about this image..."
                      className="flex-1 rounded-xl bg-[#020A0C] border border-[#0D4B55] px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none focus:border-[#00F0FF]"
                    />
                    <button
                      type="submit"
                      disabled={toolBusy || !visionChatInput.trim()}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] text-white text-xs font-semibold disabled:opacity-40"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              ) : toolResultImage ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3">
                  <img
                    src={toolResultImage}
                    alt="AI visual result"
                    className="max-h-80 rounded-xl border border-[#00F0FF]/40 object-contain"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={toolResultImage}
                      download={`sentex_visual_${Date.now()}.png`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E4A52] text-white text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Result
                    </a>
                    <span className="text-[11px] text-[#00E676]">
                      Saved to SENTEX Gallery
                    </span>
                  </div>
                </div>
              ) : toolResultText ? (
                <div className="space-y-2 flex-1">
                  <div className="text-xs font-semibold text-[#00F0FF] uppercase tracking-wider">
                    Vision Intelligence Output
                  </div>
                  <div className="rounded-xl bg-[#020A0C] border border-[#0D4B55] p-4 text-xs text-[#FFFFFF] leading-relaxed whitespace-pre-wrap max-h-80 overflow-y-auto">
                    {toolResultText}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 p-6">
                  <Sparkles className="w-8 h-8 text-[#00F0FF]/70" />
                  <div className="text-xs font-semibold text-[#FFFFFF]">
                    Ready for AI Visual Processing
                  </div>
                  <p className="text-xs text-[#7CC4CB] max-w-sm">
                    Results are generated using real Gemini Vision &amp; Image models and automatically saved in your SENTEX Media Gallery.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* GALLERY & MEDIA LIBRARY VIEWS */
        <div className="space-y-3">
          {activeTab === 'ai_creation' && (
            <div className="sentex-panel-active rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#00F0FF]" />
                  <div>
                    <h3 className="text-xs font-bold text-[#FFFFFF] uppercase tracking-wider">
                      AI Creation Studio
                    </h3>
                    <p className="text-[11px] text-[#7CC4CB]">
                      Generate new AI visuals with multi-provider fallback or open full editing, background removal &amp; vision tools.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={effectiveProvider}
                    onChange={(e) => setEffectiveProvider(e.target.value as ImageProviderId)}
                    className="rounded-xl bg-[#020A0C] border border-[#0D4B55] px-2.5 py-1.5 text-xs text-[#00F0FF]"
                    title="Select Image Provider"
                  >
                    <option value="auto">
                      Auto Fallback ({effectiveProviders.filter((p) => p.configured).length} ready)
                    </option>
                    {effectiveProviders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.configured ? '✓' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => {
                      setAiTool('generate');
                      setActiveTab('ai_tools');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#020A0C] border border-[#00F0FF]/50 text-[#00F0FF] text-xs font-semibold hover:bg-[#062126]"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    Open Full AI Visual Tools
                  </button>
                </div>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!aiPrompt.trim() || toolBusy || isGeneratingFromParent) return;
                  setAiTool('generate');
                  void handleRunAiTool('generate');
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Describe an image to create (e.g. futuristic blue cyberpunk workspace)..."
                  className="flex-1 min-w-[220px] rounded-xl bg-[#020A0C] border border-[#0D4B55] px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#5CA3AA] focus:outline-none focus:border-[#00F0FF]"
                />
                <button
                  type="submit"
                  disabled={toolBusy || isGeneratingFromParent || !aiPrompt.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {toolBusy || isGeneratingFromParent ? 'Creating...' : 'Generate Image'}
                </button>
              </form>
              {(isGeneratingFromParent || (toolBusy && aiTool === 'generate')) && (
                <div className="rounded-xl bg-[#020A0C] border border-[#00F0FF]/50 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#00F0FF] font-semibold">
                    <span>Generating image...</span>
                    <span className="font-mono-tabular">
                      {Math.round(externalAiGenState?.progress || 45)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#062126] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#0E4A52] to-[#00F0FF] transition-all duration-300"
                      style={{ width: `${Math.min(96, Math.max(10, externalAiGenState?.progress || 45))}%` }}
                    />
                  </div>
                </div>
              )}
              {(toolError || (externalAiGenState?.status === 'error' && externalAiGenState.error)) && (
                <div className="rounded-xl bg-red-950/50 border border-red-500/40 px-3 py-2 text-xs text-red-200 space-y-1">
                  <div>{toolError || externalAiGenState?.error}</div>
                  {(toolProviderErrors.length > 0
                    ? toolProviderErrors
                    : externalAiGenState?.providerErrors || []
                  ).map((pe, idx) => (
                    <div key={`${pe.provider}-${idx}`} className="text-[11px] text-red-300/85">
                      • {pe.name || pe.provider}: {pe.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Bulk Selection Toolbar */}
          {filteredMedia.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    if (selectedIds.length === filteredMedia.length) {
                      setSelectedIds([]);
                    } else {
                      setSelectedIds(filteredMedia.map((m) => m.id));
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#062126] border border-[#0D4B55] hover:border-[#00F0FF] text-[11px] text-[#7CC4CB] hover:text-[#FFFFFF]"
                >
                  {selectedIds.length === filteredMedia.length && filteredMedia.length > 0 ? (
                    <CheckSquare className="w-3.5 h-3.5 text-[#00F0FF]" />
                  ) : (
                    <Square className="w-3.5 h-3.5" />
                  )}
                  {selectedIds.length === filteredMedia.length ? 'Deselect All' : 'Select All'}
                </button>
                {selectedIds.length > 0 && (
                  <span className="text-xs font-semibold text-[#00F0FF]">
                    {selectedIds.length} selected
                  </span>
                )}
              </div>

              {selectedIds.length > 0 && (
                <button
                  onClick={() => setConfirmDeleteIds(selectedIds)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-red-950/60 border border-red-500/50 text-red-300 text-xs font-semibold hover:bg-red-900/60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Selected ({selectedIds.length})
                </button>
              )}
            </div>
          )}

          {loadingLibrary && mediaList.length === 0 ? (
            <div className="sentex-panel rounded-2xl p-12 text-center text-xs text-[#7CC4CB]">
              Loading SENTEX Gallery storage...
            </div>
          ) : filteredMedia.length === 0 ? (
            <div className="sentex-panel rounded-2xl p-12 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-[#020A0C] border border-[#0D4B55] flex items-center justify-center text-[#00F0FF] mx-auto">
                <ImageIcon className="w-6 h-6" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-[#FFFFFF]">
                  {mediaList.length === 0 ? 'Your SENTEX Gallery is empty' : 'No matching media found'}
                </h4>
                <p className="text-xs text-[#7CC4CB] mt-1">
                  Upload photos/videos above or create visuals in AI Visual Tools — all files persist across page refreshes.
                </p>
              </div>
            </div>
          ) : (
            <div
              className={
                viewMode === 'grid'
                  ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4'
                  : 'columns-1 sm:columns-2 md:columns-3 xl:columns-4 gap-4 space-y-4'
              }
            >
              {filteredMedia.map((item, idx) => {
                const isSelected = selectedIds.includes(item.id);
                const isVideo = item.type === 'video' || item.mimeType.startsWith('video/');
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      setViewerIndex(idx);
                      setZoomLevel(1);
                      setRotation(0);
                      setFitMode('fit');
                    }}
                    className={`break-inside-avoid sentex-panel rounded-2xl overflow-hidden group cursor-pointer transition-all duration-200 border ${
                      isSelected
                        ? 'border-[#00F0FF] ring-2 ring-[#00F0FF]/40 shadow-[0_0_25px_rgba(0,240,255,0.25)]'
                        : 'border-[#0D4B55]/70 hover:border-[#00F0FF]/80 hover:shadow-[0_4px_25px_rgba(0,216,232,0.18)]'
                    }`}
                  >
                    <div
                      className={`relative bg-[#020A0C] overflow-hidden ${
                        viewMode === 'grid' ? 'aspect-video' : ''
                      }`}
                    >
                      {isVideo ? (
                        <div className="w-full aspect-video relative bg-[#020A0C] flex items-center justify-center">
                          <video
                            src={item.url}
                            muted
                            preload="metadata"
                            className="w-full h-full object-cover opacity-80"
                          />
                          <div className="absolute inset-0 flex items-center justify-center">
                            <div className="w-10 h-10 rounded-full bg-[#0E4A52]/80 border border-[#00F0FF] flex items-center justify-center text-white">
                              <Video className="w-5 h-5" />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <img
                          src={item.url}
                          alt={item.name}
                          loading="lazy"
                          className={`w-full ${
                            viewMode === 'grid' ? 'h-full object-cover' : 'h-auto object-cover'
                          } group-hover:scale-105 transition-transform duration-500`}
                        />
                      )}

                      {/* Multi-Select Checkbox */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedIds((prev) =>
                            prev.includes(item.id)
                              ? prev.filter((i) => i !== item.id)
                              : [...prev, item.id]
                          );
                        }}
                        className={`absolute top-2.5 left-2.5 w-6 h-6 rounded-lg flex items-center justify-center border transition-colors ${
                          isSelected
                            ? 'bg-[#0E4A52] border-[#00F0FF] text-white'
                            : 'bg-[#062126]/85 border-[#0D4B55] text-[#7CC4CB] hover:text-white'
                        }`}
                        title="Select item"
                      >
                        <Check className={`w-3.5 h-3.5 ${isSelected ? 'opacity-100' : 'opacity-20'}`} />
                      </button>

                      {/* Favorite & Quick Delete */}
                      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                        <button
                          onClick={(e) => void handleToggleFavorite(item, e)}
                          className={`w-7 h-7 rounded-lg bg-[#062126]/85 border flex items-center justify-center transition-colors ${
                            item.favorite
                              ? 'text-amber-400 border-amber-400/60'
                              : 'text-[#7CC4CB] border-[#0D4B55] hover:text-white'
                          }`}
                          title="Toggle favorite"
                        >
                          <Star className={`w-3.5 h-3.5 ${item.favorite ? 'fill-amber-400' : ''}`} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteIds([item.id]);
                          }}
                          className="w-7 h-7 rounded-lg bg-[#062126]/85 border border-[#0D4B55] text-[#7CC4CB] hover:text-red-400 hover:border-red-500/60 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Delete item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[#FFFFFF] truncate" title={item.name}>
                          {item.name}
                        </h4>
                        <span className="text-[10px] font-mono-tabular text-[#5CA3AA] shrink-0">
                          {formatBytes(item.sizeBytes)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-[#7CC4CB]">
                        <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                        <div className="flex items-center gap-1">
                          {(item.tags || []).slice(0, 2).map((t) => (
                            <span
                              key={t}
                              className="px-1.5 py-0.5 rounded bg-[#020A0C] border border-[#0D4B55] text-[10px] text-[#00F0FF]"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {confirmDeleteIds && (
        <div
          className="fixed inset-0 z-50 bg-[#020A0C]/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !deleting && setConfirmDeleteIds(null)}
        >
          <div
            className="sentex-panel-active rounded-2xl max-w-sm w-full p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-950/60 border border-red-500/50 flex items-center justify-center text-red-400">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-sm font-bold text-[#FFFFFF]">
                  Confirm Deletion
                </h3>
                <p className="text-xs text-[#7CC4CB]">
                  Permanently remove {confirmDeleteIds.length} media file
                  {confirmDeleteIds.length > 1 ? 's' : ''} from SENTEX storage?
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                disabled={deleting}
                onClick={() => setConfirmDeleteIds(null)}
                className="px-3.5 py-2 rounded-xl bg-[#020A0C] border border-[#0D4B55] text-xs text-[#7CC4CB] hover:text-white"
              >
                Cancel
              </button>
              <button
                disabled={deleting}
                onClick={() => void executeDeleteConfirmed()}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADVANCED FULL-SCREEN IMAGE & VIDEO VIEWER */}
      {activeViewerItem && viewerIndex !== null && (
        <div
          ref={viewerContainerRef}
          className="fixed inset-0 z-50 bg-[#020A0C]/95 backdrop-blur-xl flex flex-col p-4 md:p-5"
        >
          {/* Viewer Top Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0D4B55] pb-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#062126] border border-[#00F0FF]/40 flex items-center justify-center text-[#00F0FF] shrink-0">
                <Eye className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#FFFFFF] truncate">
                  {activeViewerItem.name}
                </h3>
                <p className="text-[11px] text-[#7CC4CB] truncate">
                  {viewerIndex + 1} / {filteredMedia.length} · {formatBytes(activeViewerItem.sizeBytes)} ·{' '}
                  {new Date(activeViewerItem.createdAt).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!(activeViewerItem.type === 'video' || activeViewerItem.mimeType.startsWith('video/')) && (
                <>
                  <button
                    onClick={() => {
                      setFitMode('original');
                      setZoomLevel((z) => Math.min(4, +(z + 0.25).toFixed(2)));
                    }}
                    className="p-2 rounded-xl bg-[#062126] border border-[#0D4B55] text-[#7CC4CB] hover:text-white hover:border-[#00F0FF]"
                    title="Zoom In"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => {
                      setFitMode('original');
                      setZoomLevel((z) => Math.max(0.25, +(z - 0.25).toFixed(2)));
                    }}
                    className="p-2 rounded-xl bg-[#062126] border border-[#0D4B55] text-[#7CC4CB] hover:text-white hover:border-[#00F0FF]"
                    title="Zoom Out"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <span className="px-2 text-[11px] font-mono-tabular text-[#00F0FF]">
                    {Math.round(zoomLevel * 100)}%
                  </span>
                  <button
                    onClick={() => {
                      setFitMode('fit');
                      setZoomLevel(1);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs ${
                      fitMode === 'fit'
                        ? 'bg-[#0E4A52]/25 border-[#00F0FF] text-[#00F0FF]'
                        : 'bg-[#062126] border-[#0D4B55] text-[#7CC4CB]'
                    }`}
                    title="Fit to Screen"
                  >
                    <Scan className="w-3.5 h-3.5" />
                    Fit
                  </button>
                  <button
                    onClick={() => {
                      setFitMode('original');
                      setZoomLevel(1);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs ${
                      fitMode === 'original' && zoomLevel === 1
                        ? 'bg-[#0E4A52]/25 border-[#00F0FF] text-[#00F0FF]'
                        : 'bg-[#062126] border-[#0D4B55] text-[#7CC4CB]'
                    }`}
                    title="Original Size (100%)"
                  >
                    <Maximize className="w-3.5 h-3.5" />
                    1:1
                  </button>
                  <button
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="p-2 rounded-xl bg-[#062126] border border-[#0D4B55] text-[#7CC4CB] hover:text-white hover:border-[#00F0FF]"
                    title="Rotate 90°"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                </>
              )}

              <button
                onClick={() => void toggleBrowserFullScreen()}
                className="p-2 rounded-xl bg-[#062126] border border-[#0D4B55] text-[#7CC4CB] hover:text-white hover:border-[#00F0FF]"
                title="Toggle Full-Screen"
              >
                {isNativeFullScreen ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>

              <button
                onClick={() => void handleToggleFavorite(activeViewerItem)}
                className={`p-2 rounded-xl bg-[#062126] border ${
                  activeViewerItem.favorite
                    ? 'border-amber-400/60 text-amber-400'
                    : 'border-[#0D4B55] text-[#7CC4CB] hover:text-white'
                }`}
                title="Toggle Favorite"
              >
                <Star className={`w-4 h-4 ${activeViewerItem.favorite ? 'fill-amber-400' : ''}`} />
              </button>

              <a
                href={activeViewerItem.url}
                download={activeViewerItem.name}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0E4A52] text-white text-xs font-semibold hover:bg-[#0B3E45]"
                title="Download File"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </a>

              {!(activeViewerItem.type === 'video' || activeViewerItem.mimeType.startsWith('video/')) && (
                <button
                  onClick={async () => {
                    const converted = await urlToBase64(activeViewerItem.url);
                    onSendImageToChat(
                      converted.base64,
                      converted.mimeType,
                      activeViewerItem.name,
                      activeViewerItem.description
                    );
                    setViewerIndex(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#062126] border border-[#00F0FF]/50 text-[#00F0FF] text-xs font-semibold hover:bg-[#062126]"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  AI Vision Chat
                </button>
              )}

              <button
                onClick={() => setViewerIndex(null)}
                className="p-2 rounded-xl bg-red-950/60 border border-red-500/50 text-red-300 hover:bg-red-900/60"
                title="Close Viewer (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Viewer Canvas + Previous/Next Navigation */}
          <div className="flex-1 relative flex items-center justify-center overflow-auto p-4">
            {filteredMedia.length > 1 && (
              <button
                onClick={() => {
                  setViewerIndex((idx) =>
                    idx !== null && idx > 0 ? idx - 1 : filteredMedia.length - 1
                  );
                  setZoomLevel(1);
                  setRotation(0);
                  setFitMode('fit');
                }}
                className="fixed left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-[#062126]/90 border border-[#0D4B55] hover:border-[#00F0FF] text-[#FFFFFF] flex items-center justify-center shadow-lg"
                title="Previous (Left Arrow)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {activeViewerItem.type === 'video' || activeViewerItem.mimeType.startsWith('video/') ? (
              <video
                src={activeViewerItem.url}
                controls
                autoPlay
                className="max-h-[80vh] max-w-[88vw] rounded-xl border border-[#0D4B55] shadow-2xl"
              />
            ) : (
              <img
                src={activeViewerItem.url}
                alt={activeViewerItem.name}
                className={`transition-transform duration-200 rounded-xl shadow-2xl ${
                  fitMode === 'fit' ? 'max-h-[80vh] max-w-[85vw] object-contain' : 'max-w-none'
                }`}
                style={{
                  transform: `scale(${zoomLevel}) rotate(${rotation}deg)`,
                }}
              />
            )}

            {filteredMedia.length > 1 && (
              <button
                onClick={() => {
                  setViewerIndex((idx) =>
                    idx !== null && idx < filteredMedia.length - 1 ? idx + 1 : 0
                  );
                  setZoomLevel(1);
                  setRotation(0);
                  setFitMode('fit');
                }}
                className="fixed right-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-[#062126]/90 border border-[#0D4B55] hover:border-[#00F0FF] text-[#FFFFFF] flex items-center justify-center shadow-lg"
                title="Next (Right Arrow)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
