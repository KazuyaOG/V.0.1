import React from 'react';
import { X } from 'lucide-react';

export function Modal({
  open,
  title,
  subtitle,
  widthClass = 'max-w-xl',
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  widthClass?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`w-full ${widthClass} max-h-[88vh] flex flex-col bg-[#131922] border border-[#2A3444] rounded-xl shadow-2xl overflow-hidden`}>
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[#232C3A]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#E6EDF5] truncate">{title}</h2>
            {subtitle && <p className="text-xs text-[#8B99AB] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-md text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}
