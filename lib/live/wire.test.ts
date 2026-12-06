import { describe, expect, it } from "vitest";

import {
  encodeLiveEventPayloads,
  formatLiveNoticeFrame,
  maxPayloadBytes,
  parseLiveEventPayload,
} from "@/lib/live/wire";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("live event wire format", () => {
  it("encodes a small event as one payload that parses back", () => {
    const payloads = encodeLiveEventPayloads({ topic: "docs", ids: [uuid(1), uuid(1)], users: [uuid(2)] });
    expect(payloads).toHaveLength(1);
    expect(parseLiveEventPayload(payloads[0]!)).toEqual({ t: "docs", i: [uuid(1)], u: [uuid(2)] });
  });

  it("encodes a topic-wide event without ids", () => {
    expect(encodeLiveEventPayloads({ topic: "settings", users: [uuid(3)] })).toEqual([
      JSON.stringify({ t: "settings", u: [uuid(3)] }),
    ]);
    expect(encodeLiveEventPayloads({ topic: "public", all: true })).toEqual([
      JSON.stringify({ t: "public", all: true }),
    ]);
  });

  it("splits a large event so every payload fits and nothing is lost", () => {
    const ids = Array.from({ length: 450 }, (_, n) => uuid(n));
    const users = Array.from({ length: 230 }, (_, n) => uuid(10_000 + n));
    const payloads = encodeLiveEventPayloads({ topic: "folders", ids, users });

    expect(payloads.length).toBeGreaterThan(1);
    const parsed = payloads.map((payload) => {
      expect(new TextEncoder().encode(payload).length).toBeLessThanOrEqual(maxPayloadBytes);
      return parseLiveEventPayload(payload)!;
    });
    expect(new Set(parsed.flatMap((p) => p.i ?? []))).toEqual(new Set(ids));
    expect(new Set(parsed.flatMap((p) => p.u ?? []))).toEqual(new Set(users));
    // Explicit users never ride on an id chunk, so they always resync the topic.
    expect(parsed.every((p) => !(p.i && p.u))).toBe(true);
  });

  it("rejects malformed payloads and unknown topics", () => {
    expect(parseLiveEventPayload("not json")).toBeNull();
    expect(parseLiveEventPayload("[]")).toBeNull();
    expect(parseLiveEventPayload(JSON.stringify({ t: "secrets" }))).toBeNull();
    expect(parseLiveEventPayload(JSON.stringify({ t: "docs", i: [1, "", "a"], u: "x" }))).toEqual({
      t: "docs",
      i: ["a"],
    });
  });

  it("never sends the recipient list to a browser", () => {
    const frame = formatLiveNoticeFrame({ topic: "docs", ids: [uuid(1)] });
    expect(frame).toBe(`event: live\ndata: {"t":"docs","i":["${uuid(1)}"]}\n\n`);
    expect(formatLiveNoticeFrame({ topic: "assets", ids: null })).toBe('event: live\ndata: {"t":"assets"}\n\n');
  });
});
