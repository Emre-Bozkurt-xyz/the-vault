import { describe, expect, it } from "vitest";

import { parseAuthorizationParams } from "@/lib/mcp/authorize-request";

const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

const valid = {
  response_type: "code",
  client_id: "mcp_abc",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: challenge,
  code_challenge_method: "S256",
};

describe("parseAuthorizationParams", () => {
  it("accepts a PKCE S256 code request and keeps the optional fields", () => {
    expect(
      parseAuthorizationParams({
        ...valid,
        state: "st",
        scope: "vault.documents",
        resource: "https://vault.example/api/mcp/mcp",
      }),
    ).toEqual({
      ok: true,
      params: {
        clientId: "mcp_abc",
        redirectUri: "https://claude.ai/api/mcp/auth_callback",
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        state: "st",
        scope: "vault.documents",
        resource: "https://vault.example/api/mcp/mcp",
      },
    });
  });

  it("takes the first of repeated query values and drops empty ones", () => {
    const result = parseAuthorizationParams({
      ...valid,
      client_id: ["mcp_abc", "mcp_other"],
      state: "",
    });
    expect(result.ok && result.params.clientId).toBe("mcp_abc");
    expect(result.ok && "state" in result.params).toBe(false);
  });

  it.each([
    ["no response_type", { ...valid, response_type: undefined }],
    ["token response_type", { ...valid, response_type: "token" }],
    ["no client_id", { ...valid, client_id: undefined }],
    ["no redirect_uri", { ...valid, redirect_uri: undefined }],
    ["no challenge", { ...valid, code_challenge: undefined }],
    ["plain PKCE", { ...valid, code_challenge_method: "plain" }],
    ["short challenge", { ...valid, code_challenge: "abc" }],
    ["bad challenge chars", { ...valid, code_challenge: `${challenge.slice(0, 42)}=` }],
    ["huge state", { ...valid, state: "s".repeat(3000) }],
  ])("refuses a request with %s", (_label, raw) => {
    expect(parseAuthorizationParams(raw).ok).toBe(false);
  });
});
