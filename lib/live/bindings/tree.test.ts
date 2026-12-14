import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { treeBinding } from "@/lib/live/bindings/tree";
import { publishLocalLiveEvent } from "@/lib/live/bus";
import { liveKeys } from "@/lib/live/query-keys";
import {
  normalizeWorkspaceTree,
  type WorkspaceTree,
  type WorkspaceTreeSnapshotInput,
} from "@/lib/live/workspace-tree";
import { fetchWorkspaceTree } from "@/lib/live/workspace-tree-sync";

const ids = {
  a: "00000000-0000-4000-8000-00000000000a",
  b: "00000000-0000-4000-8000-00000000000b",
};

function snapshot(titles: Record<string, string>): WorkspaceTreeSnapshotInput {
  return {
    owned: Object.entries(titles).map(([id, title]) => ({
      id,
      title,
      href: `/docs/${id}`,
      updatedAt: "2026-12-01T10:00:00.000Z",
      role: "owner" as const,
    })),
    shared: [],
    archived: [],
    folders: [],
    sharedFolders: [],
    services: [],
    pinnedDocumentIds: [],
  };
}

type Pending = { url: string; resolve: (body: unknown) => void };

/** `fetch` that answers only when the test says so, recording each request. */
function controlledFetch() {
  const pending: Pending[] = [];
  const fetchMock = vi.fn(
    (url: string) =>
      new Promise<Response>((resolve) => {
        pending.push({ url, resolve: (body) => resolve(Response.json(body)) });
      }),
  );
  return { pending, fetchMock };
}

// Local notices and controlled responses only queue microtasks before updating the cache.
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("tree binding", () => {
  let queryClient: QueryClient;
  let uninstall: () => void;
  let network: ReturnType<typeof controlledFetch>;
  let stopObserving: () => void;

  beforeEach(() => {
    network = controlledFetch();
    vi.stubGlobal("fetch", network.fetchMock);
    queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: false } } });
    queryClient.setQueryData(
      liveKeys.workspaceTree(),
      normalizeWorkspaceTree(snapshot({ [ids.a]: "A", [ids.b]: "B" })),
    );
    // The Files panel: an active observer of the tree.
    stopObserving = new QueryObserver(queryClient, {
      queryKey: liveKeys.workspaceTree(),
      queryFn: () => fetchWorkspaceTree(queryClient),
    }).subscribe(() => undefined);
    uninstall = treeBinding(queryClient);
  });

  afterEach(() => {
    uninstall();
    stopObserving();
    queryClient.clear();
    vi.unstubAllGlobals();
  });

  const tree = () => queryClient.getQueryData<WorkspaceTree>(liveKeys.workspaceTree())!;

  it("refetches just the named documents and drops the ones that come back missing", async () => {
    publishLocalLiveEvent("docs", [ids.a, ids.b]);
    await flush();

    expect(network.pending).toHaveLength(1);
    const url = new URL(network.pending[0].url, "http://vault.test");
    expect(url.pathname).toBe("/api/workspace/items");
    expect(url.searchParams.get("docs")?.split(",").sort()).toEqual([ids.a, ids.b].sort());

    network.pending[0].resolve({ ...snapshot({ [ids.a]: "A renamed" }), services: undefined });
    await flush();

    expect(tree().docs[ids.a].title).toBe("A renamed");
    expect(tree().docs[ids.b]).toBeUndefined();
  });

  it("gathers a burst into one request and never overlaps fetches", async () => {
    publishLocalLiveEvent("docs", [ids.a]);
    publishLocalLiveEvent("folders", [ids.b]);
    await flush();
    expect(network.pending).toHaveLength(1);
    const first = new URL(network.pending[0].url, "http://vault.test").searchParams;
    expect(first.get("docs")).toBe(ids.a);
    expect(first.get("folders")).toBe(ids.b);

    // More notices while the first fetch is out wait for it, then go together.
    publishLocalLiveEvent("docs", [ids.b]);
    publishLocalLiveEvent("docs", [ids.a]);
    await flush();
    expect(network.pending).toHaveLength(1);

    network.pending[0].resolve(snapshot({ [ids.a]: "A" }));
    await flush();
    expect(network.pending).toHaveLength(2);
    expect(new URL(network.pending[1].url, "http://vault.test").searchParams.get("docs")?.split(",").sort())
      .toEqual([ids.a, ids.b].sort());
    network.pending[1].resolve(snapshot({ [ids.a]: "A", [ids.b]: "B" }));
    await flush();
  });

  it("refetches the whole tree for a notice without ids, a big batch, or a settings change", async () => {
    publishLocalLiveEvent("docs");
    await flush();
    expect(network.pending.map((request) => request.url)).toEqual(["/api/workspace/tree"]);
    network.pending[0].resolve(snapshot({ [ids.a]: "Only A" }));
    await flush();
    expect(Object.keys(tree().docs)).toEqual([ids.a]);

    const many = Array.from({ length: 51 }, (_, index) =>
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    publishLocalLiveEvent("docs", many);
    await flush();
    expect(network.pending[1].url).toBe("/api/workspace/tree");
    network.pending[1].resolve(snapshot({ [ids.a]: "A" }));
    await flush();

    publishLocalLiveEvent("settings");
    await flush();
    expect(network.pending[2].url).toBe("/api/workspace/tree");
    network.pending[2].resolve({ ...snapshot({ [ids.a]: "A" }), pinnedDocumentIds: [ids.a] });
    await flush();
    expect(tree().pinnedDocumentIds).toEqual([ids.a]);
  });

  it("refetches for the settings the tree is built from, and ignores the rest", async () => {
    publishLocalLiveEvent("settings", ["appearance/theme"]);
    publishLocalLiveEvent("settings", ["extensions/vault.tasks"]);
    await flush();
    expect(network.pending).toHaveLength(0);

    publishLocalLiveEvent("settings", ["workspace/pinned"]);
    await flush();
    expect(network.pending.map((request) => request.url)).toEqual(["/api/workspace/tree"]);
    network.pending[0].resolve(snapshot({ [ids.a]: "A" }));
    await flush();

    publishLocalLiveEvent("settings", ["files-assets/defaults"]);
    await flush();
    expect(network.pending[1]?.url).toBe("/api/workspace/tree");
    network.pending[1].resolve(snapshot({ [ids.a]: "A" }));
    await flush();
  });
});
