import React, { useEffect, useState } from 'react';
import {
  Search,
  Download,
  Zap,
  ExternalLink,
  X,
  CheckCircle2,
  Copy,
  AlertTriangle,
  WifiOff,
} from 'lucide-react';
import type {
  CivitaiFile,
  CivitaiModelResult,
  CivitaiPreviewImage,
  CivitaiSearchResponse,
  ModelType,
} from '../types/studio';
import { api } from '../lib/api';
import { formatBytes, formatCompactNumber } from '../lib/format';
import { VramBadge } from '../components/VramBadge';

const TYPES: Array<'All' | ModelType> = ['All', 'Checkpoint', 'LoRA', 'LyCORIS', 'VAE', 'Embedding', 'ControlNet'];
const BASE_MODELS = ['All', 'SD 1.5', 'SDXL 1.0', 'Pony', 'Illustrious', 'FLUX.1 D', 'FLUX.1 S'];
const SORTS = ['Highest Rated', 'Most Downloaded', 'Newest'];
const PERIODS = ['AllTime', 'Year', 'Month', 'Week', 'Day'];

export function ModelhubView({
  onQueueDownload,
  onCopyPreviewParams,
  onNotify,
  onOpenSettings,
}: {
  onQueueDownload: (payload: Record<string, unknown>) => Promise<void>;
  onCopyPreviewParams: (meta: NonNullable<CivitaiPreviewImage['meta']>, model: CivitaiModelResult, versionBase: string) => void;
  onNotify: (kind: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void;
  onOpenSettings: () => void;
}) {
  const [domain, setDomain] = useState<'civitai.com' | 'civitai.red'>('civitai.com');
  const [browsingLevel, setBrowsingLevel] = useState<'sfw' | 'all'>('sfw');
  const [query, setQuery] = useState('');
  const [type, setType] = useState<'All' | ModelType>('All');
  const [baseModel, setBaseModel] = useState('All');
  const [format, setFormat] = useState<'All' | 'SafeTensors' | 'Quantized'>('All');
  const [sort, setSort] = useState('Highest Rated');
  const [period, setPeriod] = useState('AllTime');
  const [tag, setTag] = useState('');
  const [creator, setCreator] = useState('');
  const [installedOnly, setInstalledOnly] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<CivitaiSearchResponse | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const [selected, setSelected] = useState<CivitaiModelResult | null>(null);
  const [selectedVersionIdx, setSelectedVersionIdx] = useState(0);
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);

  const runSearch = async (cursor?: string) => {
    setLoading(true);
    setError(null);
    setHasSearched(true);
    try {
      const res = await api.searchCivitai({
        domain,
        browsingLevel,
        query: query.trim() || undefined,
        types: type === 'All' ? undefined : type,
        baseModels: baseModel === 'All' ? undefined : baseModel,
        format: format === 'All' ? undefined : format,
        sort,
        period,
        tag: tag.trim() || undefined,
        username: creator.trim() || undefined,
        installedOnly: installedOnly || undefined,
        cursor,
      });
      setResponse((prev) =>
        cursor && prev ? { ...res, items: [...prev.items, ...res.items] } : res
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      onNotify('error', 'Modelhub request failed', msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selected) setSelected(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [selected]);

  const activeVersion = selected?.versions[selectedVersionIdx] || selected?.versions[0] || null;
  const activeFile: CivitaiFile | null =
    activeVersion?.files.find((f) => f.id === selectedFileId) ||
    activeVersion?.files.find((f) => f.primary) ||
    activeVersion?.files[0] ||
    null;

  const triggerDownload = async (actionMode: 'prepare' | 'use') => {
    if (!selected || !activeVersion || !activeFile) return;
    await onQueueDownload({
      url: activeFile.downloadUrl,
      modelName: `${selected.name} — ${activeVersion.name}`,
      type: selected.type,
      baseModel: activeVersion.baseModel,
      format: activeFile.format,
      fileName: activeFile.name,
      expectedSize: Math.round(activeFile.sizeKB * 1024),
      sha256Expected: activeFile.hashes.SHA256,
      actionMode,
      civitaiModelId: selected.id,
      civitaiVersionId: activeVersion.id,
      civitaiFileId: activeFile.id,
      airUrn: activeVersion.airUrn,
      triggerWords: activeVersion.trainedWords,
      recommendedParams: activeVersion.recommendedParams,
      previewUrl: activeVersion.images[0]?.url,
    });
  };

  return (
    <div className="h-full flex overflow-hidden">
      {/* Main search & results pane */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Filter bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
          className="px-5 py-4 border-b border-[#232C3A] bg-[#131922] space-y-3 shrink-0"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-[#8B99AB] absolute left-3 top-2.5" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search official Civitai models, versions, or architectures…"
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5] focus:border-[#E5A93B]"
              />
            </div>

            <select
              value={domain}
              onChange={(e) => setDomain(e.target.value as 'civitai.com' | 'civitai.red')}
              aria-label="Civitai API domain"
              className="h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs font-mono text-[#E6EDF5]"
            >
              <option value="civitai.com">civitai.com/api/v1</option>
              <option value="civitai.red">civitai.red/api/v1</option>
            </select>

            <select
              value={browsingLevel}
              onChange={(e) => setBrowsingLevel(e.target.value as 'sfw' | 'all')}
              aria-label="Browsing level"
              className="h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs text-[#E6EDF5]"
            >
              <option value="sfw">SFW Only</option>
              <option value="all">Include Mature</option>
            </select>

            <button
              type="submit"
              disabled={loading}
              className="h-9 px-4 rounded-lg bg-[#E5A93B] text-[#0D1117] text-xs font-semibold hover:bg-[#F0BA52] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {loading ? 'Searching…' : 'Search API'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select value={type} onChange={(e) => setType(e.target.value as 'All' | ModelType)} className="h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]">
              {TYPES.map((t) => <option key={t} value={t}>Type: {t}</option>)}
            </select>
            <select value={baseModel} onChange={(e) => setBaseModel(e.target.value)} className="h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]">
              {BASE_MODELS.map((b) => <option key={b} value={b}>Base: {b}</option>)}
            </select>
            <select value={format} onChange={(e) => setFormat(e.target.value as 'All' | 'SafeTensors' | 'Quantized')} className="h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]">
              <option value="All">Format: All</option>
              <option value="SafeTensors">Format: SafeTensors (client filter)</option>
              <option value="Quantized">Format: Quantized FP8/NF4/GGUF (client filter)</option>
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]">
              {SORTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select value={period} onChange={(e) => setPeriod(e.target.value)} className="h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]">
              {PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="Tag"
              className="w-28 h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]"
            />
            <input
              value={creator}
              onChange={(e) => setCreator(e.target.value)}
              placeholder="Creator"
              className="w-28 h-8 px-2 rounded bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]"
            />
            <label className="inline-flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer px-1">
              <input
                type="checkbox"
                checked={installedOnly}
                onChange={(e) => setInstalledOnly(e.target.checked)}
              />
              Already Installed (client)
            </label>
          </div>

          {response && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#8B99AB]">
              <span>
                Server API filters: <span className="font-mono text-[#CBD5E1]">{response.serverFiltersApplied.join(', ') || 'none'}</span>
              </span>
              {response.clientFiltersApplied.length > 0 && (
                <span>
                  Client post-filters: <span className="font-mono text-amber-300">{response.clientFiltersApplied.join(', ')}</span>
                </span>
              )}
              <span>
                Auth: <span className="text-[#CBD5E1]">{response.authenticated ? 'Personal Bearer token attached' : 'Anonymous'}</span>
              </span>
            </div>
          )}
        </form>

        {/* Results body */}
        <div className="flex-1 overflow-y-auto p-5">
          {!hasSearched ? (
            <div className="max-w-lg mx-auto py-20 text-center space-y-3">
              <h2 className="text-lg font-semibold text-[#E6EDF5]">Explicit user-initiated model discovery</h2>
              <p className="text-sm text-[#8B99AB] leading-relaxed">
                V.0.1 Studio makes zero startup network calls. Click <strong className="text-[#E6EDF5]">Search API</strong> to browse official <code className="font-mono text-[#CBD5E1]">civitai.com/api/v1</code> or <code className="font-mono text-[#CBD5E1]">civitai.red/api/v1</code> model catalogs.
              </p>
              <button
                type="button"
                onClick={() => void runSearch()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#E5A93B] text-[#0D1117] text-sm font-semibold hover:bg-[#F0BA52] cursor-pointer"
              >
                <Search className="w-4 h-4" /> Browse Official Catalog
              </button>
            </div>
          ) : error ? (
            <div className="max-w-lg mx-auto py-16 text-center space-y-3">
              <WifiOff className="w-8 h-8 text-rose-400 mx-auto" />
              <div className="text-sm font-semibold text-[#E6EDF5]">Unable to reach Civitai API</div>
              <p className="text-xs text-[#8B99AB] leading-relaxed">{error}</p>
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => void runSearch()}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-[#181F2A] border border-[#2A3444] text-[#E6EDF5] cursor-pointer"
                >
                  Manage API Token in Settings
                </button>
              </div>
            </div>
          ) : response && response.items.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#8B99AB]">
              No models matched your current server and client filters.
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {(response?.items || []).map((item) => {
                  const v0 = item.versions[0];
                  const thumb = v0?.images.find((img) => img.type !== 'video')?.url;
                  const f0 = v0?.files.find((f) => f.primary) || v0?.files[0];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelected(item);
                        setSelectedVersionIdx(0);
                        setSelectedFileId(item.versions[0]?.files[0]?.id ?? null);
                      }}
                      className="text-left rounded-xl border border-[#232C3A] bg-[#131922] hover:border-[#E5A93B]/60 overflow-hidden transition-colors cursor-pointer flex flex-col"
                    >
                      <div className="aspect-[4/3] bg-[#0D1117] overflow-hidden relative">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={item.name}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-[#64748B]">
                            No preview image
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 px-3 py-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between text-[11px] text-[#E6EDF5]">
                          <span>{item.type}</span>
                          <span className="font-mono">{v0?.baseModel || 'Unknown'}</span>
                        </div>
                      </div>
                      <div className="p-3.5 space-y-1.5 flex-1 flex flex-col">
                        <div className="text-sm font-semibold text-[#E6EDF5] line-clamp-1">{item.name}</div>
                        <div className="text-xs text-[#8B99AB] truncate">
                          by {item.creator} · {formatCompactNumber(item.stats.downloadCount)} dl
                        </div>
                        {f0 && (
                          <div className="pt-1 mt-auto">
                            <VramBadge estimate={f0.vramEstimate} compact />
                          </div>
                        )}
                        {item.alreadyInstalled && (
                          <div className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3 h-3" /> Installed locally
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {response?.metadata.nextCursor && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void runSearch(response.metadata.nextCursor)}
                    className="px-5 py-2.5 rounded-lg border border-[#2A3444] bg-[#131922] text-xs font-medium text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer disabled:opacity-50"
                  >
                    {loading ? 'Loading more…' : 'Load More Results'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Model Detail Drawer (non-overlapping reflow) */}
      {selected && activeVersion && (
        <aside className="w-[400px] xl:w-[440px] shrink-0 h-full bg-[#131922] border-l border-[#232C3A] flex flex-col overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[#232C3A] flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#E6EDF5] truncate">{selected.name}</h2>
              <div className="text-xs text-[#8B99AB]">
                {selected.type} · by {selected.creator}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <a
                href={`https://${domain}/models/${selected.id}`}
                target="_blank"
                rel="noopener noreferrer"
                title="Open in default browser"
                className="p-1.5 rounded text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633]"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close detail drawer"
                className="p-1.5 rounded text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Version & File selectors */}
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-xs text-[#8B99AB]">Version</span>
                <select
                  value={selectedVersionIdx}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setSelectedVersionIdx(idx);
                    setSelectedFileId(selected.versions[idx]?.files[0]?.id ?? null);
                  }}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs text-[#E6EDF5]"
                >
                  {selected.versions.map((v, idx) => (
                    <option key={v.id} value={idx}>
                      {v.name} ({v.baseModel})
                    </option>
                  ))}
                </select>
              </label>

              {activeVersion.files.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-xs text-[#8B99AB]">File Variant</span>
                  <select
                    value={activeFile?.id ?? ''}
                    onChange={(e) => setSelectedFileId(Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs font-mono text-[#E6EDF5]"
                  >
                    {activeVersion.files.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} · {f.format} · {formatBytes(f.sizeKB * 1024)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {activeFile && <VramBadge estimate={activeFile.vramEstimate} />}

            {/* Signature Automation Actions */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!activeFile}
                onClick={() => void triggerDownload('prepare')}
                className="inline-flex items-center justify-center gap-1.5 h-10 rounded-lg border border-[#2A3444] bg-[#181F2A] text-xs font-medium text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer disabled:opacity-45"
              >
                <Download className="w-4 h-4 text-[#E5A93B]" />
                Download & Prepare
              </button>
              <button
                type="button"
                disabled={!activeFile}
                onClick={() => void triggerDownload('use')}
                className="inline-flex items-center justify-center gap-1.5 h-10 rounded-lg bg-[#E5A93B] text-[#0D1117] text-xs font-semibold hover:bg-[#F0BA52] cursor-pointer disabled:opacity-45"
              >
                <Zap className="w-4 h-4" />
                Download & Use
              </button>
            </div>
            <p className="text-[11px] text-[#8B99AB]">
              Download & Use installs, verifies SHA-256, and wires the resource into Generate without auto-starting generation.
            </p>

            {/* Identifiers */}
            <div className="space-y-1.5 text-[11px] border-t border-[#232C3A] pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8B99AB]">AIR URN</span>
                <span className="font-mono text-[#CBD5E1] truncate max-w-[260px]">{activeVersion.airUrn}</span>
              </div>
              {activeFile?.hashes.SHA256 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8B99AB]">SHA-256</span>
                  <span className="font-mono text-[#CBD5E1] truncate max-w-[260px]">{activeFile.hashes.SHA256}</span>
                </div>
              )}
              {activeFile && (activeFile.format === 'CKPT' || activeFile.format === 'PT' || activeFile.format === 'BIN') && (
                <div className="flex items-start gap-1.5 text-amber-300 pt-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>Legacy pickle weight format. SafeTensors is strongly preferred.</span>
                </div>
              )}
            </div>

            {/* Trigger words */}
            {activeVersion.trainedWords.length > 0 && (
              <div className="space-y-1.5 border-t border-[#232C3A] pt-3">
                <div className="text-xs font-medium text-[#CBD5E1]">Trigger Words</div>
                <div className="flex flex-wrap gap-2 text-xs">
                  {activeVersion.trainedWords.map((tw) => (
                    <button
                      key={tw}
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(tw);
                        onNotify('info', `Copied trigger word: ${tw}`);
                      }}
                      className="text-[#E5A93B] hover:underline font-mono cursor-pointer"
                    >
                      {tw}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Preview gallery with one-click Copy Prompt & Params to Generate */}
            {activeVersion.images.length > 0 && (
              <div className="space-y-2 border-t border-[#232C3A] pt-3">
                <div className="text-xs font-medium text-[#CBD5E1]">Preview Gallery</div>
                <div className="grid grid-cols-2 gap-2">
                  {activeVersion.images.slice(0, 6).map((img, i) => (
                    <div key={`${img.url}-${i}`} className="rounded-lg border border-[#232C3A] overflow-hidden bg-[#0D1117]">
                      <div className="aspect-[4/3] overflow-hidden">
                        <img
                          src={img.url}
                          alt={`Preview ${i + 1}`}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      {img.meta?.prompt && (
                        <button
                          type="button"
                          onClick={() => onCopyPreviewParams(img.meta!, selected, activeVersion.baseModel)}
                          className="w-full px-2 py-1.5 text-[11px] font-medium text-[#E5A93B] hover:bg-[#1E2633] flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" /> Copy Params
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Sanitized HTML description (server-sanitized, rendered as plain text summary + safe open) */}
            {selected.descriptionHtml && (
              <div className="space-y-1.5 border-t border-[#232C3A] pt-3">
                <div className="text-xs font-medium text-[#CBD5E1]">Description (Sanitized)</div>
                <div className="text-xs text-[#8B99AB] leading-relaxed whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                  {selected.descriptionHtml
                    .replace(/<br\s*\/?>/gi, '\n')
                    .replace(/<\/p>/gi, '\n\n')
                    .replace(/<[^>]+>/g, '')
                    .replace(/&nbsp;/g, ' ')
                    .replace(/&amp;/g, '&')
                    .replace(/&lt;/g, '<')
                    .replace(/&gt;/g, '>')
                    .trim()}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
