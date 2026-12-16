'use client';
import * as React from 'react';
import { Button, Input } from '@motionexai/ui';
import {
  Sheet,
  ArrowLeft,
  Plus,
  Pencil,
  Trash2,
  UserPlus,
  RefreshCw,
  ArrowUpRight,
  CheckCheck,
} from 'lucide-react';
import type { SpreadsheetClient, SpreadsheetSummary } from './contract';
import { Session } from './session';
import { Grid } from './grid';
import { Modal, Sharing } from './sharing';
import css from './sheets.module.css';
export type * from './contract';
export interface WorkspaceProps {
  client: SpreadsheetClient;
  tenantId: string;
  membershipId: string;
  ownerName: (membershipId: string) => string | undefined;
  openRequest?: { spreadsheetId: string; requestId: number };
  onOpenRequestConsumed?: (requestId: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}
export function SpreadsheetsWorkspace(props: WorkspaceProps) {
  return (
    <section className={css.sheets} aria-label="Spreadsheets">
      <Workspace key={JSON.stringify([props.tenantId, props.membershipId])} {...props} />
    </section>
  );
}
function Workspace(props: WorkspaceProps) {
  const [id, open] = React.useState(props.openRequest?.spreadsheetId ?? '');
  React.useEffect(() => {
    if (!props.openRequest) return;
    open(props.openRequest.spreadsheetId);
    props.onOpenRequestConsumed?.(props.openRequest.requestId);
  }, [props.openRequest, props.onOpenRequestConsumed]);
  return id ? (
    <Editor key={id} {...props} id={id} back={() => open('')} />
  ) : (
    <LibraryView {...props} open={open} />
  );
}
const roles = { OWNER: 'Owner', EDITOR: 'Editor', VIEWER: 'Viewer' };
function LibraryView({ client, open, ownerName }: WorkspaceProps & { open: (id: string) => void }) {
  const [items, set] = React.useState<SpreadsheetSummary[]>(),
    [query, filter] = React.useState(''),
    [error, fail] = React.useState(''),
    [busy, lock] = React.useState(false);
  const [action, show] = React.useState<{
      kind: 'Create' | 'Rename' | 'Delete';
      item?: SpreadsheetSummary;
    }>(),
    [title, name] = React.useState('');
  const [revision, refresh] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    let live = true;
    set(undefined);
    fail('');
    client.list().then(
      (data) => {
        if (live) set(data);
      },
      () => {
        if (live) fail('Could not load spreadsheets.');
      },
    );
    return () => {
      live = false;
    };
  }, [client, revision]);
  async function save() {
    if (!action || busy) return;
    lock(true);
    fail('');
    try {
      if (!action.item) {
        open((await client.create(title.trim())).id);
        return;
      }
      if (action.kind === 'Rename') await client.rename(action.item.id, title.trim());
      else await client.remove(action.item.id);
      show(undefined);
      refresh();
    } catch {
      fail('Action could not be confirmed. Close and refresh to check access.');
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <header className="hero">
        <div className="mark">
          <Sheet />
        </div>
        <div>
          <h1>Spreadsheets</h1>
          <p>Plan and edit together in your workspace.</p>
        </div>
        <Button
          onClick={() => {
            show({ kind: 'Create' });
            name('');
          }}
        >
          <Plus />
          Create spreadsheet
        </Button>
      </header>
      <div className="bar">
        <Input
          type="search"
          aria-label="Filter spreadsheets"
          placeholder="Search by title"
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
        <Button variant="outline" onClick={refresh}>
          <RefreshCw />
          Refresh
        </Button>
      </div>
      {!action && error && <p role="alert">{error}</p>}
      {!items && !error && <p role="status">Loading spreadsheets…</p>}
      {items &&
        [true, false].map((mine) => {
          const group = items.filter(
            (d) =>
              (d.role === 'OWNER') === mine &&
              d.title.toLowerCase().includes(query.trim().toLowerCase()),
          );
          return (
            <section className="collection" key={String(mine)}>
              <h2>
                {mine ? 'Owned by me' : 'Shared with me'} <small>{group.length}</small>
              </h2>
              {!group.length && (
                <p>
                  {query
                    ? 'No matches'
                    : mine
                      ? 'Create your first spreadsheet to start collaborating.'
                      : 'Sheets shared with you will appear here.'}
                </p>
              )}
              {group.map((d) => (
                <div className="file" key={d.id}>
                  <button onClick={() => open(d.id)}>
                    <Sheet />
                    {d.title}
                    <ArrowUpRight />
                  </button>
                  <span>
                    Owner · {ownerName(d.ownerMembershipId) ?? (mine ? 'You' : d.ownerMembershipId)}
                  </span>
                  <b data-role={d.role}>{roles[d.role]}</b>
                  <time dateTime={d.updatedAt}>Modified {new Date(d.updatedAt).toLocaleString()}</time>
                  {mine && (
                    <div>
                      {(['Rename', 'Delete'] as const).map((kind) => (
                        <Button
                          key={kind}
                          variant="ghost"
                          size="sm"
                          aria-label={kind + ' ' + d.title}
                          onClick={() => {
                            name(d.title);
                            show({ kind, item: d });
                          }}
                        >
                          {kind === 'Rename' ? <Pencil /> : <Trash2 />}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </section>
          );
        })}
      {action && (
        <Modal
          title={action.kind + ' spreadsheet'}
          close={() => {
            if (!busy) {
              show(undefined);
              fail('');
              if (!items) refresh();
            }
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {action.kind === 'Delete' ? (
              <p>Delete “{title}” for everyone?</p>
            ) : (
              <label>
                Title
                <Input required maxLength={200} value={title} onChange={(e) => name(e.target.value)} />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <Button
              disabled={busy || !title.trim()}
              variant={action.kind === 'Delete' ? 'destructive' : 'default'}
            >
              {action.kind}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
function Editor({ client, id, ownerName, membershipId, back, onDirtyChange }: WorkspaceProps & { id: string; back: () => void }) {
  const [, render] = React.useReducer((n) => n + 1, 0);
  const [s, set] = React.useState<Session>(),
    [share, toggle] = React.useState(false);
  React.useEffect(() => {
    const session = new Session(client, id, membershipId, render, onDirtyChange);
    set(session);
    session.start();
    return session.dispose;
  }, [client, id, membershipId, onDirtyChange]);
  const dirty = !!s?.local.size || !!s?.draft;
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (!s || s.client !== client) return <p>Opening…</p>;
  const d = s.doc;
  return (
    <>
      <header className="heading">
        <Button
          variant="outline"
          size="icon"
          aria-label="Back to spreadsheets"
          onClick={() => {
            if (!dirty || window.confirm('Leave with unsaved edits? Local drafts will be lost.')) back();
          }}
        >
          <ArrowLeft />
        </Button>
        {d && (
          <>
            <div>
              <h1>{d.title}</h1>
              <small>
                {roles[d.role]} · Owned by {ownerName(d.ownerMembershipId) ?? d.ownerMembershipId}
              </small>
            </div>
            <span className="presence">
              {s.people.map((m) => (
                <abbr key={m.membershipId} title={m.displayName}>
                  {m.displayName.slice(0, 2)}
                </abbr>
              ))}
            </span>
            <span role="status">
              {s.ready ? 'Connected' : s.syncing ? 'Syncing…' : s.online ? 'Sync failed' : 'Offline'} ·{' '}
              {dirty ? (
                'Unsaved edits'
              ) : s.ready ? (
                <>
                  <CheckCheck />
                  Saved
                </>
              ) : (
                'Waiting'
              )}
            </span>
            {d.role === 'OWNER' && (
              <Button disabled={!s.ready} onClick={() => toggle(true)}>
                <UserPlus />
                Share
              </Button>
            )}
          </>
        )}
      </header>
      {s.revoked ? (
        <p role="alert">Access revoked. This spreadsheet is no longer available.</p>
      ) : s.error ? (
        <p role="alert">
          Unable to sync.{' '}
          {s.online ? <Button onClick={s.sync}>Retry</Button> : 'Reopen this spreadsheet.'}
        </p>
      ) : !d ? (
        <p role="status">{s.syncing ? 'Opening spreadsheet…' : 'Waiting for connection'}</p>
      ) : null}
      {d && (
        <div hidden={s.error || s.syncing}>
          {!s.online && <p role="alert">Offline · Editing paused until reconnect.</p>}
          {dirty && d.role === 'VIEWER' && (
            <p role="alert">
              Editing permission removed. Local input remains unsaved. Return to the library to discard
              it.
            </p>
          )}
          <Grid s={s} />
        </div>
      )}
      {share && s.ready && d?.role === 'OWNER' && (
        <Sharing s={s} owner={ownerName(d.ownerMembershipId) ?? 'You'} close={() => toggle(false)} />
      )}
    </>
  );
}
