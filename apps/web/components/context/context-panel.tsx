'use client';

/**
 * Right context panel — collapsible sections for members, pinned items, files,
 * and channel/conversation info. Includes a meeting entry card.
 *
 * Members and pinned/files data are frontend-ready placeholders; the
 * backend endpoints for these are not yet implemented.
 */
import * as React from 'react';
import {
  Users,
  Pin,
  FileText,
  Info,
  X,
  Video,
  Calendar,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { Avatar, Button, getInitials } from '@motionexai/ui';

type PanelSection = 'members' | 'pinned' | 'files' | 'info';

interface ContextPanelProps {
  channelLabel: string;
  channelType: 'channel' | 'dm';
  open: boolean;
  onClose: () => void;
}

/** Placeholder members for the pilot UI. NOT backend data. */
const PLACEHOLDER_MEMBERS = [
  { name: 'You', isSelf: true },
  { name: 'Team Lead', isSelf: false },
  { name: 'Engineering Bot', isSelf: false },
];

function Section({
  id,
  title,
  icon,
  children,
  defaultOpen = true,
}: {
  id: PanelSection;
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="border-b border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex items-center gap-2">
          {icon}
          {title}
        </span>
        {open ? (
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        )}
      </button>
      {open ? <div className="px-4 pb-3">{children}</div> : null}
    </div>
  );
}

export function ContextPanel({ channelLabel, channelType, open, onClose }: ContextPanelProps) {
  if (!open) return null;

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-border bg-card">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h3 className="text-sm font-semibold">Context</h3>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Close panel"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto scroll-thin">
        {/* Meeting entry card */}
        <div className="border-b border-border p-4">
          <div className="rounded-lg border border-border bg-background p-3">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Video className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">Meetings</p>
                <p className="text-xs text-muted-foreground">Start or join a call</p>
              </div>
            </div>
            <Button variant="outline" className="mt-3 w-full" size="sm" disabled title="Meeting backend not yet connected">
              <Calendar className="h-3.5 w-3.5" />
              New meeting
            </Button>
            <p className="mt-2 text-center text-xs text-muted-foreground">
              LiveKit realtime is not yet wired.
            </p>
          </div>
        </div>

        <Section id="members" title="Members" icon={<Users className="h-4 w-4 text-muted-foreground" />}>
          <ul className="space-y-1">
            {PLACEHOLDER_MEMBERS.map((m) => (
              <li key={m.name} className="flex items-center gap-2 rounded-lg px-1 py-1.5">
                <Avatar className="h-7 w-7">{getInitials(m.name)}</Avatar>
                <span className="text-sm">{m.name}</span>
                {m.isSelf ? (
                  <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    You
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            Member list is a placeholder until the membership API is connected.
          </p>
        </Section>

        <Section id="pinned" title="Pinned" icon={<Pin className="h-4 w-4 text-muted-foreground" />} defaultOpen={false}>
          <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            No pinned items yet.
          </div>
        </Section>

        <Section id="files" title="Files" icon={<FileText className="h-4 w-4 text-muted-foreground" />} defaultOpen={false}>
          <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            No files shared yet.
          </div>
        </Section>

        <Section id="info" title="Info" icon={<Info className="h-4 w-4 text-muted-foreground" />}>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Name</dt>
              <dd className="font-medium">{channelLabel}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Type</dt>
              <dd className="font-medium capitalize">{channelType}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Persistence</dt>
              <dd className="font-medium text-muted-foreground">Pending backend</dd>
            </div>
          </dl>
        </Section>
      </div>
    </aside>
  );
}
