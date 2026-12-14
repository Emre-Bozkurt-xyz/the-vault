import { embedFrameAncestors } from "@/lib/security/csp";
import { getSiteUrl } from "@/lib/site-url";
import { isSandboxFrameKind, SANDBOX_FRAME_DOCUMENT, sandboxFramePolicy, siteOrigins } from "@/lib/visuals/sandbox-frame";

/**
 * The empty, isolated document that visuals with script run in
 * (`lib/visuals/sandbox-frame.ts`). It holds nothing: the page that frames it
 * sends the content, so there is nothing to authorize. `proxy.ts` and
 * `next.config.ts` leave its headers alone.
 */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isSandboxFrameKind(kind)) return new Response("Not found", { status: 404 });

  return new Response(SANDBOX_FRAME_DOCUMENT, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": sandboxFramePolicy(kind, siteOrigins(getSiteUrl(), request.headers), embedFrameAncestors()),
      // `no-transform`: Cloudflare otherwise adds its analytics script, which
      // the policy blocks with an error in every reader's console.
      "Cache-Control": "private, max-age=3600, no-transform",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
