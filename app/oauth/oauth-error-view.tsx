import { ShieldAlert } from "lucide-react";

/**
 * The OAuth authorization server's error screen. Shown instead of redirecting
 * whenever the request cannot be trusted to go back to the client (unknown
 * client, unregistered or unsafe redirect URI, malformed request): redirecting
 * there would make Vault an open redirector.
 */
export function OAuthErrorView({
  title = "This connection request can't continue",
  message,
}: {
  title?: string;
  message: string;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-background px-6 py-10 text-foreground">
      <div className="w-full max-w-md border border-border bg-card p-8 text-card-foreground shadow-sm">
        <ShieldAlert className="mb-5 size-8 text-destructive" aria-hidden />
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{message}</p>
        <p className="mt-5 text-sm leading-6 text-muted-foreground">
          Nothing was shared and no access was granted. Close this window and
          start the connection again from the app you were using.
        </p>
      </div>
    </main>
  );
}
