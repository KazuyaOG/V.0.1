import React, { useMemo, useState } from 'react';
import {
  Compass,
  FolderSearch,
  RefreshCw,
  Trash2,
  X,
  AlertTriangle,
  Info,
  Zap,
} from 'lucide-react';
import type { DependencyAdvisory, LocalModel, ModelType } from '../types/studio';
import { formatBytes, formatShortDate } from '../lib/format';
import { api } from '../lib/api';
import { VramBadge } from '../components/VramBadge';
import type { VramEstimate } from '../types/studio';

const TYPES: Array<'All' | ModelType> = ['All', 'Checkpoint', 'LoRA', 'LyCORIS', 'VAE', 'Embedding', 'ControlNet'];

export function ModelLibraryView({
  models,
  onReload,
  onOpenModelhub,
  onOpenImport,
  onUseModel,
  onNotify,
}: {
  models: LocalModel[];
  onReload: () => Promise<void>;
  onOpenModelhub: () => void;
  onOpenImport: () => void;
  onUseModel: (model: LocalModel) => void;
  onNotify: (kind: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [typeFilter, setTypeFilter] = useState<'All' | ModelType>('All');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<LocalModel | null>(null);
  const [inspectorData, setInspectorData] = useState<{ advisories: DependencyAdvisory[]; vramEstimate: VramEstimate } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return models.filter((m) => {
      if (typeFilter !== 'All' && m.type !== typeFilter) return false;
      if (!q) return true;
      return `${m.name} ${m.baseModel} ${m.fileName} ${m.triggerWords.join(' ')}`.toLowerCase().includes(q);
    });
  }, [models, typeFilter, search]);

  const totalBytes = useMemo(() => models.reduce((acc, m) => acc + m.fileSizeBytes, 0), [models]);

  const inspect = async (m: LocalModel) => {
    setSelected(m);
    try {
      const data = await api.getModelAdvisories(m.id);
      setInspectorData(data);
    } catch {
      setInspectorData(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await api.refreshModels();
      await onReload();
      onNotify('success', 'Model Library refreshed', `+${res.added.length} added · -${res.removedMissing} missing removed`);
    } catch (err) {
      onNotify('error', 'Refresh failed', err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleDelete = async (m: LocalModel, force = false) => {
    try {
      const res = await api.deleteModel(m.id, force);
      setSelected(null);
      await onReload();
      onNotify(
        'success',
        `Deleted ${m.name}`,
        res.protectedShared > 0 ? `${res.protectedShared} shared companion dependency preserved.` : 'Removed exclusive weight and sidecar files.'
      );
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 409) {
        onNotify('warning', 'Deletion guarded', e.message);
      } else {
        onNotify('error', 'Delete failed', e.message);
      }
    }
  };

  return (
    <div className="h-full flex overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#232C3A] bg-[#131922] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <h1 className="text-lg font-semibold text-[#E6EDF5]">Model Library</h1>
            <p className="text-xs text-[#8B99AB] font-mono tabular-nums">
              {models.length} installed · {formatBytes(totalBytes)} disk footprint
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter local assets…"
              className="h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs text-[#E6EDF5] w-44"
            />
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'All' | ModelType)}
              className="h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-xs text-[#E6EDF5]"
            >
              {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-[#2A3444] bg-[#181F2A] text-xs text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Scan
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-[#E5A93B] text-[#0D1117] text-xs font-semibold hover:bg-[#F0BA52] cursor-pointer"
            >
              <FolderSearch className="w-3.5 h-3.5" /> Import Local
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {models.length === 0 ? (
            <div className="max-w-md mx-auto py-20 text-center space-y-4">
              <h2 className="text-base font-semibold text-[#E6EDF5]">Your local library is empty</h2>
              <p className="text-xs text-[#8B99AB] leading-relaxed">
                No AI checkpoints, LoRAs, VAEs, or embeddings are bundled at startup. Download assets from Modelhub or scan existing files on disk.
              </p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onOpenModelhub}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#E5A93B] text-[#0D1117] text-xs font-semibold cursor-pointer"
                >
                  <Compass className="w-4 h-4" /> Browse Modelhub
                </button>
                <button
                  type="button"
                  onClick={onOpenImport}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#2A3444] bg-[#131922] text-xs font-medium text-[#E6EDF5] cursor-pointer"
                >
                  <FolderSearch className="w-4 h-4" /> Import Local Models
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#232C3A] bg-[#131922]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#232C3A] text-[#8B99AB]">
                    <th className="py-3 px-4 font-medium">Asset</th>
                    <th className="py-3 px-3 font-medium">Type</th>
                    <th className="py-3 px-3 font-medium">Base</th>
                    <th className="py-3 px-3 font-medium">Format</th>
                    <th className="py-3 px-3 font-medium text-right">Size</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#232C3A]">
                  {filtered.map((m) => (
                    <tr
                      key={m.id}
                      onClick={() => void inspect(m)}
                      className={`hover:bg-[#181F2A] cursor-pointer transition-colors ${
                        selected?.id === m.id ? 'bg-[#181F2A]' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#E6EDF5]">{m.name}</div>
                        <div className="text-[11px] font-mono text-[#8B99AB] truncate max-w-[280px]">{m.fileName}</div>
                      </td>
                      <td className="py-3 px-3 text-[#CBD5E1]">{m.type}</td>
                      <td className="py-3 px-3 text-[#CBD5E1]">{m.baseModel}</td>
                      <td className="py-3 px-3 font-mono text-[#CBD5E1]">{m.format}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">{formatBytes(m.fileSizeBytes)}</td>
                      <td className="py-3 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => onUseModel(m)}
                          className="inline-flex items-center gap-1 text-[#E5A93B] hover:underline mr-3 cursor-pointer"
                        >
                          <Zap className="w-3.5 h-3.5" /> Use
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(m)}
                          className="text-[#8B99AB] hover:text-rose-400 cursor-pointer"
                          title="Delete model (reference-counted)"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Item Inspector */}
      {selected && (
        <aside className="w-[380px] shrink-0 h-full bg-[#131922] border-l border-[#232C3A] flex flex-col overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[#232C3A] flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-sm font-semibold text-[#E6EDF5] truncate">{selected.name}</h2>
            <button type="button" onClick={() => setSelected(null)} className="p-1 text-[#8B99AB] hover:text-[#E6EDF5] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {inspectorData?.vramEstimate && <VramBadge estimate={inspectorData.vramEstimate} />}

            <dl className="space-y-2 border-t border-[#232C3A] pt-3">
              <div className="flex justify-between gap-3"><dt className="text-[#8B99AB]">Type</dt><dd className="text-[#E6EDF5]">{selected.type}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-[#8B99AB]">Base Model</dt><dd className="text-[#E6EDF5]">{selected.baseModel}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-[#8B99AB]">Format</dt><dd className="font-mono text-[#E6EDF5]">{selected.format}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-[#8B99AB]">Disk Size</dt><dd className="font-mono tabular-nums text-[#E6EDF5]">{formatBytes(selected.fileSizeBytes)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-[#8B99AB]">Installed</dt><dd className="text-[#E6EDF5]">{formatShortDate(selected.installedAt)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-[#8B99AB]">Source</dt><dd className="text-[#E6EDF5]">{selected.source === 'civitai' ? 'Civitai API' : 'Local Import'}</dd></div>
              <div className="space-y-1 pt-1">
                <dt className="text-[#8B99AB]">Local Path</dt>
                <dd className="font-mono text-[11px] text-[#CBD5E1] break-all bg-[#0D1117] p-2 rounded">{selected.localPath}</dd>
              </div>
              <div className="space-y-1">
                <dt className="text-[#8B99AB]">SHA-256</dt>
                <dd className="font-mono text-[11px] text-[#CBD5E1] break-all bg-[#0D1117] p-2 rounded">{selected.sha256}</dd>
              </div>
              <div className="space-y-1">
                <dt className="text-[#8B99AB]">AIR URN</dt>
                <dd className="font-mono text-[11px] text-[#CBD5E1] break-all">{selected.airUrn}</dd>
              </div>
            </dl>

            {selected.triggerWords.length > 0 && (
              <div className="space-y-1.5 border-t border-[#232C3A] pt-3">
                <div className="text-[#8B99AB]">Trigger Words</div>
                <div className="flex flex-wrap gap-2 font-mono text-[#E5A93B]">
                  {selected.triggerWords.map((tw) => <span key={tw}>{tw}</span>)}
                </div>
              </div>
            )}

            {inspectorData && inspectorData.advisories.length > 0 && (
              <div className="space-y-2 border-t border-[#232C3A] pt-3">
                <div className="font-medium text-[#CBD5E1]">Dependency Advisor</div>
                {inspectorData.advisories.map((a) => (
                  <div key={a.id} className="flex items-start gap-2 text-[#8B99AB] leading-relaxed">
                    {a.severity === 'missing' || a.severity === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <Info className="w-3.5 h-3.5 text-[#8B99AB] shrink-0 mt-0.5" />
                    )}
                    <span>
                      <strong className="text-[#CBD5E1]">{a.title}:</strong> {a.description}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-[#232C3A] flex gap-2">
              <button
                type="button"
                onClick={() => onUseModel(selected)}
                className="flex-1 py-2 rounded-lg bg-[#E5A93B] text-[#0D1117] font-semibold cursor-pointer"
              >
                Load in Generate
              </button>
              <button
                type="button"
                onClick={() => void handleDelete(selected)}
                className="px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
