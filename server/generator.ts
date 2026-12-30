import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  GalleryItem,
  GenerationJob,
  GenerationParams,
} from '../src/types/studio.js';
import { GALLERY_ROOT, MODELS_ROOT, ensureStudioDirs, resolveSafeChild } from './paths.js';
import { store } from './store.js';
import { logEvent } from './logger.js';
import { createStudioFramePng } from './pngMetadata.js';
import { estimateVramCompatibility } from './vram.js';
import { cudaWorker } from './cudaWorker.js';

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
      etaSec: 0,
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
      if (this.runningJobId === id) {
        // Terminate active Python CUDA worker immediately to release VRAM
        cudaWorker.kill();
      }
      job.status = 'Cancelled';
      job.etaSec = 0;
      job.completedAt = new Date().toISOString();
      job.error = 'Aborted by user — CUDA worker stopped and VRAM released.';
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
      const vaeModel = job.params.vaeId
        ? store.data.models.find((m) => m.id === job.params.vaeId)
        : undefined;

      const batchCount = Math.max(1, Math.min(4, job.params.batchCount || 1));
      const useDryRun = Boolean(job.params.dryRunMetadataOnly);

      // Probe real local Python CUDA worker unless user explicitly requested a metadata-only dry-run
      let probe = cudaWorker.getCachedProbe();
      if (!useDryRun && probe.status !== 'ready') {
        probe = await cudaWorker.probe();
      }

      if (!useDryRun && probe.status === 'ready') {
        if (!model) {
          throw new Error('Select an installed local Checkpoint (.safetensors / .gguf) in Generate before running CUDA inference.');
        }

        const safeCkpt = resolveSafeChild(MODELS_ROOT, path.relative(MODELS_ROOT, model.localPath));
        const safeVae = vaeModel
          ? resolveSafeChild(MODELS_ROOT, path.relative(MODELS_ROOT, vaeModel.localPath))
          : undefined;

        const loraPayloads: Array<{ path: string; weight: number }> = [];
        for (const slot of job.params.loras.filter((l) => l.enabled)) {
          const lm = store.data.models.find((m) => m.id === slot.modelId);
          if (lm) {
            loraPayloads.push({
              path: resolveSafeChild(MODELS_ROOT, path.relative(MODELS_ROOT, lm.localPath)),
              weight: slot.weight,
            });
          }
        }

        let inputImagePath: string | undefined;
        if (job.mode === 'img2img' && job.params.inputMediaId) {
          const g = store.data.gallery.find((x) => x.id === job.params.inputMediaId);
          if (g) {
            inputImagePath = resolveSafeChild(GALLERY_ROOT, path.basename(g.fileName));
          }
        }

        const plannedFiles: Array<{ galleryId: string; fileName: string; filePath: string; seed: number; prov: { parameters: string; v01_studio_json: string; checkpoint_sha256: string; checkpoint_air_urn: string } }> = [];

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
            checkpointName: model.name,
            checkpointSha256: model.sha256,
            checkpointAirUrn: model.airUrn,
            vaeName: vaeModel?.name || '',
            loras: job.params.loras.filter((l) => l.enabled).map((l) => ({
              name: l.name,
              weight: l.weight,
              modelId: l.modelId,
            })),
            generator: `V.0.1 Studio CUDA Worker (${probe.gpuName || 'NVIDIA CUDA'})`,
          };

          const humanReadableParams = [
            job.params.positivePrompt,
            `Negative prompt: ${job.params.negativePrompt}`,
            `Steps: ${job.params.steps}, Sampler: ${job.params.sampler}, CFG scale: ${job.params.cfgScale}, Seed: ${itemSeed}, Size: ${job.params.width}x${job.params.height}, Model: ${model.name}, Model hash: ${model.sha256.slice(0, 10)}`,
          ].join('\n');

          plannedFiles.push({
            galleryId,
            fileName,
            filePath,
            seed: itemSeed,
            prov: {
              parameters: humanReadableParams,
              v01_studio_json: JSON.stringify(provenancePayload),
              checkpoint_sha256: model.sha256,
              checkpoint_air_urn: model.airUrn,
            },
          });
        }

        const result = await cudaWorker.runJob(
          {
            jobId: id,
            mode: job.mode,
            checkpointPath: safeCkpt,
            baseModel: model.baseModel,
            vaePath: safeVae,
            pickleAccepted: Boolean(model.pickleAccepted),
            inputImagePath,
            loras: loraPayloads,
            outputPaths: plannedFiles.map((f) => f.filePath),
            provenance: plannedFiles.map((f) => f.prov),
            params: {
              positivePrompt: job.params.positivePrompt,
              negativePrompt: job.params.negativePrompt,
              steps: job.params.steps,
              cfgScale: job.params.cfgScale,
              denoisingStrength: job.params.denoisingStrength,
              seed: job.params.seed,
              width: job.params.width,
              height: job.params.height,
              sampler: job.params.sampler,
              scheduler: job.params.scheduler,
              clipSkip: job.params.clipSkip,
              memoryStrategy: job.params.memoryStrategy,
              tiledVae: job.params.tiledVae,
            },
          },
          (prog) => {
            job.step = prog.step;
            job.totalSteps = prog.totalSteps;
            job.etaSec = prog.etaSec;
          }
        );

        if (this.cancelledIds.has(id)) {
          this.cancelledIds.delete(id);
          return;
        }

        const createdIds: string[] = [];
        for (const f of plannedFiles) {
          const st = await fs.stat(f.filePath);
          const galleryItem: GalleryItem = {
            id: f.galleryId,
            type: 'image',
            fileName: f.fileName,
            mimeType: 'image/png',
            fileSizeBytes: st.size,
            width: job.params.width,
            height: job.params.height,
            favorite: false,
            inTrash: false,
            url: `/api/gallery/${f.galleryId}/file`,
            thumbnailUrl: `/api/gallery/${f.galleryId}/file`,
            sourceModelId: model.id,
            sourceModelName: model.name,
            promptSummary: (job.params.positivePrompt || 'Untitled generation').slice(0, 140),
            metadata: {
              ...job.params,
              seed: f.seed,
              checkpointName: model.name,
              checkpointSha256: model.sha256,
              checkpointAirUrn: model.airUrn,
              generator: `V.0.1 Studio CUDA Worker (${result.gpuName})`,
              provenanceSource: 'png_chunk',
            },
            createdAt: new Date().toISOString(),
          };
          store.data.gallery.unshift(galleryItem);
          createdIds.push(f.galleryId);
        }

        job.outputGalleryIds = createdIds;
        job.step = job.totalSteps;
        job.etaSec = 0;
        job.status = 'Completed';
        job.completedAt = new Date().toISOString();
        await store.save();
        logEvent('info', 'inference', `Real CUDA generation complete in ${result.elapsedSec}s on ${result.gpuName} (${createdIds.length} image(s)).`);
        return;
      }

      // If CUDA worker is NOT ready and user did NOT opt into metadata dry-run, fail honestly!
      if (!useDryRun) {
        job.status = 'Failed';
        job.etaSec = 0;
        job.error = probe.reason || 'Local Python CUDA worker (.venv) is not set up yet.';
        job.recoveryAdvice = [
          'Windows 11: run .\\setup-cuda.ps1 in the project root once (installs CUDA PyTorch + diffusers into .venv).',
          'After setup, restart V.0.1 Studio (npm run dev) and select a downloaded .safetensors checkpoint.',
          'Or toggle "Dry-run metadata frame" inside Generate if you only want to test PNG provenance metadata without CUDA.',
        ];
        job.completedAt = new Date().toISOString();
        logEvent('warn', 'inference', `Job ${id.slice(0, 8)} stopped: ${job.error}`);
        await store.save();
        return;
      }

      // Explicit user-requested metadata dry-run frame (never silently emitted!)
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

      const createdIds: string[] = [];
      for (let s = 1; s <= job.totalSteps; s++) {
        if (this.cancelledIds.has(id)) {
          this.cancelledIds.delete(id);
          return;
        }
        await new Promise((r) => setTimeout(r, 40));
        job.step = s;
        job.etaSec = Math.max(0, Math.round(((job.totalSteps - s) * 40) / 1000));
      }

      for (let b = 0; b < batchCount; b++) {
        const itemSeed = job.params.seed + b;
        const galleryId = crypto.randomUUID();
        const fileName = `dryrun_${job.mode}_${Date.now()}_${itemSeed}.png`;
        const filePath = resolveSafeChild(GALLERY_ROOT, fileName);

        const provenancePayload = {
          mode: job.mode,
          modality: job.modality,
          positivePrompt: job.params.positivePrompt,
          negativePrompt: job.params.negativePrompt,
          seed: itemSeed,
          steps: job.params.steps,
          cfgScale: job.params.cfgScale,
          width: job.params.width,
          height: job.params.height,
          sampler: job.params.sampler,
          scheduler: job.params.scheduler,
          checkpointName: model?.name || job.params.checkpointName || 'Dry-run',
          checkpointSha256: model?.sha256 || '',
          checkpointAirUrn: model?.airUrn || '',
          generator: 'V.0.1 Studio Metadata Dry-Run',
          runtimeNotice: `Dry-run metadata test frame (est. ${vramEst.estimatedVramGb} GB VRAM).`,
        };

        const pngBuffer = createStudioFramePng(job.params.width, job.params.height, itemSeed, {
          parameters: `${job.params.positivePrompt}\nNegative prompt: ${job.params.negativePrompt}\nSteps: ${job.params.steps}, Seed: ${itemSeed}, Size: ${job.params.width}x${job.params.height}`,
          v01_studio_json: JSON.stringify(provenancePayload),
          checkpoint_sha256: provenancePayload.checkpointSha256,
          checkpoint_air_urn: provenancePayload.checkpointAirUrn,
        });

        await fs.writeFile(filePath, pngBuffer);
        store.data.gallery.unshift({
          id: galleryId,
          type: job.modality === 'video' ? 'video' : 'image',
          fileName,
          mimeType: 'image/png',
          fileSizeBytes: pngBuffer.byteLength,
          width: job.params.width,
          height: job.params.height,
          favorite: false,
          inTrash: false,
          url: `/api/gallery/${galleryId}/file`,
          thumbnailUrl: `/api/gallery/${galleryId}/file`,
          sourceModelId: model?.id || null,
          sourceModelName: provenancePayload.checkpointName,
          promptSummary: (job.params.positivePrompt || 'Metadata dry-run').slice(0, 140),
          metadata: {
            ...job.params,
            seed: itemSeed,
            provenanceSource: 'png_chunk',
            runtimeNotice: provenancePayload.runtimeNotice,
          },
          createdAt: new Date().toISOString(),
        });
        createdIds.push(galleryId);
      }

      job.outputGalleryIds = createdIds;
      job.status = 'Completed';
      job.etaSec = 0;
      job.completedAt = new Date().toISOString();
      await store.save();
    } catch (err) {
      const e = err as Error & { oom?: boolean; recoveryAdvice?: string[] };
      job.status = 'Failed';
      job.etaSec = 0;
      job.error = e.message || String(err);
      job.recoveryAdvice = e.recoveryAdvice;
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
