import React, { useMemo, useState } from 'react';
import {
  Star,
  Trash2,
  RotateCcw,
  Image as ImageIcon,
  Film,
  X,
  Send,
  Sliders,
  FolderPlus,
} from 'lucide-react';
import type { GalleryItem, GenerationParams, PromptCategory, PromptItem } from '../types/studio';
import { api } from '../lib/api';
import { formatBytes, formatShortDate } from '../lib/format';
import { Modal } from '../components/Modal';

export function GalleryView({
  gallery,
  categories,
  prompts,
  onReload,
  onSendAsInput,
  onReuseParams,
  onNotify,
}: {
  gallery: GalleryItem[];
  categories: PromptCategory[];
  prompts: PromptItem[];
  onReload: () => Promise<void>;
  onSendAsInput: (item: GalleryItem) => void;
  onReuseParams: (parsed: Partial<GenerationParams>, source: string) => void;
  onNotify: (kind: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'image' | 'video'>('all');
  const [favOnly, setFavOnly] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [selected, setSelected] = useState<GalleryItem | null>(null);
  const [inspectedMeta, setInspectedMeta] = useState<{ source: string; parsed: Partial<GenerationParams> } | null>(null);
  const [categorizeItem, setCategorizeItem] = useState<GalleryItem | null>(null);
  const [targetCatId, setTargetCatId] = useState(categories[0]?.id || 'cat-uncategorized');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return gallery.filter((g) => {
      if (Boolean(g.inTrash) !== showTrash) return false;
      if (typeFilter !== 'all' && g.type !== typeFilter) return false;
      if (favOnly && !g.favorite) return false;
      if (!q) return true;
      return `${g.fileName} ${g.promptSummary} ${g.sourceModelName || ''}`.toLowerCase().includes(q);
    });
  }, [gallery, search, typeFilter, favOnly, showTrash]);

  const openInspector = async (item: GalleryItem) => {
    setSelected(item);
    try {
      const meta = await api.getGalleryMetadata(item.id);
      setInspectedMeta(meta);
    } catch {
      setInspectedMeta({ source: 'studio_db', parsed: item.metadata });
    }
  };

  const handleReuse = async (item: GalleryItem) => {
    try {
      const meta = await api.getGalleryMetadata(item.id);
      onReuseParams(meta.parsed, meta.source);
    } catch {
      onReuseParams(item.metadata, 'studio_db');
    }
  };

  const handleAddToPrompthub = async () => {
    if (!categorizeItem) return;
    try {
      await api.createPrompt({
        title: categorizeItem.promptSummary.slice(0, 48) || categorizeItem.fileName,
        categoryId: targetCatId,
        positivePrompt: categorizeItem.metadata.positivePrompt || categorizeItem.promptSummary,
        negativePrompt: categorizeItem.metadata.negativePrompt || '',
        tags: [categorizeItem.type],
        mediaLinks: [
          {
            id: crypto.randomUUID(),
            galleryId: categorizeItem.id,
            fileName: categorizeItem.fileName,
            type: categorizeItem.type,
            url: categorizeItem.url,
            linkedAt: new Date().toISOString(),
          },
        ],
      });
      setCategorizeItem(null);
      await onReload();
      onNotify('success', 'Added to Prompthub category');
    } catch (err) {
      onNotify('error', 'Failed to categorize', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="h-full flex overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#232C3A] bg-[#131922] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold text-[#E6EDF5]">Gallery</h1>
            <div className="inline-flex p-1 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs">
              <button
                type="button"
                onClick={() => setShowTrash(false)}
                className={`px-2.5 py-1 rounded cursor-pointer ${!showTrash ? 'bg-[#1E2633] text-[#E6EDF5]' : 'text-[#8B99AB]'}`}
              >
                Archive ({gallery.filter((g) => !g.inTrash).length})
              </button>
              <button
                type="button"
                onClick={() => setShowTrash(true)}
                className={`px-2.5 py-1 rounded cursor-pointer ${showTrash ? 'bg-[#1E2633] text-[#E6EDF5]' : 'text-[#8B99AB]'}`}
              >
                Recycle Bin ({gallery.filter((g) => g.inTrash).length})
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search prompt or model…"
              className="h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5] w-44"
            />
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | 'image' | 'video')}
              className="h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]"
            >
              <option value="all">All Media</option>
              <option value="image">Images</option>
              <option value="video">Videos</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-[#CBD5E1] cursor-pointer px-1">
              <input type="checkbox" checked={favOnly} onChange={(e) => setFavOnly(e.target.checked)} />
              Favorites
            </label>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <div className="py-20 text-center space-y-2 text-[#8B99AB]">
              <ImageIcon className="w-8 h-8 mx-auto opacity-45" />
              <div className="text-sm font-medium text-[#CBD5E1]">
                {showTrash ? 'Recycle Bin is empty' : 'No generated media yet'}
              </div>
              <p className="text-xs">
                {showTrash
                  ? 'Deleted items move here first and prune dangling Prompthub links automatically.'
                  : 'Run a generation from the Generate workspace to populate your local archive.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  onClick={() => void openInspector(item)}
                  className={`rounded-xl border overflow-hidden bg-[#131922] cursor-pointer transition-colors ${
                    selected?.id === item.id ? 'border-[#E5A93B]' : 'border-[#232C3A] hover:border-[#3B4960]'
                  }`}
                >
                  <div className="aspect-square bg-[#090C10] relative overflow-hidden">
                    <img src={item.url} alt={item.promptSummary} loading="lazy" className="w-full h-full object-cover" />
                    <div className="absolute inset-x-0 bottom-0 px-2.5 py-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent flex items-center justify-between text-[11px] text-[#E6EDF5]">
                      <span className="inline-flex items-center gap-1">
                        {item.type === 'video' ? <Film className="w-3 h-3" /> : <ImageIcon className="w-3 h-3" />}
                        {item.width}×{item.height}
                      </span>
                      {item.favorite && <Star className="w-3.5 h-3.5 text-[#E5A93B] fill-current" />}
                    </div>
                  </div>
                  <div className="p-2.5">
                    <div className="text-xs text-[#E6EDF5] truncate">{item.promptSummary}</div>
                    <div className="text-[11px] text-[#8B99AB] truncate">{formatShortDate(item.createdAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Metadata Inspector */}
      {selected && (
        <aside className="w-[380px] shrink-0 h-full bg-[#131922] border-l border-[#232C3A] flex flex-col overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[#232C3A] flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-sm font-semibold text-[#E6EDF5] truncate">{selected.fileName}</h2>
            <button type="button" onClick={() => setSelected(null)} className="p-1 text-[#8B99AB] hover:text-[#E6EDF5] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            <div className="rounded-lg overflow-hidden border border-[#232C3A] bg-[#090C10]">
              <img src={selected.url} alt={selected.promptSummary} className="w-full max-h-64 object-contain" />
            </div>

            {!selected.inTrash ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSendAsInput(selected)}
                  className="inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-[#E5A93B] text-[#0D1117] font-semibold cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" /> {selected.type === 'video' ? 'vid2vid' : 'img2img'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleReuse(selected)}
                  className="inline-flex items-center justify-center gap-1.5 h-9 rounded-lg border border-[#2A3444] bg-[#181F2A] text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
                >
                  <Sliders className="w-3.5 h-3.5" /> Reuse Params
                </button>
                <button
                  type="button"
                  onClick={() => setCategorizeItem(selected)}
                  className="inline-flex items-center justify-center gap-1.5 h-9 rounded-lg border border-[#2A3444] bg-[#181F2A] text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" /> To Prompthub
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await api.updateGalleryItem(selected.id, { favorite: !selected.favorite });
                    await onReload();
                    setSelected((s) => (s ? { ...s, favorite: !s.favorite } : null));
                  }}
                  className="inline-flex items-center justify-center gap-1.5 h-9 rounded-lg border border-[#2A3444] bg-[#181F2A] text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
                >
                  <Star className={`w-3.5 h-3.5 ${selected.favorite ? 'text-[#E5A93B] fill-current' : ''}`} />
                  {selected.favorite ? 'Unfavorite' : 'Favorite'}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await api.updateGalleryItem(selected.id, { inTrash: false });
                    setSelected(null);
                    await onReload();
                    onNotify('success', 'Restored from Recycle Bin');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-[#E5A93B] text-[#0D1117] font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteGalleryItem(selected.id, true);
                    setSelected(null);
                    await onReload();
                    onNotify('info', 'Permanently deleted');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 h-9 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Permanently
                </button>
              </div>
            )}

            <div className="space-y-2 border-t border-[#232C3A] pt-3">
              <div className="flex items-center justify-between text-[#8B99AB]">
                <span>Provenance Source</span>
                <span className="font-mono text-emerald-400">
                  {inspectedMeta?.source === 'png_chunk' ? 'PNG tEXt Chunk' : 'Studio DB'}
                </span>
              </div>
              <div className="flex justify-between"><span className="text-[#8B99AB]">Dimensions</span><span className="font-mono tabular-nums">{selected.width}×{selected.height}</span></div>
              <div className="flex justify-between"><span className="text-[#8B99AB]">File Size</span><span className="font-mono tabular-nums">{formatBytes(selected.fileSizeBytes)}</span></div>
              <div className="flex justify-between"><span className="text-[#8B99AB]">Seed</span><span className="font-mono tabular-nums">{inspectedMeta?.parsed.seed ?? selected.metadata.seed ?? '—'}</span></div>
              <div className="flex justify-between"><span className="text-[#8B99AB]">Steps / CFG</span><span className="font-mono tabular-nums">{selected.metadata.steps ?? '—'} / {selected.metadata.cfgScale ?? '—'}</span></div>
              <div className="flex justify-between"><span className="text-[#8B99AB]">Sampler</span><span>{selected.metadata.sampler || '—'}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[#8B99AB] shrink-0">Model</span><span className="truncate">{selected.sourceModelName || '—'}</span></div>
            </div>

            {selected.metadata.positivePrompt && (
              <div className="space-y-1 border-t border-[#232C3A] pt-3">
                <div className="text-[#8B99AB]">Positive Prompt</div>
                <div className="font-mono text-[11px] bg-[#0D1117] p-2.5 rounded text-[#CBD5E1] whitespace-pre-wrap">
                  {selected.metadata.positivePrompt}
                </div>
              </div>
            )}

            {selected.metadata.runtimeNotice && (
              <p className="text-[11px] text-[#8B99AB] leading-relaxed">{selected.metadata.runtimeNotice}</p>
            )}

            {!selected.inTrash && (
              <button
                type="button"
                onClick={async () => {
                  await api.deleteGalleryItem(selected.id, false);
                  setSelected(null);
                  await onReload();
                  onNotify('info', 'Moved to Recycle Bin', 'Pruned any linked Prompthub references.');
                }}
                className="w-full h-9 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Move to Recycle Bin
              </button>
            )}
          </div>
        </aside>
      )}

      <Modal
        open={Boolean(categorizeItem)}
        onClose={() => setCategorizeItem(null)}
        title="Add to Prompthub Category"
        widthClass="max-w-sm"
      >
        <div className="space-y-4">
          <select
            value={targetCatId}
            onChange={(e) => setTargetCatId(e.target.value)}
            className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
          >
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <p className="text-xs text-[#8B99AB]">
            Creates a linked Prompthub entry referencing this media file ({prompts.length} existing prompts in vault).
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCategorizeItem(null)} className="px-3 py-1.5 text-xs text-[#8B99AB] cursor-pointer">
              Cancel
            </button>
            <button type="button" onClick={() => void handleAddToPrompthub()} className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] cursor-pointer">
              Add Link
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
