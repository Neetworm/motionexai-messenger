'use client';

/**
 * Left navigation sidebar — workspace switcher, primary navigation, search,
 * channels/DM entries, unread indicators, and the user profile at the bottom.
 */
import * as React from 'react';
import {
  Hash,
  MessageSquare,
  Users,
  Search,
  Plus,
  Check,
  LogOut,
  Loader2,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-provider';
import {
  Avatar,
  Badge,
  Button,
  getInitials,
} from '@motionexai/ui';

/** A channel or DM entry shown in the sidebar. */
interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly type: 'channel' | 'dm';
  readonly unread?: boolean;
}

export interface NavSidebarProps {
  activeId: string | null;
  onSelect: (item: NavItem) => void;
  onOpenSearch: () => void;
  onOpenMobile: () => void;
}

/** Static channel list for the pilot. Backend messaging is not yet wired;
 *  these are UI-ready placeholders, clearly not persisted data. */
const PILOT_CHANNELS: NavItem[] = [
  { id: 'general', label: 'general', type: 'channel' },
  { id: 'announcements', label: 'announcements', type: 'channel', unread: true },
  { id: 'engineering', label: 'engineering', type: 'channel' },
  { id: 'design', label: 'design', type: 'channel' },
];

export function NavSidebar({ activeId, onSelect, onOpenSearch, onOpenMobile }: NavSidebarProps) {
  const { activeWorkspace, workspaces, switchWorkspace, switchId, identity, signOut } = useAuth();
  const [switcherOpen, setSwitcherOpen] = React.useState(false);

  return (
    <aside className="flex h-full w-64 flex-col border-r border-border bg-card">
      {/* Workspace switcher */}
      <div className="relative border-b border-border">
        <button
          type="button"
          onClick={() => setSwitcherOpen((o) => !o)}
          className="flex w-full items-center gap-2 px-3 py-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {switchId ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : (
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
              {getInitials(activeWorkspace?.name ?? '?')}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{activeWorkspace?.name ?? 'Select workspace'}</p>
            <p className="truncate text-xs text-muted-foreground">{activeWorkspace?.slug}</p>
          </div>
        </button>

        {switcherOpen ? (
          <div className="absolute left-2 right-2 top-full z-20 mt-1 animate-fade-in overflow-hidden rounded-lg border border-border bg-card shadow-lg">
            <div className="max-h-60 overflow-y-auto scroll-thin py-1">
              {workspaces.length === 0 ? (
                <p className="px-3 py-2 text-xs text-muted-foreground">No workspaces available.</p>
              ) : (
                workspaces.map((w) => (
                  <button
                    key={w.tenantId}
                    type="button"
                    onClick={() => {
                      setSwitcherOpen(false);
                      if (w.tenantId !== activeWorkspace?.tenantId) {
                        void switchWorkspace(w.tenantId);
                      }
                    }}
                    disabled={switchId === w.tenantId}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent disabled:opacity-60 ${
                      w.tenantId === activeWorkspace?.tenantId ? 'bg-accent' : ''
                    }`}
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-secondary text-xs font-medium text-secondary-foreground">
                      {getInitials(w.name)}
                    </span>
                    <span className="flex-1 truncate">{w.name}</span>
                    {w.role ? <Badge variant="muted">{w.role}</Badge> : null}
                  </button>
                ))
              )}
            </div>
          </div>
        ) : null}
      </div>

      {/* Search */}
      <div className="px-3 pt-3">
        <button
          type="button"
          onClick={onOpenSearch}
          className="flex w-full items-center gap-2 rounded-lg border border-input bg-background px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <Search className="h-4 w-4" />
          <span>Search</span>
        </button>
      </div>

      {/* Channels */}
      <nav className="mt-3 flex-1 overflow-y-auto scroll-thin px-3">
        <div className="mb-1 flex items-center justify-between px-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Channels
          </span>
          <button
            type="button"
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Add channel"
            disabled
            title="Channel creation is not yet available"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <ul className="space-y-0.5">
          {PILOT_CHANNELS.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onSelect(c)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  activeId === c.id ? 'bg-accent text-foreground' : ''
                }`}
              >
                <Hash className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">{c.label}</span>
                {c.unread ? (
                  <span className="h-2 w-2 rounded-full bg-primary" aria-label="Unread" />
                ) : null}
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-4 mb-1 px-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Direct messages
          </span>
        </div>
        <ul className="space-y-0.5">
          <li>
            <button
              type="button"
              onClick={() =>
                onSelect({ id: 'team-lead', label: 'Team Lead', type: 'dm' })
              }
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                activeId === 'team-lead' ? 'bg-accent text-foreground' : ''
              }`}
            >
              <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="flex-1 truncate">Team Lead</span>
            </button>
          </li>
        </ul>
      </nav>

      {/* Bottom: profile + logout */}
      <div className="border-t border-border p-3">
        <div className="flex items-center gap-2">
          {identity ? (
            <Avatar className="h-8 w-8">{getInitials(identity.displayName)}</Avatar>
          ) : null}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{identity?.displayName ?? 'You'}</p>
            <p className="truncate text-xs text-muted-foreground">
              {identity?.email ?? 'Signed in'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}

/** Mobile wrapper: renders the sidebar as a slide-in drawer. */
export function MobileNavDrawer({
  open,
  onClose,
  activeId,
  onSelect,
  onOpenSearch,
}: {
  open: boolean;
  onClose: () => void;
  activeId: string | null;
  onSelect: (item: NavItem) => void;
  onOpenSearch: () => void;
}) {
  return (
    <div className={`fixed inset-0 z-50 lg:hidden ${open ? 'block' : 'hidden'}`}>
      <div
        className="absolute inset-0 bg-black/30 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="absolute left-0 top-0 h-full animate-slide-in">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-2 top-2 z-10 rounded-md p-1.5 text-muted-foreground hover:bg-accent"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
        <NavSidebar
          activeId={activeId}
          onSelect={(item) => {
            onSelect(item);
            onClose();
          }}
          onOpenSearch={() => {
            onOpenSearch();
            onClose();
          }}
          onOpenMobile={onClose}
        />
      </div>
    </div>
  );
}

/** Header button to open the mobile nav drawer. */
export function MobileNavTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
      aria-label="Open navigation"
    >
      <Menu className="h-5 w-5" />
    </button>
  );
}

export type { NavItem };
