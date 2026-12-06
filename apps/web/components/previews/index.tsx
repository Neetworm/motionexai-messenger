'use client';

import type { WorkspaceSummary } from '@motionexai/contracts';
import type { WorkspaceData } from '@/lib/workspace-data';
import { MeetingsPreview } from './meetings';
import { NotificationsPreview } from './notifications';
import { SettingsPreview } from './settings';
import { DesktopPreview } from './desktop';
import { FilesPreview } from './files';
import { FilesWorkspace } from '@/components/files/files-workspace';
import { SearchPreview } from './search';
import { SearchWorkspace } from '@/components/search/search-workspace';
import { PreviewNotice } from './common';
import type { SearchTarget } from './search-model';

export { MeetingsPreview, NotificationsPreview, SettingsPreview, DesktopPreview, FilesPreview, SearchPreview };
export const previewPages = ['meetings', 'notifications', 'settings', 'desktop', 'files', 'search'] as const;
export type PreviewPage = (typeof previewPages)[number];
export type PreviewNavigation = PreviewPage | SearchTarget | 'messages';
export function isPreviewPage(page: string): page is PreviewPage {
  return (previewPages as readonly string[]).includes(page);
}

export interface PreviewWorkspaceProps {
  page: PreviewPage;
  data: WorkspaceData;
  workspace: WorkspaceSummary;
  navigate: (page: PreviewNavigation) => void;
  onChannel: (id: string) => void;
  onSwitchWorkspace: () => void;
  onConversation: (id: string) => void;
  onEmployee: (id: string) => void;
  onStructure: (page: 'departments' | 'teams', id: string) => void;
}

/** Mount inside the existing verified shell data branch. No auth or API changes. */
export function PreviewWorkspace(props: PreviewWorkspaceProps) {
  const { data, workspace, page } = props;
  if (data.self.tenantId !== workspace.tenantId || data.self.status !== 'active') return <PreviewNotice>Verified workspace data is unavailable. Refresh the workspace before continuing.</PreviewNotice>;
  // Key on identity, workspace, role and page to discard all local rehearsal state.
  return <PreviewContent key={`${data.self.userId}:${workspace.tenantId}:${data.self.role}:${page}`} {...props}/>;
}
function PreviewContent({ page, data, workspace, navigate, onChannel, onSwitchWorkspace, onConversation, onEmployee, onStructure }: PreviewWorkspaceProps) {
  switch (page) {
    case 'meetings': return <MeetingsPreview/>;
    case 'notifications': return <NotificationsPreview onSettings={() => navigate('settings')}/>;
    case 'settings': return <SettingsPreview self={data.self} workspace={workspace} onSwitchWorkspace={onSwitchWorkspace}/>;
    case 'desktop': return <DesktopPreview onMessages={() => navigate('messages')}/>;
    case 'files': return <FilesWorkspace/>;
    case 'search': return <SearchWorkspace selfMembershipId={data.self.membershipId} onNavigate={navigate} onChannel={onChannel} onConversation={onConversation} onEmployee={onEmployee} onStructure={onStructure}/>;
  }
}
