import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  HardDrive,
  Cpu,
  Download,
  Upload,
  Trash2,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import type {
  HardwareTelemetry,
  LogEntry,
  OffloadStrategy,
  SecretProvider,
  SecretStatus,
  StudioSettings,
} from '../types/studio';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';

export function SettingsView({
  settings,
  secrets,
  telemetry,
  onReload,
  onNotify,
}: {
  settings: StudioSettings;
  secrets: SecretStatus[];
  telemetry: HardwareTelemetry;
  onReload: () => Promise<void>;
  onNotify: (kind: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void;
}) {
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [secretInputs, setSecretInputs] = useState<Partial<Record<SecretProvider, string>>>({});
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logCategory, setLogCategory] = useState('all');

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const loadLogs = async (cat = logCategory) => {
    try {
      const res = await api.getLogs(cat);
      setLogs(res.logs);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadLogs(logCategory);
  }, [logCategory]);

  const saveSettings = async (patch: Partial<StudioSettings>) => {
    try {
      const next = { ...draft, ...patch };
      setDraft(next);
      await api.updateSettings(patch);
      await onReload();
      onNotify('success', 'Settings saved');
    } catch (err) {
      onNotify('error', 'Failed to save settings', err instanceof Error ? err.message : String(err));
    }
  };

  const saveSecret = async (provider: SecretProvider) => {
    try {
      const val = secretInputs[provider] || '';
      await api.setSecret(provider, val);
      setSecretInputs((s) => ({ ...s, [provider]: '' }));
      await onReload();
      onNotify('success', val.trim() ? 'Credential encrypted at rest' : 'Credential cleared');
    } catch (err) {
      onNotify('error', 'Credential update failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleRestore = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      await api.restoreBackup(parsed);
      await onReload();
      onNotify('success', 'Backup restored', 'Encrypted API keys are never overwritten by portable backups.');
    } catch (err) {
      onNotify('error', 'Restore failed', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 space-y-8 max-w-5xl">
      <div className="border-b border-[#232C3A] pb-4">
        <h1 className="text-xl font-semibold text-[#E6EDF5]">Settings</h1>
        <p className="text-xs text-[#8B99AB] mt-1">
          Local-first configuration, encrypted API keys, RTX 3080 8 GB memory profile, backups, and redacted diagnostics.
        </p>
      </div>

      {/* Hardware & Memory Profile */}
      <section className="space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF5]">
          <Cpu className="w-4 h-4 text-[#E5A93B]" /> Hardware & Memory Profile
        </div>
        <div className="rounded-xl border border-[#232C3A] bg-[#131922] p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-4 border-b border-[#232C3A]">
            <div>
              <div className="text-[#8B99AB]">Target GPU</div>
              <div className="text-[#E6EDF5] font-medium mt-0.5">{telemetry.targetGpu}</div>
            </div>
            <div>
              <div className="text-[#8B99AB]">Host Memory</div>
              <div className="font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                {telemetry.hostRamUsedGb} / {telemetry.hostRamTotalGb} GB RAM
              </div>
            </div>
            <div>
              <div className="text-[#8B99AB]">Disk Available</div>
              <div className="font-mono tabular-nums text-[#E6EDF5] mt-0.5">
                {telemetry.diskFreeGb !== null ? `${telemetry.diskFreeGb} GB free` : '—'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1">
              <span className="text-[#8B99AB]">Default Offload Strategy</span>
              <select
                value={draft.memoryProfile}
                onChange={(e) => void saveSettings({ memoryProfile: e.target.value as OffloadStrategy })}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0D1117] border border-[#232C3A] text-[#E6EDF5]"
              >
                <option value="Auto">Auto</option>
                <option value="Balanced 8GB">Balanced 8GB</option>
                <option value="Aggressive Offload">Aggressive Offload</option>
                <option value="Max Quality">Max Quality</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[#8B99AB]">Idle VRAM Unload (sec)</span>
              <input
                type="number"
                min={30}
                value={draft.idleVramUnloadSec}
                onChange={(e) => void saveSettings({ idleVramUnloadSec: Number(e.target.value) || 300 })}
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="flex items-end h-9 gap-2 text-[#CBD5E1] pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.defaultTiledVae}
                onChange={(e) => void saveSettings({ defaultTiledVae: e.target.checked })}
              />
              Enable Tiled VAE by default
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#8B99AB] flex-1 min-w-[220px]">{telemetry.cudaNote}</p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.probeCuda();
                    await onReload();
                    const st = (res.probe as { status?: string; gpuName?: string; reason?: string }).status;
                    if (st === 'ready') {
                      onNotify('success', 'CUDA Worker Ready', String((res.probe as { gpuName?: string }).gpuName || 'NVIDIA CUDA'));
                    } else {
                      onNotify('warning', 'CUDA Worker not ready', String((res.probe as { reason?: string }).reason || 'Run setup-cuda.ps1'));
                    }
                  } catch (err) {
                    onNotify('error', 'CUDA probe failed', err instanceof Error ? err.message : String(err));
                  }
                }}
                className="h-8 px-3 rounded-lg border border-[#2A3444] bg-[#181F2A] text-xs text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
              >
                Check CUDA
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.unloadCuda();
                  await onReload();
                  onNotify('info', 'VRAM unload signal sent');
                }}
                className="h-8 px-3 rounded-lg border border-[#2A3444] text-xs text-[#8B99AB] hover:text-[#E6EDF5] cursor-pointer"
              >
                Unload VRAM
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Encrypted API Keys */}
      <section className="space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF5]">
          <KeyRound className="w-4 h-4 text-[#E5A93B]" /> Encrypted API Keys
        </div>
        <div className="rounded-xl border border-[#232C3A] bg-[#131922] p-5 space-y-3 text-xs">
          <p className="text-[#8B99AB]">
            Credentials are encrypted at rest with AES-256-GCM (local machine key; Windows DPAPI / Credential Manager equivalent on desktop builds) and automatically redacted from logs.
          </p>
          <div className="divide-y divide-[#232C3A]">
            {secrets.map((sec) => (
              <div key={sec.provider} className="py-3 flex flex-wrap items-center gap-3">
                <div className="w-44 shrink-0">
                  <div className="font-medium text-[#E6EDF5]">{sec.label}</div>
                  <div className="text-[11px] font-mono text-[#8B99AB]">
                    {sec.configured ? `Saved (${sec.maskedHint})` : 'Not configured'}
                  </div>
                </div>
                <input
                  type="password"
                  value={secretInputs[sec.provider] || ''}
                  onChange={(e) => setSecretInputs((s) => ({ ...s, [sec.provider]: e.target.value }))}
                  placeholder={sec.configured ? 'Enter new key to replace…' : 'Paste API key / Bearer token…'}
                  className="flex-1 min-w-[200px] h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] font-mono text-[#E6EDF5]"
                />
                <button
                  type="button"
                  onClick={() => void saveSecret(sec.provider)}
                  className="h-9 px-3.5 rounded-lg bg-[#E5A93B] text-[#0D1117] font-semibold cursor-pointer"
                >
                  Save
                </button>
                {sec.configured && (
                  <button
                    type="button"
                    onClick={() => {
                      setSecretInputs((s) => ({ ...s, [sec.provider]: '' }));
                      void api.setSecret(sec.provider, '').then(() => onReload());
                    }}
                    className="h-9 px-2.5 rounded-lg border border-[#2A3444] text-[#8B99AB] hover:text-rose-400 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Storage, Security & Download Engine */}
      <section className="space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF5]">
          <HardDrive className="w-4 h-4 text-[#E5A93B]" /> Storage, Downloads & Safety Policies
        </div>
        <div className="rounded-xl border border-[#232C3A] bg-[#131922] p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className="text-[#8B99AB]">Models Directory (portable relative)</span>
              <div className="mt-1 font-mono text-[11px] bg-[#0D1117] border border-[#232C3A] rounded px-3 py-2 text-[#CBD5E1] break-all">
                {draft.modelsRootPath}
              </div>
            </div>
            <div>
              <span className="text-[#8B99AB]">Gallery Directory (portable relative)</span>
              <div className="mt-1 font-mono text-[11px] bg-[#0D1117] border border-[#232C3A] rounded px-3 py-2 text-[#CBD5E1] break-all">
                {draft.galleryPath}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1">
              <span className="text-[#8B99AB]">Max Concurrent Downloads</span>
              <input
                type="number"
                min={1}
                max={6}
                value={draft.maxConcurrentDownloads}
                onChange={(e) => void saveSettings({ maxConcurrentDownloads: Math.max(1, Math.min(6, Number(e.target.value) || 2)) })}
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[#8B99AB]">Free Disk Safety Buffer (GB)</span>
              <input
                type="number"
                min={1}
                max={50}
                value={draft.minFreeDiskBufferGb}
                onChange={(e) => void saveSettings({ minFreeDiskBufferGb: Math.max(1, Number(e.target.value) || 2) })}
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[#8B99AB]">Thumbnail Cache Limit (MB)</span>
              <input
                type="number"
                min={64}
                max={8192}
                value={draft.thumbnailCacheMaxMb}
                onChange={(e) => void saveSettings({ thumbnailCacheMaxMb: Number(e.target.value) || 512 })}
                className="w-full h-9 px-3 rounded-lg bg-[#0D1117] border border-[#232C3A] font-mono tabular-nums text-[#E6EDF5]"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#232C3A]">
            <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.blockLegacyPickle}
                onChange={(e) => void saveSettings({ blockLegacyPickle: e.target.checked })}
              />
              Block legacy pickle weight formats (.ckpt, .pt, .bin) completely
            </label>

            <button
              type="button"
              onClick={async () => {
                const res = await api.purgeCache();
                await onReload();
                onNotify('info', `Purged ${res.removed} cached thumbnail(s)`);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2A3444] text-[#CBD5E1] hover:bg-[#1E2633] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Purge Cache ({formatBytes(telemetry.thumbnailCacheBytes)})
            </button>
          </div>
        </div>
      </section>

      {/* Backups */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#E6EDF5]">Portable Backups</h2>
          <div className="flex items-center gap-2">
            <a
              href="/api/backup/export"
              download="v01-studio-backup.json"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#2A3444] bg-[#131922] text-xs text-[#E6EDF5] hover:bg-[#1E2633]"
            >
              <Download className="w-3.5 h-3.5" /> Export Backup
            </a>
            <label className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#2A3444] bg-[#131922] text-xs text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Restore Backup
              <input type="file" accept="application/json" className="hidden" onChange={(e) => void handleRestore(e.target.files?.[0])} />
            </label>
          </div>
        </div>
      </section>

      {/* Local Diagnostics & Redacted Log Viewer */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#E6EDF5]">Local Diagnostics & Redacted Logs</h2>
          <div className="flex items-center gap-2 text-xs">
            <select
              value={logCategory}
              onChange={(e) => setLogCategory(e.target.value)}
              className="h-8 px-2 rounded bg-[#131922] border border-[#232C3A] text-[#E6EDF5]"
            >
              <option value="all">All categories</option>
              <option value="inference">Inference</option>
              <option value="download">Downloads</option>
              <option value="api">Civitai API</option>
              <option value="storage">Storage</option>
              <option value="security">Security</option>
            </select>
            <button
              type="button"
              onClick={() => void loadLogs(logCategory)}
              className="h-8 px-2.5 rounded border border-[#2A3444] text-[#CBD5E1] hover:bg-[#1E2633] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
            <button
              type="button"
              onClick={async () => {
                await api.clearLogs();
                setLogs([]);
              }}
              className="h-8 px-2.5 rounded border border-[#2A3444] text-[#8B99AB] hover:text-rose-400 cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
        <div className="rounded-xl border border-[#232C3A] bg-[#090C10] p-3 max-h-60 overflow-y-auto font-mono text-[11px] space-y-1">
          {logs.length === 0 ? (
            <div className="text-[#64748B] py-4 text-center">No log entries recorded yet.</div>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="flex gap-2 leading-relaxed">
                <span className="text-[#64748B] shrink-0">{l.timestamp.slice(11, 19)}</span>
                <span
                  className={`shrink-0 ${
                    l.level === 'error' ? 'text-rose-400' : l.level === 'warn' ? 'text-amber-400' : 'text-[#8B99AB]'
                  }`}
                >
                  [{l.category}]
                </span>
                <span className="text-[#CBD5E1] break-words">{l.message}</span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Concise Legal & Licensing Notice */}
      <footer className="rounded-xl border border-[#232C3A] bg-[#131922] px-4 py-3 flex items-start gap-2.5 text-xs text-[#8B99AB]">
        <ShieldCheck className="w-4 h-4 text-[#E5A93B] shrink-0 mt-0.5" />
        <span>
          Users are solely responsible for lawful local usage and compliance with applicable model licenses and redistribution terms.
        </span>
      </footer>
    </div>
  );
}
