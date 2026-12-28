import { useCallback, useMemo, useRef, useState } from 'react';
import type { CheckDefinition } from '../utils/upload-checks';
import {
  CHECK_PACE_MS,
  ChecklistRun,
  type ChecklistState,
} from '../utils/upload-checklist-run';

export interface UploadChecklist {
  state: ChecklistState | null;
  /** Opens the checklist with every check pending and returns the run that fills it in. */
  begin: (init: { title: string; subject?: string; checks: CheckDefinition[] }) => ChecklistRun;
  /** Answers the question the checklist is asking. */
  answer: (value: boolean) => void;
  /**
   * Leaves the checklist. While checks run it stays open, unless the rest goes on
   * in SPHERE (`background`): then the flow stops showing it and SPHERE goes on.
   * While it asks, leaving answers no; once it is over, the flow's next step (if any) follows.
   */
  close: () => void;
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export function useUploadChecklist(paceMs: number = CHECK_PACE_MS): UploadChecklist {
  const [state, setState] = useState<ChecklistState | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const runRef = useRef<ChecklistRun | null>(null);

  const begin = useCallback<UploadChecklist['begin']>(
    init => {
      const run = new ChecklistRun(setState, () => (paceMs > 0 ? wait(paceMs) : Promise.resolve()));
      runRef.current = run;
      run.start(init);
      return run;
    },
    [paceMs]
  );

  const answer = useCallback((value: boolean) => runRef.current?.answer(value), []);

  const close = useCallback(() => {
    const current = stateRef.current;
    if (!current) return;
    if (current.phase === 'attention') {
      runRef.current?.answer(false);
      return;
    }
    if (current.phase === 'running') {
      if (!current.background) return;
      runRef.current?.detach();
      runRef.current = null;
      setState(null);
      current.background.onLeave?.();
      return;
    }
    runRef.current = null;
    setState(null);
    current.done?.onDone?.();
  }, []);

  return useMemo(() => ({ state, begin, answer, close }), [state, begin, answer, close]);
}
