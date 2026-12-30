import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  DownloadItem,
  LocalModel,
  ModelType,
  RecommendedParams,
  WeightFormat,
} from '../src/types/studio.js';
import {
  DOWNLOAD_PARTS_ROOT,
  MODELS_ROOT,
  ensureStudioDirs,
  modelSubdir,
  resolveSafeChild,
  sanitizeFileName,
} from './paths.js';
import { store } from './store.js';
import { logEvent } from './logger.js';
import { runDependencyAdvisor } from './vram.js';

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'civitai.com',
  'www.civitai.com',
  'civitai.red',
  'www.civitai.red',
  'huggingface.co',
]);

function isAllowedDownloadUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS model downloads are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    host.endsWith('.local') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Blocked download URL targeting a private or loopback host.');
  }
  const allowed =
    ALLOWED_DOWNLOAD_HOSTS.has(host) ||
    host.endsWith('.civitai.com') ||
    host.endsWith('.civitai.red') ||
    host.endsWith('.r2.cloudflarestorage.com') ||
    host.endsWith('.hf.co') ||
    host.endsWith('.huggingface.co');
  if (!allowed) {
    throw new Error(`Download host "${host}" is not in the approved model host allowlist.`);
  }
  return parsed;
}

export interface EnqueueDownloadInput {
  url: string;
  modelName: string;
  type: ModelType;
  baseModel: string;
  format: WeightFormat;
  fileName: string;
  expectedSize: number;
  sha256Expected?: string;
  actionMode: 'prepare' | 'use';
  civitaiModelId?: number;
  civitaiVersionId?: number;
  civitaiFileId?: number;
  airUrn?: string;
  triggerWords?: string[];
  recommendedParams?: RecommendedParams;
  previewUrl?: string;
}

class DownloadManager {
  private activeControllers = new Map<string, AbortController>();
  private runningIds = new Set<string>();

  async getFreeDiskBytes(): Promise<number | null> {
    try {
      const stat = await fsp.statfs(MODELS_ROOT);
      return Number(stat.bavail) * Number(stat.bsize);
    } catch {
      return null;
    }
  }

  async enqueue(input: EnqueueDownloadInput): Promise<{ item: DownloadItem; duplicateOf?: LocalModel }> {
    await ensureStudioDirs();
    isAllowedDownloadUrl(input.url);

    // Block legacy pickle formats when restricted in Settings
    if (
      store.data.settings.blockLegacyPickle &&
      (input.format === 'CKPT' || input.format === 'PT' || input.format === 'BIN')
    ) {
      throw new Error('Legacy pickle weight formats (.ckpt, .pt, .bin) are blocked by your Settings security policy.');
    }

    // Duplicate detection by SHA-256, version/file ID, or destination path
    const shaUpper = (input.sha256Expected || '').toUpperCase();
    const existing = store.data.models.find(
      (m) =>
        (shaUpper && m.sha256.toUpperCase() === shaUpper) ||
        (input.civitaiFileId && m.civitaiFileId === input.civitaiFileId) ||
        (input.civitaiVersionId && m.civitaiVersionId === input.civitaiVersionId)
    );
    if (existing) {
      throw new Error(`Duplicate detected: "${existing.name}" is already installed in your Model Library.`);
    }

    // Pre-flight disk space safety check
    const freeBytes = await this.getFreeDiskBytes();
    const bufferBytes = store.data.settings.minFreeDiskBufferGb * (1024 ** 3);
    if (freeBytes !== null && input.expectedSize > 0 && freeBytes < input.expectedSize + bufferBytes) {
      const needGb = ((input.expectedSize + bufferBytes) / (1024 ** 3)).toFixed(2);
      const haveGb = (freeBytes / (1024 ** 3)).toFixed(2);
      throw new Error(`Insufficient disk space: requires ~${needGb} GB (including ${store.data.settings.minFreeDiskBufferGb} GB safety buffer), only ${haveGb} GB free.`);
    }

    const subdir = modelSubdir(input.type);
    const sanitized = sanitizeFileName(input.fileName, `${sanitizeFileName(input.modelName)}.safetensors`);
    const prefix = input.civitaiVersionId ? `v${input.civitaiVersionId}_` : '';
    const candidateName = sanitized.startsWith(prefix) ? sanitized : `${prefix}${sanitized}`;
    const destDir = resolveSafeChild(MODELS_ROOT, subdir);
    let finalFileName = candidateName;
    let counter = 1;
    while (
      await fsp.access(resolveSafeChild(destDir, finalFileName)).then(() => true).catch(() => false)
    ) {
      const ext = path.extname(candidateName);
      const base = path.basename(candidateName, ext);
      finalFileName = `${base}_${counter++}${ext}`;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const item: DownloadItem = {
      id,
      url: input.url,
      modelName: input.modelName,
      type: input.type,
      baseModel: input.baseModel,
      format: input.format,
      fileName: finalFileName,
      destSubdir: subdir,
      expectedSize: input.expectedSize,
      downloadedBytes: 0,
      speedBytesPerSec: 0,
      etaSec: 0,
      sha256Expected: shaUpper,
      sha256Actual: '',
      supportsRange: false,
      state: 'Queued',
      actionMode: input.actionMode,
      civitaiModelId: input.civitaiModelId,
      civitaiVersionId: input.civitaiVersionId,
      civitaiFileId: input.civitaiFileId,
      airUrn: input.airUrn,
      triggerWords: input.triggerWords || [],
      recommendedParams: input.recommendedParams || {},
      previewUrl: input.previewUrl,
      advisories: [],
      createdAt: now,
      updatedAt: now,
    };

    store.data.downloads.unshift(item);
    await store.save();
    logEvent('info', 'download', `Queued ${input.actionMode === 'use' ? 'Download & Use' : 'Download & Prepare'}: ${item.modelName} (${item.fileName}).`);
    this.pumpQueue();
    return { item };
  }

  pumpQueue(): void {
    const maxConcurrent = Math.max(1, Math.min(6, store.data.settings.maxConcurrentDownloads || 2));
    if (this.runningIds.size >= maxConcurrent) return;

    const queued = store.data.downloads
      .filter((d) => d.state === 'Queued' && !this.runningIds.has(d.id))
      .reverse(); // FIFO

    for (const item of queued) {
      if (this.runningIds.size >= maxConcurrent) break;
      void this.execute(item.id);
    }
  }

  async pause(id: string): Promise<DownloadItem> {
    const item = store.data.downloads.find((d) => d.id === id);
    if (!item) throw new Error('Download item not found.');
    if (!item.supportsRange) {
      throw new Error('Server does not advertise Accept-Ranges byte-range resumption; pause is unavailable.');
    }
    const ctrl = this.activeControllers.get(id);
    if (ctrl) {
      ctrl.abort('PAUSE');
    }
    item.state = 'Paused';
    item.speedBytesPerSec = 0;
    item.etaSec = 0;
    item.updatedAt = new Date().toISOString();
    await store.save();
    logEvent('info', 'download', `Paused download: ${item.modelName}`);
    return item;
  }

  async resume(id: string): Promise<DownloadItem> {
    const item = store.data.downloads.find((d) => d.id === id);
    if (!item) throw new Error('Download item not found.');
    if (!item.supportsRange) {
      throw new Error('Byte-range resume is not supported for this server. Use Retry instead.');
    }
    item.state = 'Queued';
    item.error = undefined;
    item.updatedAt = new Date().toISOString();
    await store.save();
    this.pumpQueue();
    return item;
  }

  async retry(id: string): Promise<DownloadItem> {
    const item = store.data.downloads.find((d) => d.id === id);
    if (!item) throw new Error('Download item not found.');
    const partPath = resolveSafeChild(DOWNLOAD_PARTS_ROOT, `${item.id}.part`);
    if (!item.supportsRange) {
      await fsp.unlink(partPath).catch(() => {});
      item.downloadedBytes = 0;
    }
    item.state = 'Queued';
    item.error = undefined;
    item.updatedAt = new Date().toISOString();
    await store.save();
    this.pumpQueue();
    return item;
  }

  async cancelAndRemove(id: string): Promise<void> {
    const idx = store.data.downloads.findIndex((d) => d.id === id);
    if (idx === -1) return;
    const item = store.data.downloads[idx];
    const ctrl = this.activeControllers.get(id);
    if (ctrl) ctrl.abort('CANCEL');
    item.state = 'Cancelled';
    const partPath = resolveSafeChild(DOWNLOAD_PARTS_ROOT, `${item.id}.part`);
    await fsp.unlink(partPath).catch(() => {});
    store.data.downloads.splice(idx, 1);
    await store.save();
    logEvent('info', 'download', `Cancelled and removed transfer: ${item.modelName}`);
    this.pumpQueue();
  }

  private async execute(id: string): Promise<void> {
    const item = store.data.downloads.find((d) => d.id === id);
    if (!item) return;

    this.runningIds.add(id);
    const controller = new AbortController();
    this.activeControllers.set(id, controller);

    const partPath = resolveSafeChild(DOWNLOAD_PARTS_ROOT, `${item.id}.part`);
    const destDir = resolveSafeChild(MODELS_ROOT, item.destSubdir);
    const destPath = resolveSafeChild(destDir, item.fileName);

    try {
      await ensureStudioDirs();
      item.state = 'Connecting';
      item.error = undefined;
      item.updatedAt = new Date().toISOString();
      await store.save();

      const existingStat = await fsp.stat(partPath).catch(() => null);
      const startByte = existingStat && item.supportsRange ? existingStat.size : 0;

      const token = await store.getSecretPlaintext('civitai');
      let currentUrl = isAllowedDownloadUrl(item.url);
      let res: Response | null = null;
      for (let hop = 0; hop < 5; hop++) {
        const headers: Record<string, string> = {
          'User-Agent': 'V01-Local-Studio/0.1',
        };
        const h = currentUrl.hostname.toLowerCase();
        if (
          token &&
          (h === 'civitai.com' || h.endsWith('.civitai.com') || h === 'civitai.red' || h.endsWith('.civitai.red'))
        ) {
          headers.Authorization = `Bearer ${token}`;
        }
        if (startByte > 0) {
          headers.Range = `bytes=${startByte}-`;
        }

        const attemptRes = await fetch(currentUrl.toString(), {
          headers,
          signal: controller.signal,
          redirect: 'manual',
        });

        if ([301, 302, 303, 307, 308].includes(attemptRes.status)) {
          const location = attemptRes.headers.get('location');
          if (!location) {
            throw new Error(`Redirect HTTP ${attemptRes.status} missing Location header.`);
          }
          currentUrl = isAllowedDownloadUrl(new URL(location, currentUrl).toString());
          continue;
        }
        res = attemptRes;
        break;
      }
      if (!res) {
        throw new Error('Too many redirects while initiating model download.');
      }

      if (res.status === 401 || res.status === 403) {
        throw new Error(`Authorization failed (HTTP ${res.status}). Configure a valid Civitai API token in Settings.`);
      }
      if (!res.ok && res.status !== 206) {
        throw new Error(`Download failed: HTTP ${res.status} ${res.statusText}`);
      }

      const acceptRanges = (res.headers.get('accept-ranges') || '').toLowerCase();
      item.supportsRange = acceptRanges.includes('bytes') || res.status === 206;

      const contentLen = Number(res.headers.get('content-length') || 0);
      if (contentLen > 0) {
        item.expectedSize = res.status === 206 ? startByte + contentLen : contentLen;
      }

      if (!res.body) {
        throw new Error('Empty response stream from remote host.');
      }

      item.state = 'Downloading';
      item.downloadedBytes = res.status === 206 ? startByte : 0;
      await store.save();

      const writeStream = fs.createWriteStream(partPath, {
        flags: res.status === 206 ? 'a' : 'w',
      });

      const reader = res.body.getReader();
      let lastTick = Date.now();
      let bytesSinceTick = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (controller.signal.aborted) {
          throw new Error(String(controller.signal.reason || 'ABORT'));
        }
        await new Promise<void>((resolve, reject) => {
          writeStream.write(value, (err) => (err ? reject(err) : resolve()));
        });
        item.downloadedBytes += value.byteLength;
        bytesSinceTick += value.byteLength;

        const now = Date.now();
        if (now - lastTick >= 450) {
          const elapsedSec = (now - lastTick) / 1000;
          item.speedBytesPerSec = bytesSinceTick / elapsedSec;
          const remaining = Math.max(0, item.expectedSize - item.downloadedBytes);
          item.etaSec = item.speedBytesPerSec > 0 ? Math.round(remaining / item.speedBytesPerSec) : 0;
          item.updatedAt = new Date().toISOString();
          lastTick = now;
          bytesSinceTick = 0;
        }
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });

      // Verifying SHA-256 checksum
      item.state = 'Verifying';
      item.speedBytesPerSec = 0;
      item.etaSec = 0;
      item.updatedAt = new Date().toISOString();
      await store.save();

      const hash = crypto.createHash('sha256');
      await new Promise<void>((resolve, reject) => {
        const rs = fs.createReadStream(partPath);
        rs.on('data', (chunk) => hash.update(chunk));
        rs.on('end', resolve);
        rs.on('error', reject);
      });
      item.sha256Actual = hash.digest('hex').toUpperCase();

      if (item.sha256Expected && item.sha256Actual !== item.sha256Expected) {
        await fsp.unlink(partPath).catch(() => {});
        throw new Error(`SHA-256 mismatch! Expected ${item.sha256Expected.slice(0, 12)}…, got ${item.sha256Actual.slice(0, 12)}…. Corrupt file deleted.`);
      }

      // Atomic install
      item.state = 'Installing';
      item.updatedAt = new Date().toISOString();
      await store.save();

      await fsp.rename(partPath, destPath);
      const st = await fsp.stat(destPath);

      // Write sidecar metadata JSON
      const sidecarPath = `${destPath}.meta.json`;
      await fsp.writeFile(
        sidecarPath,
        JSON.stringify(
          {
            modelName: item.modelName,
            type: item.type,
            baseModel: item.baseModel,
            sha256: item.sha256Actual,
            airUrn: item.airUrn,
            civitaiModelId: item.civitaiModelId,
            civitaiVersionId: item.civitaiVersionId,
            triggerWords: item.triggerWords,
            recommendedParams: item.recommendedParams,
            installedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf-8'
      );

      const newModel: LocalModel = {
        id: crypto.randomUUID(),
        name: item.modelName,
        type: item.type,
        baseModel: item.baseModel,
        format: item.format,
        localPath: destPath,
        fileName: item.fileName,
        fileSizeBytes: st.size,
        sha256: item.sha256Actual,
        airUrn: item.airUrn || `urn:air:${item.baseModel.toLowerCase()}:${item.type.toLowerCase()}:local:${item.id.slice(0, 8)}`,
        civitaiModelId: item.civitaiModelId,
        civitaiVersionId: item.civitaiVersionId,
        civitaiFileId: item.civitaiFileId,
        triggerWords: item.triggerWords,
        recommendedParams: item.recommendedParams,
        sidecarFiles: [sidecarPath],
        previewUrl: item.previewUrl,
        source: 'civitai',
        pickleAccepted: true,
        installedAt: new Date().toISOString(),
      };

      store.data.models.unshift(newModel);
      item.installedModelId = newModel.id;

      // Resolving Dependencies (Directive 09)
      item.state = 'Resolving Dependencies';
      item.updatedAt = new Date().toISOString();
      await store.save();

      const advisories = runDependencyAdvisor(
        { name: newModel.name, type: newModel.type, baseModel: newModel.baseModel, format: newModel.format },
        store.data.models
      );
      item.advisories = advisories;

      item.state = 'Completed';
      item.updatedAt = new Date().toISOString();

      // Queue wiring event for Generate workspace on "Download & Use" (never auto-generates!)
      if (item.actionMode === 'use') {
        store.data.pendingWiredResources.push({
          id: crypto.randomUUID(),
          model: newModel,
          advisories,
          timestamp: new Date().toISOString(),
        });
      }

      await store.save();
      logEvent('info', 'download', `Installed ${newModel.name} (${item.sha256Actual.slice(0, 12)}…) — ${advisories.length} advisory note(s).`);
    } catch (err) {
      const reason = controller.signal.aborted ? String(controller.signal.reason || '') : '';
      if (reason === 'PAUSE') {
        item.state = 'Paused';
      } else if (reason === 'CANCEL') {
        item.state = 'Cancelled';
      } else {
        item.state = 'Failed';
        item.error = err instanceof Error ? err.message : String(err);
        logEvent('error', 'download', `Download failed for ${item.modelName}: ${item.error}`);
      }
      item.speedBytesPerSec = 0;
      item.etaSec = 0;
      item.updatedAt = new Date().toISOString();
      await store.save();
    } finally {
      this.activeControllers.delete(id);
      this.runningIds.delete(id);
      this.pumpQueue();
    }
  }
}

export const downloadManager = new DownloadManager();
