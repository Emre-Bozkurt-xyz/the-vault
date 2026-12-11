import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * MCP connector hardening against a real Postgres (docs/15 Phase 4): Settings
 * → Connected apps (list, revoke), the consent screen's client check, the
 * OAuth endpoints' rate limits and redirect URI policy, and the MCP route's
 * per-grant rate limit and call recording. Skipped unless `TEST_DATABASE_URL`
 * points at a migrated database. Rows are throwaway: two fresh users (their
 * tokens and codes cascade) and the test's own `mcp_clients` rows.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/mcp-connections
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

vi.mock("@/auth", () => ({ auth: async () => null }));

describe.skipIf(!databaseUrl)("MCP connector hardening (database)", () => {
  type Db = typeof import("@/db");
  type Schema = typeof import("@/db/schema");
  type Orm = typeof import("drizzle-orm");
  type Connections = typeof import("@/server/mcp-connections");
  type OAuth = typeof import("@/lib/mcp/oauth");
  type McpOAuth = typeof import("@/server/mcp-oauth");
  type Usage = typeof import("@/lib/mcp/usage");

  let db: Db["db"];
  let client: Db["client"];
  let schema: Schema;
  let orm: Orm;
  let connections: Connections;
  let oauth: OAuth;
  let mcpOAuth: McpOAuth;
  let usage: Usage;

  const userA = randomUUID();
  const userB = randomUUID();
  const userC = randomUUID();
  const suffix = randomUUID().slice(0, 8);
  const clientX = `mcp_test_x_${suffix}`;
  const clientY = `mcp_test_y_${suffix}`;
  const clientUnsafe = `mcp_test_unsafe_${suffix}`;
  const registeredClientIds: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    connections = await import("@/server/mcp-connections");
    oauth = await import("@/lib/mcp/oauth");
    mcpOAuth = await import("@/server/mcp-oauth");
    usage = await import("@/lib/mcp/usage");

    await db.insert(schema.users).values([
      { id: userA, name: "MCP hardening test user A" },
      { id: userB, name: "MCP hardening test user B" },
      { id: userC, name: "MCP hardening test user C (banned)" },
    ]);

    const common = {
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      tokenEndpointAuthMethod: "none",
    };
    await db.insert(schema.mcpClients).values([
      {
        id: clientX,
        clientName: "Test ‮App X",
        redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
        ...common,
      },
      {
        id: clientY,
        clientName: null,
        redirectUris: ["http://localhost:33418/callback"],
        ...common,
      },
      {
        // Registered before the redirect URI policy existed.
        id: clientUnsafe,
        clientName: "Legacy",
        redirectUris: ["http://evil.example.com/cb"],
        ...common,
      },
    ]);
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.inArray(schema.users.id, [userA, userB, userC]));
    await db
      .delete(schema.mcpClients)
      .where(
        orm.inArray(schema.mcpClients.id, [
          clientX,
          clientY,
          clientUnsafe,
          ...registeredClientIds,
        ]),
      );
    await client.end();
  });

  const grantInput = (clientId: string, userId: string) => ({
    clientId,
    userId,
    scope: oauth.OAUTH_SCOPE,
    resource: null,
  });

  it("lists live grants with cleaned names, redirect hosts and usage, then revokes one", async () => {
    const first = await oauth.issueTokens(grantInput(clientX, userA));
    const rotated = await oauth.rotateRefreshToken(first.refreshToken, clientX);
    expect(rotated).not.toBeNull();
    const tokenAY = await oauth.issueTokens(grantInput(clientY, userA));
    const tokenBX = await oauth.issueTokens(grantInput(clientX, userB));

    usage.recordMcpCall({
      clientId: clientX,
      userId: userA,
      call: { tool: "read_document", kind: "read", outcome: "ok", at: Date.now(), durationMs: 12 },
    });

    const apps = await connections.listConnectedAppsForUser(userA);
    expect(apps.map((app) => app.clientId).sort()).toEqual([clientX, clientY].sort());

    const appX = apps.find((app) => app.clientId === clientX)!;
    expect(appX.name).toBe("Test App X");
    expect(appX.redirectTarget).toEqual({ label: "claude.ai", kind: "web" });
    expect(appX.usage).toMatchObject({ calls: 1, writes: 0 });
    expect(appX.lastTokenIssuedAt).not.toBeNull();
    expect(Date.parse(appX.firstConnectedAt)).toBeLessThanOrEqual(
      Date.parse(appX.lastTokenIssuedAt!),
    );

    const appY = apps.find((app) => app.clientId === clientY)!;
    expect(appY.name).toBeNull();
    expect(appY.redirectTarget).toEqual({ label: "localhost:33418", kind: "loopback" });
    expect(appY.usage).toBeNull();

    // Another user cannot revoke A's grant by naming its client.
    expect(await connections.revokeConnectedAppForUser(userB, clientY)).toBe(0);
    expect(await oauth.resolveAccessToken(tokenAY.accessToken)).not.toBeNull();

    // A pending authorization code for the grant goes with it.
    const codeHash = oauth.sha256(`code-${suffix}`);
    await db.insert(schema.mcpAuthCodes).values({
      codeHash,
      clientId: clientX,
      userId: userA,
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      codeChallenge: "c".repeat(43),
      codeChallengeMethod: "S256",
      expiresAt: new Date(Date.now() + 60_000),
    });

    expect(await connections.revokeConnectedAppForUser(userA, clientX)).toBe(1);
    expect(await oauth.resolveAccessToken(rotated!.accessToken)).toBeNull();
    expect(await oauth.rotateRefreshToken(rotated!.refreshToken, clientX)).toBeNull();
    expect(
      await db
        .select()
        .from(schema.mcpAuthCodes)
        .where(orm.eq(schema.mcpAuthCodes.codeHash, codeHash)),
    ).toHaveLength(0);
    expect(usage.getMcpGrantUsage(clientX, userA)).toBeNull();

    // B's grant to the same client is untouched.
    expect(await oauth.resolveAccessToken(tokenBX.accessToken)).toMatchObject({
      userId: userB,
    });

    const after = await connections.listConnectedAppsForUser(userA);
    expect(after.map((app) => app.clientId)).toEqual([clientY]);
  });

  it("refuses a banned user's tokens, and a ban revokes every grant and pending code", async () => {
    const setBan = (bannedAt: Date | null, bannedUntil: Date | null) =>
      db.update(schema.users).set({ bannedAt, bannedUntil }).where(orm.eq(schema.users.id, userC));

    const onX = await oauth.issueTokens(grantInput(clientX, userC));
    const onY = await oauth.issueTokens(grantInput(clientY, userC));
    expect(await oauth.resolveAccessToken(onX.accessToken)).toMatchObject({ userId: userC });

    // Banned but not yet revoked: tokens and refreshes are refused anyway.
    await setBan(new Date(), null);
    expect(await oauth.resolveAccessToken(onX.accessToken)).toBeNull();
    expect(await oauth.rotateRefreshToken(onX.refreshToken, clientX)).toBeNull();

    // The refusal follows the ban, so lifting it restores an unrevoked token.
    await setBan(null, null);
    expect(await oauth.resolveAccessToken(onY.accessToken)).toMatchObject({ userId: userC });

    // What the admin ban action does: every grant and pending code goes.
    const codeHash = oauth.sha256(`banned-code-${suffix}`);
    await db.insert(schema.mcpAuthCodes).values({
      codeHash,
      clientId: clientY,
      userId: userC,
      redirectUri: "http://localhost:33418/callback",
      codeChallenge: "c".repeat(43),
      codeChallengeMethod: "S256",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await setBan(new Date(), null);
    expect(await connections.revokeAllMcpAccessForUser(userC)).toBe(2);
    expect(
      await db.select().from(schema.mcpAuthCodes).where(orm.eq(schema.mcpAuthCodes.codeHash, codeHash)),
    ).toHaveLength(0);
    expect(await connections.listConnectedAppsForUser(userC)).toEqual([]);

    // Revoked tokens stay dead after the ban ends; the user connects again.
    await setBan(null, null);
    expect(await oauth.resolveAccessToken(onX.accessToken)).toBeNull();
    expect(await oauth.resolveAccessToken(onY.accessToken)).toBeNull();
    expect(await oauth.rotateRefreshToken(onY.refreshToken, clientY)).toBeNull();

    // A temporary ban that has run out blocks nothing.
    await setBan(new Date(Date.now() - 120_000), new Date(Date.now() - 60_000));
    const fresh = await oauth.issueTokens(grantInput(clientX, userC));
    expect(await oauth.resolveAccessToken(fresh.accessToken)).toMatchObject({ userId: userC });
    expect(await oauth.rotateRefreshToken(fresh.refreshToken, clientX)).not.toBeNull();

    // Other users' grants are untouched by C's ban.
    const forB = await oauth.issueTokens(grantInput(clientY, userB));
    await setBan(new Date(), null);
    expect(await oauth.resolveAccessToken(forB.accessToken)).toMatchObject({ userId: userB });
  });

  it("resolves the consent screen's client only for a registered, safe redirect URI", async () => {
    expect(
      await mcpOAuth.resolveAuthorizingClient({
        clientId: clientX,
        redirectUri: "https://claude.ai/api/mcp/auth_callback",
      }),
    ).toMatchObject({
      id: clientX,
      name: "Test App X",
      redirectTarget: { label: "claude.ai", kind: "web" },
    });

    expect(
      await mcpOAuth.resolveAuthorizingClient({
        clientId: clientX,
        redirectUri: "https://claude.ai/other",
      }),
    ).toBeNull();
    expect(
      await mcpOAuth.resolveAuthorizingClient({
        clientId: clientUnsafe,
        redirectUri: "http://evil.example.com/cb",
      }),
    ).toBeNull();
    expect(
      await mcpOAuth.resolveAuthorizingClient({
        clientId: `missing_${suffix}`,
        redirectUri: "https://claude.ai/api/mcp/auth_callback",
      }),
    ).toBeNull();
  });

  it("registers only safe redirect URIs and rate-limits registration per address", async () => {
    const { POST } = await import("@/app/oauth/register/route");
    const address = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const register = (body: unknown) =>
      POST(
        new Request("http://localhost/oauth/register", {
          method: "POST",
          headers: { "content-type": "application/json", "cf-connecting-ip": address },
          body: JSON.stringify(body),
        }),
      );

    const unsafe = await register({
      client_name: "Bad",
      redirect_uris: ["https://ok.example/cb", "javascript:alert(1)"],
    });
    expect(unsafe.status).toBe(400);
    expect(await unsafe.json()).toMatchObject({ error: "invalid_redirect_uri" });

    const ok = await register({
      client_name: `Integration ${suffix}`,
      redirect_uris: ["https://ok.example/cb"],
    });
    expect(ok.status).toBe(201);
    const registered = (await ok.json()) as { client_id: string };
    registeredClientIds.push(registered.client_id);

    // Two spent; the rest of the hour's budget on malformed bodies (no rows).
    for (let i = 2; i < 20; i += 1) {
      expect((await register({})).status).toBe(400);
    }
    const limited = await register({ redirect_uris: ["https://ok.example/cb"] });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await limited.json()).toMatchObject({ error: "temporarily_unavailable" });
  });

  it("rate-limits the token endpoint per client", async () => {
    const { POST } = await import("@/app/oauth/token/route");
    const clientId = `mcp_flood_${suffix}`;
    const exchange = (address: string) =>
      POST(
        new Request("http://localhost/oauth/token", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "cf-connecting-ip": address,
          },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: "not-a-real-token",
            client_id: clientId,
          }),
        }),
      );

    for (let i = 0; i < 30; i += 1) {
      const response = await exchange(`192.0.2.${i + 1}`);
      expect(response.status).toBe(400);
    }
    const limited = await exchange("192.0.2.200");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).not.toBeNull();
  });

  it("refuses an MCP tool call over the grant's write budget with a JSON-RPC error and records allowed calls", async () => {
    const { POST } = await import("@/app/api/mcp/[transport]/route");
    const { checkMcpToolRateLimit, MCP_RATE_LIMITS, MCP_RATE_LIMIT_ERROR_CODE } =
      await import("@/lib/mcp/rate-limits");
    const tokens = await oauth.issueTokens(grantInput(clientY, userB));
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const callTool = (id: number, name: string, args: Record<string, unknown>) =>
      POST(
        new Request("http://localhost/api/mcp/mcp", {
          method: "POST",
          headers: {
            authorization: `Bearer ${tokens.accessToken}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      );

    for (let i = 0; i < MCP_RATE_LIMITS.write.limit; i += 1) {
      checkMcpToolRateLimit({ clientId: clientY, userId: userB }, "write");
    }

    const refused = await callTool(1, "create_document", { title: "never created" });
    expect(refused.status).toBe(200);
    const refusedBody = (await refused.json()) as {
      id: number;
      error: { code: number; message: string; data: { retryAfterSeconds: number } };
    };
    expect(refusedBody.id).toBe(1);
    expect(refusedBody.error.code).toBe(MCP_RATE_LIMIT_ERROR_CODE);
    expect(refusedBody.error.message).toMatch(/Retry in \d+ seconds?\./);
    expect(refusedBody.error.data.retryAfterSeconds).toBeGreaterThan(0);

    // Reads still go through, and the tool layer records them.
    const allowed = await callTool(2, "list_folders", {});
    expect(allowed.status).toBe(200);
    const text = await allowed.text();
    expect(text).toContain('"id":2');
    expect(text).not.toContain(String(MCP_RATE_LIMIT_ERROR_CODE));

    const recorded = usage.getMcpGrantUsage(clientY, userB);
    expect(recorded).toMatchObject({ rateLimited: 1 });
    expect(recorded?.recent.map((call) => `${call.tool}:${call.outcome}`)).toEqual([
      "list_folders:ok",
      "create_document:rate_limited",
    ]);

    const lines = info.mock.calls
      .map((args) => String(args[0]))
      .filter((line) => line.includes('"scope":"mcp"'));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.join("\n")).not.toContain(tokens.accessToken);
    expect(lines.join("\n")).not.toContain("never created");
    info.mockRestore();
  }, 60_000);
});
