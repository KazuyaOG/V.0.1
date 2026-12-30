export type NavSection =
  | 'generate'
  | 'modelhub'
  | 'prompthub'
  | 'library'
  | 'gallery'
  | 'downloads'
  | 'settings';

export type ModelType =
  | 'Checkpoint'
  | 'LoRA'
  | 'LyCORIS'
  | 'VAE'
  | 'Embedding'
  | 'ControlNet';

export type WeightFormat = 'SafeTensors' | 'FP8' | 'NF4' | 'GGUF' | 'CKPT' | 'PT' | 'BIN' | 'Other';

export type GenerationModality = 'image' | 'video';

export type GenerationMode = 'txt2img' | 'img2img' | 'txt2vid' | 'img2vid' | 'vid2vid';

export type VramTier = 'fits_in_vram' | 'fits_with_offload' | 'high_oom_risk';

export type OffloadStrategy = 'Auto' | 'Balanced 8GB' | 'Aggressive Offload' | 'Max Quality';

export type DownloadState =
  | 'Queued'
  | 'Connecting'
  | 'Downloading'
  | 'Paused'
  | 'Verifying'
  | 'Installing'
  | 'Resolving Dependencies'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export type SecretProvider = 'civitai' | 'google' | 'openrouter' | 'huggingface';

export interface RecommendedParams {
  steps?: number;
  cfgScale?: number;
  sampler?: string;
  scheduler?: string;
  width?: number;
  height?: number;
  clipSkip?: number;
  denoisingStrength?: number;
  recommendedWeight?: number;
  fps?: number;
  frames?: number;
}

export interface VramEstimate {
  tier: VramTier;
  label: string;
  estimatedVramGb: number;
  estimatedRamGb: number;
  summary: string;
  advice: string[];
  isEstimate: true;
}

export interface DependencyAdvisory {
  id: string;
  severity: 'info' | 'warning' | 'missing';
  title: string;
  description: string;
  dependencyRole: 'checkpoint' | 'vae' | 'clip_l' | 't5_xxl' | 'ae' | 'controlnet';
  expectedBaseModel?: string;
  searchQuery?: string;
  searchType?: ModelType;
}

export interface LocalModel {
  id: string;
  name: string;
  type: ModelType;
  baseModel: string;
  format: WeightFormat;
  localPath: string;
  fileName: string;
  fileSizeBytes: number;
  sha256: string;
  airUrn: string;
  civitaiModelId?: number;
  civitaiVersionId?: number;
  civitaiFileId?: number;
  triggerWords: string[];
  recommendedParams: RecommendedParams;
  sidecarFiles: string[];
  previewUrl?: string;
  source: 'civitai' | 'local_import';
  pickleAccepted?: boolean;
  installedAt: string;
  notes?: string;
  dependentCount?: number;
  activeInQueue?: boolean;
}

export interface ModelDependencyEdge {
  parentModelId: string;
  dependencyModelId: string;
  role: string;
}

export interface ActiveLoraSlot {
  id: string;
  modelId: string;
  name: string;
  weight: number;
  triggerWords: string[];
  enabled: boolean;
}

export interface ActiveControlNetSlot {
  id: string;
  modelId: string;
  name: string;
  preprocessor: string;
  weight: number;
  startStep: number;
  endStep: number;
  inputMediaName?: string;
  inputMediaUrl?: string;
  enabled: boolean;
}

export interface GenerationParams {
  mode: GenerationMode;
  modality: GenerationModality;
  checkpointId: string | null;
  checkpointName: string;
  checkpointSha256?: string;
  checkpointAirUrn?: string;
  baseModel?: string;
  vaeId: string | null;
  vaeName?: string;
  loras: ActiveLoraSlot[];
  controlNets: ActiveControlNetSlot[];
  positivePrompt: string;
  negativePrompt: string;
  steps: number;
  cfgScale: number;
  denoisingStrength: number;
  seed: number;
  width: number;
  height: number;
  batchCount: number;
  sampler: string;
  scheduler: string;
  clipSkip: number;
  frameCount: number;
  fps: number;
  motionScale: number;
  noiseAugment: number;
  inputMediaId?: string | null;
  inputMediaName?: string;
  inputMediaUrl?: string;
  memoryStrategy: OffloadStrategy;
  tiledVae: boolean;
  quantization: 'auto' | 'none' | 'fp8' | 'nf4' | 'gguf';
  dryRunMetadataOnly?: boolean;
}

export interface GenerationJob {
  id: string;
  mode: GenerationMode;
  modality: GenerationModality;
  status: 'Queued' | 'Running' | 'Completed' | 'Cancelled' | 'Failed';
  step: number;
  totalSteps: number;
  etaSec: number;
  params: GenerationParams;
  previewDataUrl?: string;
  outputGalleryIds: string[];
  error?: string;
  recoveryAdvice?: string[];
  createdAt: string;
  completedAt?: string;
}

export interface PromptCategory {
  id: string;
  parentId: string | null;
  name: string;
  isExpanded: boolean;
  order: number;
  createdAt: string;
}

export interface PromptMediaLink {
  id: string;
  galleryId: string;
  fileName: string;
  type: 'image' | 'video';
  url: string;
  linkedAt: string;
}

export interface PromptItem {
  id: string;
  categoryId: string | null;
  title: string;
  positivePrompt: string;
  negativePrompt: string;
  notes: string;
  tags: string[];
  mediaLinks: PromptMediaLink[];
  createdAt: string;
  updatedAt: string;
}

export interface GalleryItem {
  id: string;
  type: 'image' | 'video';
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  width: number;
  height: number;
  durationSec?: number;
  fps?: number;
  favorite: boolean;
  inTrash: boolean;
  trashedAt?: string;
  url: string;
  thumbnailUrl?: string;
  sourceModelId?: string | null;
  sourceModelName?: string;
  promptSummary: string;
  metadata: Partial<GenerationParams> & {
    generator?: string;
    provenanceSource?: 'png_chunk' | 'mp4_tag' | 'studio_db';
    runtimeNotice?: string;
  };
  createdAt: string;
}

export interface DownloadItem {
  id: string;
  url: string;
  modelName: string;
  type: ModelType;
  baseModel: string;
  format: WeightFormat;
  fileName: string;
  destSubdir: string;
  expectedSize: number;
  downloadedBytes: number;
  speedBytesPerSec: number;
  etaSec: number;
  sha256Expected: string;
  sha256Actual: string;
  supportsRange: boolean;
  state: DownloadState;
  error?: string;
  actionMode: 'prepare' | 'use';
  civitaiModelId?: number;
  civitaiVersionId?: number;
  civitaiFileId?: number;
  airUrn?: string;
  triggerWords: string[];
  recommendedParams: RecommendedParams;
  previewUrl?: string;
  installedModelId?: string;
  advisories: DependencyAdvisory[];
  createdAt: string;
  updatedAt: string;
}

export interface StudioSettings {
  modelsRootPath: string;
  galleryPath: string;
  thumbnailCacheMaxMb: number;
  selectedGpu: string;
  memoryProfile: OffloadStrategy;
  defaultTiledVae: boolean;
  idleVramUnloadSec: number;
  maxConcurrentDownloads: number;
  minFreeDiskBufferGb: number;
  blockLegacyPickle: boolean;
  theme: 'dark';
  legalNoticeAcknowledged: boolean;
  portableMode: boolean;
  lastUpdateCheck?: string;
}

export interface SecretStatus {
  provider: SecretProvider;
  label: string;
  configured: boolean;
  maskedHint: string;
  updatedAt?: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  category: 'inference' | 'download' | 'api' | 'storage' | 'security';
  message: string;
}

export interface HardwareTelemetry {
  targetDevice: string;
  targetGpu: string;
  targetVramTotalGb: number;
  targetCpu: string;
  targetRamTotalGb: number;
  cudaStatus: 'unavailable_in_web_host' | 'ready';
  cudaNote: string;
  hostRamUsedGb: number;
  hostRamTotalGb: number;
  hostCpuCores: number;
  hostPlatform: string;
  diskFreeGb: number | null;
  diskTotalGb: number | null;
  activeVramEstimatedGb: number;
  thumbnailCacheBytes: number;
  modelsDiskBytes: number;
  galleryDiskBytes: number;
  offlineMode: boolean;
}

export interface CivitaiFile {
  id: number;
  name: string;
  type: string;
  sizeKB: number;
  downloadUrl: string;
  format: WeightFormat;
  rawFormat?: string;
  precision?: string;
  hashes: {
    SHA256?: string;
    AutoV2?: string;
    BLAKE3?: string;
  };
  primary?: boolean;
  vramEstimate: VramEstimate;
}

export interface CivitaiPreviewImage {
  url: string;
  width?: number;
  height?: number;
  nsfwLevel?: number;
  type?: 'image' | 'video';
  meta?: {
    prompt?: string;
    negativePrompt?: string;
    steps?: number;
    cfgScale?: number;
    sampler?: string;
    seed?: number;
    Size?: string;
    clipSkip?: number;
  } | null;
}

export interface CivitaiModelVersion {
  id: number;
  modelId: number;
  name: string;
  baseModel: string;
  description: string;
  trainedWords: string[];
  airUrn: string;
  publishedAt?: string;
  files: CivitaiFile[];
  images: CivitaiPreviewImage[];
  recommendedParams: RecommendedParams;
}

export interface CivitaiModelResult {
  id: number;
  name: string;
  descriptionHtml: string;
  type: ModelType;
  rawType: string;
  nsfw: boolean;
  creator: string;
  tags: string[];
  stats: {
    downloadCount: number;
    favoriteCount: number;
    rating: number;
    ratingCount: number;
  };
  versions: CivitaiModelVersion[];
  installedVersionIds: number[];
  installedSha256s: string[];
  alreadyInstalled: boolean;
}

export interface CivitaiSearchResponse {
  items: CivitaiModelResult[];
  metadata: {
    nextCursor?: string;
    currentPage?: number;
    pageSize?: number;
  };
  domain: 'civitai.com' | 'civitai.red';
  serverFiltersApplied: string[];
  clientFiltersApplied: string[];
  authenticated: boolean;
}

export interface WiredResourceEvent {
  id: string;
  model: LocalModel;
  advisories: DependencyAdvisory[];
  timestamp: string;
}

export interface StudioSnapshot {
  models: LocalModel[];
  dependencies: ModelDependencyEdge[];
  categories: PromptCategory[];
  prompts: PromptItem[];
  gallery: GalleryItem[];
  downloads: DownloadItem[];
  jobs: GenerationJob[];
  settings: StudioSettings;
  secrets: SecretStatus[];
  telemetry: HardwareTelemetry;
  pendingWiredResources: WiredResourceEvent[];
}
