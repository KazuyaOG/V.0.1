import React from 'react';
import {
  Wand2,
  Compass,
  BookOpen,
  HardDrive,
  Images,
  Download,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { NavSection } from '../types/studio';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'generate', label: 'Generate', icon: Wand2 },
  { id: 'modelhub', label: 'Modelhub', icon: Compass },
  { id: 'prompthub', label: 'Prompthub', icon: BookOpen },
  { id: 'library', label: 'Model Library', icon: HardDrive },
  { id: 'gallery', label: 'Gallery', icon: Images },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  active,
  collapsed,
  onSelect,
  onToggleCollapse,
  activeDownloadCount,
  modelCount,
}: {
  active: NavSection;
  collapsed: boolean;
  onSelect: (section: NavSection) => void;
  onToggleCollapse: () => void;
  activeDownloadCount: number;
  modelCount: number;
}) {
  return (
    <aside
      className={`shrink-0 h-full bg-[#131922] border-r border-[#232C3A] flex flex-col transition-[width] duration-200 ${
        collapsed ? 'w-[60px]' : 'w-[220px]'
      }`}
    >
      {/* Brand header */}
      <div className={`h-14 flex items-center border-b border-[#232C3A] shrink-0 ${collapsed ? 'justify-center px-2' : 'justify-between px-4'}`}>
        {!collapsed && (
          <span className="font-display text-base font-bold tracking-tight text-[#E6EDF5] whitespace-nowrap truncate">
            V.0.1 Studio
          </span>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand navigation sidebar' : 'Collapse navigation sidebar'}
          className="p-1.5 rounded-md text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#1E2633] transition-colors cursor-pointer shrink-0"
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      {/* Navigation items */}
      <nav aria-label="Primary studio modules" className="flex-1 py-3 px-2 space-y-0.5 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          const count =
            item.id === 'downloads' && activeDownloadCount > 0
              ? activeDownloadCount
              : item.id === 'library' && modelCount > 0
              ? modelCount
              : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              title={collapsed ? item.label : undefined}
              className={`w-full flex items-center gap-3 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                collapsed ? 'justify-center h-10 px-0' : 'h-10 px-3'
              } ${
                isActive
                  ? 'bg-[#E5A93B]/14 text-[#E5A93B]'
                  : 'text-[#8B99AB] hover:text-[#E6EDF5] hover:bg-[#181F2A]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
              {!collapsed && count !== null && (
                <span className="font-mono text-xs tabular-nums text-[#8B99AB]">{count}</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Subtle offline hardware footer */}
      {!collapsed && (
        <div className="px-4 py-3 border-t border-[#232C3A] text-xs text-[#8B99AB] space-y-1">
          <div className="font-medium text-[#CBD5E1] truncate">RTX 3080 Profile</div>
          <div className="font-mono tabular-nums">8 GB VRAM · 32 GB RAM</div>
        </div>
      )}
    </aside>
  );
}
