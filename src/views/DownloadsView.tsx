import React from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Info,
  Search,
} from 'lucide-react';
import type { DownloadItem } from '../types/studio';
import { formatBytes, formatEta, formatSpeed } from '../lib/format';

export function DownloadsView({
  downloads,
  maxConcurrent,
  diskBufferGb,
  onPause,
  onResume,
  onRetry,
  onCancel,
  onOpenModelhub,
}: {
  downloads: DownloadItem[];
  maxConcurrent: number;
  diskBufferGb: number;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
  onOpenModelhub: () => void;
}) {
  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#232C3A] pb-4">
        <div>
          <h1 className="text-xl font-semibold text-[#E6EDF5]">Downloads</h1>
          <p className="text-xs text-[#8B99AB] mt-1">
            Atomic <span className="font-mono">.part</span> streaming · SHA-256 checksum verification · Max concurrent: <span className="font-mono tabular-nums text-[#CBD5E1]">{maxConcurrent}</span> · Disk safety buffer: <span className="font-mono tabular-nums text-[#CBD5E1]">{diskBufferGb} GB</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenModelhub}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#E5A93B] text-[#0D1117] hover:bg-[#F0BA52] cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" /> Browse Modelhub
        </button>
      </div>

      {downloads.length === 0 ? (
        <div className="py-20 text-center space-y-2">
          <div className="text-sm font-medium text-[#CBD5E1]">No transfers in queue</div>
          <p className="text-xs text-[#8B99AB]">
            Queue assets from Modelhub using Download & Prepare or Download & Use.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {downloads.map((item) => {
            const pct =
              item.expectedSize > 0
                ? Math.min(100, Math.round((item.downloadedBytes / item.expectedSize) * 100))
                : item.state === 'Completed'
                ? 100
                : 0;
            const isRunning = item.state === 'Downloading' || item.state === 'Connecting';

            return (
              <div
                key={item.id}
                className="rounded-xl border border-[#232C3A] bg-[#131922] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#E6EDF5] truncate">{item.modelName}</div>
                    <div className="text-xs text-[#8B99AB] font-mono mt-0.5 truncate">
                      {item.fileName} · {item.type} · {item.baseModel} · {item.actionMode === 'use' ? 'Download & Use' : 'Download & Prepare'}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${
                      item.state === 'Completed'
                        ? 'text-emerald-400'
                        : item.state === 'Failed'
                        ? 'text-rose-400'
                        : item.state === 'Paused'
                        ? 'text-amber-400'
                        : 'text-[#E5A93B]'
                    }`}
                  >
                    {item.state === 'Completed' && <CheckCircle2 className="w-3.5 h-3.5" />}
                    {item.state === 'Failed' && <AlertTriangle className="w-3.5 h-3.5" />}
                    {item.state}
                  </span>
                </div>

                <div className="h-2 rounded-full bg-[#0D1117] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      item.state === 'Failed' ? 'bg-rose-500' : item.state === 'Completed' ? 'bg-emerald-500' : 'bg-[#E5A93B]'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums text-[#8B99AB]">
                  <span>
                    {formatBytes(item.downloadedBytes)}
                    {item.expectedSize > 0 ? ` / ${formatBytes(item.expectedSize)}` : ''} ({pct}%)
                  </span>
                  <span>
                    {isRunning ? `${formatSpeed(item.speedBytesPerSec)} · ETA ${formatEta(item.etaSec)}` : item.supportsRange ? 'Accept-Ranges: bytes' : 'Non-resumable stream'}
                  </span>
                </div>

                {item.sha256Actual && (
                  <div className="text-[11px] font-mono text-[#8B99AB] truncate">
                    SHA-256 verified: <span className="text-emerald-400">{item.sha256Actual}</span>
                  </div>
                )}

                {item.error && (
                  <div className="text-xs text-rose-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{item.error}</span>
                  </div>
                )}

                {item.advisories.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-[#232C3A]">
                    {item.advisories.map((adv) => (
                      <div key={adv.id} className="text-xs flex items-start gap-2 text-[#CBD5E1]">
                        {adv.severity === 'missing' || adv.severity === 'warning' ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        ) : (
                          <Info className="w-3.5 h-3.5 text-[#8B99AB] shrink-0 mt-0.5" />
                        )}
                        <div>
                          <span className="font-medium">{adv.title}:</span>{' '}
                          <span className="text-[#8B99AB]">{adv.description}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  {isRunning && item.supportsRange && (
                    <button
                      type="button"
                      onClick={() => onPause(item.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2A3444] text-xs text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
                    >
                      <Pause className="w-3.5 h-3.5" /> Pause
                    </button>
                  )}
                  {item.state === 'Paused' && item.supportsRange && (
                    <button
                      type="button"
                      onClick={() => onResume(item.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E5A93B]/15 text-xs text-[#E5A93B] hover:bg-[#E5A93B]/25 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" /> Continue
                    </button>
                  )}
                  {(item.state === 'Failed' || item.state === 'Cancelled') && (
                    <button
                      type="button"
                      onClick={() => onRetry(item.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E5A93B]/15 text-xs text-[#E5A93B] hover:bg-[#E5A93B]/25 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onCancel(item.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2A3444] text-xs text-[#8B99AB] hover:text-rose-400 hover:border-rose-500/40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> {item.state === 'Completed' ? 'Remove' : 'Delete / Cancel'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
