import type { Metadata } from "next";

import { auth } from "@/auth";
import { getUserExtensionSetting } from "@/server/user-settings";

import { CaptureNotice, CaptureWindow } from "./CaptureWindow";

export const metadata: Metadata = {
  title: "Quick capture",
  robots: { index: false, follow: false },
};

/**
 * `/desktop/capture`: the body of the desktop app's quick-capture popup
 * (docs/27_DESKTOP_APP_PLAN.md §9). A tiny always-on-top window has no use for
 * a login page, so this never redirects: it picks one of three states itself.
 * The Tasks check is the one the workspace shell uses to mount the in-app
 * quick-add dialog (`getWorkspaceData().tasksEnabled`).
 */
export default async function CapturePage() {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    return <CaptureNotice>Sign in to Vault to capture tasks</CaptureNotice>;
  }

  const tasks = await getUserExtensionSetting({ userId, extensionId: "vault.tasks" });
  if (!tasks?.enabled) {
    return <CaptureNotice>Turn on Tasks in Settings to use quick capture</CaptureNotice>;
  }

  return <CaptureWindow />;
}
