import { afterEach, describe, expect, it, vi } from "vitest";
import { makeUndoGrouper } from "../../src/plugin/undo-steps.js";

/**
 * Without figma.commitUndo() Figma folded every agent edit since the plugin
 * started into one Cmd+Z. These pin the grouping: one step per tool call.
 */
function setup() {
  vi.useFakeTimers();
  const commit = vi.fn();
  const g = makeUndoGrouper({ commit, settleMs: 500 });
  const op = (name: string) => {
    g.begin(name);
    g.end(name);
  };
  return { g, commit, op };
}

describe("undo steps (commitUndo grouping)", () => {
  afterEach(() => vi.useRealTimers());

  it("back-to-back writes of one tool call become ONE step", () => {
    const { commit, op } = setup();
    op("create");
    vi.advanceTimersByTime(20);
    op("modify");
    vi.advanceTimersByTime(20);
    op("create");
    expect(commit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("two tool calls seconds apart are TWO steps", () => {
    const { commit, op } = setup();
    op("create");
    vi.advanceTimersByTime(3000);
    op("modify");
    vi.advanceTimersByTime(3000);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("reads alone never commit", () => {
    const { commit, op } = setup();
    op("get_node");
    op("layout_audit");
    vi.advanceTimersByTime(5000);
    expect(commit).not.toHaveBeenCalled();
  });

  it("a long op in flight keeps the step open", () => {
    const { g, commit, op } = setup();
    op("create");
    g.begin("load_image");
    vi.advanceTimersByTime(5000);
    expect(commit).not.toHaveBeenCalled();
    g.end("load_image");
    vi.advanceTimersByTime(500);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("a write that failed still commits (it may have changed the canvas)", () => {
    const { g, commit } = setup();
    g.begin("delete");
    g.end("delete");
    vi.advanceTimersByTime(500);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("a throwing commitUndo never escapes", () => {
    vi.useFakeTimers();
    const g = makeUndoGrouper({ commit: () => { throw new Error("nope"); }, settleMs: 10 });
    g.begin("create");
    g.end("create");
    expect(() => vi.advanceTimersByTime(10)).not.toThrow();
  });
});
