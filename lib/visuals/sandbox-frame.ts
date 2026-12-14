/**
 * The frame that runs script (docs/36_RENDERED_VISUALS_PLAN.md): an author's
 * HTML, and tools such as a diagram renderer that must not be trusted with the
 * page. Its document has an opaque origin, so it has no cookies, no storage and
 * no access to Vault, and its policy blocks every request. The page talks to it
 * only through messages.
 *
 * It is a route rather than `srcdoc` because `srcdoc` inherits the page's
 * policy, which will block inline script once the strict one is enforced.
 */

/** `html`: an author's. `tool`: an extension's, which may also load `/vendor/`. */
export type SandboxFrameKind = "html" | "tool";

export function isSandboxFrameKind(value: string): value is SandboxFrameKind {
  return value === "html" || value === "tool";
}

/**
 * The frame's `sandbox` attribute, repeated in its response policy so the
 * document is isolated even when opened on its own. NEVER add
 * `allow-same-origin`: with `allow-scripts` it undoes all of this. Forms are
 * allowed so a script can handle them; `form-action` stops them being sent.
 */
export const SANDBOX_FRAME_FLAGS = "allow-scripts allow-forms";

/**
 * The frame's response policy. `origins` are this site's, written out because
 * WebKit does not match `'self'` in a document with an opaque origin.
 */
export function sandboxFramePolicy(kind: SandboxFrameKind, origins: readonly string[], ancestors: readonly string[]) {
  const vendor = kind === "tool" ? origins.map((origin) => ` ${origin}/vendor/`).join("") : "";
  return [
    `sandbox ${SANDBOX_FRAME_FLAGS}`,
    "default-src 'none'",
    `script-src 'unsafe-inline'${vendor}`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "media-src data: blob:",
    `font-src data: ${origins.map((origin) => `${origin}/_next/static/media/`).join(" ")}`,
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${["'self'", ...origins, ...ancestors].join(" ")}`,
  ].join("; ");
}

/**
 * What the route serves: it asks the page around it for a document and becomes
 * it. The written document keeps the policy and the opaque origin.
 */
export const SANDBOX_FRAME_DOCUMENT = `<!doctype html><meta charset="utf-8"><title>Visual</title><script>
addEventListener("message",function(event){
  if(event.source!==parent||!event.data||typeof event.data.vaultHtml!=="string")return;
  var html=event.data.vaultHtml;document.open();document.write(html);document.close();
});
if(parent!==window)parent.postMessage({vault:"ready"},"*");
</script>`;

/** This site's origins as the browser may know it: the configured one and the one asked for. */
export function siteOrigins(configured: string, headers: Pick<Headers, "get">): string[] {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "";
  const protocol = (headers.get("x-forwarded-proto") ?? "").split(",")[0].trim() || new URL(configured).protocol.slice(0, -1);
  const asked = /^[a-z0-9.-]+(:\d+)?$/i.test(host) && /^https?$/.test(protocol) ? [`${protocol}://${host.toLowerCase()}`] : [];
  return [...new Set([configured, ...asked])];
}
