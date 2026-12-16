export const shellPages = [
  'home', 'directory', 'departments', 'teams', 'channels', 'invitations', 'audit', 'announcements', 'tasks',
  'messages', 'meetings', 'notifications', 'desktop', 'settings', 'files', 'search', 'spreadsheets',
] as const;

export type ShellPage = typeof shellPages[number];
export type SelectedShellResource = { type: 'channel' | 'conversation' | 'announcement' | 'task'; id: string };
export type ShellHistoryState = { motionexShell: true; tenantId: string; page: ShellPage; backStack: ShellPage[]; selectedResource: SelectedShellResource | null };
const isSelectedResource = (value: unknown): value is SelectedShellResource => {
  if (!value || typeof value !== 'object') return false;
  const resource = value as Partial<SelectedShellResource>;
  return (resource.type === 'channel' || resource.type === 'conversation' || resource.type === 'announcement' || resource.type === 'task')
    && typeof resource.id === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(resource.id);
};

export const isShellPage = (value: unknown): value is ShellPage =>
  typeof value === 'string' && (shellPages as readonly string[]).includes(value);

export function restoreShellNavigation(state: unknown, queryPage: string | null, tenantId: string): Pick<ShellHistoryState, 'page' | 'backStack' | 'selectedResource'> {
  const current = state as Partial<ShellHistoryState> | null;
  const sameWorkspace = current?.motionexShell === true && current.tenantId === tenantId;
  const page = sameWorkspace && isShellPage(current.page)
    ? current.page
    : !current?.motionexShell && isShellPage(queryPage) ? queryPage : 'home';
  const backStack = sameWorkspace && Array.isArray(current.backStack)
    ? current.backStack.filter(isShellPage).slice(-20)
    : [];
  const resource = sameWorkspace && isSelectedResource(current.selectedResource) ? current.selectedResource : null;
  const selectedResource = page === 'messages' && resource?.type === 'conversation'
    || page === 'channels' && resource?.type === 'channel'
    || page === 'announcements' && resource?.type === 'announcement'
    || page === 'tasks' && resource?.type === 'task' ? resource : null;
  return { page, backStack, selectedResource };
}

export function createShellHistoryState(tenantId: string, page: ShellPage, backStack: ShellPage[], selectedResource: SelectedShellResource | null = null): ShellHistoryState {
  const validSelection = isSelectedResource(selectedResource)
    && (page === 'messages' && selectedResource.type === 'conversation' || page === 'channels' && selectedResource.type === 'channel' || page === 'announcements' && selectedResource.type === 'announcement' || page === 'tasks' && selectedResource.type === 'task')
    ? selectedResource : null;
  return { motionexShell: true, tenantId, page, backStack: backStack.slice(-20), selectedResource: validSelection };
}

/** Next.js stores private router fields in history.state; keep them intact. */
export function mergeShellHistoryState(existing: unknown, tenantId: string, page: ShellPage, backStack: ShellPage[], selectedResource: SelectedShellResource | null = null): Record<string, unknown> {
  const frameworkState = existing && typeof existing === 'object' && !Array.isArray(existing)
    ? existing as Record<string, unknown>
    : {};
  return { ...frameworkState, ...createShellHistoryState(tenantId, page, backStack, selectedResource) };
}

export function shellPageHref(currentHref: string, page: ShellPage): string {
  const url = new URL(currentHref);
  url.search = page === 'home' ? '' : `?page=${encodeURIComponent(page)}`;
  return `${url.pathname}${url.search}${url.hash}`;
}
