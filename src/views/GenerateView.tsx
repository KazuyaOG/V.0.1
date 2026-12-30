import React, { useMemo, useState } from 'react';
import {
  Play,
  Square,
  Compass,
  FolderSearch,
  BookmarkPlus,
  FolderOpen,
  Plus,
  Trash2,
  Dice5,
  Lock,
  Film,
  Image as ImageIcon,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Info,
} from 'lucide-react';
import type {
  ActiveControlNetSlot,
  ActiveLoraSlot,
  GalleryItem,
  GenerationJob,
  GenerationMode,
  GenerationParams,
  LocalModel,
  OffloadStrategy,
  PromptCategory,
  PromptItem,
} from '../types/studio';
import { clientEstimateVram } from '../lib/format';
import { VramBadge } from '../components/VramBadge';
import { PrompthubPickerModal } from '../components/PrompthubPickerModal';

const SAMPLERS = [
  'DPM++ 2M Karras',
  'DPM++ SDE Karras',
  'Euler a',
  'Euler',
  'UniPC',
  'DDIM',
  'LCM',
];
const SCHEDULERS = ['Normal', 'Karras', 'Exponential', 'Simple', 'Beta', 'SGM Uniform'];
const ASPECT_PRESETS = [
  { label: '1:1 (1024)', w: 1024, h: 1024 },
  { label: '3:4 (896×1152)', w: 896, h: 1152 },
  { label: '4:3 (1152×896)', w: 1152, h: 896 },
  { label: '16:9 (1280×720)', w: 1280, h: 720 },
  { label: '9:16 (720×1280)', w: 720, h: 1280 },
  { label: 'SD 1.5 (512×768)', w: 512, h: 768 },
];

export function GenerateView({
  params,
  setParams,
  models,
  jobs,
  gallery,
  categories,
  prompts,
  cudaAvailable,
  onGenerate,
  onCancelJob,
  onOpenModelhub,
  onOpenImport,
  onSavePrompt,
  onNotify,
}: {
  params: GenerationParams;
  setParams: React.Dispatch<React.SetStateAction<GenerationParams>>;
  models: LocalModel[];
  jobs: GenerationJob[];
  gallery: GalleryItem[];
  categories: PromptCategory[];
  prompts: PromptItem[];
  cudaAvailable: boolean;
  onGenerate: () => void;
  onCancelJob: (id: string) => void;
  onOpenModelhub: () => void;
  onOpenImport: () => void;
  onSavePrompt: (data: { title: string; categoryId: string; tags: string[]; notes: string; field: 'positive' | 'negative'; text: string }) => void;
  onNotify: (kind: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [pickerState, setPickerState] = useState<{ open: boolean; mode: 'open' | 'save'; field: 'positive' | 'negative' }>({
    open: false,
    mode: 'open',
    field: 'positive',
  });

  const checkpoints = useMemo(() => models.filter((m) => m.type === 'Checkpoint'), [models]);
  const loras = useMemo(() => models.filter((m) => m.type === 'LoRA' || m.type === 'LyCORIS'), [models]);
  const vaes = useMemo(() => models.filter((m) => m.type === 'VAE'), [models]);
  const embeddings = useMemo(() => models.filter((m) => m.type === 'Embedding'), [models]);
  const controlNets = useMemo(() => models.filter((m) => m.type === 'ControlNet'), [models]);

  const activeCheckpoint = checkpoints.find((c) => c.id === params.checkpointId) || null;
  const activeJob = jobs.find((j) => j.status === 'Running' || j.status === 'Queued') || null;
  const latestOutput = useMemo(() => {
    const completed = jobs.find((j) => j.status === 'Completed' && j.outputGalleryIds.length > 0);
    if (!completed) return gallery.find((g) => !g.inTrash) || null;
    return gallery.find((g) => g.id === completed.outputGalleryIds[0] && !g.inTrash) || null;
  }, [jobs, gallery]);

  const vramEstimate = useMemo(
    () =>
      clientEstimateVram(
        activeCheckpoint?.fileSizeBytes || 4.2 * 1024 ** 3,
        activeCheckpoint?.baseModel || params.baseModel || 'SDXL 1.0',
        params.width,
        params.height,
        params.modality === 'video' ? params.frameCount : 1,
        params.memoryStrategy,
        activeCheckpoint?.format || (params.quantization === 'fp8' ? 'FP8' : params.quantization === 'nf4' ? 'NF4' : params.quantization === 'gguf' ? 'GGUF' : 'SafeTensors')
      ),
    [activeCheckpoint, params]
  );

  const selectCheckpoint = (id: string) => {
    const ckpt = checkpoints.find((c) => c.id === id);
    if (!ckpt) {
      setParams((p) => ({ ...p, checkpointId: null, checkpointName: '', checkpointSha256: undefined, checkpointAirUrn: undefined }));
      return;
    }
    const rp = ckpt.recommendedParams || {};
    setParams((p) => ({
      ...p,
      checkpointId: ckpt.id,
      checkpointName: ckpt.name,
      checkpointSha256: ckpt.sha256,
      checkpointAirUrn: ckpt.airUrn,
      baseModel: ckpt.baseModel,
      steps: rp.steps ?? p.steps,
      cfgScale: rp.cfgScale ?? p.cfgScale,
      sampler: rp.sampler ?? p.sampler,
      scheduler: rp.scheduler ?? p.scheduler,
      width: rp.width ?? p.width,
      height: rp.height ?? p.height,
      clipSkip: rp.clipSkip ?? p.clipSkip,
    }));
    onNotify('info', `Loaded ${ckpt.name}`, 'Applied recommended sampling parameters (fully editable).');
  };

  const addLora = (modelId: string) => {
    const m = loras.find((l) => l.id === modelId);
    if (!m) return;
    if (params.loras.some((l) => l.modelId === m.id)) return;
    const slot: ActiveLoraSlot = {
      id: crypto.randomUUID(),
      modelId: m.id,
      name: m.name,
      weight: m.recommendedParams.recommendedWeight ?? 0.8,
      triggerWords: m.triggerWords || [],
      enabled: true,
    };
    setParams((p) => ({ ...p, loras: [...p.loras, slot] }));
  };

  const addControlNet = (modelId: string) => {
    const m = controlNets.find((c) => c.id === modelId);
    if (!m) return;
    const slot: ActiveControlNetSlot = {
      id: crypto.randomUUID(),
      modelId: m.id,
      name: m.name,
      preprocessor: 'canny',
      weight: 0.75,
      startStep: 0,
      endStep: 1,
      enabled: true,
    };
    setParams((p) => ({ ...p, controlNets: [...p.controlNets, slot] }));
  };

  const insertToken = (token: string, field: 'positive' | 'negative' = 'positive') => {
    const key = field === 'positive' ? 'positivePrompt' : 'negativePrompt';
    setParams((p) => {
      const cur = p[key].trim();
      if (cur.toLowerCase().includes(token.toLowerCase())) return p;
      return { ...p, [key]: cur ? `${cur}, ${token}` : token };
    });
  };

  const switchModality = (modality: 'image' | 'video') => {
    const mode: GenerationMode = modality === 'image' ? 'txt2img' : 'txt2vid';
    setParams((p) => ({ ...p, modality, mode }));
  };

  const handleInputFile = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setParams((p) => ({ ...p, inputMediaId: null, inputMediaName: file.name, inputMediaUrl: url }));
  };

  const modes: GenerationMode[] =
    params.modality === 'image'
      ? ['txt2img', 'img2img']
      : ['txt2vid', 'img2vid', 'vid2vid'];

  const imageEmptyNotice = models.length === 0;

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-hidden">
      {/* Left controls column */}
      <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4 space-y-5 border-r border-[#232C3A]">
        {/* First-run empty state banner when zero weights are installed */}
        {imageEmptyNotice && (
          <div className="rounded-xl border border-[#2A3444] bg-[#131922] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#E6EDF5]">No local models installed yet</h2>
              <p className="text-xs text-[#8B99AB] max-w-xl">
                Zero weights are bundled at startup. Browse Modelhub to download models or import pre-existing weights from disk for offline use.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenModelhub}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] hover:bg-[#F0BA52] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Compass className="w-4 h-4" /> Browse Modelhub
              </button>
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#181F2A] border border-[#2A3444] text-[#E6EDF5] hover:bg-[#1E2633] transition-colors whitespace-nowrap cursor-pointer"
              >
                <FolderSearch className="w-4 h-4" /> Import Local Models
              </button>
            </div>
          </div>
        )}

        {/* Modality & Mode bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#232C3A]">
          <div className="flex items-center gap-2">
            <div className="inline-flex p-1 rounded-lg bg-[#131922] border border-[#232C3A]">
              <button
                type="button"
                onClick={() => switchModality('image')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  params.modality === 'image' ? 'bg-[#1E2633] text-[#E6EDF5]' : 'text-[#8B99AB] hover:text-[#E6EDF5]'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" /> Image
              </button>
              <button
                type="button"
                onClick={() => switchModality('video')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  params.modality === 'video' ? 'bg-[#1E2633] text-[#E6EDF5]' : 'text-[#8B99AB] hover:text-[#E6EDF5]'
                }`}
              >
                <Film className="w-3.5 h-3.5" /> Video
              </button>
            </div>

            <div className="inline-flex p-1 rounded-lg bg-[#131922] border border-[#232C3A]">
              {modes.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, mode: m }))}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-mono cursor-pointer transition-colors ${
                    params.mode === m ? 'bg-[#E5A93B]/15 text-[#E5A93B]' : 'text-[#8B99AB] hover:text-[#E6EDF5]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <span className="text-xs text-[#8B99AB] font-mono">Ctrl+Enter to generate</span>
        </div>

        {/* Model & Conditioning row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs text-[#8B99AB]">Base Checkpoint</span>
            <select
              value={params.checkpointId || ''}
              onChange={(e) => selectCheckpoint(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#131922] border border-[#232C3A] text-sm text-[#E6EDF5]"
            >
              <option value="">
                {checkpoints.length === 0 ? 'No checkpoints installed' : 'Select checkpoint…'}
              </option>
              {checkpoints.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.baseModel} · {c.format})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs text-[#8B99AB]">VAE Override</span>
            <select
              value={params.vaeId || ''}
              onChange={(e) => {
                const v = vaes.find((x) => x.id === e.target.value);
                setParams((p) => ({ ...p, vaeId: v?.id || null, vaeName: v?.name }));
              }}
              className="w-full h-9 px-3 rounded-lg bg-[#131922] border border-[#232C3A] text-sm text-[#E6EDF5]"
            >
              <option value="">Automatic (checkpoint bundled)</option>
              {vaes.map((v) => (
                <option key={v.id} value={v.id}>{v.name} ({v.baseModel})</option>
              ))}
            </select>
          </label>
        </div>

        {/* Positive Prompt with bidirectional Prompthub actions */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="pos-prompt" className="text-xs font-medium text-[#CBD5E1]">Positive Prompt</label>
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setPickerState({ open: true, mode: 'open', field: 'positive' })}
                className="inline-flex items-center gap-1 text-[#8B99AB] hover:text-[#E5A93B] cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" /> Open from Prompthub
              </button>
              <button
                type="button"
                onClick={() => setPickerState({ open: true, mode: 'save', field: 'positive' })}
                className="inline-flex items-center gap-1 text-[#8B99AB] hover:text-[#E5A93B] cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" /> Save to Prompthub
              </button>
            </div>
          </div>
          <textarea
            id="pos-prompt"
            rows={4}
            value={params.positivePrompt}
            onChange={(e) => setParams((p) => ({ ...p, positivePrompt: e.target.value }))}
            placeholder="Describe subject, composition, lighting, materials, and lens details…"
            className="w-full p-3 rounded-lg bg-[#131922] border border-[#232C3A] text-sm text-[#E6EDF5] leading-relaxed resize-y focus:border-[#E5A93B]"
          />
          {embeddings.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#8B99AB]">
              <span>Embeddings:</span>
              {embeddings.map((emb) => (
                <button
                  key={emb.id}
                  type="button"
                  onClick={() => insertToken(emb.name, 'positive')}
                  className="text-[#E5A93B] hover:underline cursor-pointer"
                >
                  +{emb.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Negative Prompt with bidirectional Prompthub actions */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="neg-prompt" className="text-xs font-medium text-[#CBD5E1]">Negative Prompt</label>
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setPickerState({ open: true, mode: 'open', field: 'negative' })}
                className="inline-flex items-center gap-1 text-[#8B99AB] hover:text-[#E5A93B] cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" /> Open from Prompthub
              </button>
              <button
                type="button"
                onClick={() => setPickerState({ open: true, mode: 'save', field: 'negative' })}
                className="inline-flex items-center gap-1 text-[#8B99AB] hover:text-[#E5A93B] cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" /> Save to Prompthub
              </button>
            </div>
          </div>
          <textarea
            id="neg-prompt"
            rows={2}
            value={params.negativePrompt}
            onChange={(e) => setParams((p) => ({ ...p, negativePrompt: e.target.value }))}
            placeholder="Elements to discourage or suppress…"
            className="w-full p-3 rounded-lg bg-[#131922] border border-[#232C3A] text-sm text-[#E6EDF5] leading-relaxed resize-y focus:border-[#E5A93B]"
          />
        </div>

        {/* Input conditioning media for img2img / img2vid / vid2vid */}
        {(params.mode === 'img2img' || params.mode === 'img2vid' || params.mode === 'vid2vid') && (
          <div className="rounded-lg border border-[#232C3A] bg-[#131922] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#CBD5E1]">
                Conditioning Input ({params.mode === 'vid2vid' ? 'Video' : 'Image'})
              </span>
              {params.inputMediaUrl && (
                <button
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, inputMediaId: null, inputMediaName: undefined, inputMediaUrl: undefined }))}
                  className="text-xs text-rose-400 hover:underline cursor-pointer"
                >
                  Clear input
                </button>
              )}
            </div>
            {params.inputMediaUrl ? (
              <div className="flex items-center gap-3">
                <img
                  src={params.inputMediaUrl}
                  alt={params.inputMediaName || 'Conditioning input'}
                  className="w-16 h-16 rounded object-cover border border-[#232C3A]"
                />
                <div className="text-xs text-[#CBD5E1] min-w-0 truncate">
                  {params.inputMediaName || 'Attached from Gallery'}
                </div>
              </div>
            ) : (
              <label className="block text-center py-3 px-4 rounded border border-dashed border-[#334155] text-xs text-[#8B99AB] hover:border-[#E5A93B]/60 cursor-pointer">
                Choose a local {params.mode === 'vid2vid' ? 'video' : 'image'} file, or send one from Gallery
                <input
                  type="file"
                  accept={params.mode === 'vid2vid' ? 'video/*' : 'image/*'}
                  className="hidden"
                  onChange={(e) => handleInputFile(e.target.files?.[0])}
                />
              </label>
            )}
            <label className="block space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-[#8B99AB]">Denoising / Generation Strength</span>
                <span className="font-mono tabular-nums text-[#E6EDF5]">{params.denoisingStrength.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={params.denoisingStrength}
                onChange={(e) => setParams((p) => ({ ...p, denoisingStrength: Number(e.target.value) }))}
                className="w-full"
              />
            </label>
          </div>
        )}

        {/* Core Parameters Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <label className="block space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-[#8B99AB]">Steps</span>
              <span className="font-mono tabular-nums text-[#E6EDF5]">{params.steps}</span>
            </div>
            <input
              type="range"
              min={1}
              max={100}
              value={params.steps}
              onChange={(e) => setParams((p) => ({ ...p, steps: Number(e.target.value) }))}
              className="w-full"
            />
          </label>
          <label className="block space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-[#8B99AB]">CFG Scale</span>
              <span className="font-mono tabular-nums text-[#E6EDF5]">{params.cfgScale.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              step={0.5}
              value={params.cfgScale}
              onChange={(e) => setParams((p) => ({ ...p, cfgScale: Number(e.target.value) }))}
              className="w-full"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[#8B99AB]">Sampler</span>
            <select
              value={params.sampler}
              onChange={(e) => setParams((p) => ({ ...p, sampler: e.target.value }))}
              className="w-full h-9 px-2 rounded-lg bg-[#131922] border border-[#232C3A] text-xs text-[#E6EDF5]"
            >
              {SAMPLERS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[#8B99AB]">Scheduler</span>
            <select
              value={params.scheduler}
              onChange={(e) => setParams((p) => ({ ...p, scheduler: e.target.value }))}
              className="w-full h-9 px-2 rounded-lg bg-[#131922] border border-[#232C3A] text-xs text-[#E6EDF5]"
            >
              {SCHEDULERS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>

        {/* Dimensions, Batch & Seed */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {ASPECT_PRESETS.map((preset) => {
              const active = params.width === preset.w && params.height === preset.h;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, width: preset.w, height: preset.h }))}
                  className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#E5A93B]/15 text-[#E5A93B]'
                      : 'bg-[#131922] text-[#8B99AB] hover:text-[#E6EDF5]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Width</span>
              <input
                type="number"
                step={64}
                min={256}
                max={2048}
                value={params.width}
                onChange={(e) => setParams((p) => ({ ...p, width: Number(e.target.value) || 512 }))}
                className="w-full h-9 px-2.5 rounded-lg bg-[#131922] border border-[#232C3A] text-xs font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Height</span>
              <input
                type="number"
                step={64}
                min={256}
                max={2048}
                value={params.height}
                onChange={(e) => setParams((p) => ({ ...p, height: Number(e.target.value) || 512 }))}
                className="w-full h-9 px-2.5 rounded-lg bg-[#131922] border border-[#232C3A] text-xs font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Batch Count</span>
              <input
                type="number"
                min={1}
                max={4}
                value={params.batchCount}
                onChange={(e) => setParams((p) => ({ ...p, batchCount: Math.max(1, Math.min(4, Number(e.target.value) || 1)) }))}
                className="w-full h-9 px-2.5 rounded-lg bg-[#131922] border border-[#232C3A] text-xs font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Seed (-1 random)</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  value={params.seed}
                  onChange={(e) => setParams((p) => ({ ...p, seed: Number(e.target.value) }))}
                  className="flex-1 min-w-0 h-9 px-2 rounded-lg bg-[#131922] border border-[#232C3A] text-xs font-mono tabular-nums text-[#E6EDF5]"
                />
                <button
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, seed: p.seed === -1 ? Math.floor(Math.random() * 2147483647) : -1 }))}
                  title={params.seed === -1 ? 'Lock random seed' : 'Set random seed (-1)'}
                  className="h-9 px-2 rounded-lg bg-[#131922] border border-[#232C3A] text-[#8B99AB] hover:text-[#E5A93B] cursor-pointer"
                >
                  {params.seed === -1 ? <Dice5 className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                </button>
              </div>
            </label>
          </div>
        </div>

        {/* Video-specific controls */}
        {params.modality === 'video' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#232C3A]">
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Frame Count</span>
              <input
                type="number"
                min={8}
                max={161}
                step={8}
                value={params.frameCount}
                onChange={(e) => setParams((p) => ({ ...p, frameCount: Number(e.target.value) || 24 }))}
                className="w-full h-9 px-2.5 rounded-lg bg-[#131922] border border-[#232C3A] text-xs font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">FPS</span>
              <input
                type="number"
                min={4}
                max={60}
                value={params.fps}
                onChange={(e) => setParams((p) => ({ ...p, fps: Number(e.target.value) || 16 }))}
                className="w-full h-9 px-2.5 rounded-lg bg-[#131922] border border-[#232C3A] text-xs font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-[#8B99AB]">Motion Scale</span>
                <span className="font-mono tabular-nums text-[#E6EDF5]">{params.motionScale.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={2.5}
                step={0.1}
                value={params.motionScale}
                onChange={(e) => setParams((p) => ({ ...p, motionScale: Number(e.target.value) }))}
                className="w-full"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-[#8B99AB]">Noise Aug.</span>
                <span className="font-mono tabular-nums text-[#E6EDF5]">{params.noiseAugment.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={params.noiseAugment}
                onChange={(e) => setParams((p) => ({ ...p, noiseAugment: Number(e.target.value) }))}
                className="w-full"
              />
            </label>
          </div>
        )}

        {/* Collapsible Conditioning & Memory drawer */}
        <div className="border-t border-[#232C3A] pt-3 space-y-3">
          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className="flex items-center gap-2 text-xs font-medium text-[#CBD5E1] hover:text-[#E6EDF5] cursor-pointer"
          >
            {showAdvanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#8B99AB]" />
            LoRA Stack ({params.loras.length}), ControlNet ({params.controlNets.length}) & Memory Strategy
          </button>

          {showAdvanced && (
            <div className="space-y-4 pt-1">
              {/* LoRA Stack */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#8B99AB]">LoRA / LyCORIS Stack</span>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) addLora(e.target.value);
                      e.target.value = '';
                    }}
                    className="h-8 px-2.5 rounded bg-[#131922] border border-[#232C3A] text-xs text-[#E6EDF5]"
                  >
                    <option value="">+ Add LoRA…</option>
                    {loras.map((l) => (
                      <option key={l.id} value={l.id}>{l.name} ({l.baseModel})</option>
                    ))}
                  </select>
                </div>
                {params.loras.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No active LoRAs attached.</p>
                ) : (
                  <div className="space-y-2">
                    {params.loras.map((slot) => (
                      <div key={slot.id} className="rounded-lg border border-[#232C3A] bg-[#131922] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-xs font-medium text-[#E6EDF5] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={slot.enabled}
                              onChange={(e) =>
                                setParams((p) => ({
                                  ...p,
                                  loras: p.loras.map((l) => (l.id === slot.id ? { ...l, enabled: e.target.checked } : l)),
                                }))
                              }
                            />
                            <span className="truncate">{slot.name}</span>
                          </label>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono text-xs tabular-nums text-[#E5A93B]">{slot.weight.toFixed(2)}</span>
                            <button
                              type="button"
                              onClick={() => setParams((p) => ({ ...p, loras: p.loras.filter((l) => l.id !== slot.id) }))}
                              className="text-[#8B99AB] hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={-1}
                          max={2}
                          step={0.05}
                          value={slot.weight}
                          onChange={(e) =>
                            setParams((p) => ({
                              ...p,
                              loras: p.loras.map((l) => (l.id === slot.id ? { ...l, weight: Number(e.target.value) } : l)),
                            }))
                          }
                          className="w-full"
                        />
                        {slot.triggerWords.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8B99AB]">
                            <span>Triggers:</span>
                            {slot.triggerWords.map((tw) => (
                              <button
                                key={tw}
                                type="button"
                                onClick={() => insertToken(tw, 'positive')}
                                className="text-[#E5A93B] hover:underline cursor-pointer"
                              >
                                +{tw}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ControlNet Slots */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#8B99AB]">ControlNet Conditioning</span>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) addControlNet(e.target.value);
                      e.target.value = '';
                    }}
                    className="h-8 px-2.5 rounded bg-[#131922] border border-[#232C3A] text-xs text-[#E6EDF5]"
                  >
                    <option value="">+ Add ControlNet…</option>
                    {controlNets.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.baseModel})</option>
                    ))}
                  </select>
                </div>
                {params.controlNets.map((cn) => (
                  <div key={cn.id} className="rounded-lg border border-[#232C3A] bg-[#131922] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="col-span-2 flex items-center justify-between">
                      <span className="font-medium text-[#E6EDF5] truncate">{cn.name}</span>
                      <button
                        type="button"
                        onClick={() => setParams((p) => ({ ...p, controlNets: p.controlNets.filter((x) => x.id !== cn.id) }))}
                        className="text-[#8B99AB] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <select
                      value={cn.preprocessor}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          controlNets: p.controlNets.map((x) => (x.id === cn.id ? { ...x, preprocessor: e.target.value } : x)),
                        }))
                      }
                      className="h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A]"
                    >
                      <option value="canny">Canny</option>
                      <option value="depth">Depth</option>
                      <option value="openpose">OpenPose</option>
                      <option value="lineart">Lineart</option>
                    </select>
                    <label className="flex items-center gap-2">
                      <span className="text-[#8B99AB]">Wt</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={2}
                        value={cn.weight}
                        onChange={(e) =>
                          setParams((p) => ({
                            ...p,
                            controlNets: p.controlNets.map((x) => (x.id === cn.id ? { ...x, weight: Number(e.target.value) } : x)),
                          }))
                        }
                        className="w-full h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] font-mono tabular-nums"
                      />
                    </label>
                  </div>
                ))}
              </div>

              {/* Memory & Offload Strategy */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#8B99AB]">Memory Strategy</span>
                  <select
                    value={params.memoryStrategy}
                    onChange={(e) => setParams((p) => ({ ...p, memoryStrategy: e.target.value as OffloadStrategy }))}
                    className="w-full h-9 px-2.5 rounded-lg bg-[#131922] border border-[#232C3A] text-xs text-[#E6EDF5]"
                  >
                    <option value="Auto">Auto</option>
                    <option value="Balanced 8GB">Balanced 8GB</option>
                    <option value="Aggressive Offload">Aggressive Offload</option>
                    <option value="Max Quality">Max Quality</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-[#8B99AB]">Quantization</span>
                  <select
                    value={params.quantization}
                    onChange={(e) =>
                      setParams((p) => ({ ...p, quantization: e.target.value as GenerationParams['quantization'] }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg bg-[#131922] border border-[#232C3A] text-xs text-[#E6EDF5]"
                  >
                    <option value="auto">Auto</option>
                    <option value="none">None (FP16)</option>
                    <option value="fp8">FP8</option>
                    <option value="nf4">NF4</option>
                    <option value="gguf">GGUF</option>
                  </select>
                </label>
                <label className="flex items-end h-9 gap-2 text-xs text-[#CBD5E1] cursor-pointer pb-2">
                  <input
                    type="checkbox"
                    checked={params.tiledVae}
                    onChange={(e) => setParams((p) => ({ ...p, tiledVae: e.target.checked }))}
                  />
                  Tiled / Sliced VAE Decoding
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Explicit optional dry-run toggle (never silently fakes images!) */}
        {!cudaAvailable && (
          <label className="flex items-center gap-2 text-xs text-[#8B99AB] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(params.dryRunMetadataOnly)}
              onChange={(e) => setParams((p) => ({ ...p, dryRunMetadataOnly: e.target.checked }))}
            />
            <span>Dry-run metadata frame only (skip CUDA inference to test PNG metadata round-trip)</span>
          </label>
        )}

        {/* Heuristic VRAM Estimate */}
        <VramBadge estimate={vramEstimate} />

        {/* Generate Action Bar */}
        <div className="flex items-center gap-3 pt-1 pb-4">
          <button
            type="button"
            onClick={onGenerate}
            className="flex-1 h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-[#E5A93B] text-[#0D1117] font-semibold text-sm hover:bg-[#F0BA52] transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            Queue {params.modality === 'video' ? 'Video' : 'Image'} Generation
          </button>
          {activeJob && (
            <button
              type="button"
              onClick={() => onCancelJob(activeJob.id)}
              className="h-11 px-4 inline-flex items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 text-sm font-medium hover:bg-rose-500/20 transition-colors cursor-pointer shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" /> Abort
            </button>
          )}
        </div>
      </div>

      {/* Right Preview & Queue Panel */}
      <div className="w-full lg:w-[400px] xl:w-[460px] shrink-0 overflow-y-auto p-5 space-y-4 bg-[#0D1117]">
        {!cudaAvailable && (
          <div className="flex items-start gap-2.5 text-xs text-[#8B99AB] rounded-lg border border-[#232C3A] bg-[#131922] px-3.5 py-2.5 leading-relaxed">
            <Info className="w-4 h-4 text-[#E5A93B] shrink-0 mt-0.5" />
            <span>
              Local Python CUDA worker (<code className="font-mono text-[#CBD5E1]">.venv</code>) is not ready yet. Run{' '}
              <code className="font-mono text-[#E5A93B]">.\setup-cuda.ps1</code> once on Windows 11, then restart{' '}
              <code className="font-mono text-[#CBD5E1]">npm run dev</code>—no separate background app needed.
            </span>
          </div>
        )}

        {/* Active Output / Preview Frame */}
        <div className="aspect-square rounded-xl border border-[#232C3A] bg-[#131922] overflow-hidden flex items-center justify-center relative">
          {latestOutput ? (
            <>
              <img
                src={latestOutput.url}
                alt={latestOutput.promptSummary}
                className="w-full h-full object-contain bg-[#090C10]"
              />
              <div className="absolute inset-x-0 bottom-0 px-3 py-2.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-xs text-[#E6EDF5] flex items-center justify-between gap-2">
                <span className="truncate">{latestOutput.fileName}</span>
                <span className="font-mono tabular-nums text-[#CBD5E1] shrink-0">
                  {latestOutput.width}×{latestOutput.height}
                </span>
              </div>
            </>
          ) : (
            <div className="text-center p-6 space-y-2 text-[#8B99AB]">
              <ImageIcon className="w-8 h-8 mx-auto opacity-50" />
              <div className="text-sm font-medium text-[#CBD5E1]">Ready to generate</div>
              <div className="text-xs">Output previews and provenance-tagged frames appear here.</div>
            </div>
          )}
        </div>

        {/* Active & Recent Queue */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#CBD5E1]">Generation Queue</h3>
            <span className="text-xs font-mono tabular-nums text-[#8B99AB]">
              {jobs.filter((j) => j.status === 'Running' || j.status === 'Queued').length} active
            </span>
          </div>

          {jobs.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4">Queue multiple jobs seamlessly without locking UI controls.</p>
          ) : (
            <div className="space-y-2">
              {jobs.slice(0, 6).map((j) => {
                const pct = j.totalSteps > 0 ? Math.round((j.step / j.totalSteps) * 100) : 0;
                return (
                  <div key={j.id} className="rounded-lg border border-[#232C3A] bg-[#131922] p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#E6EDF5] truncate">
                        {j.mode} · {j.params.width}×{j.params.height}
                      </span>
                      <span
                        className={`font-medium shrink-0 ${
                          j.status === 'Completed'
                            ? 'text-emerald-400'
                            : j.status === 'Failed'
                            ? 'text-rose-400'
                            : j.status === 'Cancelled'
                            ? 'text-[#8B99AB]'
                            : 'text-[#E5A93B]'
                        }`}
                      >
                        {j.status}
                      </span>
                    </div>

                    {(j.status === 'Running' || j.status === 'Queued') && (
                      <>
                        <div className="h-1.5 rounded-full bg-[#0D1117] overflow-hidden">
                          <div className="h-full bg-[#E5A93B] transition-all duration-150" style={{ width: `${pct}%` }} />
                        </div>
                        <div className="flex items-center justify-between text-[#8B99AB] font-mono tabular-nums">
                          <span>Step {j.step} / {j.totalSteps}</span>
                          <div className="flex items-center gap-2">
                            <span>ETA {j.etaSec}s</span>
                            <button
                              type="button"
                              onClick={() => onCancelJob(j.id)}
                              className="text-rose-400 hover:underline font-sans cursor-pointer"
                            >
                              Abort
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    {j.error && (
                      <div className="space-y-1 text-rose-300">
                        <div className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{j.error}</span>
                        </div>
                        {j.recoveryAdvice && (
                          <ul className="list-disc pl-5 text-[#CBD5E1] space-y-0.5">
                            {j.recoveryAdvice.map((tip) => (
                              <li key={tip}>{tip}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <PrompthubPickerModal
        open={pickerState.open}
        mode={pickerState.mode}
        targetField={pickerState.field}
        initialText={pickerState.field === 'positive' ? params.positivePrompt : params.negativePrompt}
        categories={categories}
        prompts={prompts}
        onClose={() => setPickerState((s) => ({ ...s, open: false }))}
        onPick={(text) => {
          setParams((p) =>
            pickerState.field === 'positive'
              ? { ...p, positivePrompt: text }
              : { ...p, negativePrompt: text }
          );
          onNotify('success', `Loaded ${pickerState.field} prompt from Prompthub`);
        }}
        onSave={(data) =>
          onSavePrompt({
            ...data,
            field: pickerState.field,
            text: pickerState.field === 'positive' ? params.positivePrompt : params.negativePrompt,
          })
        }
      />
    </div>
  );
}
