import fs from 'node:fs/promises';
import path from 'node:path';
import type { ModelType } from '../src/types/studio.js';

export const WORKSPACE_ROOT = path.resolve(process.cwd());
export const DATA_ROOT = path.resolve(
  process.env.STUDIO_DATA_DIR
    ? path.resolve(WORKSPACE_ROOT, process.env.STUDIO_DATA_DIR)
    : path.join(WORKSPACE_ROOT, 'data')
);

export const MODELS_ROOT = path.join(DATA_ROOT, 'models');
export const GALLERY_ROOT = path.join(DATA_ROOT, 'gallery');
export const TRASH_ROOT = path.join(GALLERY_ROOT, '.trash');
export const THUMBNAIL_CACHE_ROOT = path.join(DATA_ROOT, 'cache', 'thumbnails');
export const LOGS_ROOT = path.join(DATA_ROOT, 'logs');
export const DOWNLOAD_PARTS_ROOT = path.join(DATA_ROOT, 'downloads', 'parts');
export const DB_FILE = path.join(DATA_ROOT, 'studio.json');
export const LOG_FILE = path.join(LOGS_ROOT, 'studio.log');
export const SECRET_KEY_FILE = path.join(DATA_ROOT, '.secret.key');

const MODEL_SUBDIRS: Record<ModelType, string> = {
  Checkpoint: 'checkpoints',
  LoRA: 'loras',
  LyCORIS: 'lycoris',
  VAE: 'vae',
  Embedding: 'embeddings',
  ControlNet: 'controlnet',
};

export function modelSubdir(type: ModelType): string {
  return MODEL_SUBDIRS[type] || 'checkpoints';
}

export function resolveSafeChild(baseDir: string, relativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  const cleaned = relativePath.replace(/^[/\\]+/, '');
  const resolved = path.resolve(normalizedBase, cleaned);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal rejected: resolved path escapes allowed directory.');
  }
  return resolved;
}

export function sanitizeFileName(raw: string, fallback = 'asset.safetensors'): string {
  const base = path.basename(raw || fallback);
  const stripped = base
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^\.+/, '');
  const finalName = stripped.slice(0, 140);
  return finalName || fallback;
}

export async function ensureStudioDirs(): Promise<void> {
  const dirs = [
    DATA_ROOT,
    MODELS_ROOT,
    ...Object.values(MODEL_SUBDIRS).map((sub) => path.join(MODELS_ROOT, sub)),
    GALLERY_ROOT,
    TRASH_ROOT,
    THUMBNAIL_CACHE_ROOT,
    LOGS_ROOT,
    DOWNLOAD_PARTS_ROOT,
  ];
  await Promise.all(dirs.map((d) => fs.mkdir(d, { recursive: true })));
}

export async function computeDirSizeBytes(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await computeDirSizeBytes(fullPath);
      } else if (entry.isFile()) {
        const st = await fs.stat(fullPath).catch(() => null);
        if (st) total += st.size;
      }
    }
  } catch {
    return 0;
  }
  return total;
}

export function detectModelTypeFromSubdir(subdir: string): ModelType {
  const lower = subdir.toLowerCase();
  if (lower.includes('lora')) return 'LoRA';
  if (lower.includes('lycoris')) return 'LyCORIS';
  if (lower.includes('vae')) return 'VAE';
  if (lower.includes('embed')) return 'Embedding';
  if (lower.includes('control')) return 'ControlNet';
  return 'Checkpoint';
}
