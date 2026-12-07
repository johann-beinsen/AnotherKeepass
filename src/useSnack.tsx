// Snackbar at the bottom of the main window: short notices, errors, and an optional action (undo).
import { useCallback, useEffect, useState } from 'react';
import { Icon } from './Icon';

export type SnackAction = { label: string; run: () => void };
// close (the close button's label) makes the notice stay until it is clicked away: a step the user must not miss
export type Notify = (msg: string, error?: boolean, action?: SnackAction | null, close?: string) => void;

export function useSnack() {
  const [snack, setSnack] = useState<{ msg: string; error: boolean; action: SnackAction | null; close?: string } | null>(null);
  // stable identity, so effects can list it as a dependency
  const notify: Notify = useCallback((msg, error = false, action = null, close) => setSnack({ msg, error, action, close }), []);

  useEffect(() => {
    if (!snack || snack.close) return;
    // errors and undo stay longer; longer text stays longer
    const id = setTimeout(() => setSnack(null), snack.error || snack.action ? 6000 : Math.max(2000, snack.msg.length * 60));
    return () => clearTimeout(id);
  }, [snack]);

  const snackbar = snack && (
    <div className={'snackbar' + (snack.error ? ' error' : '')} role="status">
      <Icon n={snack.error ? 'error' : 'check_circle'} />{snack.msg}
      {snack.action && <button className="snack-action" onClick={() => { snack.action?.run(); setSnack(null); }}>{snack.action.label}</button>}
      {snack.close && <button className="snack-close" aria-label={snack.close} title={snack.close} onClick={() => setSnack(null)}><Icon n="close" /></button>}
    </div>
  );
  return { notify, snackbar };
}
