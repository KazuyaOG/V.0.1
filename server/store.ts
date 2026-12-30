import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  DownloadItem,
  GalleryItem,
  GenerationJob,
  LocalModel,
  ModelDependencyEdge,
  PromptCategory,
  PromptItem,
  SecretProvider,
  SecretStatus,
  StudioSettings,
  WeightFormat,
  WiredResourceEvent,
} from '../src/types/studio.js';
import {
  DB_FILE,
  GALLERY_ROOT,
  MODELS_ROOT,
  THUMBNAIL_CACHE_ROOT,
  detectModelTypeFromSubdir,
  ensureStudioDirs,
  resolveSafeChild,
} from './paths.js';
import {
  decryptSecret,
  encryptSecret,
  type EncryptedBlob,
} from './crypto.js';
import { logEvent, registerSensitiveValue, unregisterSensitiveValue } from './logger.js';

export interface PersistedDatabase {
  version: number;
  models: LocalModel[];
  dependencies: ModelDependencyEdge[];
  categories: PromptCategory[];
  prompts: PromptItem[];
  gallery: GalleryItem[];
  downloads: DownloadItem[];
  jobs: GenerationJob[];
  settings: StudioSettings;
  secrets: Partial<Record<SecretProvider, EncryptedBlob>>;
  pendingWiredResources: WiredResourceEvent[];
}

export const DEFAULT_SETTINGS: StudioSettings = {
  modelsRootPath: MODELS_ROOT,
  galleryPath: GALLERY_ROOT,
  thumbnailCacheMaxMb: 512,
  selectedGpu: 'NVIDIA GeForce RTX 3080 Laptop GPU (8 GB GDDR6)',
  memoryProfile: 'Balanced 8GB',
  defaultTiledVae: true,
  idleVramUnloadSec: 300,
  maxConcurrentDownloads: 2,
  minFreeDiskBufferGb: 2,
  blockLegacyPickle: false,
  theme: 'dark',
  legalNoticeAcknowledged: false,
  portableMode: true,
};

const SECRET_LABELS: Record<SecretProvider, string> = {
  civitai: 'Civitai API Token',
  google: 'Google AI API Key',
  openrouter: 'OpenRouter API Key',
  huggingface: 'HuggingFace Token',
};

function createEmptyDb(): PersistedDatabase {
  return {
    version: 1,
    models: [],
    dependencies: [],
    categories: [
      {
        id: 'cat-uncategorized',
        parentId: null,
        name: 'Uncategorized',
        isExpanded: true,
        order: 0,
        createdAt: new Date().toISOString(),
      },
    ],
    prompts: [],
    gallery: [],
    downloads: [],
    jobs: [],
    settings: { ...DEFAULT_SETTINGS },
    secrets: {},
    pendingWiredResources: [],
  };
}

class StudioStore {
  private db: PersistedDatabase = createEmptyDb();
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();

  async init(): Promise<void> {
    if (this.loaded) return;
    await ensureStudioDirs();
    try {
      const raw = await fs.readFile(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
      this.db = {
        ...createEmptyDb(),
        ...parsed,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings || {}),
        },
        secrets: parsed.secrets || {},
        pendingWiredResources: parsed.pendingWiredResources || [],
      };
    } catch {
      this.db = createEmptyDb();
      await this.save();
    }

    // Register decrypted secrets with log redactor so they never leak to logs
    for (const provider of Object.keys(this.db.secrets) as SecretProvider[]) {
      const plain = await decryptSecret(this.db.secrets[provider]);
      if (plain) registerSensitiveValue(plain);
    }

    // Startup crash recovery for interrupted downloads and generation jobs
    let recovered = false;
    for (const dl of this.db.downloads) {
      if (dl.state === 'Downloading' || dl.state === 'Connecting' || dl.state === 'Verifying' || dl.state === 'Installing') {
        dl.state = dl.supportsRange ? 'Paused' : 'Failed';
        dl.speedBytesPerSec = 0;
        dl.etaSec = 0;
        dl.error = dl.supportsRange
          ? 'Interrupted by shutdown — ready to resume.'
          : 'Interrupted by shutdown — server does not support range resume; retry to restart.';
        dl.updatedAt = new Date().toISOString();
        recovered = true;
      }
    }
    for (const job of this.db.jobs) {
      if (job.status === 'Running' || job.status === 'Queued') {
        job.status = 'Cancelled';
        job.error = 'Interrupted when studio closed.';
        recovered = true;
      }
    }
    if (recovered) {
      logEvent('warn', 'storage', 'Recovered incomplete transfers/jobs from previous session.');
      await this.save();
    }

    this.loaded = true;
    logEvent('info', 'storage', 'Local studio database initialized (offline-ready, zero bundled weights).');
  }

  get data(): PersistedDatabase {
    return this.db;
  }

  async save(): Promise<void> {
    const serialized = JSON.stringify(this.db, null, 2);
    this.writeChain = this.writeChain.then(async () => {
      await ensureStudioDirs();
      const tmp = `${DB_FILE}.tmp`;
      await fs.writeFile(tmp, serialized, 'utf-8');
      await fs.rename(tmp, DB_FILE);
    });
    await this.writeChain;
  }

  getSecretStatuses(): SecretStatus[] {
    return (['civitai', 'google', 'openrouter', 'huggingface'] as SecretProvider[]).map((provider) => {
      const blob = this.db.secrets[provider];
      return {
        provider,
        label: SECRET_LABELS[provider],
        configured: Boolean(blob),
        maskedHint: blob?.maskedHint || '',
        updatedAt: blob?.updatedAt,
      };
    });
  }

  async setSecret(provider: SecretProvider, plaintext: string): Promise<SecretStatus> {
    const oldPlain = await decryptSecret(this.db.secrets[provider]);
    if (oldPlain) unregisterSensitiveValue(oldPlain);

    const trimmed = plaintext.trim();
    if (!trimmed) {
      delete this.db.secrets[provider];
      await this.save();
      logEvent('info', 'security', `Removed encrypted credential for ${SECRET_LABELS[provider]}.`);
      return {
        provider,
        label: SECRET_LABELS[provider],
        configured: false,
        maskedHint: '',
      };
    }

    const encrypted = await encryptSecret(trimmed);
    this.db.secrets[provider] = encrypted;
    registerSensitiveValue(trimmed);
    await this.save();
    logEvent('info', 'security', `Updated encrypted credential for ${SECRET_LABELS[provider]} (${encrypted.maskedHint}).`);
    return {
      provider,
      label: SECRET_LABELS[provider],
      configured: true,
      maskedHint: encrypted.maskedHint,
      updatedAt: encrypted.updatedAt,
    };
  }

  async getSecretPlaintext(provider: SecretProvider): Promise<string | null> {
    return decryptSecret(this.db.secrets[provider]);
  }

  getAnnotatedModels(): LocalModel[] {
    const activeModelIds = new Set<string>();
    for (const job of this.db.jobs) {
      if (job.status === 'Queued' || job.status === 'Running') {
        if (job.params.checkpointId) activeModelIds.add(job.params.checkpointId);
        if (job.params.vaeId) activeModelIds.add(job.params.vaeId);
        for (const l of job.params.loras) activeModelIds.add(l.modelId);
        for (const c of job.params.controlNets) activeModelIds.add(c.modelId);
      }
    }

    return this.db.models.map((m) => ({
      ...m,
      dependentCount: this.db.dependencies.filter((d) => d.dependencyModelId === m.id).length,
      activeInQueue: activeModelIds.has(m.id),
    }));
  }

  async refreshModels(): Promise<{ added: LocalModel[]; removedMissing: number; total: number }> {
    await ensureStudioDirs();
    const added: LocalModel[] = [];
    const existingByPath = new Map(this.db.models.map((m) => [path.resolve(m.localPath), m]));
    const seenPaths = new Set<string>();
    const validExts = new Set(['.safetensors', '.gguf', '.ckpt', '.pt', '.bin', '.pth']);

    async function walk(dir: string, subdir: string): Promise<void> {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, subdir || entry.name);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!validExts.has(ext)) continue;
          const resolved = path.resolve(full);
          seenPaths.add(resolved);
          if (!existingByPath.has(resolved)) {
            const st = await fs.stat(resolved);
            const format = inferFormatFromName(entry.name);
            const modelType = detectModelTypeFromSubdir(subdir);
            const lower = entry.name.toLowerCase();
            const baseModel = lower.includes('flux')
              ? 'FLUX.1 D'
              : lower.includes('illustrious')
              ? 'Illustrious'
              : lower.includes('pony')
              ? 'Pony'
              : lower.includes('xl') || lower.includes('sdxl')
              ? 'SDXL 1.0'
              : lower.includes('wan')
              ? 'Wan Video'
              : lower.includes('ltx')
              ? 'LTX-Video'
              : 'SD 1.5';

            // Avoid expensive hashing on giant files > 2GB during quick scan; hash small files directly
            let sha256 = 'local-scan-pending';
            if (st.size <= 512 * 1024 * 1024) {
              const buf = await fs.readFile(resolved);
              sha256 = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
            }

            const newModel: LocalModel = {
              id: crypto.randomUUID(),
              name: path.basename(entry.name, ext).replace(/[._-]+/g, ' ').trim(),
              type: modelType,
              baseModel,
              format,
              localPath: resolved,
              fileName: entry.name,
              fileSizeBytes: st.size,
              sha256,
              airUrn: `urn:air:${baseModel.toLowerCase().replace(/[^a-z0-9]/g, '')}:${modelType.toLowerCase()}:local:${crypto.randomUUID().slice(0, 8)}`,
              triggerWords: [],
              recommendedParams:
                baseModel.includes('SDXL') || baseModel.includes('Pony') || baseModel.includes('Illustrious')
                  ? { steps: 28, cfgScale: 6.5, sampler: 'DPM++ 2M Karras', width: 1024, height: 1024 }
                  : baseModel.includes('FLUX')
                  ? { steps: 20, cfgScale: 3.5, sampler: 'Euler', scheduler: 'Simple', width: 1024, height: 1024 }
                  : { steps: 25, cfgScale: 7, sampler: 'DPM++ 2M Karras', width: 512, height: 768 },
              sidecarFiles: [],
              source: 'local_import',
              pickleAccepted: format !== 'CKPT' && format !== 'PT' && format !== 'BIN',
              installedAt: new Date().toISOString(),
            };
            added.push(newModel);
          }
        }
      }
    }

    await walk(MODELS_ROOT, '');
    const beforeCount = this.db.models.length;
    const stillValid: LocalModel[] = [];
    for (const m of this.db.models) {
      const resolved = path.resolve(m.localPath);
      if (seenPaths.has(resolved)) {
        stillValid.push(m);
      } else {
        // Check if file exists even outside default walk
        const exists = await fs.access(resolved).then(() => true).catch(() => false);
        if (exists) stillValid.push(m);
      }
    }

    const removedMissing = beforeCount - stillValid.length;
    this.db.models = [...stillValid, ...added];
    if (added.length > 0 || removedMissing > 0) {
      await this.save();
    }
    logEvent('info', 'storage', `refreshModels() completed: +${added.length} indexed, -${removedMissing} missing removed, ${this.db.models.length} total.`);
    return { added, removedMissing, total: this.db.models.length };
  }

  async purgeThumbnailCache(): Promise<number> {
    let removed = 0;
    try {
      const entries = await fs.readdir(THUMBNAIL_CACHE_ROOT, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile()) {
          await fs.unlink(resolveSafeChild(THUMBNAIL_CACHE_ROOT, entry.name)).catch(() => {});
          removed++;
        }
      }
    } catch {
      // ignore
    }
    logEvent('info', 'storage', `Purged ${removed} cached thumbnail file(s).`);
    return removed;
  }

  exportBackup(): {
    exportedAt: string;
    app: string;
    categories: PromptCategory[];
    prompts: PromptItem[];
    models: LocalModel[];
    dependencies: ModelDependencyEdge[];
    settings: StudioSettings;
  } {
    // Strictly never export encrypted or plaintext secrets in portable backups
    return {
      exportedAt: new Date().toISOString(),
      app: 'V.0.1 Studio',
      categories: this.db.categories,
      prompts: this.db.prompts,
      models: this.db.models,
      dependencies: this.db.dependencies,
      settings: this.db.settings,
    };
  }
}

export function inferFormatFromName(fileName: string): WeightFormat {
  const lower = fileName.toLowerCase();
  if (lower.includes('fp8')) return 'FP8';
  if (lower.includes('nf4')) return 'NF4';
  if (lower.endsWith('.gguf')) return 'GGUF';
  if (lower.endsWith('.safetensors')) return 'SafeTensors';
  if (lower.endsWith('.ckpt')) return 'CKPT';
  if (lower.endsWith('.pt') || lower.endsWith('.pth')) return 'PT';
  if (lower.endsWith('.bin')) return 'BIN';
  return 'Other';
}

export const store = new StudioStore();
