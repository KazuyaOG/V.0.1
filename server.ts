import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import type {
  GenerationParams,
  LocalModel,
  ModelType,
  PromptCategory,
  PromptItem,
  SecretProvider,
  StudioSettings,
  WeightFormat,
} from './src/types/studio.js';
import {
  GALLERY_ROOT,
  MODELS_ROOT,
  WORKSPACE_ROOT,
  ensureStudioDirs,
  modelSubdir,
  resolveSafeChild,
  sanitizeFileName,
} from './server/paths.js';
import { inferFormatFromName, store } from './server/store.js';
import { clearLogs, getLogs, logEvent } from './server/logger.js';
import { getHardwareTelemetry } from './server/telemetry.js';
import { searchCivitaiModels } from './server/civitai.js';
import { downloadManager } from './server/downloader.js';
import { estimateVramCompatibility, runDependencyAdvisor } from './server/vram.js';
import { readPngTextChunks } from './server/pngMetadata.js';
import { generationQueue, removeGalleryFileAndPruneLinks } from './server/generator.js';
import { cudaWorker } from './server/cudaWorker.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

async function startServer() {
  await ensureStudioDirs();
  await store.init();

  const app = express();
  app.use(express.json({ limit: '30mb' }));

  // --- Studio Snapshot & Telemetry ---
  app.get('/api/studio/snapshot', async (_req, res) => {
    try {
      const telemetry = await getHardwareTelemetry();
      res.json({
        models: store.getAnnotatedModels(),
        dependencies: store.data.dependencies,
        categories: store.data.categories,
        prompts: store.data.prompts,
        gallery: store.data.gallery,
        downloads: store.data.downloads,
        jobs: store.data.jobs,
        settings: store.data.settings,
        secrets: store.getSecretStatuses(),
        telemetry,
        pendingWiredResources: store.data.pendingWiredResources,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load studio state.' });
    }
  });

  app.post('/api/studio/wired-resources/:id/ack', async (req, res) => {
    store.data.pendingWiredResources = store.data.pendingWiredResources.filter((e) => e.id !== req.params.id);
    await store.save();
    res.json({ ok: true });
  });

  app.get('/api/telemetry', async (_req, res) => {
    res.json(await getHardwareTelemetry());
  });

  app.post('/api/cuda/probe', async (_req, res) => {
    const probe = await cudaWorker.probe();
    res.json({ probe, telemetry: await getHardwareTelemetry() });
  });

  app.post('/api/cuda/unload', async (_req, res) => {
    await cudaWorker.unload();
    res.json({ ok: true, telemetry: await getHardwareTelemetry() });
  });

  // --- VRAM Estimation & Dependency Advisor ---
  app.post('/api/vram/estimate', (req, res) => {
    const body = req.body || {};
    const est = estimateVramCompatibility({
      fileSizeBytes: Number(body.fileSizeBytes) || 4 * (1024 ** 3),
      baseModel: typeof body.baseModel === 'string' ? body.baseModel : 'SDXL 1.0',
      type: body.type as ModelType,
      format: body.format as WeightFormat,
      width: Number(body.width) || undefined,
      height: Number(body.height) || undefined,
      frameCount: Number(body.frameCount) || undefined,
      strategy: body.strategy || store.data.settings.memoryProfile,
    });
    res.json(est);
  });

  app.post('/api/dependencies/advise', (req, res) => {
    const body = req.body || {};
    const advisories = runDependencyAdvisor(
      {
        name: String(body.name || 'Model'),
        type: (body.type || 'Checkpoint') as ModelType,
        baseModel: String(body.baseModel || 'SDXL 1.0'),
        format: body.format as WeightFormat,
      },
      store.data.models
    );
    res.json({ advisories });
  });

  // --- Model Library & Local Import / Scan ---
  app.get('/api/models', (_req, res) => {
    res.json({ models: store.getAnnotatedModels(), dependencies: store.data.dependencies });
  });

  app.post('/api/models/refresh', async (_req, res) => {
    try {
      const result = await store.refreshModels();
      res.json({ ...result, models: store.getAnnotatedModels() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Model scan failed.' });
    }
  });

  app.post('/api/models/import', async (req, res) => {
    try {
      const body = req.body || {};
      const rawName = String(body.fileName || '').trim();
      if (!rawName) return res.status(400).json({ error: 'fileName is required.' });

      const format = (body.format || inferFormatFromName(rawName)) as WeightFormat;
      const isLegacyPickle = format === 'CKPT' || format === 'PT' || format === 'BIN';
      if (isLegacyPickle && store.data.settings.blockLegacyPickle) {
        return res.status(403).json({
          error: 'Legacy pickle formats (.ckpt, .pt, .bin) are blocked by your Settings security policy.',
        });
      }
      if (isLegacyPickle && !body.pickleConfirmed) {
        return res.status(400).json({
          error: 'Explicit security-risk confirmation is required to import legacy pickle-based formats.',
          requiresPickleConfirmation: true,
        });
      }

      const type = (body.type || 'Checkpoint') as ModelType;
      const subdir = modelSubdir(type);
      const safeName = sanitizeFileName(rawName, 'imported_model.safetensors');
      const targetDir = resolveSafeChild(MODELS_ROOT, subdir);
      const destPath = resolveSafeChild(targetDir, safeName);

      // Write real placeholder metadata stub only if file contents were provided or zero-byte marker with real hash
      const contentBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64 : '';
      let sizeBytes = Number(body.fileSizeBytes) || 0;
      let sha256 = '';
      if (contentBase64) {
        const buf = Buffer.from(contentBase64, 'base64');
        await fs.writeFile(destPath, buf);
        sizeBytes = buf.byteLength;
        sha256 = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
      } else {
        const marker = JSON.stringify({
          localImportReference: rawName,
          registeredAt: new Date().toISOString(),
          declaredSizeBytes: sizeBytes,
        });
        await fs.writeFile(destPath, marker, 'utf-8');
        sha256 = String(body.sha256 || crypto.createHash('sha256').update(marker).digest('hex')).toUpperCase();
        if (sizeBytes <= 0) sizeBytes = Buffer.byteLength(marker);
      }

      const baseModel = String(body.baseModel || 'SDXL 1.0');
      const newModel: LocalModel = {
        id: crypto.randomUUID(),
        name: String(body.name || path.basename(rawName, path.extname(rawName))),
        type,
        baseModel,
        format,
        localPath: destPath,
        fileName: safeName,
        fileSizeBytes: sizeBytes,
        sha256,
        airUrn: String(
          body.airUrn ||
            `urn:air:${baseModel.toLowerCase().replace(/[^a-z0-9]/g, '')}:${type.toLowerCase()}:local:${crypto.randomUUID().slice(0, 8)}`
        ),
        triggerWords: Array.isArray(body.triggerWords)
          ? body.triggerWords.map((w: unknown) => String(w).trim()).filter(Boolean)
          : [],
        recommendedParams: body.recommendedParams || {
          steps: baseModel.includes('FLUX') ? 20 : 28,
          cfgScale: baseModel.includes('FLUX') ? 3.5 : 6.5,
          sampler: baseModel.includes('FLUX') ? 'Euler' : 'DPM++ 2M Karras',
          width: baseModel.includes('SD 1.5') ? 512 : 1024,
          height: baseModel.includes('SD 1.5') ? 768 : 1024,
          recommendedWeight: type === 'LoRA' || type === 'LyCORIS' ? 0.8 : undefined,
        },
        sidecarFiles: [],
        source: 'local_import',
        pickleAccepted: true,
        installedAt: new Date().toISOString(),
        notes: typeof body.notes === 'string' ? body.notes : undefined,
      };

      store.data.models.unshift(newModel);
      if (Array.isArray(body.dependencyIds)) {
        for (const depId of body.dependencyIds) {
          if (typeof depId === 'string' && store.data.models.some((m) => m.id === depId)) {
            store.data.dependencies.push({
              parentModelId: newModel.id,
              dependencyModelId: depId,
              role: 'companion',
            });
          }
        }
      }
      await store.save();

      const advisories = runDependencyAdvisor(newModel, store.data.models);
      logEvent('info', 'storage', `Locally imported ${newModel.name} (${newModel.format}, ${newModel.baseModel}).`);
      res.json({ model: newModel, advisories, models: store.getAnnotatedModels() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Local import failed.' });
    }
  });

  app.get('/api/models/:id/advisories', (req, res) => {
    const model = store.data.models.find((m) => m.id === req.params.id);
    if (!model) return res.status(404).json({ error: 'Model not found.' });
    res.json({
      advisories: runDependencyAdvisor(model, store.data.models),
      vramEstimate: estimateVramCompatibility({
        fileSizeBytes: model.fileSizeBytes,
        baseModel: model.baseModel,
        type: model.type,
        format: model.format,
        strategy: store.data.settings.memoryProfile,
      }),
    });
  });

  app.delete('/api/models/:id', async (req, res) => {
    try {
      const id = req.params.id;
      const force = req.query.force === 'true';
      const idx = store.data.models.findIndex((m) => m.id === id);
      if (idx === -1) return res.status(404).json({ error: 'Model not found.' });
      const target = store.data.models[idx];

      // Reference-count guard: protect shared companion dependencies
      const dependents = store.data.dependencies.filter((d) => d.dependencyModelId === id);
      if (dependents.length > 0 && !force) {
        return res.status(409).json({
          error: `Cannot delete "${target.name}" — it is referenced as a shared dependency by ${dependents.length} other installed model(s).`,
          dependentCount: dependents.length,
        });
      }

      // Active queue guard
      const inQueue = store.data.jobs.some(
        (j) =>
          (j.status === 'Queued' || j.status === 'Running') &&
          (j.params.checkpointId === id ||
            j.params.vaeId === id ||
            j.params.loras.some((l) => l.modelId === id) ||
            j.params.controlNets.some((c) => c.modelId === id))
      );
      if (inQueue && !force) {
        return res.status(409).json({
          error: `"${target.name}" is currently referenced by an active Generate queue job. Cancel the job or confirm forced removal.`,
          activeInQueue: true,
        });
      }

      // Delete weight file + exclusive sidecar files safely within MODELS_ROOT
      const safeLocal = resolveSafeChild(MODELS_ROOT, path.relative(MODELS_ROOT, target.localPath));
      await fs.unlink(safeLocal).catch(() => {});
      for (const sidecar of target.sidecarFiles || []) {
        const safeSidecar = resolveSafeChild(MODELS_ROOT, path.relative(MODELS_ROOT, sidecar));
        await fs.unlink(safeSidecar).catch(() => {});
      }

      // Clean up exclusive dependency edges where this model was parent
      const outgoingDeps = store.data.dependencies.filter((d) => d.parentModelId === id);
      store.data.dependencies = store.data.dependencies.filter((d) => d.parentModelId !== id && d.dependencyModelId !== id);
      store.data.models.splice(idx, 1);

      const protectedShared = outgoingDeps.filter((edge) =>
        store.data.dependencies.some((other) => other.dependencyModelId === edge.dependencyModelId)
      ).length;

      await store.save();
      logEvent('info', 'storage', `Deleted model "${target.name}" and exclusive sidecars (${protectedShared} shared dependency preserved).`);
      res.json({ ok: true, protectedShared, models: store.getAnnotatedModels() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Model deletion failed.' });
    }
  });

  // --- Official Civitai API Proxy (Modelhub) ---
  app.get('/api/civitai/search', async (req, res) => {
    try {
      const types = typeof req.query.types === 'string' && req.query.types ? req.query.types.split(',') : undefined;
      const baseModels = typeof req.query.baseModels === 'string' && req.query.baseModels ? req.query.baseModels.split(',') : undefined;

      const results = await searchCivitaiModels({
        domain: typeof req.query.domain === 'string' ? req.query.domain : 'civitai.com',
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        types,
        baseModels,
        format: typeof req.query.format === 'string' ? req.query.format : undefined,
        sort: typeof req.query.sort === 'string' ? req.query.sort : 'Highest Rated',
        period: typeof req.query.period === 'string' ? req.query.period : 'AllTime',
        tag: typeof req.query.tag === 'string' ? req.query.tag : undefined,
        username: typeof req.query.username === 'string' ? req.query.username : undefined,
        browsingLevel: typeof req.query.browsingLevel === 'string' ? req.query.browsingLevel : 'sfw',
        installedOnly: req.query.installedOnly === 'true',
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
        limit: Number(req.query.limit) || 24,
      });
      res.json(results);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Civitai API request failed.';
      logEvent('error', 'api', message);
      res.status(502).json({ error: message });
    }
  });

  // --- Download Manager Engine ---
  app.get('/api/downloads', (_req, res) => {
    res.json({ downloads: store.data.downloads });
  });

  app.post('/api/downloads', async (req, res) => {
    try {
      const body = req.body || {};
      const result = await downloadManager.enqueue({
        url: String(body.url || ''),
        modelName: String(body.modelName || 'Model Asset'),
        type: (body.type || 'Checkpoint') as ModelType,
        baseModel: String(body.baseModel || 'SDXL 1.0'),
        format: (body.format || 'SafeTensors') as WeightFormat,
        fileName: String(body.fileName || 'model.safetensors'),
        expectedSize: Number(body.expectedSize) || 0,
        sha256Expected: typeof body.sha256Expected === 'string' ? body.sha256Expected : undefined,
        actionMode: body.actionMode === 'use' ? 'use' : 'prepare',
        civitaiModelId: typeof body.civitaiModelId === 'number' ? body.civitaiModelId : undefined,
        civitaiVersionId: typeof body.civitaiVersionId === 'number' ? body.civitaiVersionId : undefined,
        civitaiFileId: typeof body.civitaiFileId === 'number' ? body.civitaiFileId : undefined,
        airUrn: typeof body.airUrn === 'string' ? body.airUrn : undefined,
        triggerWords: Array.isArray(body.triggerWords) ? body.triggerWords : [],
        recommendedParams: body.recommendedParams || {},
        previewUrl: typeof body.previewUrl === 'string' ? body.previewUrl : undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to queue download.' });
    }
  });

  app.post('/api/downloads/:id/pause', async (req, res) => {
    try {
      res.json({ item: await downloadManager.pause(req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Pause failed.' });
    }
  });

  app.post('/api/downloads/:id/resume', async (req, res) => {
    try {
      res.json({ item: await downloadManager.resume(req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Resume failed.' });
    }
  });

  app.post('/api/downloads/:id/retry', async (req, res) => {
    try {
      res.json({ item: await downloadManager.retry(req.params.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Retry failed.' });
    }
  });

  app.delete('/api/downloads/:id', async (req, res) => {
    await downloadManager.cancelAndRemove(req.params.id);
    res.json({ ok: true });
  });

  // --- Generation Queue ---
  app.post('/api/generate', async (req, res) => {
    try {
      const params = req.body as GenerationParams;
      if (!params || !params.mode) {
        return res.status(400).json({ error: 'Invalid generation parameters.' });
      }
      const job = await generationQueue.enqueue(params);
      res.status(201).json({ job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to queue job.' });
    }
  });

  app.post('/api/generate/:id/cancel', async (req, res) => {
    const job = await generationQueue.cancel(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    res.json({ job });
  });

  // --- Gallery ---
  app.get('/api/gallery', (_req, res) => {
    res.json({ gallery: store.data.gallery });
  });

  app.get('/api/gallery/:id/file', async (req, res) => {
    const item = store.data.gallery.find((g) => g.id === req.params.id);
    if (!item) return res.status(404).end();
    try {
      const filePath = resolveSafeChild(GALLERY_ROOT, path.basename(item.fileName));
      const buf = await fs.readFile(filePath);
      res.setHeader('Content-Type', item.mimeType || 'image/png');
      res.send(buf);
    } catch {
      res.status(404).end();
    }
  });

  app.get('/api/gallery/:id/metadata', async (req, res) => {
    const item = store.data.gallery.find((g) => g.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Gallery item not found.' });
    try {
      const filePath = resolveSafeChild(GALLERY_ROOT, path.basename(item.fileName));
      const buf = await fs.readFile(filePath);
      const chunks = readPngTextChunks(buf);
      let parsedJson: Record<string, unknown> | null = null;
      if (chunks.v01_studio_json) {
        parsedJson = JSON.parse(chunks.v01_studio_json) as Record<string, unknown>;
      }
      res.json({
        source: parsedJson ? 'png_chunk' : 'studio_db',
        rawChunks: chunks,
        parsed: parsedJson || item.metadata,
      });
    } catch {
      res.json({ source: 'studio_db', rawChunks: {}, parsed: item.metadata });
    }
  });

  app.patch('/api/gallery/:id', async (req, res) => {
    const item = store.data.gallery.find((g) => g.id === req.params.id);
    if (!item) return res.status(404).json({ error: 'Gallery item not found.' });
    if (typeof req.body?.favorite === 'boolean') item.favorite = req.body.favorite;
    if (typeof req.body?.inTrash === 'boolean') item.inTrash = req.body.inTrash;
    await store.save();
    res.json({ item });
  });

  app.delete('/api/gallery/:id', async (req, res) => {
    const permanent = req.query.permanent === 'true';
    const ok = await removeGalleryFileAndPruneLinks(req.params.id, permanent);
    if (!ok) return res.status(404).json({ error: 'Gallery item not found.' });
    res.json({ ok: true, permanent });
  });

  // --- Prompthub Categories & Prompts ---
  app.post('/api/prompthub/categories', async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Category name is required.' });
    const category: PromptCategory = {
      id: crypto.randomUUID(),
      parentId: typeof req.body?.parentId === 'string' ? req.body.parentId : null,
      name,
      isExpanded: true,
      order: store.data.categories.length,
      createdAt: new Date().toISOString(),
    };
    store.data.categories.push(category);
    await store.save();
    res.status(201).json({ category });
  });

  app.patch('/api/prompthub/categories/:id', async (req, res) => {
    const cat = store.data.categories.find((c) => c.id === req.params.id);
    if (!cat) return res.status(404).json({ error: 'Category not found.' });
    if (typeof req.body?.name === 'string' && req.body.name.trim()) cat.name = req.body.name.trim();
    if (typeof req.body?.isExpanded === 'boolean') cat.isExpanded = req.body.isExpanded;
    if (req.body?.parentId === null || typeof req.body?.parentId === 'string') {
      if (req.body.parentId !== cat.id) cat.parentId = req.body.parentId;
    }
    await store.save();
    res.json({ category: cat });
  });

  app.delete('/api/prompthub/categories/:id', async (req, res) => {
    const id = req.params.id;
    const mode = req.query.mode === 'delete_all' ? 'delete_all' : 'relocate';
    const target = store.data.categories.find((c) => c.id === id);
    if (!target) return res.status(404).json({ error: 'Category not found.' });
    if (id === 'cat-uncategorized') {
      return res.status(400).json({ error: 'The default Uncategorized folder cannot be deleted.' });
    }

    // Gather target + all nested descendants
    const idsToRemove = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const c of store.data.categories) {
        if (c.parentId && idsToRemove.has(c.parentId) && !idsToRemove.has(c.id)) {
          idsToRemove.add(c.id);
          changed = true;
        }
      }
    }

    const fallbackParent = target.parentId || 'cat-uncategorized';
    if (mode === 'relocate') {
      for (const p of store.data.prompts) {
        if (p.categoryId && idsToRemove.has(p.categoryId)) {
          p.categoryId = fallbackParent;
        }
      }
    } else {
      store.data.prompts = store.data.prompts.filter((p) => !p.categoryId || !idsToRemove.has(p.categoryId));
    }

    store.data.categories = store.data.categories.filter((c) => !idsToRemove.has(c.id));
    await store.save();
    res.json({ ok: true, mode, removedCategories: idsToRemove.size });
  });

  app.post('/api/prompthub/prompts', async (req, res) => {
    const body = req.body || {};
    const now = new Date().toISOString();
    const prompt: PromptItem = {
      id: crypto.randomUUID(),
      categoryId: typeof body.categoryId === 'string' ? body.categoryId : 'cat-uncategorized',
      title: String(body.title || 'Untitled Prompt').trim(),
      positivePrompt: String(body.positivePrompt || ''),
      negativePrompt: String(body.negativePrompt || ''),
      notes: String(body.notes || ''),
      tags: Array.isArray(body.tags)
        ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : [],
      mediaLinks: Array.isArray(body.mediaLinks) ? body.mediaLinks : [],
      createdAt: now,
      updatedAt: now,
    };
    store.data.prompts.unshift(prompt);
    await store.save();
    res.status(201).json({ prompt });
  });

  app.patch('/api/prompthub/prompts/:id', async (req, res) => {
    const prompt = store.data.prompts.find((p) => p.id === req.params.id);
    if (!prompt) return res.status(404).json({ error: 'Prompt not found.' });
    const body = req.body || {};
    if (typeof body.title === 'string') prompt.title = body.title.trim() || prompt.title;
    if (typeof body.positivePrompt === 'string') prompt.positivePrompt = body.positivePrompt;
    if (typeof body.negativePrompt === 'string') prompt.negativePrompt = body.negativePrompt;
    if (typeof body.notes === 'string') prompt.notes = body.notes;
    if (Array.isArray(body.tags)) prompt.tags = body.tags.map((t: unknown) => String(t).trim()).filter(Boolean);
    if (body.categoryId === null || typeof body.categoryId === 'string') prompt.categoryId = body.categoryId;
    if (Array.isArray(body.mediaLinks)) prompt.mediaLinks = body.mediaLinks;
    prompt.updatedAt = new Date().toISOString();
    await store.save();
    res.json({ prompt });
  });

  app.delete('/api/prompthub/prompts/:id', async (req, res) => {
    store.data.prompts = store.data.prompts.filter((p) => p.id !== req.params.id);
    await store.save();
    res.json({ ok: true });
  });

  app.get('/api/prompthub/export', (_req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="prompthub-backup.json"');
    res.json({
      exportedAt: new Date().toISOString(),
      format: 'v01-prompthub-v1',
      categories: store.data.categories,
      prompts: store.data.prompts,
    });
  });

  app.post('/api/prompthub/import', async (req, res) => {
    const body = req.body || {};
    const cats = Array.isArray(body.categories) ? (body.categories as PromptCategory[]) : [];
    const prompts = Array.isArray(body.prompts) ? (body.prompts as PromptItem[]) : [];
    const existingCatIds = new Set(store.data.categories.map((c) => c.id));
    const existingPromptIds = new Set(store.data.prompts.map((p) => p.id));

    let addedCats = 0;
    let addedPrompts = 0;
    for (const c of cats) {
      if (c && typeof c.id === 'string' && typeof c.name === 'string' && !existingCatIds.has(c.id)) {
        store.data.categories.push(c);
        existingCatIds.add(c.id);
        addedCats++;
      }
    }
    for (const p of prompts) {
      if (p && typeof p.id === 'string' && !existingPromptIds.has(p.id)) {
        store.data.prompts.unshift(p);
        existingPromptIds.add(p.id);
        addedPrompts++;
      }
    }
    await store.save();
    logEvent('info', 'storage', `Imported Prompthub backup: +${addedCats} categories, +${addedPrompts} prompts.`);
    res.json({ ok: true, addedCats, addedPrompts });
  });

  // --- Settings, Encrypted Secrets, Backups & Diagnostics ---
  app.patch('/api/settings', async (req, res) => {
    const allowed = req.body as Partial<StudioSettings>;
    store.data.settings = {
      ...store.data.settings,
      ...allowed,
      theme: 'dark',
    };
    await store.save();
    downloadManager.pumpQueue();
    logEvent('info', 'storage', 'Updated studio settings.');
    res.json({ settings: store.data.settings });
  });

  app.put('/api/secrets/:provider', async (req, res) => {
    const provider = req.params.provider as SecretProvider;
    if (!['civitai', 'google', 'openrouter', 'huggingface'].includes(provider)) {
      return res.status(400).json({ error: 'Unknown secret provider.' });
    }
    const status = await store.setSecret(provider, String(req.body?.value || ''));
    res.json({ status, secrets: store.getSecretStatuses() });
  });

  app.post('/api/cache/purge', async (_req, res) => {
    const removed = await store.purgeThumbnailCache();
    res.json({ ok: true, removed });
  });

  app.get('/api/backup/export', (_req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="v01-studio-backup.json"');
    res.json(store.exportBackup());
  });

  app.post('/api/backup/restore', async (req, res) => {
    const body = req.body || {};
    if (Array.isArray(body.categories)) store.data.categories = body.categories;
    if (Array.isArray(body.prompts)) store.data.prompts = body.prompts;
    if (Array.isArray(body.dependencies)) store.data.dependencies = body.dependencies;
    if (body.settings && typeof body.settings === 'object') {
      store.data.settings = { ...store.data.settings, ...body.settings, theme: 'dark' };
    }
    await store.save();
    logEvent('info', 'storage', 'Restored studio backup (secrets preserved and never overwritten by portable backups).');
    res.json({ ok: true });
  });

  app.get('/api/logs', (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    res.json({
      logs: getLogs(200, category as 'inference' | 'download' | 'api' | 'storage' | 'security' | undefined),
    });
  });

  app.delete('/api/logs', async (_req, res) => {
    await clearLogs();
    res.json({ ok: true });
  });

  // --- Mount Vite Dev Server or Production Static Dist ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(WORKSPACE_ROOT, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`V.0.1 Studio ready at http://localhost:${PORT} (listening on ${HOST}:${PORT})`);
  });
}

void startServer();
