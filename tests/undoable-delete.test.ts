import { describe, expect, it, vi } from "vitest";
import {
  runUndoableDelete,
  type UndoableDeleteDeps,
} from "@/lib/use-delayed-delete";

/**
 * BUG-007 — deleting a task waited out a 3s undo window in a client timer
 * before calling the server, so navigating away inside that window silently
 * cancelled the delete. These pin the replacement: the server delete is
 * sent at once, the user hears back from the server's answer, and undo is an
 * explicit restore of the snapshot the delete returned.
 */

type Row = { id: string; title: string };
type Snap = { rows: Row[] };

const flush = () => new Promise((r) => setTimeout(r, 0));

function harness(over: Partial<UndoableDeleteDeps<Row, Snap>> = {}) {
  const undoRef = { current: null as (() => void) | null };
  const deps: UndoableDeleteDeps<Row, Snap> = {
    hide: vi.fn(),
    show: vi.fn(),
    remove: vi.fn(async (ids: string[]) => ({
      snapshot: { rows: ids.map((id) => ({ id, title: id })) },
    })),
    restore: vi.fn(async () => ({})),
    undoRef,
    onDeleted: vi.fn(),
    onError: vi.fn(),
    onRestored: vi.fn(),
    onRestoreError: vi.fn(),
    ...over,
  };
  return { deps, undoRef };
}

const A: Row = { id: "a", title: "A" };
const B: Row = { id: "b", title: "B" };

describe("runUndoableDelete", () => {
  it("sends the server delete immediately, without waiting on a timer", () => {
    vi.useFakeTimers();
    try {
      const { deps } = harness();
      void runUndoableDelete(deps, ["a"], [A]);
      // No timer advanced — the request is already out.
      expect(deps.hide).toHaveBeenCalledWith(["a"]);
      expect(deps.remove).toHaveBeenCalledWith(["a"]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports success only after the server confirms, with undo armed", async () => {
    const { deps, undoRef } = harness();
    const ok = await runUndoableDelete(deps, ["a", "b"], [A, B]);
    expect(ok).toBe(true);
    expect(deps.onDeleted).toHaveBeenCalledWith(2, true);
    expect(deps.onError).not.toHaveBeenCalled();
    expect(typeof undoRef.current).toBe("function");
  });

  it("puts the rows back and shows the error when the delete fails", async () => {
    const { deps, undoRef } = harness({
      remove: vi.fn(async () => ({ error: "אין הרשאה" })),
    });
    const ok = await runUndoableDelete(deps, ["a"], [A]);
    expect(ok).toBe(false);
    expect(deps.show).toHaveBeenCalledWith([A]);
    expect(deps.onError).toHaveBeenCalledWith("אין הרשאה");
    expect(deps.onDeleted).not.toHaveBeenCalled();
    expect(undoRef.current).toBeNull();
  });

  it("treats a thrown request (network) as a failure", async () => {
    const { deps } = harness({
      remove: vi.fn(async () => {
        throw new Error("Failed to fetch");
      }),
    });
    expect(await runUndoableDelete(deps, ["a"], [A])).toBe(false);
    expect(deps.show).toHaveBeenCalledWith([A]);
    expect(deps.onError).toHaveBeenCalledWith("Failed to fetch");
  });

  it("undo restores the server snapshot and shows the rows again", async () => {
    const { deps, undoRef } = harness();
    await runUndoableDelete(deps, ["a"], [A]);
    undoRef.current!();
    expect(undoRef.current).toBeNull();
    expect(deps.show).toHaveBeenCalledWith([A]);
    expect(deps.restore).toHaveBeenCalledWith({ rows: [{ id: "a", title: "a" }] });
    await flush();
    expect(deps.onRestored).toHaveBeenCalledWith(1);
  });

  it("undo runs once even if clicked twice", async () => {
    const { deps, undoRef } = harness();
    await runUndoableDelete(deps, ["a"], [A]);
    const undo = undoRef.current!;
    undo();
    undo();
    await flush();
    expect(deps.restore).toHaveBeenCalledTimes(1);
  });

  it("a failed undo takes the rows out again and reports it", async () => {
    const { deps, undoRef } = harness({
      restore: vi.fn(async () => ({ error: "שחזור נכשל" })),
    });
    await runUndoableDelete(deps, ["a"], [A]);
    undoRef.current!();
    await flush();
    expect(deps.hide).toHaveBeenLastCalledWith(["a"]);
    expect(deps.onRestoreError).toHaveBeenCalledWith("שחזור נכשל");
    expect(deps.onRestored).not.toHaveBeenCalled();
  });

  it("does not clear an undo slot a later action has taken over", async () => {
    const { deps, undoRef } = harness();
    await runUndoableDelete(deps, ["a"], [A]);
    const undo = undoRef.current!;
    const later = () => {};
    undoRef.current = later;
    undo();
    expect(undoRef.current).toBe(later);
  });

  it("without a snapshot the delete still succeeds, just without undo", async () => {
    const { deps, undoRef } = harness({ remove: vi.fn(async () => ({})) });
    expect(await runUndoableDelete(deps, ["a"], [A])).toBe(true);
    expect(deps.onDeleted).toHaveBeenCalledWith(1, false);
    expect(undoRef.current).toBeNull();
  });

  it("does nothing for an empty selection", async () => {
    const { deps } = harness();
    expect(await runUndoableDelete(deps, [], [])).toBe(false);
    expect(deps.remove).not.toHaveBeenCalled();
  });
});
