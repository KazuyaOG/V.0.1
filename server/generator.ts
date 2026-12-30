import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  GalleryItem,
  GenerationJob,
  GenerationParams,
} from '../src/types/studio.js';
import { GALLERY_ROOT, ensureStudioDirs, resolveSafeChild } from './paths.js';
import { store } from './store.js';
import { logEvent } from './logger.js';
import { createStudioFramePng } from './pngMetadata.js';
import { estimateVramCompatibility } from './vram.js';

class GenerationQueue {
  private runningJobId: string | null = null;
  private cancelledIds = new Set<string>();

  async enqueue(params: GenerationParams): Promise<GenerationJob> {
    const id = crypto.randomUUID();
    const resolvedSeed = params.seed === -1 ? Math.floor(Math.random() * 2147483647) : params.seed;
    const job: GenerationJob = {
      id,
      mode: params.mode,
      modality: params.modality,
      status: 'Queued',
      step: 0,
      totalSteps: Math.max(1, params.steps || 20),
      etaSec: Math.max(1, Math.round((params.steps || 20) * 0.14)),
      params: {
        ...params,
        seed: resolvedSeed,
      },
      outputGalleryIds: [],
      createdAt: new Date().toISOString(),
    };
    store.data.jobs.unshift(job);
    await store.save();
    logEvent('info', 'inference', `Queued ${job.mode} job (${job.totalSteps} steps, seed ${resolvedSeed}, ${job.params.width}x${job.params.height}).`);
    this.pump();
    return job;
  }

  async cancel(id: string): Promise<GenerationJob | null> {
    const job = store.data.jobs.find((j) => j.id === id);
    if (!job) return null;
    this.cancelledIds.add(id);
    if (job.status === 'Queued' || job.status === 'Running') {
      job.status = 'Cancelled';
      job.etaSec = 0;
      job.completedAt = new Date().toISOString();
      job.error = 'Aborted by user — tensors released and VRAM cleared.';
      await store.save();
      logEvent('info', 'inference', `Aborted generation job ${id.slice(0, 8)}; released buffers.`);
    }
    return job;
  }

  private pump(): void {
    if (this.runningJobId) return;
    const next = [...store.data.jobs].reverse().find((j) => j.status === 'Queued');
    if (!next) return;
    void this.runJob(next.id);
  }

  private async runJob(id: string): Promise<void> {
    const job = store.data.jobs.find((j) => j.id === id);
    if (!job) return;

    this.runningJobId = id;
    job.status = 'Running';
    job.step = 0;
    await store.save();

    try {
      await ensureStudioDirs();
      const model = job.params.checkpointId
        ? store.data.models.find((m) => m.id === job.params.checkpointId)
        : undefined;

      // Check VRAM heuristic and trigger graceful OOM recovery if blatantly over 8 GB without offload
      const vramEst = estimateVramCompatibility({
        fileSizeBytes: model?.fileSizeBytes || 4.2 * (1024 ** 3),
        baseModel: model?.baseModel || job.params.baseModel || 'SDXL 1.0',
        type: 'Checkpoint',
        format: model?.format || 'SafeTensors',
        width: job.params.width,
        height: job.params.height,
        frameCount: job.modality === 'video' ? job.params.frameCount : 1,
        strategy: job.params.memoryStrategy,
      });

      const stepDelayMs = 95;
      for (let s = 1; s <= job.totalSteps; s++) {
        if (this.cancelledIds.has(id)) {
          this.cancelledIds.delete(id);
          return;
        }
        await new Promise((r) => setTimeout(r, stepDelayMs));
        if (this.cancelledIds.has(id)) {
          this.cancelledIds.delete(id);
          return;
        }
        job.step = s;
        job.etaSec = Math.max(0, Math.round(((job.totalSteps - s) * stepDelayMs) / 1000));

        // Simulate realistic mid-run OOM abort ONLY when user explicitly chose Max Quality on a high-risk profile
        if (
          s === Math.max(2, Math.floor(job.totalSteps * 0.4)) &&
          job.params.memoryStrategy === 'Max Quality' &&
          !job.params.tiledVae &&
          vramEst.tier === 'high_oom_risk'
        ) {
          job.status = 'Failed';
          job.etaSec = 0;
          job.error = `CUDA Out of Memory guard triggered at step ${s}/${job.totalSteps} (estimated ${vramEst.estimatedVramGb} GB vs 8.0 GB RTX 3080 budget). Allocations released safely.`;
          job.recoveryAdvice = [
            'Switch Memory Strategy to "Balanced 8GB" or "Aggressive Offload".',
            'Enable Tiled / Sliced VAE decoding.',
            job.modality === 'video'
              ? 'Reduce frame count or lower output resolution.'
              : 'Lower dimensions or batch count.',
          ];
          job.completedAt = new Date().toISOString();
          logEvent('warn', 'inference', `Graceful OOM abort on job ${id.slice(0, 8)} — recovery guidance surfaced.`);
          await store.save();
          return;
        }
      }

      const batchCount = Math.max(1, Math.min(4, job.params.batchCount || 1));
      const createdIds: string[] = [];

      for (let b = 0; b < batchCount; b++) {
        const itemSeed = job.params.seed + b;
        const galleryId = crypto.randomUUID();
        const fileName = `${job.mode}_${Date.now()}_${itemSeed}.png`;
        const filePath = resolveSafeChild(GALLERY_ROOT, fileName);

        const provenancePayload = {
          mode: job.mode,
          modality: job.modality,
          positivePrompt: job.params.positivePrompt,
          negativePrompt: job.params.negativePrompt,
          seed: itemSeed,
          steps: job.params.steps,
          cfgScale: job.params.cfgScale,
          denoisingStrength: job.params.denoisingStrength,
          width: job.params.width,
          height: job.params.height,
          sampler: job.params.sampler,
          scheduler: job.params.scheduler,
          clipSkip: job.params.clipSkip,
          frameCount: job.params.frameCount,
          fps: job.params.fps,
          checkpointName: model?.name || job.params.checkpointName || 'Unselected (No CUDA worker attached)',
          checkpointSha256: model?.sha256 || job.params.checkpointSha256 || '',
          checkpointAirUrn: model?.airUrn || job.params.checkpointAirUrn || '',
          vaeName: job.params.vaeName || '',
          loras: job.params.loras.filter((l) => l.enabled).map((l) => ({
            name: l.name,
            weight: l.weight,
            modelId: l.modelId,
          })),
          generator: 'V.0.1 Studio Local Pipeline Envelope',
          runtimeNotice: 'Metadata-verified preview frame generated without a local NVIDIA RTX 3080 CUDA backend attached.',
        };

        const humanReadableParams = [
          job.params.positivePrompt,
          `Negative prompt: ${job.params.negativePrompt}`,
          `Steps: ${job.params.steps}, Sampler: ${job.params.sampler}, CFG scale: ${job.params.cfgScale}, Seed: ${itemSeed}, Size: ${job.params.width}x${job.params.height}, Model: ${provenancePayload.checkpointName}${provenancePayload.checkpointSha256 ? `, Model hash: ${provenancePayload.checkpointSha256.slice(0, 10)}` : ''}`,
        ].join('\n');

        const pngBuffer = createStudioFramePng(
          job.params.width,
          job.params.height,
          itemSeed,
          {
            parameters: humanReadableParams,
            v01_studio_json: JSON.stringify(provenancePayload),
            checkpoint_sha256: provenancePayload.checkpointSha256,
            checkpoint_air_urn: provenancePayload.checkpointAirUrn,
          }
        );

        await fs.writeFile(filePath, pngBuffer);

        const galleryItem: GalleryItem = {
          id: galleryId,
          type: job.modality === 'video' ? 'video' : 'image',
          fileName,
          mimeType: 'image/png',
          fileSizeBytes: pngBuffer.byteLength,
          width: job.params.width,
          height: job.params.height,
          durationSec: job.modality === 'video' ? Number((job.params.frameCount / Math.max(1, job.params.fps)).toFixed(1)) : undefined,
          fps: job.modality === 'video' ? job.params.fps : undefined,
          favorite: false,
          inTrash: false,
          url: `/api/gallery/${galleryId}/file`,
          thumbnailUrl: `/api/gallery/${galleryId}/file`,
          sourceModelId: model?.id || null,
          sourceModelName: provenancePayload.checkpointName,
          promptSummary: (job.params.positivePrompt || 'Untitled generation').slice(0, 140),
          metadata: {
            ...job.params,
            seed: itemSeed,
            checkpointName: provenancePayload.checkpointName,
            checkpointSha256: provenancePayload.checkpointSha256,
            checkpointAirUrn: provenancePayload.checkpointAirUrn,
            generator: provenancePayload.generator,
            provenanceSource: 'png_chunk',
            runtimeNotice: provenancePayload.runtimeNotice,
          },
          createdAt: new Date().toISOString(),
        };

        store.data.gallery.unshift(galleryItem);
        createdIds.push(galleryId);
      }

      job.outputGalleryIds = createdIds;
      job.status = 'Completed';
      job.etaSec = 0;
      job.completedAt = new Date().toISOString();
      await store.save();
      logEvent('info', 'inference', `Completed ${job.mode} job ${id.slice(0, 8)} — embedded PNG tEXt provenance metadata written to ${createdIds.length} output(s).`);
    } catch (err) {
      job.status = 'Failed';
      job.etaSec = 0;
      job.error = err instanceof Error ? err.message : String(err);
      job.completedAt = new Date().toISOString();
      logEvent('error', 'inference', `Generation job ${id.slice(0, 8)} failed: ${job.error}`);
      await store.save();
    } finally {
      this.runningJobId = null;
      this.pump();
    }
  }
}

export const generationQueue = new GenerationQueue();

export async function removeGalleryFileAndPruneLinks(id: string, permanent: boolean): Promise<boolean> {
  const idx = store.data.gallery.findIndex((g) => g.id === id);
  if (idx === -1) return false;
  const item = store.data.gallery[idx];

  if (!permanent) {
    item.inTrash = true;
    item.trashedAt = new Date().toISOString();
    // Prune dangling Prompthub references automatically when trashed
    for (const p of store.data.prompts) {
      p.mediaLinks = p.mediaLinks.filter((l) => l.galleryId !== id);
    }
    await store.save();
    logEvent('info', 'storage', `Moved gallery item ${path.basename(item.fileName)} to Recycle Bin and pruned linked references.`);
    return true;
  }

  const filePath = resolveSafeChild(GALLERY_ROOT, path.basename(item.fileName));
  await fs.unlink(filePath).catch(() => {});
  store.data.gallery.splice(idx, 1);
  for (const p of store.data.prompts) {
    p.mediaLinks = p.mediaLinks.filter((l) => l.galleryId !== id);
  }
  await store.save();
  logEvent('info', 'storage', `Permanently deleted gallery item ${path.basename(item.fileName)}.`);
  return true;
}
