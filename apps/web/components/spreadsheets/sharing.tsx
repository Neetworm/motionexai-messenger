import * as React from 'react';
import { Button, Input } from '@motionexai/ui';
import { LockKeyhole, X, UserPlus } from 'lucide-react';
import type { Grant, Member, SpreadsheetCollaborator } from './contract';
import { denied, Session } from './session';

export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={close}>
          <X />
        </Button>
      </header>
      {children}
    </dialog>
  );
}
function Permission({
  value,
  label,
  change,
}: {
  value: Grant;
  label: string;
  change: (role: Grant) => void;
}) {
  return (
    <select value={value} aria-label={label} onChange={(e) => change(e.target.value as Grant)}>
      <option value="VIEWER">Viewer</option>
      <option value="EDITOR">Editor</option>
    </select>
  );
}
export function Sharing({ s, close, owner }: { s: Session; close: () => void; owner: string }) {
  const [list, setList] = React.useState<SpreadsheetCollaborator[]>(),
    [matches, setMatches] = React.useState<Member[]>(),
    [chosen, choose] = React.useState<Member[]>([]);
  const [query, search] = React.useState(''),
    [grant, setGrant] = React.useState<Grant>('VIEWER'),
    [busy, setBusy] = React.useState(false),
    [error, fail] = React.useState(''),
    [reload, refresh] = React.useReducer((n) => n + 1, 0);
  const api = s.client;
  React.useEffect(() => {
    let live = true;
    api.listCollaborators(s.id).then(
      (items) => {
        if (live) setList(items);
      },
      (e) => {
        if (denied(e)) s.deny();
        else if (live) fail('Could not load access details.');
      },
    );
    return () => {
      live = false;
    };
  }, [s, api, reload]);
  React.useEffect(() => {
    const term = query.trim();
    if (term.length < 2 || !list) { setMatches(undefined); return; }
    let live = true;
    const timer = setTimeout(
      () =>
        api.searchMembers(term).then(
          (items) => {
            if (live)
              setMatches(
                items.filter(
                  (m) =>
                    m.membershipId !== s.doc?.ownerMembershipId &&
                    !list.some((x) => x.membershipId === m.membershipId),
                ),
              );
          },
          (e) => {
            if (denied(e)) s.deny();
            else if (live) fail('Search failed. Try another search.');
          },
        ),
      220,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, s, query, list]);
  async function run(work: () => Promise<unknown>) {
    if (!s.ready || s.doc?.role !== 'OWNER' || busy) return;
    setBusy(true);
    fail('');
    try {
      await work();
      choose([]);
      search('');
      setMatches(undefined);
      setList(undefined);
      refresh();
    } catch (e) {
      if (denied(e)) s.deny();
      else fail('Access change could not be confirmed. Reload permissions before retrying.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={'Share “' + s.doc?.title + '”'}
      close={() => {
        if (!busy) close();
      }}
    >
      <p className="restricted">
        <LockKeyhole /> Restricted · Invited workspace members only
      </p>
      {error && (
        <div role="alert">
          {error}{' '}
          <Button
            variant="outline"
            onClick={() => {
              fail('');
              setList(undefined);
              setMatches(undefined);
              choose([]);
              refresh();
            }}
          >
            Reload
          </Button>
        </div>
      )}
      {!list && !error && <p role="status">Loading permissions…</p>}
      {list && (
        <fieldset disabled={busy}>
          <label>
            Invite members
            <Input
              type="search"
              maxLength={80}
              placeholder="Search active workspace members"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                setMatches(undefined);
                fail('');
              }}
            />
          </label>
          <div className="chips">
            {chosen.map((m) => (
              <button key={m.membershipId} onClick={() => choose(chosen.filter((x) => x !== m))}>
                {m.displayName}
                <X />
              </button>
            ))}
          </div>
          {chosen.length === 100 && <p className="text-xs text-slate-500">A single share action can include up to 100 members.</p>}
          {query.trim().length === 1 && <p className="text-xs text-slate-500">Enter at least 2 characters to search.</p>}
          {query.trim().length >= 2 && (
            <section className="matches">
              {matches
                ? matches.length
                  ? matches.map((m) => {
                      const active = chosen.some((x) => x.membershipId === m.membershipId);
                      return (
                        <label key={m.membershipId}>
                          <input
                            type="checkbox"
                            checked={active}
                            disabled={!active && chosen.length >= 100}
                            onChange={() =>
                            choose(
                                active
                                  ? chosen.filter((x) => x.membershipId !== m.membershipId)
                                  : chosen.length < 100 ? [...chosen, m] : chosen,
                              )
                            }
                          />
                          {m.displayName} <small>{m.email}</small>
                        </label>
                      );
                    })
                  : 'No new members found'
                : !error && 'Searching…'}
            </section>
          )}
          <div className="bar">
            <Permission label="Invitation permission" value={grant} change={setGrant} />
            <Button
              disabled={!chosen.length || chosen.length > 100}
              onClick={() =>
                run(() =>
                  api.share(
                    s.id,
                    chosen.map((m) => m.membershipId),
                    grant,
                  ),
                )
              }
            >
              <UserPlus />
              Invite{chosen.length ? ' (' + chosen.length + ')' : ''}
            </Button>
          </div>
          <h3>People with access</h3>
          <div className="person">
            <strong>{list.find((m) => m.role === 'OWNER')?.displayName ?? owner}</strong>Owner
          </div>
          {list
            .filter((m) => m.role !== 'OWNER')
            .map((m) => (
              <div key={m.membershipId} className="person">
                <span>
                  {m.displayName}
                  <small>{m.email}</small>
                </span>
                <Permission
                  label={'Permission for ' + m.displayName}
                  value={m.role as Grant}
                  change={(role) => run(() => api.changeRole(s.id, m.membershipId, role))}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={'Revoke ' + m.displayName}
                  onClick={() => {
                    if (window.confirm('Remove access for ' + m.displayName + '?'))
                      void run(() => api.revoke(s.id, m.membershipId));
                  }}
                >
                  <X />
                </Button>
              </div>
            ))}
        </fieldset>
      )}
    </Modal>
  );
}
