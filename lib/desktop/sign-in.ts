/**
 * Desktop app sign-in, web side (docs/27_DESKTOP_APP_PLAN.md §5). The login
 * page's "Sign in with your browser" button asks the shell to start the flow:
 * the shell makes a PKCE verifier and state and opens the system browser at
 * `/desktop/connect`. Goes through the bridge; never touches `window.__TAURI__`.
 */

import { desktopInvoke } from "./bridge";
import { isDesktop } from "./detect";

export type DesktopSignInStart = "started" | "unavailable";

/**
 * `"unavailable"` outside the shell (e.g. a browser sending a desktop
 * User-Agent). Inside it the command returns nothing on success, and the
 * bridge also maps a failed call to `null`, so both read as `"started"`; the
 * button stays usable for another try.
 */
export async function desktopSignInStart(): Promise<DesktopSignInStart> {
  if (!isDesktop()) return "unavailable";
  await desktopInvoke<null>("sign_in_start");
  return "started";
}
