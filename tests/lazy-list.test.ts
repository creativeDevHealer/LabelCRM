import { describe, expect, it } from "vitest";
import { createLazyList } from "@/lib/lazy-list";

/**
 * Spec 8 §21 — the contacts / projects / tasks screens stopped loading every
 * task, project and contact before first paint; drawers and pickers load them
 * on first use through this cache instead. These pin what makes that safe:
 * one request however many drawers ask, a cached list shown at once, a stale
 * or failed list refetched, and no older answer overwriting a newer one.
 */

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A fetcher whose every call is answered by hand. */
function manualFetcher<T>() {
  const calls: ReturnType<typeof deferred<T[]>>[] = [];
  const fetcher = () => {
    const d = deferred<T[]>();
    calls.push(d);
    return d.promise;
  };
  return { calls, fetcher };
}

describe("createLazyList", () => {
  it("fetches on first load and shares one request between callers", async () => {
    const f = manualFetcher<number>();
    const list = createLazyList(f.fetcher);
    expect(list.get()).toBeNull();
    const a = list.load();
    const b = list.load();
    expect(f.calls).toHaveLength(1);
    f.calls[0].resolve([1, 2]);
    expect(await a).toEqual([1, 2]);
    expect(await b).toEqual([1, 2]);
    expect(list.get()).toEqual([1, 2]);
  });

  it("answers from the cache while fresh", async () => {
    let n = 0;
    const list = createLazyList(async () => [++n]);
    await list.load();
    expect(await list.load()).toEqual([1]);
    expect(n).toBe(1);
  });

  it("refetches once stale, showing the cached list meanwhile", async () => {
    const f = manualFetcher<string>();
    const list = createLazyList(f.fetcher);
    const first = list.load();
    f.calls[0].resolve(["old"]);
    await first;

    list.markStale();
    const second = list.load();
    expect(f.calls).toHaveLength(2);
    expect(list.get()).toEqual(["old"]);
    f.calls[1].resolve(["new"]);
    expect(await second).toEqual(["new"]);
    expect(list.get()).toEqual(["new"]);
  });

  it("refetches after maxAge", async () => {
    let t = 0;
    let n = 0;
    const list = createLazyList(async () => [++n], {
      maxAgeMs: 1000,
      now: () => t,
    });
    await list.load();
    t = 999;
    await list.load();
    expect(n).toBe(1);
    t = 1000;
    await list.load();
    expect(n).toBe(2);
  });

  it("lets only the newest request write", async () => {
    const f = manualFetcher<string>();
    const list = createLazyList(f.fetcher);
    void list.load();
    const newer = list.refresh();
    f.calls[1].resolve(["newer"]);
    await newer;
    f.calls[0].resolve(["older"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(list.get()).toEqual(["newer"]);
  });

  it("keeps the cached list on failure, never rejects, and retries", async () => {
    const f = manualFetcher<number>();
    const list = createLazyList(f.fetcher);
    const first = list.load();
    f.calls[0].resolve([7]);
    await first;

    list.markStale();
    const failed = list.load();
    f.calls[1].reject(new Error("network"));
    expect(await failed).toEqual([7]);
    expect(list.get()).toEqual([7]);

    const retry = list.load();
    expect(f.calls).toHaveLength(3);
    f.calls[2].resolve([8]);
    expect(await retry).toEqual([8]);
  });

  it("resolves [] when the very first fetch fails", async () => {
    const list = createLazyList<number>(async () => {
      throw new Error("down");
    });
    expect(await list.load()).toEqual([]);
    expect(list.get()).toBeNull();
  });

  it("patches a loaded list locally and notifies subscribers", async () => {
    const list = createLazyList(async () => [{ id: "a", title: "A" }]);
    let notified = 0;
    const unsubscribe = list.subscribe(() => notified++);
    await list.load();
    list.update((l) => l.map((x) => ({ ...x, title: "B" })));
    expect(list.get()).toEqual([{ id: "a", title: "B" }]);
    expect(notified).toBe(2);
    unsubscribe();
    list.update((l) => l);
    expect(notified).toBe(2);
  });

  it("ignores a local patch before the first load", () => {
    const list = createLazyList(async () => [1]);
    list.update(() => [99]);
    expect(list.get()).toBeNull();
  });

  it("refetches next time when a patch lands during a request", async () => {
    const f = manualFetcher<number>();
    const list = createLazyList(f.fetcher);
    const first = list.load();
    f.calls[0].resolve([1]);
    await first;

    list.markStale();
    const second = list.load();
    list.update((l) => [...l, 2]);
    f.calls[1].resolve([1]);
    await second;
    void list.load();
    expect(f.calls).toHaveLength(3);
  });

  it("takes a primed list as current and newer than any request out", async () => {
    const f = manualFetcher<string>();
    const list = createLazyList(f.fetcher);
    void list.load();
    list.prime(["primed"]);
    expect(list.get()).toEqual(["primed"]);
    f.calls[0].resolve(["late"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(list.get()).toEqual(["primed"]);
    expect(await list.load()).toEqual(["primed"]);
    expect(f.calls).toHaveLength(1);
  });
});
