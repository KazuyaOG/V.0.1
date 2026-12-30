import React from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  kind: 'success' | 'warning' | 'error' | 'info';
  title: string;
  detail?: string;
}

export function ToastHost({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-full max-w-sm pointer-events-none"
    >
      {toasts.map((t) => {
        const Icon =
          t.kind === 'success'
            ? CheckCircle2
            : t.kind === 'warning'
            ? AlertTriangle
            : t.kind === 'error'
            ? XCircle
            : Info;
        const accent =
          t.kind === 'success'
            ? 'text-emerald-400'
            : t.kind === 'warning'
            ? 'text-amber-400'
            : t.kind === 'error'
            ? 'text-rose-400'
            : 'text-[#E5A93B]';
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-3 bg-[#181F2A] border border-[#2A3444] rounded-lg px-4 py-3 shadow-lg text-sm"
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${accent}`} />
            <div className="flex-1 min-w-0">
              <div className="font-medium text-[#E6EDF5] leading-snug">{t.title}</div>
              {t.detail && (
                <div className="text-xs text-[#8B99AB] mt-0.5 break-words">{t.detail}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-[#8B99AB] hover:text-[#E6EDF5] p-0.5 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
