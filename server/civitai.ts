import type {
  CivitaiFile,
  CivitaiModelResult,
  CivitaiModelVersion,
  CivitaiPreviewImage,
  CivitaiSearchResponse,
  ModelType,
  RecommendedParams,
  WeightFormat,
} from '../src/types/studio.js';
import { estimateVramCompatibility } from './vram.js';
import { logEvent } from './logger.js';
import { store } from './store.js';

const ALLOWED_DOMAINS = new Set(['civitai.com', 'civitai.red']);

function mapRawType(raw: string): ModelType {
  const s = (raw || '').toLowerCase();
  if (s === 'lora') return 'LoRA';
  if (s === 'locon' || s === 'lycoris' || s === 'dora') return 'LyCORIS';
  if (s === 'vae') return 'VAE';
  if (s === 'textualinversion' || s === 'embedding') return 'Embedding';
  if (s === 'controlnet') return 'ControlNet';
  return 'Checkpoint';
}

function mapTypeToApiParam(type: string): string | null {
  switch (type) {
    case 'Checkpoint':
      return 'Checkpoint';
    case 'LoRA':
      return 'LORA';
    case 'LyCORIS':
      return 'LoCon';
    case 'VAE':
      return 'VAE';
    case 'Embedding':
      return 'TextualInversion';
    case 'ControlNet':
      return 'Controlnet';
    default:
      return null;
  }
}

function inferWeightFormat(file: { name?: string; metadata?: { format?: string; fp?: string } }): WeightFormat {
  const name = (file.name || '').toLowerCase();
  const rawFmt = (file.metadata?.format || '').toLowerCase();
  const fp = (file.metadata?.fp || '').toLowerCase();
  if (name.includes('fp8') || fp === 'fp8') return 'FP8';
  if (name.includes('nf4') || fp === 'nf4') return 'NF4';
  if (name.endsWith('.gguf') || rawFmt.includes('gguf')) return 'GGUF';
  if (name.endsWith('.safetensors') || rawFmt.includes('safetensor')) return 'SafeTensors';
  if (name.endsWith('.ckpt')) return 'CKPT';
  if (name.endsWith('.pt') || name.endsWith('.pth')) return 'PT';
  if (name.endsWith('.bin')) return 'BIN';
  return 'Other';
}

/**
 * Strips scripts, iframes, objects, styles, inline event handlers, dangerous URL schemes,
 * and remote 1x1 tracking pixels from external Civitai HTML descriptions.
 */
export function sanitizeExternalHtml(html: string | undefined | null): string {
  if (!html) return '';
  let clean = html;
  // Remove executable / embedded blocks
  clean = clean.replace(/<(script|iframe|object|embed|style|form|input|button|meta|link|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, '');
  clean = clean.replace(/<(script|iframe|object|embed|style|form|input|button|meta|link|svg|math)[^>]*\/?>/gi, '');
  // Remove HTML comments
  clean = clean.replace(/<!--[\s\S]*?-->/g, '');
  // Remove inline event handlers (onclick, onerror, onload, etc.)
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Remove javascript:, vbscript:, data: schemes in href/src
  clean = clean.replace(/(href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*'|(?:javascript|vbscript|data):[^\s>]+)/gi, '$1="#"');
  // Remove likely 1x1 tracking pixels
  clean = clean.replace(/<img[^>]*(?:width\s*=\s*["']?1["']?|height\s*=\s*["']?1["']?)[^>]*>/gi, '');
  // Ensure external links open safely in default browser
  clean = clean.replace(/<a\s+([^>]*?)>/gi, (_m, attrs: string) => {
    const safeAttrs = attrs
      .replace(/\btarget\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\brel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<a ${safeAttrs.trim()} target="_blank" rel="noopener noreferrer">`;
  });
  return clean;
}

async function fetchWithBackoff(url: string, headers: Record<string, string>, maxRetries = 3): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(timeout);

      if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : Math.pow(2, attempt) * 900 + Math.floor(Math.random() * 250);
        logEvent('warn', 'api', `Civitai returned HTTP ${res.status}. Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries}).`);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        const delayMs = Math.pow(2, attempt) * 600;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
    }
  }
  throw lastError || new Error('Network request failed.');
}

function buildAirUrn(baseModel: string, modelType: ModelType, modelId: number, versionId: number): string {
  const eco = baseModel.toLowerCase().includes('flux')
    ? 'flux1'
    : baseModel.toLowerCase().includes('sdxl') || baseModel.toLowerCase().includes('pony') || baseModel.toLowerCase().includes('illustrious')
    ? 'sdxl'
    : 'sd1';
  const kind = modelType.toLowerCase();
  return `urn:air:${eco}:${kind}:civitai:${modelId}@${versionId}`;
}

export interface SearchModelsQuery {
  domain?: string;
  query?: string;
  types?: string[];
  baseModels?: string[];
  format?: string;
  sort?: string;
  period?: string;
  tag?: string;
  username?: string;
  browsingLevel?: string;
  installedOnly?: boolean;
  cursor?: string;
  limit?: number;
}

export async function searchCivitaiModels(q: SearchModelsQuery): Promise<CivitaiSearchResponse> {
  const domain = ALLOWED_DOMAINS.has(q.domain || '') ? (q.domain as 'civitai.com' | 'civitai.red') : 'civitai.com';
  const baseUrl = `https://${domain}/api/v1/models`;
  const params = new URLSearchParams();
  const serverFiltersApplied: string[] = [];
  const clientFiltersApplied: string[] = [];

  params.set('limit', String(Math.min(Math.max(q.limit || 24, 1), 50)));
  if (q.query?.trim()) {
    params.set('query', q.query.trim());
    serverFiltersApplied.push(`query="${q.query.trim()}"`);
  }
  if (q.types && q.types.length > 0) {
    for (const t of q.types) {
      const apiType = mapTypeToApiParam(t);
      if (apiType) {
        params.append('types', apiType);
        serverFiltersApplied.push(`type=${t}`);
      }
    }
  }
  if (q.baseModels && q.baseModels.length > 0) {
    for (const bm of q.baseModels) {
      if (bm && bm !== 'All') {
        params.append('baseModels', bm);
        serverFiltersApplied.push(`baseModel=${bm}`);
      }
    }
  }
  if (q.sort) {
    params.set('sort', q.sort);
    serverFiltersApplied.push(`sort=${q.sort}`);
  }
  if (q.period) {
    params.set('period', q.period);
    serverFiltersApplied.push(`period=${q.period}`);
  }
  if (q.tag?.trim()) {
    params.set('tag', q.tag.trim());
    serverFiltersApplied.push(`tag=${q.tag.trim()}`);
  }
  if (q.username?.trim()) {
    params.set('username', q.username.trim());
    serverFiltersApplied.push(`creator=${q.username.trim()}`);
  }
  if (q.browsingLevel === 'sfw') {
    params.set('nsfw', 'false');
    serverFiltersApplied.push('nsfw=false (SFW only)');
  } else if (q.browsingLevel === 'all' || domain === 'civitai.red') {
    params.set('nsfw', 'true');
    serverFiltersApplied.push('nsfw=true (mature enabled)');
  }
  if (q.cursor) {
    params.set('cursor', q.cursor);
  }

  const token = await store.getSecretPlaintext('civitai');
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'V01-Local-Studio/0.1',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const targetUrl = `${baseUrl}?${params.toString()}`;
  logEvent('info', 'api', `Civitai search: ${domain}/api/v1/models (${serverFiltersApplied.join(', ') || 'default'}).`);
  const res = await fetchWithBackoff(targetUrl, headers);

  if (res.status === 401 || res.status === 403) {
    throw new Error(`Civitai returned HTTP ${res.status}. Add or update your personal Civitai API Bearer token in Settings.`);
  }
  if (!res.ok) {
    throw new Error(`Civitai API error: HTTP ${res.status} ${res.statusText}`);
  }

  const json = (await res.json()) as {
    items?: Array<Record<string, unknown>>;
    metadata?: { nextCursor?: string; currentPage?: number; pageSize?: number };
  };

  const localModels = store.data.models;
  const localVersionIds = new Set(localModels.map((m) => m.civitaiVersionId).filter((v): v is number => typeof v === 'number'));
  const localShaSet = new Set(localModels.map((m) => m.sha256.toUpperCase()).filter(Boolean));

  const strategy = store.data.settings.memoryProfile;

  let items: CivitaiModelResult[] = (json.items || []).map((raw) => {
    const modelId = Number(raw.id);
    const modelType = mapRawType(String(raw.type || 'Checkpoint'));
    const rawVersions = Array.isArray(raw.modelVersions) ? (raw.modelVersions as Array<Record<string, unknown>>) : [];

    const versions: CivitaiModelVersion[] = rawVersions.map((rv) => {
      const versionId = Number(rv.id);
      const baseModel = String(rv.baseModel || 'Unknown');
      const rawFiles = Array.isArray(rv.files) ? (rv.files as Array<Record<string, unknown>>) : [];
      const files: CivitaiFile[] = rawFiles.map((rf) => {
        const sizeKB = Number(rf.sizeKB || 0);
        const meta = (rf.metadata || {}) as { format?: string; fp?: string };
        const hashes = (rf.hashes || {}) as { SHA256?: string; AutoV2?: string; BLAKE3?: string };
        const fmt = inferWeightFormat({ name: String(rf.name || ''), metadata: meta });
        return {
          id: Number(rf.id),
          name: String(rf.name || 'model.safetensors'),
          type: String(rf.type || 'Model'),
          sizeKB,
          downloadUrl: String(rf.downloadUrl || `https://${domain}/api/download/models/${versionId}`),
          format: fmt,
          rawFormat: meta.format,
          precision: meta.fp,
          hashes: {
            SHA256: hashes.SHA256?.toUpperCase(),
            AutoV2: hashes.AutoV2,
            BLAKE3: hashes.BLAKE3,
          },
          primary: Boolean(rf.primary),
          vramEstimate: estimateVramCompatibility({
            fileSizeBytes: sizeKB * 1024,
            baseModel,
            type: modelType,
            format: fmt,
            strategy,
          }),
        };
      });

      const rawImages = Array.isArray(rv.images) ? (rv.images as Array<Record<string, unknown>>) : [];
      const images: CivitaiPreviewImage[] = rawImages.slice(0, 12).map((img) => {
        const metaRaw = img.meta && typeof img.meta === 'object' ? (img.meta as Record<string, unknown>) : null;
        return {
          url: String(img.url || ''),
          width: typeof img.width === 'number' ? img.width : undefined,
          height: typeof img.height === 'number' ? img.height : undefined,
          nsfwLevel: typeof img.nsfwLevel === 'number' ? img.nsfwLevel : undefined,
          type: (String(img.type || '').toLowerCase() === 'video' ? 'video' : 'image') as 'image' | 'video',
          meta: metaRaw
            ? {
                prompt: typeof metaRaw.prompt === 'string' ? metaRaw.prompt : undefined,
                negativePrompt: typeof metaRaw.negativePrompt === 'string' ? metaRaw.negativePrompt : undefined,
                steps: typeof metaRaw.steps === 'number' ? metaRaw.steps : undefined,
                cfgScale: typeof metaRaw.cfgScale === 'number' ? metaRaw.cfgScale : undefined,
                sampler: typeof metaRaw.sampler === 'string' ? metaRaw.sampler : undefined,
                seed: typeof metaRaw.seed === 'number' ? metaRaw.seed : undefined,
                Size: typeof metaRaw.Size === 'string' ? metaRaw.Size : undefined,
                clipSkip: typeof metaRaw.clipSkip === 'number' ? metaRaw.clipSkip : undefined,
              }
            : null,
        };
      }).filter((img) => /^https:\/\//i.test(img.url));

      const firstMeta = images.find((i) => i.meta)?.meta;
      const [metaW, metaH] = (firstMeta?.Size || '')
        .split('x')
        .map((n) => Number(n.trim()));
      const recommendedParams: RecommendedParams = {
        steps: firstMeta?.steps || (baseModel.includes('FLUX') ? 20 : 28),
        cfgScale: firstMeta?.cfgScale || (baseModel.includes('FLUX') ? 3.5 : 6.5),
        sampler: firstMeta?.sampler || (baseModel.includes('FLUX') ? 'Euler' : 'DPM++ 2M Karras'),
        width: metaW > 64 ? metaW : baseModel.includes('SDXL') || baseModel.includes('FLUX') || baseModel.includes('Pony') || baseModel.includes('Illustrious') ? 1024 : 512,
        height: metaH > 64 ? metaH : baseModel.includes('SDXL') || baseModel.includes('FLUX') || baseModel.includes('Pony') || baseModel.includes('Illustrious') ? 1024 : 768,
        clipSkip: firstMeta?.clipSkip || 2,
        recommendedWeight: modelType === 'LoRA' || modelType === 'LyCORIS' ? 0.8 : undefined,
      };

      return {
        id: versionId,
        modelId,
        name: String(rv.name || 'Default'),
        baseModel,
        description: sanitizeExternalHtml(String(rv.description || '')),
        trainedWords: Array.isArray(rv.trainedWords) ? rv.trainedWords.map((w) => String(w)) : [],
        airUrn: buildAirUrn(baseModel, modelType, modelId, versionId),
        publishedAt: typeof rv.publishedAt === 'string' ? rv.publishedAt : undefined,
        files,
        images,
        recommendedParams,
      };
    });

    const installedVersionIds = versions.filter((v) => localVersionIds.has(v.id)).map((v) => v.id);
    const installedSha256s = versions
      .flatMap((v) => v.files.map((f) => f.hashes.SHA256).filter((h): h is string => Boolean(h)))
      .filter((h) => localShaSet.has(h));

    const statsObj = (raw.stats || {}) as Record<string, unknown>;
    const creatorObj = (raw.creator || {}) as Record<string, unknown>;

    return {
      id: modelId,
      name: String(raw.name || 'Untitled Model'),
      descriptionHtml: sanitizeExternalHtml(String(raw.description || '')),
      type: modelType,
      rawType: String(raw.type || ''),
      nsfw: Boolean(raw.nsfw),
      creator: String(creatorObj.username || 'Unknown'),
      tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)) : [],
      stats: {
        downloadCount: Number(statsObj.downloadCount || 0),
        favoriteCount: Number(statsObj.favoriteCount || 0),
        rating: Number(statsObj.rating || 0),
        ratingCount: Number(statsObj.ratingCount || 0),
      },
      versions,
      installedVersionIds,
      installedSha256s,
      alreadyInstalled: installedVersionIds.length > 0 || installedSha256s.length > 0,
    };
  });

  // Client-side post-filtering (honestly disclosed in API response)
  if (q.format && q.format !== 'All') {
    clientFiltersApplied.push(`format=${q.format}`);
    items = items.filter((item) =>
      item.versions.some((v) =>
        v.files.some((f) => {
          if (q.format === 'SafeTensors') return f.format === 'SafeTensors' || f.format === 'FP8' || f.format === 'NF4';
          if (q.format === 'Quantized') return f.format === 'FP8' || f.format === 'NF4' || f.format === 'GGUF';
          return f.format === q.format;
        })
      )
    );
  }

  if (q.installedOnly) {
    clientFiltersApplied.push('alreadyInstalled=true');
    items = items.filter((i) => i.alreadyInstalled);
  }

  return {
    items,
    metadata: {
      nextCursor: json.metadata?.nextCursor,
      currentPage: json.metadata?.currentPage,
      pageSize: json.metadata?.pageSize,
    },
    domain,
    serverFiltersApplied,
    clientFiltersApplied,
    authenticated: Boolean(token),
  };
}
