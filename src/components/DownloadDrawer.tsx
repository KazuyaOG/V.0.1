import React from 'react';
import {
  PanelRightClose,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  ArrowUpRight,
  AlertTriangle,
} from 'lucide-react';
import type { DownloadItem } from '../types/studio';
import { formatBytes, formatEta, formatSpeed } from '../lib/format';

export function DownloadDrawer({
  open,
  downloads,
  onClose,
  onOpenFullView,
  onPause,
  onResume,
  onRetry,
  onCancel,
}: {
  open: boolean;
  downloads: DownloadItem[];
  onClose: () => void;
  onOpenFullView: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  if (!open) return null;

  const active = downloads.filter((d) =>
    ['Queued', 'Connecting', 'Downloading', 'Paused', 'Verifying', 'Installing', 'Resolving Dependencies'].includes(d.state)
  );
  const recent = downloads.filter((d) => ['Completed', 'Failed', 'Cancelled'].includes(d.state)).slice(0, 6);

  return (
    <aside
      aria-label="Download manager drawer"
      className="shrink-0 w-[320px] h-full bg-[#131922] border-l border-[#232C3A] flex flex-col overflow-hidden"
    >
      <div className="h-14 px-4 border-b border-[#232C3A] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#E6EDF5] truncate">Download Manager</div>
          <div className="text-xs text-[#8B99AB] font-mono tabular-nums">
            {active.length} active · {downloads.length} total
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onOpenFullView}
            title="Open full Downloads view"
            className="p-1.5 rounded-md text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
          >
            <ArrowUpRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Collapse Download Manager"
            aria-label="Collapse Download Manager"
            className="p-1.5 rounded-md text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633] cursor-pointer"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {downloads.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs text-[#8B99AB] space-y-1">
            <div className="text-sm font-medium text-[#CBD5E1]">Transfer queue is empty</div>
            <p>Assets queued from Modelhub stream here to temporary .part files with SHA-256 verification.</p>
          </div>
        ) : (
          <>
            {active.map((item) => (
              <DrawerDownloadRow
                key={item.id}
                item={item}
                onPause={onPause}
                onResume={onResume}
                onRetry={onRetry}
                onCancel={onCancel}
              />
            ))}
            {recent.length > 0 && (
              <div className="pt-2 border-t border-[#232C3A] space-y-2">
                <div className="text-xs font-medium text-[#8B99AB] px-1">Recent</div>
                {recent.map((item) => (
                  <DrawerDownloadRow
                    key={item.id}
                    item={item}
                    onPause={onPause}
                    onResume={onResume}
                    onRetry={onRetry}
                    onCancel={onCancel}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

function DrawerDownloadRow({
  item,
  onPause,
  onResume,
  onRetry,
  onCancel,
}: {
  item: DownloadItem;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  const pct =
    item.expectedSize > 0
      ? Math.min(100, Math.round((item.downloadedBytes / item.expectedSize) * 100))
      : item.state === 'Completed'
      ? 100
      : 0;

  const isRunning = item.state === 'Downloading' || item.state === 'Connecting';
  const stateTone =
    item.state === 'Completed'
      ? 'text-emerald-400'
      : item.state === 'Failed'
      ? 'text-rose-400'
      : item.state === 'Paused'
      ? 'text-amber-400'
      : 'text-[#E5A93B]';

  return (
    <div className="rounded-lg border border-[#232C3A] bg-[#181F2A] p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#E6EDF5] truncate">{item.modelName}</div>
          <div className="text-[11px] text-[#8B99AB] truncate">
            {item.type} · {item.baseModel}
          </div>
        </div>
        <span className={`text-[11px] font-medium shrink-0 ${stateTone}`}>{item.state}</span>
      </div>

      <div className="h-1.5 w-full rounded-full bg-[#0D1117] overflow-hidden">
        <div
          className={`h-full transition-all duration-200 ${
            item.state === 'Failed' ? 'bg-rose-500' : item.state === 'Completed' ? 'bg-emerald-500' : 'bg-[#E5A93B]'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#8B99AB]">
        <span>
          {formatBytes(item.downloadedBytes)}
          {item.expectedSize > 0 ? ` / ${formatBytes(item.expectedSize)}` : ''}
        </span>
        <span>{isRunning ? `${formatSpeed(item.speedBytesPerSec)} · ${formatEta(item.etaSec)}` : `${pct}%`}</span>
      </div>

      {item.error && (
        <div className="text-[11px] text-rose-400 flex items-start gap-1.5 leading-snug">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-words">{item.error}</span>
        </div>
      )}

      <div className="flex items-center justify-end gap-1 pt-0.5">
        {/* Honest resume control: ONLY shown when server advertises Accept-Ranges */}
        {isRunning && item.supportsRange && (
          <button
            type="button"
            onClick={() => onPause(item.id)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[#CBD5E1] hover:bg-[#232C3A] cursor-pointer"
          >
            <Pause className="w-3 h-3" /> Pause
          </button>
        )}
        {item.state === 'Paused' && item.supportsRange && (
          <button
            type="button"
            onClick={() => onResume(item.id)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[#E5A93B] hover:bg-[#232C3A] cursor-pointer"
          >
            <Play className="w-3 h-3" /> Resume
          </button>
        )}
        {(item.state === 'Failed' || item.state === 'Cancelled') && (
          <button
            type="button"
            onClick={() => onRetry(item.id)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[#E5A93B] hover:bg-[#232C3A] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> Retry
          </button>
        )}
        <button
          type="button"
          onClick={() => onCancel(item.id)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[#8B99AB] hover:text-rose-400 hover:bg-[#232C3A] cursor-pointer"
        >
          <Trash2 className="w-3 h-3" /> {item.state === 'Completed' ? 'Clear' : 'Cancel'}
        </button>
      </div>
    </div>
  );
}
