import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The service worker (`public/sw.js`) only runs in production builds, so the
 * browser suite never exercises it. These tests load the real file and drive
 * its `fetch` listener, because what it chooses to intercept matters: a
 * navigation it re-fetches reaches the server as a worker fetch
 * (`Sec-Fetch-Site: same-origin`, `Sec-Fetch-Dest: empty`), and
 * `/api/desktop/session` refuses anything but a navigation the browser made
 * itself. On 2026-12-01 the worker intercepted that route and desktop sign-in
 * failed in production only.
 */

type FetchListener = (event: {
  request: { method: string; url: string; mode: string };
  respondWith: (response: unknown) => void;
  waitUntil: (promise: unknown) => void;
}) => void;

function loadFetchListener(): FetchListener {
  const source = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
  const listeners = new Map<string, FetchListener>();
  const self = {
    location: { origin: "https://vault.example" },
    addEventListener: (type: string, listener: FetchListener) => listeners.set(type, listener),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  const caches = {
    open: async () => ({ match: async () => undefined, put: async () => {}, delete: async () => {}, keys: async () => [] }),
    keys: async () => [],
    delete: async () => true,
  };
  const fetch = async () => new Response("ok");
  new Function("self", "caches", "fetch", source)(self, caches, fetch);
  const listener = listeners.get("fetch");
  if (!listener) throw new Error("public/sw.js registered no fetch listener");
  return listener;
}

function intercepts(listener: FetchListener, url: string, mode = "navigate", method = "GET") {
  let intercepted = false;
  listener({
    request: { method, url, mode },
    respondWith: (response) => {
      intercepted = true;
      // Swallow the handler's promise; only whether it took the request matters.
      void Promise.resolve(response).catch(() => {});
    },
    waitUntil: () => {},
  });
  return intercepted;
}

describe("service worker fetch handling", () => {
  const listener = loadFetchListener();
  const origin = "https://vault.example";

  it("handles ordinary page navigations", () => {
    expect(intercepts(listener, `${origin}/workspace`)).toBe(true);
    expect(intercepts(listener, `${origin}/docs/abc`)).toBe(true);
    expect(intercepts(listener, `${origin}/login`)).toBe(true);
  });

  it("never intercepts a navigation to an API route", () => {
    expect(intercepts(listener, `${origin}/api/desktop/session?code=x&verifier=y`)).toBe(false);
    expect(intercepts(listener, `${origin}/api/auth/callback/github?code=x`)).toBe(false);
    expect(intercepts(listener, `${origin}/api/health`)).toBe(false);
  });

  it("leaves API fetches, other origins and non-GET requests alone", () => {
    expect(intercepts(listener, `${origin}/api/documents/1`, "cors")).toBe(false);
    expect(intercepts(listener, "https://elsewhere.example/workspace")).toBe(false);
    expect(intercepts(listener, `${origin}/workspace`, "navigate", "POST")).toBe(false);
  });

  it("still serves fingerprinted build assets and icons", () => {
    expect(intercepts(listener, `${origin}/_next/static/chunks/app.js`, "no-cors")).toBe(true);
    expect(intercepts(listener, `${origin}/icons/icon-192.png`, "no-cors")).toBe(true);
  });
});
