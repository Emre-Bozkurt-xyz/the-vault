import { redirect } from "next/navigation";
import {
  AppWindow,
  Globe,
  Laptop,
  PenLine,
  Puzzle,
  ScanSearch,
  ShieldCheck,
} from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { auth } from "@/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { parseAuthorizationParams } from "@/lib/mcp/authorize-request";
import type { RedirectTarget } from "@/lib/mcp/oauth-clients";
import { resolveAuthorizingClient } from "@/server/mcp-oauth";
import { OAuthErrorView } from "../oauth-error-view";
import { decideAuthorizationAction } from "./actions";

type SearchParams = Record<string, string | string[] | undefined>;

export const metadata: Metadata = {
  title: "Connect an app",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const targetCopy: Record<
  RedirectTarget["kind"],
  { icon: typeof Globe; describe: (label: string) => ReactNode }
> = {
  web: {
    icon: Globe,
    describe: (label) => (
      <>
        Returns to the website <Code>{label}</Code>
      </>
    ),
  },
  loopback: {
    icon: Laptop,
    describe: (label) => (
      <>
        Returns to a program on this computer at <Code>{label}</Code>
      </>
    ),
  },
  app: {
    icon: AppWindow,
    describe: (label) => (
      <>
        Returns to a desktop app that opens <Code>{label}</Code> links
      </>
    ),
  },
};

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="break-all bg-muted px-1 py-0.5 font-mono text-[0.8rem] text-foreground">
      {children}
    </code>
  );
}

/**
 * The consent screen of Vault's OAuth authorization server (docs/15). It names
 * the requesting app as it named itself (marked unverified), where it will
 * return to, what it will be able to do, and which account is granting it.
 * Bad requests never redirect: unknown clients and unregistered or unsafe
 * redirect URIs end on an error screen.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const parsed = parseAuthorizationParams(sp);

  if (!parsed.ok) {
    return <OAuthErrorView message={parsed.message} />;
  }

  const { params } = parsed;
  const client = await resolveAuthorizingClient(params);

  if (!client) {
    return (
      <OAuthErrorView message="The app is not registered with Vault, or the address it asked to return to is not one it registered." />
    );
  }

  const session = await auth();

  if (!session?.user?.id) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(sp)) {
      const single = first(value);
      if (single !== undefined) {
        query.set(key, single);
      }
    }
    redirect(`/login?callbackUrl=${encodeURIComponent(`/oauth/authorize?${query.toString()}`)}`);
  }

  const approveAction = decideAuthorizationAction.bind(null, "approve");
  const denyAction = decideAuthorizationAction.bind(null, "deny");
  const target = targetCopy[client.redirectTarget.kind];
  const TargetIcon = target.icon;
  const accountLabel = session.user.email ?? session.user.name ?? "your account";
  const accountName =
    session.user.email && session.user.name ? session.user.name : null;

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 py-10 text-foreground sm:px-6">
      <div className="w-full max-w-md border border-border bg-card p-6 text-card-foreground shadow-sm sm:p-8">
        <ShieldCheck className="mb-5 size-8 text-primary" aria-hidden />
        <h1 className="text-2xl font-semibold tracking-tight">
          Connect an app to your Vault?
        </h1>

        <section
          aria-label="The app asking for access"
          className="mt-6 border border-border/60 bg-background/50 px-4 py-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 break-words text-base font-medium">
              {client.name ?? "Unnamed app"}
            </p>
            <Badge variant="outline" className="text-muted-foreground">
              {client.name ? "Name not verified" : "No name given"}
            </Badge>
          </div>
          <p className="mt-2 flex gap-2 text-sm leading-6 text-muted-foreground">
            <TargetIcon className="mt-1 size-4 shrink-0" aria-hidden />
            <span>{target.describe(client.redirectTarget.label)}</span>
          </p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Apps name themselves when they register, and Vault cannot check
            that name. Approve only if you started this connection just now
            and the address above belongs to the app you expect.
          </p>
        </section>

        <h2 className="mt-6 text-sm font-semibold">If you approve, it can:</h2>
        <ul className="mt-3 space-y-3 text-sm leading-6 text-muted-foreground">
          <li className="flex gap-3">
            <ScanSearch className="mt-1 size-4 shrink-0 text-foreground" aria-hidden />
            <span>
              List, search and read every document, folder and asset your
              account can open, including ones shared with you.
            </span>
          </li>
          <li className="flex gap-3">
            <PenLine className="mt-1 size-4 shrink-0 text-foreground" aria-hidden />
            <span>
              Create, edit, move, delete and restore documents and folders, and
              embed your assets in them, with the permissions your account
              already has. Its edits are saved as yours, marked &ldquo;via
              assistant&rdquo; in version history.
            </span>
          </li>
          <li className="flex gap-3">
            <Puzzle className="mt-1 size-4 shrink-0 text-foreground" aria-hidden />
            <span>Run the actions of extensions you have turned on.</span>
          </li>
        </ul>

        <p className="mt-5 text-sm leading-6 text-muted-foreground">
          Granting access as{" "}
          <span className="font-medium text-foreground">{accountLabel}</span>
          {accountName ? <> ({accountName})</> : null}. The app keeps access
          until you revoke it in Settings &rarr; Connected apps.
        </p>

        <form className="mt-8 flex gap-3">
          <input type="hidden" name="client_id" value={params.clientId} />
          <input type="hidden" name="redirect_uri" value={params.redirectUri} />
          <input type="hidden" name="code_challenge" value={params.codeChallenge} />
          <input
            type="hidden"
            name="code_challenge_method"
            value={params.codeChallengeMethod}
          />
          {params.scope ? (
            <input type="hidden" name="scope" value={params.scope} />
          ) : null}
          {params.state ? (
            <input type="hidden" name="state" value={params.state} />
          ) : null}
          {params.resource ? (
            <input type="hidden" name="resource" value={params.resource} />
          ) : null}

          <Button
            type="submit"
            variant="outline"
            className="flex-1"
            formAction={denyAction}
          >
            Deny
          </Button>
          <Button type="submit" className="flex-1" formAction={approveAction}>
            Approve
          </Button>
        </form>
      </div>
    </main>
  );
}
