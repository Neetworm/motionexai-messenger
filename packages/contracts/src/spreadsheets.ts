/** Shared API, persistence-view, and realtime contracts for collaborative spreadsheets. */
export type SpreadsheetRole = 'OWNER' | 'EDITOR' | 'VIEWER';
export type SpreadsheetGrantRole = Exclude<SpreadsheetRole, 'OWNER'>;

export interface SpreadsheetSummary {
  id: string;
  title: string;
  ownerMembershipId: string;
  role: SpreadsheetRole;
  updatedAt: string;
  revision: number;
}

export interface SpreadsheetCell {
  row: number;
  column: number;
  input: string;
  version: number;
}

export interface SpreadsheetSnapshot {
  document: SpreadsheetSummary;
  rowCount: number;
  columnCount: number;
  cells: SpreadsheetCell[];
}

export interface SpreadsheetCollaborator {
  membershipId: string;
  displayName: string;
  email?: string;
  role: SpreadsheetRole;
}

export interface SpreadsheetMemberOption {
  membershipId: string;
  displayName: string;
  email?: string;
}

export interface CellEditOperation {
  operationId: string;
  spreadsheetId: string;
  row: number;
  column: number;
  input: string;
  expectedCellVersion: number;
}

export interface CellEditResult {
  operationId: string;
  spreadsheetId: string;
  cell: SpreadsheetCell;
  revision: number;
}

/** Additional authoritative data attached by the production web adapter to a cell conflict. */
export interface SpreadsheetCellConflictDetails { cell: SpreadsheetCell }

export interface SpreadsheetCellUpdatedEvent {
  type: 'cell_updated';
  spreadsheetId: string;
  operationId: string;
  actorMembershipId: string;
  cell: SpreadsheetCell;
  revision: number;
}

export interface SpreadsheetPermissionChangedEvent {
  type: 'permission_changed';
  spreadsheetId: string;
  membershipId: string;
  role: SpreadsheetGrantRole | null;
}

export interface SpreadsheetAccessRevokedEvent {
  type: 'access_revoked';
  spreadsheetId: string;
}

export interface SpreadsheetConnectionStateEvent {
  type: 'connection_state';
  spreadsheetId: string;
  connected: boolean;
  reason?: string;
}

export interface SpreadsheetResynchronizationRequiredEvent {
  type: 'resynchronization_required';
  spreadsheetId: string;
  reason: 'initial_subscription' | 'reconnected' | 'revision_gap';
  expectedRevision: number | null;
  receivedRevision?: number;
}

export interface SpreadsheetResynchronizedEvent {
  type: 'resynchronized';
  spreadsheetId: string;
  snapshot: SpreadsheetSnapshot;
}

export type SpreadsheetRealtimeEvent =
  | SpreadsheetCellUpdatedEvent
  | SpreadsheetPermissionChangedEvent
  | SpreadsheetAccessRevokedEvent
  | SpreadsheetConnectionStateEvent
  | SpreadsheetResynchronizationRequiredEvent
  | SpreadsheetResynchronizedEvent;

export interface SpreadsheetSubscriptionState {
  connected: boolean;
  resynchronizing: boolean;
  revision: number | null;
}

export interface SpreadsheetSubscription {
  getState(): SpreadsheetSubscriptionState;
  reconnect(): void;
  unsubscribe(): Promise<void>;
}

export type SpreadsheetEventHandler = (event: SpreadsheetRealtimeEvent) => void;

/**
 * Authenticated adapter interface. The web implementation is exported from
 * `apps/web/lib/spreadsheets-api.ts`; workspace identity is bound by its factory.
 */
export interface SpreadsheetClient {
  list(): Promise<SpreadsheetSummary[]>;
  create(title: string): Promise<SpreadsheetSummary>;
  getSnapshot(spreadsheetId: string): Promise<SpreadsheetSnapshot>;
  rename(spreadsheetId: string, title: string): Promise<SpreadsheetSummary>;
  remove(spreadsheetId: string): Promise<void>;
  listCollaborators(spreadsheetId: string): Promise<SpreadsheetCollaborator[]>;
  searchMembers(query: string): Promise<SpreadsheetMemberOption[]>;
  share(spreadsheetId: string, membershipIds: string[], role: SpreadsheetGrantRole): Promise<SpreadsheetCollaborator[]>;
  changeRole(spreadsheetId: string, membershipId: string, role: SpreadsheetGrantRole): Promise<SpreadsheetCollaborator>;
  revoke(spreadsheetId: string, membershipId: string): Promise<void>;
  editCell(operation: CellEditOperation): Promise<CellEditResult>;
  subscribe(spreadsheetId: string, eventHandler: SpreadsheetEventHandler): Promise<SpreadsheetSubscription>;
  dispose(): void;
}

export const SPREADSHEET_GRID = { rows: 200, columns: 26 } as const;

export const SPREADSHEET_PATHS = {
  root: '/spreadsheets',
  snapshot: (id: string) => `/spreadsheets/${encodeURIComponent(id)}`,
  collaborators: (id: string) => `/spreadsheets/${encodeURIComponent(id)}/collaborators`,
  collaborator: (id: string, membershipId: string) => `/spreadsheets/${encodeURIComponent(id)}/collaborators/${encodeURIComponent(membershipId)}`,
  members: '/spreadsheets/members',
  cell: (id: string) => `/spreadsheets/${encodeURIComponent(id)}/cells`,
} as const;
