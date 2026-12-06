import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { connectLiveEvents, liveBurstMs, publishLocalLiveEvent, subscribeLiveTopic } from "@/lib/live/bus";
import { createNoticeBuffer } from "@/lib/live/notice-buffer";

describe("notice buffer", () => {
  it("unions ids per topic and lets a whole-topic notice absorb them", () => {
    const buffer = createNoticeBuffer();
    buffer.add("docs", ["a"]);
    buffer.add("docs", ["b", "a"]);
    buffer.add("assets", ["x"]);
    buffer.add("assets", null);
    buffer.add("assets", ["y"]);
    buffer.add("tasks", []);

    const taken = buffer.take();
    expect(taken.get("docs")).toEqual(new Set(["a", "b"]));
    expect(taken.get("assets")).toBeNull();
    expect(taken.get("tasks")).toBeNull();
    expect(buffer.size).toBe(0);
  });
});

describe("local publish", () => {
  it("delivers at once to that topic's subscribers only", () => {
    const docs = vi.fn();
    const assets = vi.fn();
    const offDocs = subscribeLiveTopic("docs", docs);
    const offAssets = subscribeLiveTopic("assets", assets);

    publishLocalLiveEvent("docs", ["a"]);
    publishLocalLiveEvent("docs");
    offDocs();
    publishLocalLiveEvent("docs", ["b"]);
    offAssets();

    expect(docs.mock.calls).toEqual([[new Set(["a"])], [null]]);
    expect(assets).not.toHaveBeenCalled();
  });
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, ((event: unknown) => void)[]>();
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, data?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) });
  }
  close() {
    this.closed = true;
  }
}

describe("remote stream", () => {
  let visibility: "visible" | "hidden" = "visible";
  const docListeners: (() => void)[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.instances = [];
    visibility = "visible";
    vi.stubGlobal("window", {});
    vi.stubGlobal("EventSource", FakeEventSource);
    vi.stubGlobal("document", {
      get visibilityState() {
        return visibility;
      },
      addEventListener: (_: string, listener: () => void) => docListeners.push(listener),
      removeEventListener: () => undefined,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    docListeners.length = 0;
  });

  it("shares one stream, coalesces bursts, and closes with its last user", () => {
    const handler = vi.fn();
    const off = subscribeLiveTopic("docs", handler);
    const releaseA = connectLiveEvents();
    const releaseB = connectLiveEvents();
    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0]!;

    source.emit("live", { t: "docs", i: ["a"] });
    source.emit("live", { t: "docs", i: ["b"] });
    source.emit("live", { t: "bogus" });
    expect(handler).not.toHaveBeenCalled();
    vi.advanceTimersByTime(liveBurstMs);
    expect(handler.mock.calls).toEqual([[new Set(["a", "b"])]]);

    releaseA();
    expect(source.closed).toBe(false);
    releaseB();
    releaseB();
    expect(source.closed).toBe(true);
    off();
  });

  it("holds notices while hidden and resyncs subscribed topics after a drop", () => {
    const handler = vi.fn();
    const off = subscribeLiveTopic("assets", handler);
    const release = connectLiveEvents();
    const source = FakeEventSource.instances[0]!;

    visibility = "hidden";
    source.emit("live", { t: "assets", i: ["x"] });
    vi.advanceTimersByTime(liveBurstMs);
    expect(handler).not.toHaveBeenCalled();
    visibility = "visible";
    for (const listener of docListeners) listener();
    expect(handler.mock.calls).toEqual([[new Set(["x"])]]);

    source.emit("error");
    source.emit("open");
    vi.advanceTimersByTime(liveBurstMs);
    expect(handler.mock.calls.at(-1)).toEqual([null]);

    release();
    off();
  });
});
