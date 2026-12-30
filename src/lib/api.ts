import type {
  CivitaiSearchResponse,
  DependencyAdvisory,
  DownloadItem,
  GenerationJob,
  GenerationParams,
  LocalModel,
  LogEntry,
  ModelType,
  OffloadStrategy,
  PromptCategory,
  PromptItem,
  SecretProvider,
  SecretStatus,
  StudioSettings,
  StudioSnapshot,
  VramEstimate,
  WeightFormat,
} from '../types/studio';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; requiresPickleConfirmation?: boolean };
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`) as Error & {
      status?: number;
      payload?: unknown;
    };
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export const api = {
  getSnapshot: () => request<StudioSnapshot>('/api/studio/snapshot'),
  ackWiredResource: (id: string) => request<{ ok: boolean }>(`/api/studio/wired-resources/${id}/ack`, { method: 'POST' }),

  estimateVram: (body: {
    fileSizeBytes: number;
    baseModel?: string;
    type?: ModelType;
    format?: WeightFormat;
    width?: number;
    height?: number;
    frameCount?: number;
    strategy?: OffloadStrategy;
  }) => request<VramEstimate>('/api/vram/estimate', { method: 'POST', body: JSON.stringify(body) }),

  refreshModels: () =>
    request<{ added: LocalModel[]; removedMissing: number; total: number; models: LocalModel[] }>(
      '/api/models/refresh',
      { method: 'POST' }
    ),

  importModel: (body: Record<string, unknown>) =>
    request<{ model: LocalModel; advisories: DependencyAdvisory[]; models: LocalModel[] }>(
      '/api/models/import',
      { method: 'POST', body: JSON.stringify(body) }
    ),

  getModelAdvisories: (id: string) =>
    request<{ advisories: DependencyAdvisory[]; vramEstimate: VramEstimate }>(`/api/models/${id}/advisories`),

  deleteModel: (id: string, force = false) =>
    request<{ ok: boolean; protectedShared: number; models: LocalModel[] }>(
      `/api/models/${id}${force ? '?force=true' : ''}`,
      { method: 'DELETE' }
    ),

  searchCivitai: (params: Record<string, string | number | boolean | undefined>) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') sp.set(k, String(v));
    });
    return request<CivitaiSearchResponse>(`/api/civitai/search?${sp.toString()}`);
  },

  enqueueDownload: (body: Record<string, unknown>) =>
    request<{ item: DownloadItem }>('/api/downloads', { method: 'POST', body: JSON.stringify(body) }),
  pauseDownload: (id: string) =>
    request<{ item: DownloadItem }>(`/api/downloads/${id}/pause`, { method: 'POST' }),
  resumeDownload: (id: string) =>
    request<{ item: DownloadItem }>(`/api/downloads/${id}/resume`, { method: 'POST' }),
  retryDownload: (id: string) =>
    request<{ item: DownloadItem }>(`/api/downloads/${id}/retry`, { method: 'POST' }),
  deleteDownload: (id: string) =>
    request<{ ok: boolean }>(`/api/downloads/${id}`, { method: 'DELETE' }),

  enqueueGenerate: (params: GenerationParams) =>
    request<{ job: GenerationJob }>('/api/generate', { method: 'POST', body: JSON.stringify(params) }),
  cancelJob: (id: string) =>
    request<{ job: GenerationJob }>(`/api/generate/${id}/cancel`, { method: 'POST' }),

  getGalleryMetadata: (id: string) =>
    request<{ source: string; rawChunks: Record<string, string>; parsed: Partial<GenerationParams> }>(
      `/api/gallery/${id}/metadata`
    ),
  updateGalleryItem: (id: string, body: { favorite?: boolean; inTrash?: boolean }) =>
    request<{ ok: boolean }>(`/api/gallery/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteGalleryItem: (id: string, permanent = false) =>
    request<{ ok: boolean }>(`/api/gallery/${id}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' }),

  createCategory: (body: { name: string; parentId?: string | null }) =>
    request<{ category: PromptCategory }>('/api/prompthub/categories', { method: 'POST', body: JSON.stringify(body) }),
  updateCategory: (id: string, body: Partial<PromptCategory>) =>
    request<{ category: PromptCategory }>(`/api/prompthub/categories/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteCategory: (id: string, mode: 'relocate' | 'delete_all') =>
    request<{ ok: boolean }>(`/api/prompthub/categories/${id}?mode=${mode}`, { method: 'DELETE' }),

  createPrompt: (body: Partial<PromptItem>) =>
    request<{ prompt: PromptItem }>('/api/prompthub/prompts', { method: 'POST', body: JSON.stringify(body) }),
  updatePrompt: (id: string, body: Partial<PromptItem>) =>
    request<{ prompt: PromptItem }>(`/api/prompthub/prompts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deletePrompt: (id: string) =>
    request<{ ok: boolean }>(`/api/prompthub/prompts/${id}`, { method: 'DELETE' }),

  importPrompthub: (payload: unknown) =>
    request<{ ok: boolean; addedCats: number; addedPrompts: number }>('/api/prompthub/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSettings: (body: Partial<StudioSettings>) =>
    request<{ settings: StudioSettings }>('/api/settings', { method: 'PATCH', body: JSON.stringify(body) }),
  probeCuda: () => request<{ probe: Record<string, unknown> }>('/api/cuda/probe', { method: 'POST' }),
  unloadCuda: () => request<{ ok: boolean }>('/api/cuda/unload', { method: 'POST' }),
  setSecret: (provider: SecretProvider, value: string) =>
    request<{ status: SecretStatus; secrets: SecretStatus[] }>(`/api/secrets/${provider}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),
  purgeCache: () => request<{ ok: boolean; removed: number }>('/api/cache/purge', { method: 'POST' }),
  restoreBackup: (payload: unknown) =>
    request<{ ok: boolean }>('/api/backup/restore', { method: 'POST', body: JSON.stringify(payload) }),
  getLogs: (category?: string) =>
    request<{ logs: LogEntry[] }>(`/api/logs${category && category !== 'all' ? `?category=${category}` : ''}`),
  clearLogs: () => request<{ ok: boolean }>('/api/logs', { method: 'DELETE' }),
};
