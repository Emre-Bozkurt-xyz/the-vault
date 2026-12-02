import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { MonitorSmartphone } from "lucide-react";

import { auth } from "@/auth";
import { requireActiveUser } from "@/server/authz";

import { ConnectConsent } from "./ConnectConsent";
import { desktopConnectPath, parseDesktopConnectParams } from "./params";

export const metadata: Metadata = {
  title: "Sign in to the desktop app",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * `/desktop/connect?challenge=…&state=…&scheme=…`: the browser half of desktop
 * app sign-in (docs/04 "Desktop app sign-in"). The shell opens it in the
 * system browser; a signed-in user confirms, and the consent action mints a
 * single-use code that goes back to the shell through `{scheme}://auth`.
 */
export default async function DesktopConnectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = parseDesktopConnectParams(await searchParams);

  if (!params) {
    return (
      <ConnectShell>
        <h1 className="text-2xl font-semibold tracking-tight">This link isn&apos;t valid</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Start signing in again from the Vault desktop app.
        </p>
      </ConnectShell>
    );
  }

  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(desktopConnectPath(params))}`);
  }

  // Banned users go to /banned; a session without a user row 404s.
  const user = await requireActiveUser();
  const accountLabel =
    user.nickname && user.email
      ? `${user.nickname} (${user.email})`
      : (user.email ?? user.nickname ?? user.username ?? "your account");

  return (
    <ConnectShell>
      <ConnectConsent
        challenge={params.challenge}
        state={params.state}
        scheme={params.scheme}
        accountLabel={accountLabel}
      />
    </ConnectShell>
  );
}

function ConnectShell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <section className="mx-auto grid min-h-screen w-full max-w-5xl place-items-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-md border border-border bg-card p-8 text-card-foreground shadow-sm">
          <MonitorSmartphone className="mb-5 size-8 text-primary" aria-hidden="true" />
          {children}
        </div>
      </section>
    </main>
  );
}
