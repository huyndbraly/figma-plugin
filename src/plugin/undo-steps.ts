import { READ_OPERATIONS } from "../shared/protocol.js";

/**
 * One Cmd+Z per agent turn, not one per session.
 *
 * Figma folds every edit a plugin makes into ONE undo step until the plugin
 * calls `figma.commitUndo()`. Without it a designer who wants to take back the
 * last thing the agent drew undoes everything the agent drew since the plugin
 * started. Committing after every op is the other extreme: one figma_write
 * screen is dozens of create/modify ops, so it would take dozens of Cmd+Z.
 *
 * The ops of one tool call arrive back to back (the server's script awaits
 * each one, a WebSocket hop apart), and separate tool calls are seconds apart
 * (the model thinks in between). So: after a WRITE op, commit once nothing has
 * been in flight for `settleMs`. A long op (an image upload) keeps the step
 * open because it is in flight; a long pause between ops inside one script
 * (server-side image generation) splits the step — harmless, just one more
 * Cmd+Z.
 *
 * Pure (timers and the commit are injected) so it is tested without Figma.
 */
export interface UndoGrouperDeps {
  commit: () => void;
  settleMs: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface UndoGrouper {
  /** An op is starting. */
  begin(op: string): void;
  /** That op finished (ok or not — a failed write can still have changed the canvas). */
  end(op: string): void;
}

const READS = new Set<string>(READ_OPERATIONS);

export function makeUndoGrouper(deps: UndoGrouperDeps): UndoGrouper {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let inFlight = 0;
  let dirty = false;
  let timer: unknown;

  const cancel = () => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  };

  return {
    begin() {
      inFlight += 1;
      // The step is still open: the next op belongs to it.
      cancel();
    },
    end(op) {
      inFlight = Math.max(0, inFlight - 1);
      if (!READS.has(op)) dirty = true;
      if (inFlight > 0 || !dirty) return;
      cancel();
      timer = setTimer(() => {
        timer = undefined;
        if (inFlight > 0 || !dirty) return;
        dirty = false;
        try {
          deps.commit();
        } catch {
          // An undo checkpoint is a convenience; never let it fail an op.
        }
      }, deps.settleMs);
    },
  };
}
