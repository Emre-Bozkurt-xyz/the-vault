import { describe, expect, it } from "vitest";

import { fileCountLabel, parseZipNotice, runSequentialDownloads } from "@/lib/bulk-download";

const items = ["a", "b", "c"].map((name) => ({ url: `/x/${name}`, displayName: name }));

describe("runSequentialDownloads", () => {
  it("triggers every item in order, waiting between (not before) them", async () => {
    const events: string[] = [];
    const result = await runSequentialDownloads(items, {
      trigger: (item) => events.push(`get ${item.displayName}`),
      wait: async (ms) => {
        events.push(`wait ${ms}`);
      },
      gapMs: 10,
      onProgress: ({ done, total }) => events.push(`${done}/${total}`),
    });

    expect(result).toEqual({ started: 3, cancelled: false });
    expect(events).toEqual(["get a", "1/3", "wait 10", "get b", "2/3", "wait 10", "get c", "3/3"]);
  });

  it("stops at the next step once cancelled, even mid-wait", async () => {
    const controller = new AbortController();
    const got: string[] = [];
    const result = await runSequentialDownloads(items, {
      trigger: (item) => got.push(item.displayName),
      wait: async () => controller.abort(),
      signal: controller.signal,
    });

    expect(got).toEqual(["a"]);
    expect(result).toEqual({ started: 1, cancelled: true });
  });

  it("does nothing when already cancelled or empty", async () => {
    const controller = new AbortController();
    controller.abort();
    const got: string[] = [];
    expect(await runSequentialDownloads(items, { trigger: (item) => got.push(item.displayName), signal: controller.signal })).toEqual({
      started: 0,
      cancelled: true,
    });
    expect(await runSequentialDownloads([], { trigger: () => got.push("x") })).toEqual({ started: 0, cancelled: false });
    expect(got).toEqual([]);
  });
});

describe("fileCountLabel", () => {
  it("pluralises", () => {
    expect(fileCountLabel(1)).toBe("1 file");
    expect(fileCountLabel(2)).toBe("2 files");
    expect(fileCountLabel(1200)).toBe(`${(1200).toLocaleString()} files`);
  });
});

describe("parseZipNotice", () => {
  it("accepts only known codes", () => {
    expect(parseZipNotice("busy")).toBe("busy");
    expect(parseZipNotice("large")).toBe("large");
    expect(parseZipNotice("gone")).toBe("gone");
    expect(parseZipNotice("toString")).toBeNull();
    expect(parseZipNotice(["busy"])).toBeNull();
    expect(parseZipNotice(undefined)).toBeNull();
  });
});
