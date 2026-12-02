import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Store = typeof import("./freshnessStore");

const payload = { generated_at: "2026-12-02 10:00:00", overall: "fresh", scrapers: [] };

let fetchMock: ReturnType<typeof vi.fn>;
let win: EventTarget;
let store: Store;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  win = new EventTarget();
  vi.stubGlobal("window", win);
  store = await import("./freshnessStore");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Let pending fetch promises settle. */
async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}

describe("freshness store", () => {
  it("shares one request, one interval and one listener between subscribers", async () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = store.subscribeFreshness(a);
    const offB = store.subscribeFreshness(b);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.getFreshnessSnapshot()).toEqual({ status: payload, error: false });
    expect(a).toHaveBeenCalled();
    expect(b).toHaveBeenCalled();

    win.dispatchEvent(new Event(store.REFRESHED_EVENT));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(store.POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    offA();
    offB();
    await settle();
    await vi.advanceTimersByTimeAsync(store.POLL_MS * 3);
    win.dispatchEvent(new Event(store.REFRESHED_EVENT));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not refetch when a subscriber leaves and comes straight back (Strict Mode)", async () => {
    const off = store.subscribeFreshness(() => {});
    off();
    const offAgain = store.subscribeFreshness(() => {});
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(store.POLL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    offAgain();
  });

  it("keeps the last good payload and flags an error", async () => {
    const off = store.subscribeFreshness(() => {});
    await settle();
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 500 }));
    win.dispatchEvent(new Event(store.REFRESHED_EVENT));
    await settle();
    expect(store.getFreshnessSnapshot()).toEqual({ status: payload, error: true });
    off();
  });

  it("serves a constant server snapshot", () => {
    expect(store.getFreshnessServerSnapshot()).toBe(store.getFreshnessServerSnapshot());
    expect(store.getFreshnessServerSnapshot()).toEqual({ status: null, error: false });
  });
});
