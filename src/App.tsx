import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PanelRightOpen, Download, FolderSearch } from 'lucide-react';
import type {
  CivitaiModelResult,
  CivitaiPreviewImage,
  GalleryItem,
  GenerationParams,
  LocalModel,
  NavSection,
  StudioSnapshot,
} from './types/studio';
import { api } from './lib/api';
import { Sidebar } from './components/Sidebar';
import { DownloadDrawer } from './components/DownloadDrawer';
import { ToastHost, type ToastMessage } from './components/ToastHost';
import { ImportModelModal } from './components/ImportModelModal';
import { GenerateView } from './views/GenerateView';
import { ModelhubView } from './views/ModelhubView';
import { PrompthubView } from './views/PrompthubView';
import { ModelLibraryView } from './views/ModelLibraryView';
import { GalleryView } from './views/GalleryView';
import { DownloadsView } from './views/DownloadsView';
import { SettingsView } from './views/SettingsView';

const DEFAULT_PARAMS: GenerationParams = {
  mode: 'txt2img',
  modality: 'image',
  checkpointId: null,
  checkpointName: '',
  vaeId: null,
  loras: [],
  controlNets: [],
  positivePrompt: '',
  negativePrompt: '',
  steps: 28,
  cfgScale: 6.5,
  denoisingStrength: 0.65,
  seed: -1,
  width: 1024,
  height: 1024,
  batchCount: 1,
  sampler: 'DPM++ 2M Karras',
  scheduler: 'Karras',
  clipSkip: 2,
  frameCount: 24,
  fps: 16,
  motionScale: 1.0,
  noiseAugment: 0.1,
  memoryStrategy: 'Balanced 8GB',
  tiledVae: true,
  quantization: 'auto',
};

const SECTION_LABELS: Record<NavSection, string> = {
  generate: 'Generate',
  modelhub: 'Modelhub',
  prompthub: 'Prompthub',
  library: 'Model Library',
  gallery: 'Gallery',
  downloads: 'Downloads',
  settings: 'Settings',
};

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === 'true';
  } catch {
    return fallback;
  }
}

export default function App() {
  const [section, setSection] = useState<NavSection>('generate');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readBoolPref('v01.sidebarCollapsed', false));
  const [dlDrawerOpen, setDlDrawerOpen] = useState(() => readBoolPref('v01.dlDrawerOpen', false));
  const [importOpen, setImportOpen] = useState(false);

  const [snapshot, setSnapshot] = useState<StudioSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [params, setParams] = useState<GenerationParams>(DEFAULT_PARAMS);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const mountedRef = useRef(true);

  const notify = useCallback((kind: ToastMessage['kind'], title: string, detail?: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [{ id, kind, title, detail }, ...prev].slice(0, 4));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const wireModelIntoGenerate = useCallback(
    (model: LocalModel, switchView = true) => {
      setParams((p) => {
        if (model.type === 'Checkpoint') {
          const rp = model.recommendedParams || {};
          return {
            ...p,
            checkpointId: model.id,
            checkpointName: model.name,
            checkpointSha256: model.sha256,
            checkpointAirUrn: model.airUrn,
            baseModel: model.baseModel,
            steps: rp.steps ?? p.steps,
            cfgScale: rp.cfgScale ?? p.cfgScale,
            sampler: rp.sampler ?? p.sampler,
            scheduler: rp.scheduler ?? p.scheduler,
            width: rp.width ?? p.width,
            height: rp.height ?? p.height,
          };
        }
        if (model.type === 'LoRA' || model.type === 'LyCORIS') {
          if (p.loras.some((l) => l.modelId === model.id)) return p;
          return {
            ...p,
            loras: [
              ...p.loras,
              {
                id: crypto.randomUUID(),
                modelId: model.id,
                name: model.name,
                weight: model.recommendedParams.recommendedWeight ?? 0.8,
                triggerWords: model.triggerWords || [],
                enabled: true,
              },
            ],
          };
        }
        if (model.type === 'VAE') {
          return { ...p, vaeId: model.id, vaeName: model.name };
        }
        if (model.type === 'Embedding') {
          const cur = p.positivePrompt.trim();
          return { ...p, positivePrompt: cur ? `${cur}, ${model.name}` : model.name };
        }
        if (model.type === 'ControlNet') {
          if (p.controlNets.some((c) => c.modelId === model.id)) return p;
          return {
            ...p,
            controlNets: [
              ...p.controlNets,
              {
                id: crypto.randomUUID(),
                modelId: model.id,
                name: model.name,
                preprocessor: 'canny',
                weight: 0.75,
                startStep: 0,
                endStep: 1,
                enabled: true,
              },
            ],
          };
        }
        return p;
      });
      if (switchView) setSection('generate');
      notify('success', `Wired ${model.name} into Generate`, 'Ready — click Queue Generation to run (never auto-starts).');
    },
    [notify]
  );

  const loadSnapshot = useCallback(async () => {
    try {
      const snap = await api.getSnapshot();
      if (!mountedRef.current) return;
      setSnapshot(snap);
      setLoadError(null);

      // Process any Download & Use wiring events cleanly
      if (snap.pendingWiredResources && snap.pendingWiredResources.length > 0) {
        for (const ev of snap.pendingWiredResources) {
          wireModelIntoGenerate(ev.model, false);
          if (ev.advisories.some((a) => a.severity === 'missing')) {
            const miss = ev.advisories.find((a) => a.severity === 'missing');
            if (miss) notify('warning', miss.title, miss.description);
          }
          await api.ackWiredResource(ev.id).catch(() => {});
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setLoadError(err instanceof Error ? err.message : 'Unable to reach local studio backend.');
    }
  }, [wireModelIntoGenerate, notify]);

  useEffect(() => {
    mountedRef.current = true;
    void loadSnapshot();
    return () => {
      mountedRef.current = false;
    };
  }, [loadSnapshot]);

  // Persist layout panel states
  useEffect(() => {
    try {
      localStorage.setItem('v01.sidebarCollapsed', String(sidebarCollapsed));
    } catch {}
  }, [sidebarCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem('v01.dlDrawerOpen', String(dlDrawerOpen));
    } catch {}
  }, [dlDrawerOpen]);

  // Active polling strictly while downloads or generation jobs are actively running
  const hasActiveWork = Boolean(
    snapshot &&
      (snapshot.downloads.some((d) =>
        ['Queued', 'Connecting', 'Downloading', 'Verifying', 'Installing', 'Resolving Dependencies'].includes(d.state)
      ) ||
        snapshot.jobs.some((j) => j.status === 'Queued' || j.status === 'Running'))
  );

  useEffect(() => {
    if (!hasActiveWork) return;
    const timer = setInterval(() => {
      void loadSnapshot();
    }, 900);
    return () => clearInterval(timer);
  }, [hasActiveWork, loadSnapshot]);

  const handleGenerate = useCallback(async () => {
    try {
      await api.enqueueGenerate(params);
      notify('info', 'Added to generation queue', `${params.mode} · ${params.width}×${params.height} · ${params.steps} steps`);
      await loadSnapshot();
    } catch (err) {
      notify('error', 'Generation queue failed', err instanceof Error ? err.message : String(err));
    }
  }, [params, notify, loadSnapshot]);

  // Global keyboard shortcuts: Ctrl+Enter to Generate, Esc to dismiss overlays
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && section === 'generate') {
        e.preventDefault();
        void handleGenerate();
      } else if (e.key === 'Escape') {
        if (importOpen) setImportOpen(false);
        else if (dlDrawerOpen) setDlDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [section, handleGenerate, importOpen, dlDrawerOpen]);

  const activeDownloadCount =
    snapshot?.downloads.filter((d) =>
      ['Queued', 'Connecting', 'Downloading', 'Paused', 'Verifying', 'Installing', 'Resolving Dependencies'].includes(d.state)
    ).length || 0;

  const handleQueueDownload = async (payload: Record<string, unknown>) => {
    try {
      await api.enqueueDownload(payload);
      setDlDrawerOpen(true);
      notify(
        'success',
        payload.actionMode === 'use' ? 'Queued Download & Use' : 'Queued Download & Prepare',
        String(payload.modelName || '')
      );
      await loadSnapshot();
    } catch (err) {
      notify('error', 'Download blocked', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyPreviewParams = (
    meta: NonNullable<CivitaiPreviewImage['meta']>,
    model: CivitaiModelResult,
    versionBase: string
  ) => {
    const [w, h] = (meta.Size || '').split('x').map((n) => Number(n.trim()));
    setParams((p) => ({
      ...p,
      positivePrompt: meta.prompt || p.positivePrompt,
      negativePrompt: meta.negativePrompt || p.negativePrompt,
      steps: meta.steps || p.steps,
      cfgScale: meta.cfgScale || p.cfgScale,
      sampler: meta.sampler || p.sampler,
      seed: typeof meta.seed === 'number' ? meta.seed : p.seed,
      width: w > 64 ? w : p.width,
      height: h > 64 ? h : p.height,
      clipSkip: meta.clipSkip || p.clipSkip,
      baseModel: versionBase,
    }));
    setSection('generate');
    notify('success', `Copied prompt & params from ${model.name}`);
  };

  const handleSendGalleryAsInput = (item: GalleryItem) => {
    const targetMode = item.type === 'video' ? 'vid2vid' : 'img2img';
    setParams((p) => ({
      ...p,
      modality: item.type === 'video' ? 'video' : 'image',
      mode: targetMode,
      inputMediaId: item.id,
      inputMediaName: item.fileName,
      inputMediaUrl: item.url,
    }));
    setSection('generate');
    notify('info', `Loaded ${item.fileName} as ${targetMode} input`);
  };

  const handleReuseGalleryParams = (parsed: Partial<GenerationParams>, source: string) => {
    setParams((p) => ({
      ...p,
      modality: parsed.modality === 'video' ? 'video' : 'image',
      mode: parsed.modality === 'video' ? 'txt2vid' : 'txt2img',
      positivePrompt: parsed.positivePrompt ?? p.positivePrompt,
      negativePrompt: parsed.negativePrompt ?? p.negativePrompt,
      steps: parsed.steps ?? p.steps,
      cfgScale: parsed.cfgScale ?? p.cfgScale,
      sampler: parsed.sampler ?? p.sampler,
      scheduler: parsed.scheduler ?? p.scheduler,
      seed: parsed.seed ?? p.seed,
      width: parsed.width ?? p.width,
      height: parsed.height ?? p.height,
      inputMediaId: null,
      inputMediaName: undefined,
      inputMediaUrl: undefined,
    }));
    setSection('generate');
    notify(
      'success',
      'Parameters restored into Generate',
      source === 'png_chunk' ? 'Parsed directly from embedded PNG tEXt metadata.' : 'Restored from local studio record.'
    );
  };

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0D1117] text-[#E6EDF5] p-6">
        <div className="max-w-md text-center space-y-3">
          <h1 className="text-lg font-semibold">V.0.1 Studio backend unreachable</h1>
          <p className="text-xs text-[#8B99AB]">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="px-4 py-2 rounded-lg bg-[#E5A93B] text-[#0D1117] text-xs font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0D1117] text-[#8B99AB] text-xs font-mono">
        Loading local studio workspace…
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#0D1117] text-[#E6EDF5]">
      {/* Retractable Left Navigation Rail */}
      <Sidebar
        active={section}
        collapsed={sidebarCollapsed}
        onSelect={setSection}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        activeDownloadCount={activeDownloadCount}
        modelCount={snapshot.models.length}
      />

      {/* Central Workspace Column (smoothly reflows when right Download Drawer expands) */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {/* Clean Single-Row Studio Top Bar */}
        <header className="h-14 shrink-0 px-5 border-b border-[#232C3A] bg-[#131922] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-sm font-semibold text-[#E6EDF5] whitespace-nowrap truncate">
              {SECTION_LABELS[section]}
            </h1>
            <span className="hidden md:inline text-xs text-[#8B99AB] font-mono tabular-nums whitespace-nowrap">
              {snapshot.telemetry.hostRamUsedGb}/{snapshot.telemetry.hostRamTotalGb} GB Host RAM
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#2A3444] bg-[#181F2A] text-xs text-[#CBD5E1] hover:text-[#E6EDF5] hover:bg-[#1E2633] transition-colors whitespace-nowrap cursor-pointer"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span className="hidden sm:inline">Import Models</span>
            </button>
            <button
              type="button"
              onClick={() => setDlDrawerOpen((o) => !o)}
              aria-label="Toggle Download Manager panel"
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs transition-colors whitespace-nowrap cursor-pointer ${
                dlDrawerOpen
                  ? 'border-[#E5A93B]/60 bg-[#E5A93B]/12 text-[#E5A93B]'
                  : 'border-[#2A3444] bg-[#181F2A] text-[#CBD5E1] hover:text-[#E6EDF5]'
              }`}
            >
              {dlDrawerOpen ? <Download className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
              <span>Downloads</span>
              {activeDownloadCount > 0 && (
                <span className="font-mono tabular-nums">({activeDownloadCount})</span>
              )}
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 min-h-0 overflow-hidden">
          {section === 'generate' && (
            <GenerateView
              params={params}
              setParams={setParams}
              models={snapshot.models}
              jobs={snapshot.jobs}
              gallery={snapshot.gallery}
              categories={snapshot.categories}
              prompts={snapshot.prompts}
              cudaAvailable={snapshot.telemetry.cudaStatus === 'ready'}
              onGenerate={() => void handleGenerate()}
              onCancelJob={async (id) => {
                await api.cancelJob(id);
                await loadSnapshot();
                notify('info', 'Job aborted and allocations released');
              }}
              onOpenModelhub={() => setSection('modelhub')}
              onOpenImport={() => setImportOpen(true)}
              onSavePrompt={async (data) => {
                await api.createPrompt({
                  title: data.title,
                  categoryId: data.categoryId,
                  tags: data.tags,
                  notes: data.notes,
                  positivePrompt: data.field === 'positive' ? data.text : '',
                  negativePrompt: data.field === 'negative' ? data.text : '',
                });
                await loadSnapshot();
                notify('success', `Saved ${data.field} prompt to Prompthub`);
              }}
              onNotify={notify}
            />
          )}

          {section === 'modelhub' && (
            <ModelhubView
              onQueueDownload={handleQueueDownload}
              onCopyPreviewParams={handleCopyPreviewParams}
              onNotify={notify}
              onOpenSettings={() => setSection('settings')}
            />
          )}

          {section === 'prompthub' && (
            <PrompthubView
              categories={snapshot.categories}
              prompts={snapshot.prompts}
              gallery={snapshot.gallery}
              onReload={loadSnapshot}
              onSendToGenerate={(pos, neg) => {
                setParams((p) => ({
                  ...p,
                  positivePrompt: pos || p.positivePrompt,
                  negativePrompt: neg || p.negativePrompt,
                }));
                setSection('generate');
                notify('success', 'Loaded prompt into Generate');
              }}
              onDeleteUnderlyingMedia={async (galleryId) => {
                await api.deleteGalleryItem(galleryId, false);
                await loadSnapshot();
                notify('info', 'Moved underlying Gallery file to Recycle Bin');
              }}
              onNotify={notify}
            />
          )}

          {section === 'library' && (
            <ModelLibraryView
              models={snapshot.models}
              onReload={loadSnapshot}
              onOpenModelhub={() => setSection('modelhub')}
              onOpenImport={() => setImportOpen(true)}
              onUseModel={(m) => wireModelIntoGenerate(m, true)}
              onNotify={notify}
            />
          )}

          {section === 'gallery' && (
            <GalleryView
              gallery={snapshot.gallery}
              categories={snapshot.categories}
              prompts={snapshot.prompts}
              onReload={loadSnapshot}
              onSendAsInput={handleSendGalleryAsInput}
              onReuseParams={handleReuseGalleryParams}
              onNotify={notify}
            />
          )}

          {section === 'downloads' && (
            <DownloadsView
              downloads={snapshot.downloads}
              maxConcurrent={snapshot.settings.maxConcurrentDownloads}
              diskBufferGb={snapshot.settings.minFreeDiskBufferGb}
              onPause={async (id) => {
                await api.pauseDownload(id).catch((e) => notify('error', 'Pause unavailable', e.message));
                await loadSnapshot();
              }}
              onResume={async (id) => {
                await api.resumeDownload(id).catch((e) => notify('error', 'Resume failed', e.message));
                await loadSnapshot();
              }}
              onRetry={async (id) => {
                await api.retryDownload(id).catch((e) => notify('error', 'Retry failed', e.message));
                await loadSnapshot();
              }}
              onCancel={async (id) => {
                await api.deleteDownload(id);
                await loadSnapshot();
              }}
              onOpenModelhub={() => setSection('modelhub')}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              settings={snapshot.settings}
              secrets={snapshot.secrets}
              telemetry={snapshot.telemetry}
              onReload={loadSnapshot}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Retractable, NON-OVERLAPPING Right Download Manager Drawer */}
      <DownloadDrawer
        open={dlDrawerOpen}
        downloads={snapshot.downloads}
        onClose={() => setDlDrawerOpen(false)}
        onOpenFullView={() => setSection('downloads')}
        onPause={async (id) => {
          await api.pauseDownload(id).catch((e) => notify('error', 'Pause unavailable', e.message));
          await loadSnapshot();
        }}
        onResume={async (id) => {
          await api.resumeDownload(id).catch((e) => notify('error', 'Resume failed', e.message));
          await loadSnapshot();
        }}
        onRetry={async (id) => {
          await api.retryDownload(id).catch((e) => notify('error', 'Retry failed', e.message));
          await loadSnapshot();
        }}
        onCancel={async (id) => {
          await api.deleteDownload(id);
          await loadSnapshot();
        }}
      />

      <ImportModelModal
        open={importOpen}
        blockLegacyPickle={snapshot.settings.blockLegacyPickle}
        onClose={() => setImportOpen(false)}
        onImported={() => void loadSnapshot()}
        onNotify={notify}
      />

      <ToastHost
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
