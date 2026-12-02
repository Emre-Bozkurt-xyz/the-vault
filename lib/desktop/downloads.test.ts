import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DOWNLOAD_COALESCE_MS,
  foldDownload,
  onDownloadFinished,
  revealDownload,
  type DownloadGroup,
} from "@/lib/desktop/downloads";

const done = (id: string, fileName = `${id}.pdf`, success = true) => ({ id, fileName, success });

afterEach(() => vi.unstubAllGlobals());

describe("foldDownload", () => {
  it("reports one file by name and reveals it", () => {
    const { group, toast } = foldDownload(null, done("a", "report.pdf"), 1000);
    expect(toast).toEqual({ message: "Saved to Downloads: report.pdf", tone: "default", revealId: "a" });
    expect(group?.count).toBe(1);
  });

  it("merges events within the window into one count and reveals the latest", () => {
    let group: DownloadGroup | null = null;
    let toast = { message: "", revealId: null as string | null };
    let now = 0;
    for (const id of ["a", "b", "c", "d", "e"]) {
      ({ group, toast } = foldDownload(group, done(id), now));
      now += DOWNLOAD_COALESCE_MS - 1;
    }
    expect(toast.message).toBe("5 files saved to Downloads");
    expect(toast.revealId).toBe("e");
  });

  it("starts a new group after a quiet gap", () => {
    const first = foldDownload(null, done("a"), 0);
    const second = foldDownload(first.group, done("b", "b.zip"), DOWNLOAD_COALESCE_MS + 1);
    expect(second.toast.message).toBe("Saved to Downloads: b.zip");
    expect(second.group?.count).toBe(1);
  });

  it("measures the gap from the previous arrival, not the first", () => {
    let group: DownloadGroup | null = null;
    for (const at of [0, 1400, 2800, 4200]) group = foldDownload(group, done(`f${at}`), at).group;
    expect(group?.count).toBe(4);
  });

  it("reports a failure on its own and ends the group", () => {
    const first = foldDownload(null, done("a"), 0);
    const failed = foldDownload(first.group, done("b", "bad.zip", false), 100);
    expect(failed.toast).toEqual({ message: "Couldn't download bad.zip", tone: "error", revealId: null });
    expect(failed.group).toBeNull();
    expect(foldDownload(failed.group, done("c"), 200).group?.count).toBe(1);
  });

  it("copes with a missing file name", () => {
    expect(foldDownload(null, done("a", "  "), 0).toast.message).toBe("Saved to Downloads: file");
  });
});

describe("bridge calls", () => {
  function stubShell() {
    const invoke = vi.fn(async () => undefined);
    let handler: ((event: { payload: unknown }) => void) | null = null;
    const listen = vi.fn(async (_name: string, h: (event: { payload: unknown }) => void) => {
      handler = h;
      return () => {};
    });
    vi.stubGlobal("document", { documentElement: { dataset: { desktop: "0.1.0" } } });
    vi.stubGlobal("window", { __TAURI__: { core: { invoke }, event: { listen } } });
    return { invoke, listen, emit: (payload: unknown) => handler?.({ payload }) };
  }

  it("reveals by id only", async () => {
    const shell = stubShell();
    await revealDownload("abc");
    expect(shell.invoke).toHaveBeenCalledWith("download_reveal", { id: "abc" });
  });

  it("listens to download-finished and ignores malformed payloads", async () => {
    const shell = stubShell();
    const seen: unknown[] = [];
    onDownloadFinished((e) => seen.push(e));
    await Promise.resolve();
    expect(shell.listen).toHaveBeenCalledWith("download-finished", expect.any(Function));
    shell.emit({ id: "x", fileName: "x.png", success: true });
    shell.emit({ fileName: "no id" });
    shell.emit(null);
    expect(seen).toEqual([{ id: "x", fileName: "x.png", success: true }]);
  });
});
