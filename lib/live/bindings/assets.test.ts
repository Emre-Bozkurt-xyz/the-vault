import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { assetsBinding } from "@/lib/live/bindings/assets";
import { publishLocalLiveEvent } from "@/lib/live/bus";
import { assetQueryKeys } from "@/lib/live/assets-queries";

/** A query function that resolves only when the test says so. */
function controlledFetch() {
  const calls: (() => void)[] = [];
  let version = 0;
  return {
    calls,
    fn: () =>
      new Promise<number>((resolve) => {
        calls.push(() => resolve((version += 1)));
      }),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("assets binding", () => {
  let queryClient: QueryClient;
  let uninstall: () => void;

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: false } } });
    uninstall = assetsBinding(queryClient);
  });

  afterEach(() => {
    uninstall();
    queryClient.clear();
  });

  it("refetches showing views, and only marks a hidden one stale", async () => {
    const shown = controlledFetch();
    const hidden = controlledFetch();
    queryClient.setQueryData(assetQueryKeys.library(), 0);
    queryClient.setQueryData(assetQueryKeys.summary(), 0);
    const offShown = new QueryObserver(queryClient, {
      queryKey: assetQueryKeys.library(),
      queryFn: shown.fn,
    }).subscribe(() => undefined);
    // A collapsed panel: its query is disabled, so not active.
    const offHidden = new QueryObserver(queryClient, {
      queryKey: assetQueryKeys.summary(),
      queryFn: hidden.fn,
      enabled: false,
    }).subscribe(() => undefined);

    publishLocalLiveEvent("assets");
    await flush();

    expect(shown.calls).toHaveLength(1);
    expect(hidden.calls).toHaveLength(0);
    expect(queryClient.getQueryState(assetQueryKeys.summary())?.isInvalidated).toBe(true);

    shown.calls[0]();
    offShown();
    offHidden();
  });

  it("runs one refresh at a time, with one follow-up for changes meanwhile", async () => {
    const library = controlledFetch();
    queryClient.setQueryData(assetQueryKeys.library(), 0);
    const off = new QueryObserver(queryClient, {
      queryKey: assetQueryKeys.library(),
      queryFn: library.fn,
    }).subscribe(() => undefined);

    publishLocalLiveEvent("assets");
    await flush();
    publishLocalLiveEvent("assets", ["a"]);
    publishLocalLiveEvent("assets", ["b"]);
    await flush();
    expect(library.calls).toHaveLength(1);

    library.calls[0]();
    await expect.poll(() => library.calls.length).toBe(2);
    library.calls[1]();
    await flush();
    expect(library.calls).toHaveLength(2);
    expect(queryClient.getQueryData(assetQueryKeys.library())).toBe(2);
    off();
  });
});
