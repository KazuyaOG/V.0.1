import React, { useMemo, useState } from 'react';
import {
  Folder,
  FolderOpen,
  FolderPlus,
  ChevronRight,
  ChevronDown,
  Plus,
  Search,
  Trash2,
  Edit3,
  Download,
  Upload,
  Link2,
  Unlink,
  ArrowUpRight,
} from 'lucide-react';
import type { GalleryItem, PromptCategory, PromptItem } from '../types/studio';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';

export function PrompthubView({
  categories,
  prompts,
  gallery,
  onReload,
  onSendToGenerate,
  onDeleteUnderlyingMedia,
  onNotify,
}: {
  categories: PromptCategory[];
  prompts: PromptItem[];
  gallery: GalleryItem[];
  onReload: () => Promise<void>;
  onSendToGenerate: (positive: string, negative: string) => void;
  onDeleteUnderlyingMedia: (galleryId: string) => Promise<void>;
  onNotify: (kind: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [mediaOnly, setMediaOnly] = useState(false);

  const [dragPromptId, setDragPromptId] = useState<string | null>(null);
  const [dropCatId, setDropCatId] = useState<string | null>(null);

  const [editPrompt, setEditPrompt] = useState<Partial<PromptItem> | null>(null);
  const [catModal, setCatModal] = useState<{ open: boolean; parentId: string | null; editing?: PromptCategory; name: string }>({
    open: false,
    parentId: null,
    name: '',
  });
  const [deleteCatTarget, setDeleteCatTarget] = useState<PromptCategory | null>(null);
  const [linkMediaPrompt, setLinkMediaPrompt] = useState<PromptItem | null>(null);
  const [unlinkDialog, setUnlinkDialog] = useState<{ prompt: PromptItem; linkId: string; galleryId: string; fileName: string } | null>(null);

  const allTags = useMemo(() => {
    const s = new Set<string>();
    prompts.forEach((p) => p.tags.forEach((t) => s.add(t)));
    return Array.from(s).sort();
  }, [prompts]);

  const catCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of prompts) {
      const k = p.categoryId || 'cat-uncategorized';
      map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }, [prompts]);

  const filteredPrompts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prompts.filter((p) => {
      if (selectedCatId && p.categoryId !== selectedCatId) return false;
      if (tagFilter && !p.tags.includes(tagFilter)) return false;
      if (mediaOnly && p.mediaLinks.length === 0) return false;
      if (!q) return true;
      return `${p.title} ${p.positivePrompt} ${p.negativePrompt} ${p.notes} ${p.tags.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [prompts, selectedCatId, tagFilter, mediaOnly, search]);

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catModal.name.trim()) return;
    try {
      if (catModal.editing) {
        await api.updateCategory(catModal.editing.id, { name: catModal.name.trim() });
        onNotify('success', 'Category updated');
      } else {
        await api.createCategory({ name: catModal.name.trim(), parentId: catModal.parentId });
        onNotify('success', 'Category created');
      }
      setCatModal({ open: false, parentId: null, name: '' });
      await onReload();
    } catch (err) {
      onNotify('error', 'Category save failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleExpand = async (cat: PromptCategory) => {
    await api.updateCategory(cat.id, { isExpanded: !cat.isExpanded });
    await onReload();
  };

  const confirmDeleteCategory = async (mode: 'relocate' | 'delete_all') => {
    if (!deleteCatTarget) return;
    try {
      await api.deleteCategory(deleteCatTarget.id, mode);
      if (selectedCatId === deleteCatTarget.id) setSelectedCatId(null);
      setDeleteCatTarget(null);
      await onReload();
      onNotify('success', mode === 'relocate' ? 'Category removed; prompts relocated safely' : 'Category and contents deleted');
    } catch (err) {
      onNotify('error', 'Delete failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSavePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPrompt) return;
    try {
      const payload = {
        ...editPrompt,
        title: (editPrompt.title || 'Untitled Prompt').trim(),
        categoryId: editPrompt.categoryId || selectedCatId || 'cat-uncategorized',
        tags: Array.isArray(editPrompt.tags)
          ? editPrompt.tags
          : String(editPrompt.tags || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
      };
      if (editPrompt.id) {
        await api.updatePrompt(editPrompt.id, payload);
        onNotify('success', 'Prompt updated');
      } else {
        await api.createPrompt(payload);
        onNotify('success', 'Prompt saved to vault');
      }
      setEditPrompt(null);
      await onReload();
    } catch (err) {
      onNotify('error', 'Save failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropOnCategory = async (targetCatId: string) => {
    setDropCatId(null);
    if (!dragPromptId) return;
    try {
      await api.updatePrompt(dragPromptId, { categoryId: targetCatId });
      setDragPromptId(null);
      await onReload();
      onNotify('success', 'Moved prompt to category');
    } catch (err) {
      onNotify('error', 'Move failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleExport = () => {
    const a = document.createElement('a');
    a.href = '/api/prompthub/export';
    a.download = 'prompthub-backup.json';
    a.click();
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importPrompthub(parsed);
      await onReload();
      onNotify('success', 'Prompthub imported', `+${res.addedCats} categories · +${res.addedPrompts} prompts`);
    } catch (err) {
      onNotify('error', 'Import failed', err instanceof Error ? err.message : String(err));
    }
  };

  const renderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const nodes = categories.filter((c) => (c.parentId ?? null) === parentId);
    return nodes.map((cat) => {
      const hasChildren = categories.some((c) => c.parentId === cat.id);
      const isSelected = selectedCatId === cat.id;
      const isDrop = dropCatId === cat.id;
      return (
        <div key={cat.id}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDropCatId(cat.id);
            }}
            onDragLeave={() => setDropCatId((d) => (d === cat.id ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              void handleDropOnCategory(cat.id);
            }}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            className={`group flex items-center gap-1.5 h-8 pr-2 rounded-md text-xs transition-colors ${
              isDrop
                ? 'bg-[#E5A93B]/25 text-[#E5A93B]'
                : isSelected
                ? 'bg-[#1E2633] text-[#E6EDF5]'
                : 'text-[#8B99AB] hover:bg-[#181F2A] hover:text-[#E6EDF5]'
            }`}
          >
            <button
              type="button"
              onClick={() => void handleToggleExpand(cat)}
              aria-label={cat.isExpanded ? 'Fold category' : 'Unfold category'}
              className="p-0.5 shrink-0 cursor-pointer"
            >
              {hasChildren ? (
                cat.isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <span className="w-3.5 h-3.5 inline-block" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setSelectedCatId(cat.id)}
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
            >
              {cat.isExpanded && hasChildren ? <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[#E5A93B]" /> : <Folder className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{cat.name}</span>
            </button>
            <span className="font-mono text-[11px] tabular-nums opacity-70">{catCounts.get(cat.id) || 0}</span>
            <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                title="Add subcategory"
                onClick={() => setCatModal({ open: true, parentId: cat.id, name: '' })}
                className="p-0.5 hover:text-[#E5A93B] cursor-pointer"
              >
                <FolderPlus className="w-3 h-3" />
              </button>
              {cat.id !== 'cat-uncategorized' && (
                <>
                  <button
                    type="button"
                    title="Rename category"
                    onClick={() => setCatModal({ open: true, parentId: cat.parentId, editing: cat, name: cat.name })}
                    className="p-0.5 hover:text-[#E6EDF5] cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Delete category"
                    onClick={() => setDeleteCatTarget(cat)}
                    className="p-0.5 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          </div>
          {cat.isExpanded && renderTree(cat.id, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Category Tree */}
      <aside className="w-[248px] shrink-0 h-full border-r border-[#232C3A] bg-[#131922] flex flex-col overflow-hidden">
        <div className="px-3.5 py-3 border-b border-[#232C3A] flex items-center justify-between">
          <span className="text-xs font-semibold text-[#E6EDF5]">Categories</span>
          <button
            type="button"
            onClick={() => setCatModal({ open: true, parentId: null, name: '' })}
            title="New top-level category"
            className="p-1 rounded text-[#8B99AB] hover:text-[#E5A93B] hover:bg-[#1E2633] cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          <button
            type="button"
            onClick={() => setSelectedCatId(null)}
            className={`w-full flex items-center justify-between h-8 px-2.5 rounded-md text-xs cursor-pointer ${
              selectedCatId === null ? 'bg-[#1E2633] text-[#E6EDF5]' : 'text-[#8B99AB] hover:bg-[#181F2A]'
            }`}
          >
            <span>All Prompts</span>
            <span className="font-mono text-[11px] tabular-nums">{prompts.length}</span>
          </button>
          {renderTree(null)}
        </div>

        <div className="p-3 border-t border-[#232C3A] flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="flex-1 inline-flex items-center justify-center gap-1 h-8 rounded bg-[#181F2A] border border-[#232C3A] text-xs text-[#CBD5E1] hover:bg-[#1E2633] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export
          </button>
          <label className="flex-1 inline-flex items-center justify-center gap-1 h-8 rounded bg-[#181F2A] border border-[#232C3A] text-xs text-[#CBD5E1] hover:bg-[#1E2633] cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Import
            <input type="file" accept="application/json" className="hidden" onChange={(e) => void handleImport(e.target.files?.[0])} />
          </label>
        </div>
      </aside>

      {/* Main Prompt List */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#232C3A] bg-[#131922] flex flex-wrap items-center gap-2 shrink-0">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-[#8B99AB] absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search positive, negative, notes, or tags…"
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
            />
          </div>
          <select
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            className="h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs text-[#E6EDF5]"
          >
            <option value="">All tags</option>
            {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#CBD5E1] px-2 cursor-pointer">
            <input type="checkbox" checked={mediaOnly} onChange={(e) => setMediaOnly(e.target.checked)} />
            Has linked media
          </label>
          <button
            type="button"
            onClick={() =>
              setEditPrompt({
                title: '',
                positivePrompt: '',
                negativePrompt: '',
                notes: '',
                tags: [],
                categoryId: selectedCatId || 'cat-uncategorized',
              })
            }
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#E5A93B] text-[#0D1117] text-xs font-semibold hover:bg-[#F0BA52] cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" /> New Prompt
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {filteredPrompts.length === 0 ? (
            <div className="py-20 text-center space-y-2">
              <div className="text-sm font-medium text-[#CBD5E1]">No prompts in this view</div>
              <p className="text-xs text-[#8B99AB]">
                Create a prompt here, save directly from Generate, or drag-and-drop prompts between nested categories.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {filteredPrompts.map((p) => (
                <article
                  key={p.id}
                  draggable
                  onDragStart={() => setDragPromptId(p.id)}
                  onDragEnd={() => {
                    setDragPromptId(null);
                    setDropCatId(null);
                  }}
                  className="rounded-xl border border-[#232C3A] bg-[#131922] p-4 space-y-3 cursor-grab active:cursor-grabbing"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[#E6EDF5] truncate">{p.title}</h3>
                      <div className="text-xs text-[#8B99AB] truncate">
                        {categories.find((c) => c.id === p.categoryId)?.name || 'Uncategorized'}
                        {p.tags.length > 0 ? ` · ${p.tags.join(', ')}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title="Send to Generate"
                        onClick={() => onSendToGenerate(p.positivePrompt, p.negativePrompt)}
                        className="p-1.5 rounded text-[#E5A93B] hover:bg-[#1E2633] cursor-pointer"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        title="Link Gallery media"
                        onClick={() => setLinkMediaPrompt(p)}
                        className="p-1.5 rounded text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
                      >
                        <Link2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        title="Edit prompt"
                        onClick={() => setEditPrompt(p)}
                        className="p-1.5 rounded text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        title="Delete prompt"
                        onClick={async () => {
                          await api.deletePrompt(p.id);
                          await onReload();
                          onNotify('info', 'Prompt deleted');
                        }}
                        className="p-1.5 rounded text-[#8B99AB] hover:text-rose-400 hover:bg-[#1E2633] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {p.positivePrompt && (
                    <div className="text-xs font-mono text-[#CBD5E1] bg-[#0D1117] rounded-lg p-2.5 line-clamp-3 whitespace-pre-wrap">
                      {p.positivePrompt}
                    </div>
                  )}
                  {p.negativePrompt && (
                    <div className="text-[11px] font-mono text-[#8B99AB] line-clamp-2">
                      Neg: {p.negativePrompt}
                    </div>
                  )}
                  {p.notes && <p className="text-xs text-[#8B99AB]">{p.notes}</p>}

                  {p.mediaLinks.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {p.mediaLinks.map((m) => (
                        <div key={m.id} className="relative group w-16 h-16 rounded overflow-hidden border border-[#232C3A] bg-[#0D1117]">
                          <img src={m.url} alt={m.fileName} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            title="Unlink or delete media"
                            onClick={() => setUnlinkDialog({ prompt: p, linkId: m.id, galleryId: m.galleryId, fileName: m.fileName })}
                            className="absolute top-0.5 right-0.5 p-1 rounded bg-black/75 text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                          >
                            <Unlink className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Category Create / Rename Modal */}
      <Modal
        open={catModal.open}
        onClose={() => setCatModal({ open: false, parentId: null, name: '' })}
        title={catModal.editing ? 'Rename Category' : catModal.parentId ? 'New Subcategory' : 'New Category'}
        widthClass="max-w-sm"
      >
        <form onSubmit={saveCategory} className="space-y-4">
          <input
            autoFocus
            value={catModal.name}
            onChange={(e) => setCatModal((s) => ({ ...s, name: e.target.value }))}
            placeholder="Category name"
            className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCatModal({ open: false, parentId: null, name: '' })} className="px-3 py-1.5 text-xs text-[#8B99AB] cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] cursor-pointer">
              Save
            </button>
          </div>
        </form>
      </Modal>

      {/* Safe Category Deletion Modal */}
      <Modal
        open={Boolean(deleteCatTarget)}
        onClose={() => setDeleteCatTarget(null)}
        title={`Delete "${deleteCatTarget?.name || ''}"?`}
        subtitle="Non-empty categories never silently destroy curated prompts."
        widthClass="max-w-md"
      >
        <div className="space-y-3 text-xs text-[#CBD5E1]">
          <p>Choose what to do with prompts inside this category and any nested subcategories:</p>
          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={() => void confirmDeleteCategory('relocate')}
              className="w-full py-2.5 px-3 rounded-lg bg-[#E5A93B] text-[#0D1117] font-semibold cursor-pointer"
            >
              Relocate prompts to Parent / Uncategorized (Recommended)
            </button>
            <button
              type="button"
              onClick={() => void confirmDeleteCategory('delete_all')}
              className="w-full py-2.5 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 font-medium cursor-pointer"
            >
              Delete category and all prompts inside it
            </button>
          </div>
        </div>
      </Modal>

      {/* Edit / Create Prompt Modal */}
      <Modal
        open={Boolean(editPrompt)}
        onClose={() => setEditPrompt(null)}
        title={editPrompt?.id ? 'Edit Prompt' : 'New Prompt'}
      >
        {editPrompt && (
          <form onSubmit={handleSavePrompt} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-[#8B99AB]">Title</span>
                <input
                  value={editPrompt.title || ''}
                  onChange={(e) => setEditPrompt((p) => ({ ...p, title: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-[#8B99AB]">Category</span>
                <select
                  value={editPrompt.categoryId || 'cat-uncategorized'}
                  onChange={(e) => setEditPrompt((p) => ({ ...p, categoryId: e.target.value }))}
                  className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
                >
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Positive Prompt</span>
              <textarea
                rows={4}
                value={editPrompt.positivePrompt || ''}
                onChange={(e) => setEditPrompt((p) => ({ ...p, positivePrompt: e.target.value }))}
                className="w-full p-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs font-mono text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Negative Prompt</span>
              <textarea
                rows={2}
                value={editPrompt.negativePrompt || ''}
                onChange={(e) => setEditPrompt((p) => ({ ...p, negativePrompt: e.target.value }))}
                className="w-full p-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs font-mono text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Tags (comma-separated)</span>
              <input
                value={Array.isArray(editPrompt.tags) ? editPrompt.tags.join(', ') : String(editPrompt.tags || '')}
                onChange={(e) => setEditPrompt((p) => ({ ...p, tags: e.target.value.split(',').map((t) => t.trim()) }))}
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Notes</span>
              <textarea
                rows={2}
                value={editPrompt.notes || ''}
                onChange={(e) => setEditPrompt((p) => ({ ...p, notes: e.target.value }))}
                className="w-full p-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditPrompt(null)} className="px-4 py-2 text-xs text-[#8B99AB] cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] cursor-pointer">
                Save Prompt
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Link Gallery Media Modal */}
      <Modal
        open={Boolean(linkMediaPrompt)}
        onClose={() => setLinkMediaPrompt(null)}
        title="Link Media from Gallery"
      >
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-80 overflow-y-auto">
          {gallery.filter((g) => !g.inTrash).length === 0 ? (
            <div className="col-span-full py-10 text-center text-xs text-[#8B99AB]">
              No generated media available in Gallery yet.
            </div>
          ) : (
            gallery
              .filter((g) => !g.inTrash)
              .map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={async () => {
                    if (!linkMediaPrompt) return;
                    const exists = linkMediaPrompt.mediaLinks.some((l) => l.galleryId === g.id);
                    if (!exists) {
                      await api.updatePrompt(linkMediaPrompt.id, {
                        mediaLinks: [
                          ...linkMediaPrompt.mediaLinks,
                          {
                            id: crypto.randomUUID(),
                            galleryId: g.id,
                            fileName: g.fileName,
                            type: g.type,
                            url: g.url,
                            linkedAt: new Date().toISOString(),
                          },
                        ],
                      });
                      await onReload();
                      onNotify('success', 'Linked Gallery media to prompt');
                    }
                    setLinkMediaPrompt(null);
                  }}
                  className="aspect-square rounded-lg overflow-hidden border border-[#232C3A] hover:border-[#E5A93B] cursor-pointer"
                >
                  <img src={g.url} alt={g.fileName} className="w-full h-full object-cover" />
                </button>
              ))
          )}
        </div>
      </Modal>

      {/* Unlink vs Delete Underlying File Safety Modal */}
      <Modal
        open={Boolean(unlinkDialog)}
        onClose={() => setUnlinkDialog(null)}
        title="Remove Media Attachment"
        subtitle={unlinkDialog?.fileName}
        widthClass="max-w-md"
      >
        {unlinkDialog && (
          <div className="space-y-2.5 text-xs">
            <p className="text-[#8B99AB]">
              Choose whether to only unlink the reference inside Prompthub (safe default) or delete the underlying Gallery file.
            </p>
            <button
              type="button"
              onClick={async () => {
                await api.updatePrompt(unlinkDialog.prompt.id, {
                  mediaLinks: unlinkDialog.prompt.mediaLinks.filter((l) => l.id !== unlinkDialog.linkId),
                });
                setUnlinkDialog(null);
                await onReload();
                onNotify('info', 'Unlinked reference (Gallery file preserved)');
              }}
              className="w-full py-2.5 px-3 rounded-lg bg-[#E5A93B] text-[#0D1117] font-semibold cursor-pointer"
            >
              Unlink Reference Only (Keep Gallery File)
            </button>
            <button
              type="button"
              onClick={async () => {
                await onDeleteUnderlyingMedia(unlinkDialog.galleryId);
                setUnlinkDialog(null);
              }}
              className="w-full py-2.5 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 font-medium cursor-pointer"
            >
              Move Underlying Gallery File to Recycle Bin
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
