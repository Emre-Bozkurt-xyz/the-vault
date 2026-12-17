import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AlertCircle } from "lucide-react";

import { signIn, auth } from "@/auth";
import { PublicPage } from "@/components/public-page";
import { TitleAccent } from "@/components/vault-brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isDesktopRequest } from "@/lib/desktop/detect";
import {
  devSignInAction,
  devSignInAsEmailAction,
  isDevLoginEnabled,
} from "@/server/dev-auth";

import { sanitizeCallbackUrl } from "./callback-url";
import { DesktopSignInButton } from "./DesktopSignInButton";
import { GitHubMark, GoogleMark } from "@/components/provider-marks";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    devError?: string;
    callbackUrl?: string;
  }>;
}) {
  const { error, devError, callbackUrl } = await searchParams;
  const redirectTo = sanitizeCallbackUrl(callbackUrl);

  const session = await auth();

  if (session?.user?.id) {
    redirect(redirectTo);
  }

  const showDevLogin = isDevLoginEnabled();
  const accountNotLinked = error === "OAuthAccountNotLinked";
  const desktopCodeFailed = error === "desktop";
  // The desktop app signs in through the system browser (docs/27 §5). The
  // User-Agent only picks which controls to show; it authorizes nothing.
  const desktop = isDesktopRequest(await headers());
  // In the app these open in the browser (the shell sends new windows there),
  // so the sign-in screen is never replaced by a page with no way back.
  const legalLinkProps = desktop ? { target: "_blank", rel: "noreferrer" } : {};

  return (
    <PublicPage desktop={desktop}>
      <main className="mx-auto flex w-full max-w-[21rem] flex-1 flex-col justify-center py-8 text-center sm:pb-[10vh] [@media(max-height:28rem)]:py-2 [@media(max-height:28rem)]:[&>*+*]:mt-3">
        <h1 className="vault-display text-[clamp(3rem,min(13vw,14vh),4rem)] leading-tight">
          Sign in to <TitleAccent>Vault</TitleAccent>
        </h1>

        {accountNotLinked || desktopCodeFailed ? (
          <p
            role="alert"
            className="mt-5 flex gap-2 text-left text-sm leading-6"
          >
            <AlertCircle aria-hidden="true" className="mt-1 size-4 shrink-0" />
            {accountNotLinked
              ? "That email is already attached to another sign-in method. Sign in with the provider you used first, then connect this provider from Settings."
              : "That sign-in link expired or was already used. Try again."}
          </p>
        ) : null}

        {desktop ? (
          <div className="mt-8">
            <DesktopSignInButton />
          </div>
        ) : (
          <div className="mt-8 grid gap-3">
            <form
              action={async () => {
                "use server";
                await signIn("github", { redirectTo });
              }}
            >
              <Button
                type="submit"
                variant="outline"
                className="h-12 w-full gap-3"
              >
                <GitHubMark />
                Continue with GitHub
              </Button>
            </form>

            <form
              action={async () => {
                "use server";
                await signIn("google", { redirectTo });
              }}
            >
              <Button
                type="submit"
                variant="outline"
                className="h-12 w-full gap-3"
              >
                <GoogleMark />
                Continue with Google
              </Button>
            </form>
          </div>
        )}

        <p className="mt-6 text-[0.8125rem] leading-5 text-balance text-foreground/65">
          By signing in, you agree to the{" "}
          <Link
            href="/terms"
            className="whitespace-nowrap text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-current"
            {...legalLinkProps}
          >
            Terms and Conditions
          </Link>{" "}
          and acknowledge the{" "}
          <Link
            href="/privacy"
            className="whitespace-nowrap text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-current"
            {...legalLinkProps}
          >
            Privacy Policy
          </Link>
          .
        </p>

        {showDevLogin ? (
          <div className="mt-10 border-t border-border pt-5">
            <p className="text-xs font-medium text-muted-foreground">
              Local development
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <form action={devSignInAction}>
                <input type="hidden" name="devUser" value="owner" />
                <input type="hidden" name="callbackUrl" value={redirectTo} />
                <Button type="submit" variant="outline" className="w-full">
                  Dev owner
                </Button>
              </form>
              <form action={devSignInAction}>
                <input type="hidden" name="devUser" value="collaborator" />
                <input type="hidden" name="callbackUrl" value={redirectTo} />
                <Button type="submit" variant="outline" className="w-full">
                  Dev collaborator
                </Button>
              </form>
            </div>
            <form action={devSignInAsEmailAction} className="mt-2 flex gap-2">
              <input type="hidden" name="callbackUrl" value={redirectTo} />
              <Input
                type="email"
                name="email"
                aria-label="Existing user email"
                placeholder="Sign in as existing user…"
                required
                className="flex-1"
              />
              <Button type="submit" variant="outline">
                Go
              </Button>
            </form>
            {devError ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {devError}
              </p>
            ) : null}
          </div>
        ) : null}
      </main>
    </PublicPage>
  );
}
