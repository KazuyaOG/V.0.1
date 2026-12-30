import React, { useState } from 'react';
import { FolderSearch, ShieldAlert, Upload } from 'lucide-react';
import { Modal } from './Modal';
import type { LocalModel, ModelType, WeightFormat } from '../types/studio';
import { api } from '../lib/api';

const MODEL_TYPES: ModelType[] = ['Checkpoint', 'LoRA', 'LyCORIS', 'VAE', 'Embedding', 'ControlNet'];
const BASE_MODELS = ['SDXL 1.0', 'Pony', 'Illustrious', 'FLUX.1 D', 'FLUX.1 S', 'SD 1.5', 'Wan Video', 'LTX-Video', 'HunyuanVideo'];
const FORMATS: WeightFormat[] = ['SafeTensors', 'FP8', 'NF4', 'GGUF', 'CKPT', 'PT', 'BIN'];

export function ImportModelModal({
  open,
  blockLegacyPickle,
  onClose,
  onImported,
  onNotify,
}: {
  open: boolean;
  blockLegacyPickle: boolean;
  onClose: () => void;
  onImported: (model?: LocalModel) => void;
  onNotify: (kind: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [name, setName] = useState('');
  const [fileName, setFileName] = useState('');
  const [type, setType] = useState<ModelType>('Checkpoint');
  const [baseModel, setBaseModel] = useState('SDXL 1.0');
  const [format, setFormat] = useState<WeightFormat>('SafeTensors');
  const [fileSizeMb, setFileSizeMb] = useState('6600');
  const [triggerWords, setTriggerWords] = useState('');
  const [pickleConfirmed, setPickleConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const isLegacyPickle = format === 'CKPT' || format === 'PT' || format === 'BIN';

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    setSelectedFile(file);
    setFileName(file.name);
    if (!name) setName(file.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim());
    setFileSizeMb(String(Math.max(1, Math.round(file.size / (1024 * 1024)))));
    const lower = file.name.toLowerCase();
    if (lower.includes('fp8')) setFormat('FP8');
    else if (lower.includes('nf4')) setFormat('NF4');
    else if (lower.endsWith('.gguf')) setFormat('GGUF');
    else if (lower.endsWith('.ckpt')) setFormat('CKPT');
    else if (lower.endsWith('.pt') || lower.endsWith('.pth')) setFormat('PT');
    else if (lower.endsWith('.bin')) setFormat('BIN');
    else setFormat('SafeTensors');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileName.trim()) {
      onNotify('warning', 'File name required', 'Choose a file or enter a local weight filename.');
      return;
    }
    if (isLegacyPickle && blockLegacyPickle) {
      onNotify('error', 'Legacy format blocked', 'Disable "Block legacy pickle formats" in Settings to override.');
      return;
    }
    if (isLegacyPickle && !pickleConfirmed) {
      onNotify('warning', 'Security confirmation required', 'Acknowledge the deserialization risk for legacy pickle files.');
      return;
    }

    setBusy(true);
    try {
      let contentBase64 = '';
      if (selectedFile && selectedFile.size <= 12 * 1024 * 1024) {
        const buf = await selectedFile.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
        contentBase64 = btoa(binary);
      }

      const res = await api.importModel({
        name: name.trim() || fileName.replace(/\.[^.]+$/, ''),
        fileName: fileName.trim(),
        type,
        baseModel,
        format,
        fileSizeBytes: Math.max(1, Number(fileSizeMb) || 1) * 1024 * 1024,
        triggerWords: triggerWords
          .split(',')
          .map((w) => w.trim())
          .filter(Boolean),
        pickleConfirmed,
        contentBase64: contentBase64 || undefined,
      });

      onNotify('success', `Indexed ${res.model.name}`, `${res.model.type} · ${res.model.baseModel} · ${res.model.format}`);
      if (res.advisories.some((a) => a.severity === 'missing')) {
        onNotify('warning', 'Dependency advisory', res.advisories.find((a) => a.severity === 'missing')?.title);
      }
      setName('');
      setFileName('');
      setTriggerWords('');
      setSelectedFile(null);
      setPickleConfirmed(false);
      onImported(res.model);
      onClose();
    } catch (err) {
      onNotify('error', 'Import failed', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleScanDisk = async () => {
    setBusy(true);
    try {
      const res = await api.refreshModels();
      onNotify('success', 'Local folder scan complete', `+${res.added.length} newly indexed · ${res.total} total asset(s)`);
      onImported();
      onClose();
    } catch (err) {
      onNotify('error', 'Scan failed', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import or Scan Local Models"
      subtitle="Register pre-existing weights from disk for immediate offline use. SafeTensors is the default and preferred format."
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#232C3A]">
          <div className="text-xs text-[#8B99AB]">
            Scan <span className="font-mono text-[#CBD5E1]">./data/models/&lt;type&gt;/</span> for newly placed weight files.
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleScanDisk}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#181F2A] border border-[#2A3444] text-[#E6EDF5] hover:bg-[#1E2633] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FolderSearch className="w-4 h-4 text-[#E5A93B]" />
            Scan Local Folder
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="flex items-center justify-center gap-2 px-4 py-4 rounded-lg border border-dashed border-[#334155] bg-[#0D1117] hover:border-[#E5A93B]/60 transition-colors cursor-pointer text-xs text-[#CBD5E1]">
            <Upload className="w-4 h-4 text-[#E5A93B]" />
            <span>{selectedFile ? selectedFile.name : 'Select a local model file (optional — or enter metadata below)'}</span>
            <input
              type="file"
              accept=".safetensors,.gguf,.ckpt,.pt,.pth,.bin"
              className="hidden"
              onChange={(e) => handleFilePick(e.target.files?.[0])}
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Display name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Juggernaut XL v9"
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5] focus:border-[#E5A93B]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Weight filename</span>
              <input
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="juggernautXL_v9.safetensors"
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm font-mono text-[#E6EDF5] focus:border-[#E5A93B]"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Type</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as ModelType)}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
              >
                {MODEL_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Base model</span>
              <select
                value={baseModel}
                onChange={(e) => setBaseModel(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
              >
                {BASE_MODELS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Format</span>
              <select
                value={format}
                onChange={(e) => {
                  setFormat(e.target.value as WeightFormat);
                  setPickleConfirmed(false);
                }}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
              >
                {FORMATS.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-[#8B99AB]">Size (MB)</span>
              <input
                type="number"
                min={1}
                value={fileSizeMb}
                onChange={(e) => setFileSizeMb(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-[#8B99AB]">Activation / trigger words (comma-separated, optional)</span>
            <input
              value={triggerWords}
              onChange={(e) => setTriggerWords(e.target.value)}
              placeholder="cinematic lighting, analog grain"
              className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] text-sm text-[#E6EDF5]"
            />
          </label>

          {isLegacyPickle && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs space-y-2">
              <div className="flex items-start gap-2 text-amber-300 font-medium">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {blockLegacyPickle
                    ? 'Legacy pickle-based formats (.ckpt, .pt, .bin) are blocked by Settings.'
                    : 'Security Warning: Legacy pickle formats (.ckpt, .pt, .bin) can execute arbitrary code when deserialized.'}
                </span>
              </div>
              {!blockLegacyPickle && (
                <label className="flex items-center gap-2 text-[#E6EDF5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pickleConfirmed}
                    onChange={(e) => setPickleConfirmed(e.target.checked)}
                    className="rounded"
                  />
                  <span>I understand the risk and confirm importing this legacy pickle file.</span>
                </label>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-[#8B99AB] hover:text-[#E6EDF5] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || (isLegacyPickle && (blockLegacyPickle || !pickleConfirmed))}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] hover:bg-[#F0BA52] transition-colors cursor-pointer disabled:opacity-45"
            >
              {busy ? 'Importing…' : 'Register Local Asset'}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
