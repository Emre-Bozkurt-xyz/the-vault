"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  getExtensionManifest,
  getInstalledExtensionIds,
} from "@/lib/extension-host/manifests";
import { MAX_DISMISSED_MISSING, MEDIA_VIEWS, parseMediaLibraryPrefs } from "@/lib/media-library";
import { canonicalizeBinding, isValidBinding } from "@/lib/shortcuts/binding";
import { isShortcutId } from "@/lib/shortcuts/registry";
import { requireActiveUser } from "@/server/authz";
import { isOwnedDocumentForUser } from "@/server/extension-documents";
import { publishLiveEvent } from "@/server/live-events";
import {
  getUserSetting,
  upsertUserSetting,
  getUserExtensionSetting,
  listUserExtensionSettings,
  resetUserExtensionSettings,
  setUserExtensionEnabled,
  upsertUserExtensionSettings,
} from "@/server/user-settings";

/**
 * Tells the user's other open tabs (and devices) that their settings changed
 * (the `settings` live topic, docs/29_LIVE_UPDATES_PLAN.md §2.3); they re-read
 * them (`LiveSettingsSync`). Called after the write commits.
 *
 * `setting` names what changed (`namespace/key`, or `extensions/<id>`) and
 * travels as the notice's id, so a view that depends on one setting skips the
 * rest: the file tree refetches only for `workspace/pinned` and the Bin
 * retention in `files-assets/defaults` (`lib/live/bindings/tree.ts`).
 */
function publishSettingsChanged(userId: string, setting: string) {
  return publishLiveEvent({ topic: "settings", ids: [setting], users: [userId] });
}

const themeIdSchema = z.enum([
  "dark",
  "light",
  "midnight",
  "graphite",
  "paper",
  "system",
]);
const editorModeSchema = z.enum(["live", "read", "source"]);
const extensionIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9._-]*$/i);

export async function setUserExtensionEnabledAction(formData: FormData) {
  const user = await requireActiveUser();
  const extensionId = extensionIdSchema.parse(formData.get("extensionId"));
  const enabled = formData.get("enabled") === "true";

  await setUserExtensionEnabled({
    userId: user.id,
    extensionId,
    enabled,
    allowedExtensionIds: getInstalledExtensionIds(),
  });
  await publishSettingsChanged(user.id, `extensions/${extensionId}`);

  // The whole layout, not just the settings route: the settings modal is mounted
  // in the workspace layout, and an extension turning on or off adds or removes
  // its settings page there, as well as its slash commands in any open editor.
  revalidatePath("/", "layout");
}

export async function saveAppearanceSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const parsed = z
    .object({
      themeId: themeIdSchema,
      accentColor: z.enum(["neutral", "blue", "green", "rose"]),
      editorFontSize: z.number().int().min(13).max(22),
      readingFontSize: z.number().int().min(14).max(24),
      monospaceFont: z.enum(["geist", "system", "serif"]),
      readableLineLength: z.boolean(),
    })
    .parse(input);

  await upsertUserSetting({
    userId: user.id,
    namespace: "appearance",
    key: "theme",
    value: parsed,
  });
  await publishSettingsChanged(user.id, "appearance/theme");

  revalidatePath("/dashboard/settings");
}

export async function saveWorkspaceSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const value = z
    .object({
      restoreTabs: z.boolean(),
      rememberPanels: z.boolean(),
      openLinksInNewTab: z.boolean(),
      defaultPanel: z.enum(["files", "search", "gallery", "assets", "docs"]),
    })
    .parse(input);

  await upsertUserSetting({
    userId: user.id,
    namespace: "workspace",
    key: "defaults",
    value,
  });
  await publishSettingsChanged(user.id, "workspace/defaults");

  revalidatePath("/dashboard/settings");
}

export async function saveEditorSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const value = z
    .object({
      defaultMode: editorModeSchema,
      lineNumbers: z.boolean(),
      readableLineLength: z.boolean(),
      autoSaveDelayMs: z.coerce.number().int().min(300).max(5000),
      spellcheck: z.boolean(),
      slashMenu: z.boolean(),
      codeSuggestions: z.boolean(),
    })
    .parse(input);

  await upsertUserSetting({
    userId: user.id,
    namespace: "editor",
    key: "defaults",
    value,
  });
  await publishSettingsChanged(user.id, "editor/defaults");

  revalidatePath("/dashboard/settings");
}

export async function saveFilesAssetsSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const value = z
    .object({
      defaultImageLayout: z.enum(["block", "wrap", "inline"]),
      defaultImageWidth: z.enum(["small", "medium", "large", "full"]),
      copyEmbedsWithTitle: z.boolean(),
      openPdfsInNewTab: z.boolean(),
      showPrivatePublishWarning: z.boolean(),
      binRetentionDays: z
        .union([
          z.literal(7),
          z.literal(14),
          z.literal(30),
          z.literal(60),
          z.literal(90),
          z.null(),
        ]),
      confirmMoveToBin: z.boolean().default(true),
    })
    .parse(input);

  await upsertUserSetting({
    userId: user.id,
    namespace: "files-assets",
    key: "defaults",
    value,
  });
  await publishSettingsChanged(user.id, "files-assets/defaults");

  revalidatePath("/dashboard/settings");
}

/**
 * Flips only `confirmMoveToBin`, merged into the stored files & assets row, so
 * the Move to Bin prompt's "Don't ask again" box does not need (or clobber) the
 * rest of that section's values.
 */
export async function setConfirmMoveToBinAction(input: unknown) {
  const user = await requireActiveUser();
  const confirmMoveToBin = z.boolean().parse(input);
  const current = await getUserSetting({
    userId: user.id,
    namespace: "files-assets",
    key: "defaults",
  });

  await upsertUserSetting({
    userId: user.id,
    namespace: "files-assets",
    key: "defaults",
    value: { ...(current?.value ?? {}), confirmMoveToBin },
  });
  await publishSettingsChanged(user.id, "files-assets/defaults");
}

/**
 * Remembers the media library's view format (masonry, grid, list, details),
 * its captions, and a dismissed "missing their contents" banner.
 * Its own row, `files-assets/media-library`, so saving the Files & assets
 * settings section (which rewrites `files-assets/defaults`) never resets it.
 */
export async function setMediaLibraryViewAction(input: unknown) {
  const user = await requireActiveUser();
  // A bare view (older callers) or any subset of the preferences; the rest
  // keep their saved values.
  const patch = z
    .union([
      z.enum(MEDIA_VIEWS).transform((view) => ({ view })),
      z
        .object({
          view: z.enum(MEDIA_VIEWS).optional(),
          showNames: z.boolean().optional(),
          dismissedMissingIds: z.array(z.string().uuid()).max(MAX_DISMISSED_MISSING).optional(),
        })
        .strict(),
    ])
    .parse(input);
  const scope = { userId: user.id, namespace: "files-assets", key: "media-library" } as const;
  const current = parseMediaLibraryPrefs((await getUserSetting(scope))?.value);

  await upsertUserSetting({ ...scope, value: { ...current, ...patch } });
  await publishSettingsChanged(user.id, "files-assets/media-library");
}

export async function saveHotkeysSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const parsed = z
    .object({
      editorShortcutsEnabled: z.boolean(),
      vimMode: z.boolean(),
      keybindings: z.record(z.string(), z.string().nullable()),
    })
    .parse(input);

  // Keep only known shortcut ids with valid (canonicalized) chords or null.
  const keybindings: Record<string, string | null> = {};
  for (const [id, binding] of Object.entries(parsed.keybindings)) {
    if (!isShortcutId(id)) {
      continue;
    }
    if (binding === null) {
      keybindings[id] = null;
    } else if (isValidBinding(binding)) {
      keybindings[id] = canonicalizeBinding(binding) ?? binding;
    }
  }

  await upsertUserSetting({
    userId: user.id,
    namespace: "hotkeys",
    key: "defaults",
    value: {
      editorShortcutsEnabled: parsed.editorShortcutsEnabled,
      vimMode: parsed.vimMode,
      keybindings,
    },
  });
  await publishSettingsChanged(user.id, "hotkeys/defaults");

  revalidatePath("/dashboard/settings");
}

export async function saveCoreFeaturesSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const value = z
    .object({
      livePreview: z.boolean(),
      wikiLinks: z.boolean(),
      assetEmbeds: z.boolean(),
      callouts: z.boolean(),
      math: z.boolean(),
      documentEmbeds: z.boolean(),
    })
    .parse(input);

  await upsertUserSetting({
    userId: user.id,
    namespace: "workspace",
    key: "core-features",
    value,
  });
  await publishSettingsChanged(user.id, "workspace/core-features");

  revalidatePath("/dashboard/settings");
}

export async function saveAdvancedSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const value = z
    .object({
      debugHistoryRestore: z.boolean(),
      confirmDestructiveActions: z.boolean(),
      reduceMotion: z.boolean(),
    })
    .parse(input);

  await upsertUserSetting({
    userId: user.id,
    namespace: "advanced",
    key: "defaults",
    value,
  });
  await publishSettingsChanged(user.id, "advanced/defaults");

  revalidatePath("/dashboard/settings");
}

export async function resetUserExtensionSettingsAction(formData: FormData) {
  const user = await requireActiveUser();
  const extensionId = extensionIdSchema.parse(formData.get("extensionId"));
  const extension = getExtensionManifest(extensionId);

  if (!extension) {
    throw new Error("Unknown extension id.");
  }

  const existing = await getUserExtensionSetting({
    userId: user.id,
    extensionId,
    allowedExtensionIds: getInstalledExtensionIds(),
  });

  await resetUserExtensionSettings({
    userId: user.id,
    extensionId,
    enabled: existing?.enabled ?? extension.defaultEnabled ?? false,
    settings: extension.settings?.defaults ?? {},
    version: extension.version,
    allowedExtensionIds: getInstalledExtensionIds(),
  });
  await publishSettingsChanged(user.id, `extensions/${extensionId}`);

  revalidatePath("/", "layout");
}

export async function upsertUserExtensionSettingsAction(input: unknown) {
  const user = await requireActiveUser();
  const parsed = z
    .object({
      extensionId: extensionIdSchema,
      settings: z.record(z.string(), z.unknown()),
    })
    .parse(input);
  const extension = getExtensionManifest(parsed.extensionId);

  if (!extension) {
    throw new Error("Unknown extension id.");
  }

  const existing = await getUserExtensionSetting({
    userId: user.id,
    extensionId: parsed.extensionId,
    allowedExtensionIds: getInstalledExtensionIds(),
  });
  const settings = validateExtensionSettings(
    parsed.extensionId,
    parsed.settings,
  );
  for (const section of extension.settings?.sections ?? []) {
    for (const field of section.fields) {
      if (field.type !== "document") continue;
      const documentId = (settings as Record<string, unknown>)[field.key];
      if (documentId !== null && documentId !== undefined &&
          (typeof documentId !== "string" || !(await isOwnedDocumentForUser(user.id, documentId)))) {
        throw new Error("Select a document you own.");
      }
    }
  }

  const saved = await upsertUserExtensionSettings({
    userId: user.id,
    extensionId: parsed.extensionId,
    enabled: existing?.enabled ?? extension.defaultEnabled ?? false,
    settings,
    version: extension.version,
    allowedExtensionIds: getInstalledExtensionIds(),
  });
  await publishSettingsChanged(user.id, `extensions/${parsed.extensionId}`);

  // Extension settings are read where documents render (a calendar's week start,
  // where `/def` files definitions), and the modal's own pages are server-built
  // in the layout; revalidating only the settings route would leave both stale.
  revalidatePath("/", "layout");

  return saved;
}

export async function listCurrentUserExtensionSettings() {
  const user = await requireActiveUser();

  return listUserExtensionSettings({
    userId: user.id,
    allowedExtensionIds: getInstalledExtensionIds(),
  });
}

function validateExtensionSettings(
  extensionId: string,
  settings: Record<string, unknown>,
) {
  const extensionSettings = getExtensionManifest(extensionId)?.settings;

  if (!extensionSettings?.schema) {
    return settings;
  }

  return extensionSettings.schema.parse({
    ...(extensionSettings.defaults ?? {}),
    ...settings,
  });
}

/** Most documents a Pinned section holds; older pins fall off the end. */
const maxPinnedDocuments = 30;

/**
 * The documents pinned to the top of the Files panel, in order. Stored as one
 * `workspace/pinned` row; ids of documents the user can no longer see are
 * simply not shown (the panel only lists documents it has).
 */
export async function setPinnedDocumentsAction(input: unknown) {
  const user = await requireActiveUser();
  const documentIds = [...new Set(z.array(z.string().uuid()).max(200).parse(input))].slice(
    0,
    maxPinnedDocuments,
  );
  await upsertUserSetting({
    userId: user.id,
    namespace: "workspace",
    key: "pinned",
    value: { documentIds },
  });
  await publishSettingsChanged(user.id, "workspace/pinned");
}
