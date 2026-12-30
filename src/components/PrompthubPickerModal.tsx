import React, { useMemo, useState } from 'react';
import { Search, Folder } from 'lucide-react';
import { Modal } from './Modal';
import type { PromptCategory, PromptItem } from '../types/studio';

export function PrompthubPickerModal({
  open,
  mode,
  targetField,
  initialText,
  categories,
  prompts,
  onClose,
  onPick,
  onSave,
}: {
  open: boolean;
  mode: 'open' | 'save';
  targetField: 'positive' | 'negative';
  initialText: string;
  categories: PromptCategory[];
  prompts: PromptItem[];
  onClose: () => void;
  onPick: (text: string, prompt: PromptItem) => void;
  onSave: (data: { title: string; categoryId: string; tags: string[]; notes: string }) => void;
}) {
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id || 'cat-uncategorized');
  const [tags, setTags] = useState('');
  const [notes, setNotes] = useState('');

  const catNames = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return prompts.filter((p) => {
      const text = targetField === 'positive' ? p.positivePrompt : p.negativePrompt;
      if (!text.trim()) return false;
      if (!q) return true;
      return `${p.title} ${text} ${p.tags.join(' ')}`.toLowerCase().includes(q);
    });
  }, [prompts, query, targetField]);

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      title: title.trim() || `${targetField === 'positive' ? 'Positive' : 'Negative'} Prompt`,
      categoryId,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      notes: notes.trim(),
    });
    setTitle('');
    setTags('');
    setNotes('');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        mode === 'save'
          ? `Save ${targetField === 'positive' ? 'Positive' : 'Negative'} Prompt to Prompthub`
          : `Insert ${targetField === 'positive' ? 'Positive' : 'Negative'} Prompt from Prompthub`
      }
    >
      {mode === 'save' ? (
        <form onSubmit={handleSaveSubmit} className="space-y-4">
          <div className="rounded-lg border border-[#232C3A] bg-[#0D1117] p-3 text-xs font-mono text-[#CBD5E1] max-h-28 overflow-y-auto whitespace-pre-wrap">
            {initialText || '(Empty prompt)'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Prompt title</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Moody Studio Portrait"
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Category / Subcategory</span>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs text-[#8B99AB]">Tags (comma-separated)</span>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="portrait, studio, lighting"
              className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[#8B99AB]">Notes (optional)</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full p-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5] resize-none"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-[#8B99AB] hover:text-[#E6EDF5] cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={!initialText.trim()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] hover:bg-[#F0BA52] cursor-pointer disabled:opacity-45"
            >
              Save to Vault
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-[#8B99AB] absolute left-3 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search prompts by keyword or tag…"
              className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
            />
          </div>
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8B99AB]">
              No saved {targetField} prompts match your search yet.
            </div>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {filtered.map((p) => {
                const text = targetField === 'positive' ? p.positivePrompt : p.negativePrompt;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onPick(text, p);
                      onClose();
                    }}
                    className="w-full text-left p-3 rounded-lg border border-[#232C3A] bg-[#181F2A] hover:border-[#E5A93B]/60 transition-colors cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[#E6EDF5] truncate">{p.title}</span>
                      <span className="inline-flex items-center gap-1 text-xs text-[#8B99AB] shrink-0">
                        <Folder className="w-3 h-3" />
                        {catNames.get(p.categoryId || 'cat-uncategorized') || 'Uncategorized'}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-[#8B99AB] line-clamp-2">{text}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
