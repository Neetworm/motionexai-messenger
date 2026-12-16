import * as React from 'react';
import { Button } from '@motionexai/ui';
import { ArrowDown, ArrowRight, ArrowUp, ArrowLeft, Eraser } from 'lucide-react';
import { Session, cols, rows, letter, address, pasteBlock } from './session';
const columns = Array.from({ length: cols }, (_, i) => i);
const rowNumbers = Array.from({ length: rows }, (_, i) => i);
const Row = React.memo(function Row({
  s,
  r,
  active,
  lo,
  hi,
  editing,
}: {
  s: Session;
  r: number;
  stamp: number;
  active: number;
  lo: number;
  hi: number;
  editing: boolean;
}) {
  return (
    <tr>
      <th scope="row" className={active >= 0 ? 'selected' : ''}>
        {r + 1}
      </th>
      {columns.map((c) => {
        const i = r * cols + c,
          selected = active === i,
          local = s.local.get(i);
        return (
          <td
            key={c}
            data-index={i}
            tabIndex={selected ? 0 : -1}
            aria-selected={c >= lo && c <= hi}
            aria-label={address(i) + ' ' + s.value(i)}
            className={(selected ? 'current ' : '') + (local?.issue ? 'issue' : local ? 'pending' : '')}
          >
            {selected && editing ? (
              <input
                autoFocus
                aria-label={'Edit ' + address(i)}
                maxLength={10_000}
                value={s.draft?.input ?? s.value(i)}
                onChange={(e) => s.type(i, e.target.value)}
              />
            ) : (
              s.value(i)
            )}
          </td>
        );
      })}
    </tr>
  );
});
const clamp = (x: number, max: number) => Math.min(max - 1, Math.max(0, x));
export function Grid({ s }: { s: Session }) {
  const [a, setA] = React.useState(0),
    [b, setB] = React.useState(0),
    [editing, edit] = React.useState(false),
    [message, say] = React.useState('');
  const table = React.useRef<HTMLTableElement>(null);
  const row = Math.floor(a / cols),
    col = a % cols;
  const top = Math.min(row, Math.floor(b / cols)),
    bottom = Math.max(row, Math.floor(b / cols)),
    left = Math.min(col, b % cols),
    right = Math.max(col, b % cols);
  const focus = (i: number) =>
    requestAnimationFrame(() => {
      const el = table.current?.querySelector<HTMLElement>('[data-index="' + i + '"]');
      if (!el?.querySelector('input')) el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  function move(i: number, extend = false) {
    if (s.draft && !s.writable) {
      say('Press Escape to discard the unsaved input before moving.');
      return;
    }
    s.finish();
    edit(false);
    say('');
    if (!extend) setA(i);
    setB(i);
    focus(extend ? a : i);
    if (extend)
      requestAnimationFrame(() =>
        table.current
          ?.querySelector('[data-index="' + i + '"]')
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      );
  }
  function step(dr: number, dc: number, extend = false) {
    const i = extend ? b : a;
    move(clamp(Math.floor(i / cols) + dr, rows) * cols + clamp((i % cols) + dc, cols), extend);
  }
  function block() {
    return Array.from({ length: bottom - top + 1 }, (_, r) =>
      Array.from({ length: right - left + 1 }, (_, c) => (r + top) * cols + left + c),
    );
  }
  function clear() {
    if (!s.writable) return;
    if (block().flat().length > 500) return say('Select at most 500 cells to clear.');
    s.finish();
    s.batch(
      block()
        .flat()
        .map((i) => ({ i, input: '' })),
    );
    move(a);
  }
  function key(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const dir: Record<string, [number, number]> = {
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
    };
    if (e.key === 'Escape') {
      say('');
      s.finish(true);
      edit(false);
      focus(a);
    } else if (e.key === 'Enter') step(e.shiftKey ? -1 : 1, 0);
    else if (e.key === 'Tab') {
      if ((col === 25 && !e.shiftKey) || (col === 0 && e.shiftKey)) {
        s.finish();
        edit(false);
        return;
      }
      step(0, e.shiftKey ? -1 : 1);
    } else if (e.target instanceof HTMLInputElement) return;
    else if (Object.hasOwn(dir, e.key)) step(...dir[e.key], e.shiftKey);
    else if (s.writable && (e.key === 'Delete' || e.key === 'Backspace')) clear();
    else if (s.writable && (e.key === 'F2' || e.key.length === 1)) {
      setB(a);
      edit(true);
      if (e.key !== 'F2') s.type(a, e.key);
    } else return;
    e.preventDefault();
  }
  const failures = [...s.local].filter(([, l]) => l.issue);
  const problem = failures.find(([i]) => i === a) ?? failures[0];
  return (
    <>
      <div className="tools">
        <b>
          {address(a)}
          {a !== b ? ' – ' + address(b) : ''}
        </b>
        <span>Sheet 1</span>
        {s.writable && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <Eraser />
            Clear
          </Button>
        )}
        {([ArrowLeft, ArrowUp, ArrowDown, ArrowRight] as const).map((Icon, i) => (
          <Button
            key={i}
            size="sm"
            variant="ghost"
            aria-label={['Left', 'Up', 'Down', 'Right'][i]}
            onClick={() => step([0, -1, 1, 0][i], [-1, 0, 0, 1][i])}
          >
            <Icon />
          </Button>
        ))}
        <small>Shift + arrows to select · Enter to commit · Esc to cancel</small>
      </div>
      <label className="formula">
        <i>{address(a)}</i>
        <input
          aria-label="Cell input"
          maxLength={10_000}
          readOnly={!s.writable}
          placeholder={s.writable ? 'Enter text or a number' : 'Read only'}
          value={s.draft?.i === a ? s.draft.input : s.value(a)}
          onChange={(e) => s.type(a, e.target.value)}
          onKeyDown={key}
          onBlur={() => s.finish()}
        />
      </label>
      {message && <p role="alert">{message}</p>}
      {failures.length > 0 && <p role="status" className="text-xs text-amber-800">Bulk edits are saved cell by cell. {failures.length} cells need attention; other cells may already have saved.</p>}
      {problem && (
        <div className="alert" role="alert">
          <strong>
            {address(problem[0])} · {problem[1].issue === 'retry' ? 'Save failed' : 'Edit conflict'} (
            {failures.length})
          </strong>
          <span>
            Your input “{problem[1].input}” · Server “{s.cells.get(problem[0])?.input ?? ''}”
          </span>
          {problem[1].issue === 'retry' ? (
            <>
              <Button size="sm" onClick={() => s.resolve(problem[0], true)}>
                Retry
              </Button>
              <Button size="sm" variant="outline" onClick={() => s.resolve(problem[0], false)}>
                Use server
              </Button>
            </>
          ) : (
              <>
                {problem[1].issue === 'conflict' && s.writable && <Button size="sm" onClick={() => s.resolve(problem[0], true)}>Keep mine</Button>}
                <Button size="sm" variant="outline" onClick={() => s.resolve(problem[0], false)}>
                  Use server
                </Button>
              </>
            )}
        </div>
      )}
      <div className="viewport">
        <table
          ref={table}
          role="grid"
          aria-label="Sheet 1"
          aria-readonly={!s.writable}
          onKeyDown={key}
          onBlur={(e) => {
            if (e.target instanceof HTMLInputElement) {
              s.finish();
              edit(false);
            }
          }}
          onClick={(e) => {
            const cell = (e.target as Element).closest('td');
            if (cell && !(e.target instanceof HTMLInputElement))
              move(Number(cell.dataset.index), e.shiftKey);
          }}
          onDoubleClick={() => {
            if (s.writable) edit(true);
          }}
          onCopy={(e) => {
            if (e.target instanceof HTMLInputElement) return;
            e.preventDefault();
            e.clipboardData.setData(
              'text/plain',
              block()
                .map((line) => line.map((i) => s.value(i)).join('\t'))
                .join('\n'),
            );
          }}
          onPaste={(e) => {
            if (e.target instanceof HTMLInputElement) return;
            e.preventDefault();
            if (!s.writable) return;
            const data = pasteBlock(a, e.clipboardData.getData('text/plain'));
            if (!data)
              return say('Paste a rectangle within A1–Z200, up to 500 cells and 100,000 characters.');
            s.batch(data);
            setB(data[data.length - 1].i);
            say('');
            focus(a);
          }}
        >
          <thead>
            <tr>
              <th aria-label="Row" />
              {columns.map((c) => (
                <th scope="col" key={c} className={col === c ? 'selected' : ''}>
                  {letter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowNumbers.map((r) => (
              <Row
                key={r}
                s={s}
                stamp={s.stamps[r]}
                r={r}
                editing={r === row && editing && s.writable}
                active={r === row ? a : -1}
                lo={r >= top && r <= bottom ? left : -1}
                hi={r >= top && r <= bottom ? right : -1}
              />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
