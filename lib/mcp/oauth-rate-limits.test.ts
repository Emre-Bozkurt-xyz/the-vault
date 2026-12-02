import { beforeEach, describe, expect, it } from "vitest";

import {
  OAUTH_RATE_LIMITS,
  checkOAuthRateLimit,
  requestClientAddress,
  retryAfterSeconds,
} from "@/lib/mcp/oauth-rate-limits";
import { resetRateLimits } from "@/lib/rate-limit";

beforeEach(() => resetRateLimits());

describe("OAuth rate limits", () => {
  it("prefers Cloudflare's address, then the first forwarded one", () => {
    expect(
      requestClientAddress(
        new Headers({ "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }),
      ),
    ).toBe("1.1.1.1");
    expect(
      requestClientAddress(new Headers({ "x-forwarded-for": " 3.3.3.3 , 4.4.4.4" })),
    ).toBe("3.3.3.3");
    expect(requestClientAddress(new Headers())).toBe("unknown");
  });

  it("refuses past each endpoint's budget, per subject", () => {
    const now = 5_000;
    const { limit } = OAUTH_RATE_LIMITS.register;
    for (let i = 0; i < limit; i += 1) {
      expect(checkOAuthRateLimit("register", "1.1.1.1", now).ok).toBe(true);
    }

    const refused = checkOAuthRateLimit("register", "1.1.1.1", now);
    expect(refused.ok).toBe(false);
    expect(retryAfterSeconds(refused)).toBe(3600);
    expect(checkOAuthRateLimit("register", "2.2.2.2", now).ok).toBe(true);
    // Budgets are per endpoint.
    expect(checkOAuthRateLimit("tokenPerAddress", "1.1.1.1", now).ok).toBe(true);
  });
});
