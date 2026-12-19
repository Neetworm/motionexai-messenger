import { ApiClientError, type CellEditOperation, type CellEditResult, type SpreadsheetCell, type SpreadsheetClient, type SpreadsheetMemberOption, type SpreadsheetRealtimeEvent, type SpreadsheetRole, type SpreadsheetSummary, type SpreadsheetSubscription } from '@motionexai/contracts';

export const rows = 200, cols = 26;
export const letter = (n: number) => String.fromCharCode(65 + n);
export const address = (i: number) => letter(i % cols) + (1 + Math.floor(i / cols));
const point = (i: number) => ({ row: Math.floor(i / cols), column: i % cols });
const index = (cell: SpreadsheetCell) => cell.row * cols + cell.column;
const MAX_INPUT = 10_000;

export function pasteBlock(start: number, text: string) {
  if (text.length > 100_000 || start < 0 || start >= rows * cols) return null;
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
  const width = lines[0].length;
  if (lines.length * width > 500 || point(start).row + lines.length > rows || (start % cols) + width > cols || lines.some(line => line.length !== width || line.some(value => value.length > MAX_INPUT))) return null;
  return lines.flatMap((line, r) => line.map((input, c) => ({ i: start + r * cols + c, input })));
}

type LocalIssue = 'retry' | 'conflict' | 'permission';
interface Local { input: string; op?: CellEditOperation; issue?: LocalIssue; queued?: boolean }
// Authentication expiry is recoverable through the existing AuthProvider and
// must not be presented as an actual spreadsheet permission revocation.
const isAccessDenied = (error: unknown) => error instanceof ApiClientError && [403, 404].includes(error.status);
export const denied = isAccessDenied;

/** One authorized spreadsheet view. Its async subscription is cancelled on disposal. */
export class Session {
  doc?: SpreadsheetSummary;
  online = false;
  syncing = true;
  error = false;
  revoked = false;
  readonly people: SpreadsheetMemberOption[] = [];
  cells = new Map<number, SpreadsheetCell>();
  local = new Map<number, Local>();
  stamps = Array(rows).fill(0);
  draft?: { i: number; input: string; base: number };
  private alive = true;
  private subscriptionGeneration = 0;
  private subscription?: SpreadsheetSubscription;
  private running = new Set<string>();
  private waiting = new Set<number>();

  constructor(readonly client: SpreadsheetClient, readonly id: string, readonly membershipId: string, private readonly render: () => void, private readonly onDirtyChange: (dirty: boolean) => void = () => undefined) {}

  start = () => { void this.attach(); };

  private async attach(): Promise<void> {
    if (!this.alive) return;
    const generation = ++this.subscriptionGeneration;
    this.syncing = true;
    this.error = false;
    this.render();
    try {
      const subscription = await this.client.subscribe(this.id, event => this.event(event));
      if (!this.alive || generation !== this.subscriptionGeneration) {
        await subscription.unsubscribe();
        return;
      }
      this.subscription = subscription;
      const state = subscription.getState();
      this.online = state.connected;
      if (state.resynchronizing) this.syncing = true;
      this.render();
    } catch (error) {
      if (!this.alive || generation !== this.subscriptionGeneration) return;
      if (isAccessDenied(error)) return this.deny();
      this.error = true;
      this.syncing = false;
      this.online = false;
      this.render();
    }
  }

  dispose = () => {
    if (!this.alive) return;
    this.alive = false;
    this.subscriptionGeneration++;
    const subscription = this.subscription;
    this.subscription = undefined;
    if (subscription) void subscription.unsubscribe();
    this.onDirtyChange(false);
  };

  deny = () => {
    if (!this.alive || this.revoked) return;
    this.revoked = true;
    this.subscriptionGeneration++;
    this.online = false;
    this.syncing = false;
    this.error = false;
    this.doc = undefined;
    this.cells.clear();
    this.local.clear();
    this.draft = undefined;
    this.waiting.clear();
    const subscription = this.subscription;
    this.subscription = undefined;
    if (subscription) void subscription.unsubscribe();
    this.reportDirty();
    this.render();
  };

  get dirty() { return this.local.size > 0 || !!this.draft; }
  private reportDirty() { this.onDirtyChange(this.dirty); }
  get ready() { return this.alive && this.online && !this.syncing && !this.error && !!this.doc; }
  get writable() { return this.ready && this.doc?.role !== 'VIEWER'; }
  value(i: number) { return this.local.get(i)?.input ?? this.cells.get(i)?.input ?? ''; }
  version(i: number) { return this.cells.get(i)?.version ?? 0; }
  private touch(i: number) { this.stamps[point(i).row]++; }

  private event(event: SpreadsheetRealtimeEvent): void {
    if (!this.alive || event.spreadsheetId !== this.id) return;
    switch (event.type) {
      case 'access_revoked': this.deny(); return;
      case 'connection_state':
        this.online = event.connected;
        if (!event.connected) { this.syncing = false; this.error = false; }
        else if (event.reason) { this.syncing = false; this.error = true; }
        this.render();
        return;
      case 'resynchronization_required':
        this.syncing = true;
        this.error = false;
        this.render();
        return;
      case 'resynchronized':
        this.applySnapshot(event.snapshot.document, event.snapshot.cells);
        this.syncing = false;
        this.error = false;
        for (const [i, local] of this.local) if (local.op && !local.issue) void this.send(i, local);
        this.drain();
        this.reportDirty();
        this.render();
        return;
      case 'permission_changed':
        if (event.membershipId !== this.membershipId) return;
        if (!event.role) return this.deny();
        if (this.doc && event.role !== this.doc.role) this.doc = { ...this.doc, role: event.role as SpreadsheetRole };
        if (event.role === 'VIEWER') {
          for (const local of this.local.values()) {
            if (local.op) { local.issue = 'permission'; local.queued = false; }
          }
        }
        this.reportDirty();
        this.render();
        return;
      case 'cell_updated':
        if (this.syncing) return;
        this.applyCell({ operationId: event.operationId, spreadsheetId: this.id, cell: event.cell, revision: event.revision });
        return;
    }
  }

  private applySnapshot(document: SpreadsheetSummary, incoming: SpreadsheetCell[]): void {
    if (document.id !== this.id || document.role === undefined) return;
    if (this.doc && document.revision < this.doc.revision) return;
    this.doc = document;
    for (const cell of incoming) this.merge(cell);
    // Sparse snapshots omit only never-edited cells; versioned clears remain present.
    this.reportDirty();
  }

  private merge(cell: SpreadsheetCell): void {
    const i = index(cell);
    if (cell.version > this.version(i)) {
      this.cells.set(i, cell);
      this.touch(i);
    }
  }

  private applyCell(result: CellEditResult): void {
    if (result.spreadsheetId !== this.id) return;
    const i = index(result.cell), local = this.local.get(i);
    this.merge(result.cell);
    if (this.doc) this.doc = { ...this.doc, revision: Math.max(this.doc.revision, result.revision) };
    if (local?.op?.operationId !== result.operationId) { this.render(); return; }
    if (this.draft?.i === i && this.draft.base === local.op.expectedCellVersion) this.draft.base = result.cell.version;
    this.local.delete(i);
    this.touch(i);
    if (local.queued) this.submit(i, local.input, result.cell.version);
    this.reportDirty();
    this.drain();
    this.render();
  }

  /** Retry by rejoining through the server authorization check and snapshot path. */
  sync = async () => {
    if (!this.alive) return;
    const old = this.subscription;
    this.subscription = undefined;
    this.online = false;
    this.syncing = true;
    this.error = false;
    this.render();
    if (old) await old.unsubscribe();
    if (this.alive) await this.attach();
  };

  type(i: number, input: string) {
    if (!this.writable || input.length > MAX_INPUT) return;
    this.draft = { i, input, base: this.draft?.i === i ? this.draft.base : this.version(i) };
    this.touch(i);
    this.reportDirty();
    this.render();
  }

  finish(cancel = false) {
    const draft = this.draft;
    if (!draft || (!cancel && !this.writable)) return;
    this.draft = undefined;
    this.touch(draft.i);
    if (!cancel) this.submit(draft.i, draft.input, draft.base);
    this.reportDirty();
    this.render();
  }

  batch(data: { i: number; input: string }[]) {
    if (!this.writable || data.some(value => value.input.length > MAX_INPUT)) return false;
    for (const { i, input } of data) this.submit(i, input);
    this.render();
    return true;
  }

  submit(i: number, input: string, base = this.version(i)) {
    if (!this.writable || input.length > MAX_INPUT) return;
    const previous = this.local.get(i);
    if (previous) { previous.input = input; previous.queued = true; }
    else if (base !== this.version(i)) this.local.set(i, { input, issue: 'conflict' });
    else if (input !== this.value(i)) {
      const local: Local = { input, op: { operationId: crypto.randomUUID(), spreadsheetId: this.id, ...point(i), input, expectedCellVersion: base } };
      this.local.set(i, local);
      void this.send(i, local);
    }
    this.touch(i);
    this.reportDirty();
  }

  resolve(i: number, keep: boolean) {
    const local = this.local.get(i);
    if (!local?.issue) return;
    if (local.issue === 'retry') {
      if (keep) {
        if (!this.writable) return;
        local.issue = undefined;
        void this.send(i, local); // same operation ID for an ambiguous retry
      } else this.local.delete(i);
    } else {
      this.local.delete(i);
      if (keep && local.issue === 'conflict' && this.writable) this.submit(i, local.input, this.version(i)); // a fresh operation ID uses the authoritative version
    }
    this.touch(i);
    this.reportDirty();
    this.render();
  }

  private async send(i: number, local: Local): Promise<void> {
    const operation = local.op;
    if (!operation || !this.writable || this.running.has(operation.operationId)) return;
    if (this.running.size >= 8) { this.waiting.add(i); return; }
    this.waiting.delete(i);
    this.running.add(operation.operationId);
    try {
      const result = await this.client.editCell(operation);
      if (!this.alive) return;
      if (result.operationId !== operation.operationId || result.spreadsheetId !== this.id || index(result.cell) !== i || result.cell.version <= operation.expectedCellVersion) throw Error('Invalid cell edit acknowledgement.');
      this.applyCell(result);
    } catch (error) {
      if (!this.alive || this.local.get(i) !== local) return;
      if (isAccessDenied(error)) {
        try {
          const snapshot = await this.client.getSnapshot(this.id);
          if (!this.alive) return;
          this.applySnapshot(snapshot.document, snapshot.cells);
          if (snapshot.document.role === 'VIEWER') {
            local.op = undefined; local.issue = 'permission'; local.queued = false;
          } else return this.deny();
        } catch { return this.deny(); }
      } else if ((error as { code?: string } | null)?.code === 'CELL_VERSION_CONFLICT' && (error as { cell?: SpreadsheetCell }).cell && index((error as { cell: SpreadsheetCell }).cell) === i) {
        const authoritative = (error as { cell: SpreadsheetCell }).cell;
        this.merge(authoritative);
        local.op = undefined;
        local.issue = 'conflict';
      } else {
        local.issue = 'retry'; // exact operation ID stays available for a safe idempotent retry
      }
      this.touch(i);
      this.reportDirty();
    } finally {
      this.running.delete(operation.operationId);
      this.drain();
      if (this.alive) this.render();
    }
  }

  private drain(): void {
    if (!this.writable) return;
    for (const i of this.waiting) {
      if (this.running.size >= 8) break;
      this.waiting.delete(i);
      const local = this.local.get(i);
      if (local && !local.issue) void this.send(i, local);
    }
  }
}
