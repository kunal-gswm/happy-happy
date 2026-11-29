import { Link, NavLink } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  Film,
  FolderOpen,
  History,
  Home,
  Radio,
  Settings,
  Sparkles,
  Tv,
  User,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo.js';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

const NAV_GROUPS = [
  {
    label: 'DISCOVER',
    items: [
      { to: '/', label: 'Home', icon: Home },
      { to: '/movies', label: 'Movies', icon: Film },
      { to: '/series', label: 'TV Shows', icon: Tv },
      { to: '/live-tv', label: 'Live TV', icon: Radio },
      { to: '/anime', label: 'Anime', icon: Sparkles },
      { to: '/discover', label: 'Discover', icon: Compass },
    ],
  },
  {
    label: 'PERSONAL',
    items: [
      { to: '/library', label: 'My Library', icon: FolderOpen },
      { to: '/watchlist', label: 'Watchlist', icon: Bookmark },
      { to: '/continue', label: 'Continue Watching', icon: Clock },
      { to: '/downloads', label: 'Downloads', icon: Download },
      { to: '/history', label: 'History', icon: History },
    ],
  },
  {
    label: 'SYSTEM',
    items: [{ to: '/settings', label: 'Settings', icon: Settings }],
  },
];

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  return (
    <motion.aside
      initial={false}
      animate={{ width: collapsed ? 78 : 250 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="sticky top-0 hidden h-screen shrink-0 flex-col bg-[#14161A] shadow-[6px_0_18px_rgba(0,0,0,0.38)] md:flex z-40"
    >
      {/* Brand Header */}
      <div className="flex h-[72px] items-center justify-between px-4">
        <Link to="/" className="flex items-center overflow-hidden" aria-label="Happy Happy Home">
          {collapsed ? (
            <BrandLogo variant="icon" size="sm" />
          ) : (
            <BrandLogo variant="compact" size="md" />
          )}
        </Link>
        <button
          onClick={onToggle}
          aria-label="Toggle sidebar"
          title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          className="neu-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#A0A5AD] hover:text-[#F0F1F3]"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Grouped Navigation */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-1.5">
            {!collapsed && (
              <div className="px-3 text-[11px] font-semibold tracking-[0.14em] text-[#707782]">
                {group.label}
              </div>
            )}
            <div className="space-y-1">
              {group.items.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'}
                  title={collapsed ? label : undefined}
                  className={({ isActive }) =>
                    `group relative flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-[14px] font-medium transition-all duration-150 ${
                      isActive
                        ? 'neu-raised-sm text-[#F0F1F3]'
                        : 'text-[#A0A5AD] hover:bg-[#1C1F24] hover:text-[#F0F1F3] active:shadow-[inset_3px_3px_8px_rgba(0,0,0,0.45)]'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-[#A8B9D1]" />
                      )}
                      <Icon
                        className={`h-[18px] w-[18px] shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                          isActive ? 'text-[#A8B9D1]' : 'text-[#707782] group-hover:text-[#A0A5AD]'
                        }`}
                      />
                      {!collapsed && <span className="truncate">{label}</span>}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Profile Section */}
      <div className="p-3">
        <Link
          to="/settings"
          title={collapsed ? 'Local Profile & Settings' : undefined}
          className="neu-raised-sm flex items-center gap-3 rounded-[12px] p-2.5 transition-colors hover:bg-[#272C33]"
        >
          <div className="neu-recessed flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#A8B9D1]">
            <User className="h-4 w-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-[#F0F1F3]">Local Profile</div>
              <div className="truncate text-[11px] text-[#707782]">Preferences & System</div>
            </div>
          )}
        </Link>
      </div>
    </motion.aside>
  );
}
