import type { Metadata } from "next";

import { OAuthErrorView } from "../oauth-error-view";

export const metadata: Metadata = {
  title: "Connection error",
  robots: { index: false, follow: false },
};

/**
 * Where the consent form's server action sends a request it refuses
 * (`decideAuthorizationAction`). Only a fixed set of reasons is shown; nothing
 * from the query string is echoed.
 */
const messages = {
  invalid_request: "The authorization request was incomplete or malformed.",
  invalid_client:
    "The app is not registered with Vault, or the address it asked to return to is not one it registered.",
  rate_limited:
    "Too many authorization attempts in a short time. Wait a few minutes and try again.",
} as const;

type Reason = keyof typeof messages;

function isReason(value: string | undefined): value is Reason {
  return value !== undefined && Object.hasOwn(messages, value);
}

export default async function OAuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string | string[] }>;
}) {
  const { reason } = await searchParams;
  const key = Array.isArray(reason) ? reason[0] : reason;

  return (
    <OAuthErrorView
      message={isReason(key) ? messages[key] : messages.invalid_request}
    />
  );
}
