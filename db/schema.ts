import type { AdapterAccountType } from "@auth/core/adapters";
import { relations, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  primaryKey,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import type { AssetMaintenanceResult } from "../lib/asset-maintenance";
import type { SnippetStatus } from "../lib/config/snippet-limits";
import type {
  CodeJobOperation,
  CodeJobState,
} from "../lib/config/code-execution";

export type DocumentRole = "owner" | "editor" | "viewer";
export type FolderRole = "editor" | "viewer";
export type DocumentVisibility = "private" | "public";
export type DocumentShareLinkScope = "anyone" | "members";
export type DocumentShareLinkRole = "viewer" | "editor";
export type UserRole = "user" | "admin";
/**
 * `file` is any other type, accepted only from users an admin granted
 * unrestricted uploads. Always served as a sandboxed download, never inline.
 */
export type AssetKind = "image" | "pdf" | "video" | "file";
export type AssetVisibility = "private" | "public";
/**
 * Lifecycle (see `lib/asset-lifecycle.ts`): pending -> ready <-> trashed ->
 * deleted. `trashed` is the Bin: bytes and quota kept, readable by the owner
 * only. Every read path that gates on `ready` therefore excludes binned
 * assets without knowing the Bin exists.
 */
export type AssetStatus = "pending" | "ready" | "trashed" | "failed" | "deleted";
/**
 * Thumbnail/display renditions (`lib/asset-renditions.ts`). `none` until the
 * first attempt; `ready`/`failed` always carry the `rendition_version` they
 * were made with, so bumping `RENDITION_VERSION` regenerates everything.
 */
export type AssetRenditionStatus = "none" | "ready" | "failed";
/** `trashed` mirrors the asset Bin; see `lib/asset-folders.ts`. */
export type AssetFolderStatus = "active" | "trashed";
export type TagCategory =
  | "general"
  | "topic"
  | "person"
  | "place"
  | "project"
  | "technical"
  /**
   * Reserved tags the app itself gives meaning to, not free-form user
   * vocabulary — currently only `definition` (see `lib/definitions.ts`).
   * The column is plain `text` with no database enum, so adding a member
   * here needs no migration.
   */
  | "system";
export type ContentTargetKind = "document" | "asset";
export type DocumentTaskStatus = "open" | "in_progress" | "done" | "cancelled";
export type DocumentExtensionStateVisibility =
  | "private"
  | "public"
  | "editor-only";
export type UserSettingNamespace =
  | "appearance"
  | "editor"
  | "workspace"
  | "files-assets"
  | "hotkeys"
  | "advanced";
export type OfficialDocStatus = "draft" | "published" | "archived";
export type FriendRequestStatus =
  | "pending"
  | "accepted"
  | "rejected"
  | "cancelled";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name"),
    email: text("email"),
    emailVerified: timestamp("email_verified", { mode: "date" }),
    image: text("image"),
    username: text("username"),
    role: text("role").$type<UserRole>().notNull().default("user"),
    bannedAt: timestamp("banned_at", { withTimezone: true }),
    bannedUntil: timestamp("banned_until", { withTimezone: true }),
    banReason: text("ban_reason"),
    /**
     * Deployment-level switch for running code (Phase 24). Granted by an admin;
     * editing a document never implies it. Off for everyone by default.
     */
    codeExecutionAllowed: boolean("code_execution_allowed").notNull().default(false),
    profileCompletedAt: timestamp("profile_completed_at", { withTimezone: true }),
    storageUsedBytes: bigint("storage_used_bytes", { mode: "number" })
      .notNull()
      .default(0),
    /**
     * The user's tier (`user_tiers`); null follows whichever tier is the
     * default, so new signups and users whose tier is deleted land there.
     */
    tierId: uuid("tier_id").references((): AnyPgColumn => userTiers.id, {
      onDelete: "set null",
    }),
    /** Per-user storage quota; null inherits the tier's. */
    storageQuotaOverrideBytes: bigint("storage_quota_override_bytes", { mode: "number" }),
    /**
     * Per-user grant to upload any file type (stored as `kind: "file"`), not
     * just the image/PDF/video allow-list; null inherits the tier's.
     */
    unrestrictedUploadsOverride: boolean("unrestricted_uploads_override"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("users_email_unique").on(table.email),
    uniqueIndex("users_username_unique").on(table.username),
    index("users_name_idx").on(table.name),
    index("users_role_idx").on(table.role),
    index("users_banned_until_idx").on(table.bannedUntil),
    index("users_tier_id_idx").on(table.tierId),
  ],
);

/**
 * Allowance tiers (docs/03): how much a user gets, separate from `role`
 * (what they may do). A user's effective quota and upload grant are their own
 * override, else their tier's, else the default tier's
 * (`server/user-tiers.ts`). Exactly one tier is the default at a time.
 */
export const userTiers = pgTable(
  "user_tiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    storageQuotaBytes: bigint("storage_quota_bytes", { mode: "number" }).notNull(),
    /** May upload any file type, not just the image/PDF/video allow-list. */
    unrestrictedUploadsAllowed: boolean("unrestricted_uploads_allowed")
      .notNull()
      .default(false),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("user_tiers_name_unique").on(sql`lower(${table.name})`),
    uniqueIndex("user_tiers_one_default").on(table.isDefault).where(sql`${table.isDefault}`),
  ],
);

/**
 * Deployment-wide settings admins edit at runtime instead of through env vars.
 * Exactly one row (`id = true`, enforced by the check), created on first save;
 * a missing row or a null column means "use the repo default".
 */
export const deploymentSettings = pgTable(
  "deployment_settings",
  {
    id: boolean("id").primaryKey().default(true),
    /** Per-upload caps; null falls back to `ASSET_LIMITS` (lib/upload-limits.ts). */
    imageMaxUploadBytes: bigint("image_max_upload_bytes", { mode: "number" }),
    pdfMaxUploadBytes: bigint("pdf_max_upload_bytes", { mode: "number" }),
    fileMaxUploadBytes: bigint("file_max_upload_bytes", { mode: "number" }),
    videoMaxUploadBytes: bigint("video_max_upload_bytes", { mode: "number" }),
    /**
     * Daily asset cleanup (`server/asset-maintenance.ts`). `started_at` is a
     * lease so only one process runs it; `ran_at` and `result` record the last
     * finished run for the admin panel.
     */
    assetMaintenanceStartedAt: timestamp("asset_maintenance_started_at", {
      withTimezone: true,
    }),
    assetMaintenanceRanAt: timestamp("asset_maintenance_ran_at", { withTimezone: true }),
    assetMaintenanceResult: jsonb("asset_maintenance_result").$type<AssetMaintenanceResult>(),
    /**
     * This database's identity. The asset bucket records the same id in a
     * marker object (`BUCKET_MARKER_KEY`); nothing that deletes stored files
     * runs unless the two match, so a database pointed at another
     * deployment's bucket can never delete from it (incident 2026-12-02).
     */
    deploymentId: uuid("deployment_id").notNull().defaultRandom(),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [check("deployment_settings_singleton", sql`${table.id}`)],
);

export const accounts = pgTable(
  "accounts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (table) => [
    primaryKey({
      columns: [table.provider, table.providerAccountId],
    }),
    index("accounts_user_id_idx").on(table.userId),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    sessionToken: text("session_token").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.identifier, table.token],
    }),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  sessions: many(sessions),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, {
    fields: [accounts.userId],
    references: [users.id],
  }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const folders = pgTable(
  "folders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => folders.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    // Normalized tag slugs every document inside this folder (subfolders
    // included) inherits. Stored here rather than as `folder_tags` rows because
    // these are an authoring default, not a tagging of the folder itself: they
    // only ever reach the tag graph through the documents they land on, which
    // `syncDocumentMetadata` writes into `document_tags` alongside the
    // document's own frontmatter tags.
    defaultTags: jsonb("default_tags")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("folders_owner_id_idx").on(table.ownerId),
    index("folders_parent_id_idx").on(table.parentId),
    index("folders_deleted_at_idx").on(table.deletedAt),
  ],
);

export const folderPermissions = pgTable(
  "folder_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<FolderRole>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("folder_permissions_folder_user_unique").on(
      table.folderId,
      table.userId,
    ),
    index("folder_permissions_folder_id_idx").on(table.folderId),
    index("folder_permissions_user_id_idx").on(table.userId),
  ],
);

// --- Group ownership (Den embed bridge, docs/DEN_EMBED_BRIDGE.md §C.7-10) ---
//
// An integrating service (e.g. Den) is itself data, not a code branch: a
// `services` row ties its OAuth identity (`mcp_clients`, from the existing
// dynamic registration at `/oauth/register`) to a principal `users` row that
// acts as the durable owner of everything the service creates. `groups` are
// the reusable "who can edit this" unit — a chat room, a team, etc. — and
// `group_members` grants its members editor access (never more) to any
// document owned by that group, via the `getDocumentAccess` chokepoint in
// `lib/permissions.ts`. `service_tokens` authenticates the service itself
// (distinct from a user's OAuth token) for the owner-op APIs
// (`/api/embed/groups`, `/api/embed/documents`).
export const services = pgTable(
  "services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    displayName: text("display_name").notNull(),
    icon: text("icon"),
    // Nullable: a service can be bootstrapped (seed script) before or without
    // ever completing OAuth dynamic client registration.
    oauthClientId: text("oauth_client_id").references(() => mcpClients.id, {
      onDelete: "set null",
    }),
    // The principal is protected with `onDelete: "restrict"` rather than
    // `cascade` (unlike every other users.id FK in this file): documents.ownerId
    // cascades on user delete, so cascading the principal's deletion would
    // silently destroy every document the service owns.
    principalUserId: uuid("principal_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("services_slug_unique").on(table.slug),
    index("services_principal_user_id_idx").on(table.principalUserId),
    index("services_revoked_at_idx").on(table.revokedAt),
  ],
);

export const groups = pgTable(
  "groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // Nullable by design: a group with no service is a plain user-created
    // group, the reusable `workspace`-visibility direction docs/03 §2 already
    // reserves. Costs nothing to allow now even though only service-owned
    // groups are created by anything in this codebase today.
    serviceId: uuid("service_id").references(() => services.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("groups_service_id_idx").on(table.serviceId),
    index("groups_deleted_at_idx").on(table.deletedAt),
  ],
);

export const groupMembers = pgTable(
  "group_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("group_members_group_user_unique").on(
      table.groupId,
      table.userId,
    ),
    index("group_members_group_id_idx").on(table.groupId),
    index("group_members_user_id_idx").on(table.userId),
  ],
);

// Bearer credential for the service itself (distinct from a user's OAuth
// token). Only the SHA-256 hash is stored, mirroring `mcp_tokens`/
// `resolveAccessToken` in `lib/mcp/oauth.ts`.
export const serviceTokens = pgTable(
  "service_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("service_tokens_service_id_idx").on(table.serviceId),
    index("service_tokens_revoked_at_idx").on(table.revokedAt),
  ],
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    folderId: uuid("folder_id").references(() => folders.id, {
      onDelete: "set null",
    }),
    // A group-owned document (Den embed bridge, docs/DEN_EMBED_BRIDGE.md §C.7).
    // `ownerId` for a group doc is always the owning service's principal user
    // (see `services.principalUserId`) — forced because `ownerId` is NOT NULL
    // + cascades on user delete, and pointing it at a human would let that
    // human's account deletion cascade-delete the group's document. Group
    // membership (`group_members`) grants editor access through
    // `getDocumentAccess`; it never changes who the structural owner is.
    owningGroupId: uuid("owning_group_id").references(() => groups.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    markdown: text("markdown").notNull().default(""),
    visibility: text("visibility").$type<DocumentVisibility>().notNull().default("private"),
    publicSlug: text("public_slug"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("documents_owner_id_idx").on(table.ownerId),
    index("documents_folder_id_idx").on(table.folderId),
    index("documents_owning_group_id_idx").on(table.owningGroupId),
    index("documents_visibility_idx").on(table.visibility),
    index("documents_updated_at_idx").on(table.updatedAt),
    uniqueIndex("documents_public_slug_unique").on(table.publicSlug),
  ],
);

export const documentPermissions = pgTable(
  "document_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<DocumentRole>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("document_permissions_document_user_unique").on(
      table.documentId,
      table.userId,
    ),
    index("document_permissions_document_id_idx").on(table.documentId),
    index("document_permissions_user_id_idx").on(table.userId),
  ],
);

export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    markdown: text("markdown").notNull(),
    reason: text("reason").notNull().default("auto"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index("document_versions_document_created_at_idx").on(
      table.documentId,
      table.createdAt,
    ),
    index("document_versions_created_by_idx").on(table.createdBy),
  ],
);

export const documentShareLinks = pgTable(
  "document_share_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    scope: text("scope")
      .$type<DocumentShareLinkScope>()
      .notNull()
      .default("members"),
    role: text("role")
      .$type<DocumentShareLinkRole>()
      .notNull()
      .default("viewer"),
    enabled: integer("enabled").notNull().default(1),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("document_share_links_token_hash_unique").on(table.tokenHash),
    index("document_share_links_document_id_idx").on(table.documentId),
    index("document_share_links_enabled_idx").on(table.enabled),
    index("document_share_links_expires_at_idx").on(table.expiresAt),
  ],
);

export const documentCollabStates = pgTable("document_collab_states", {
  documentId: uuid("document_id")
    .primaryKey()
    .references(() => documents.id, { onDelete: "cascade" }),
  yjsState: bytea("yjs_state").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const documentExtensionStates = pgTable(
  "document_extension_states",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    extensionId: text("extension_id").notNull(),
    stateKey: text("state_key").notNull().default("default"),
    state: jsonb("state").$type<Record<string, unknown>>().notNull(),
    version: integer("version").notNull().default(1),
    visibility: text("visibility")
      .$type<DocumentExtensionStateVisibility>()
      .notNull()
      .default("private"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("document_extension_states_document_key_unique").on(
      table.documentId,
      table.extensionId,
      table.stateKey,
    ),
    index("document_extension_states_document_id_idx").on(table.documentId),
    index("document_extension_states_extension_id_idx").on(table.extensionId),
    index("document_extension_states_visibility_idx").on(table.visibility),
    index("document_extension_states_deleted_at_idx").on(table.deletedAt),
  ],
);

export const userSettings = pgTable(
  "user_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    namespace: text("namespace").$type<UserSettingNamespace>().notNull(),
    key: text("key").notNull(),
    value: jsonb("value").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("user_settings_user_namespace_key_unique").on(
      table.userId,
      table.namespace,
      table.key,
    ),
    index("user_settings_user_id_idx").on(table.userId),
    index("user_settings_namespace_idx").on(table.namespace),
  ],
);

export const userExtensionSettings = pgTable(
  "user_extension_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    extensionId: text("extension_id").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    settings: jsonb("settings")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("user_extension_settings_user_extension_unique").on(
      table.userId,
      table.extensionId,
    ),
    index("user_extension_settings_user_id_idx").on(table.userId),
    index("user_extension_settings_extension_id_idx").on(table.extensionId),
    index("user_extension_settings_enabled_idx").on(table.enabled),
  ],
);

/**
 * The media library's folder tree (docs/26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md
 * §4.2), separate from document `folders`. Owner-only for now; share links
 * (slice 6) reach a folder's live subtree.
 *
 * Binning a folder bins its whole live subtree at once: every descendant
 * folder and asset becomes `trashed` with `trashed_via_folder_id` = the binned
 * folder. Only rows with no marker are listed in the Bin, and restoring a
 * folder restores exactly the rows carrying its marker. So nothing inside a
 * binned folder is ever `active`/`ready`, and every read path that gates on
 * those statuses stays correct without walking the tree.
 */
export const assetFolders = pgTable(
  "asset_folders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => assetFolders.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    status: text("status").$type<AssetFolderStatus>().notNull().default("active"),
    trashedAt: timestamp("trashed_at", { withTimezone: true }),
    /** The binned folder whose trash took this one along; null for a Bin entry. */
    trashedViaFolderId: uuid("trashed_via_folder_id").references(
      (): AnyPgColumn => assetFolders.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index("asset_folders_owner_id_idx").on(table.ownerId),
    index("asset_folders_parent_id_idx").on(table.parentId),
    index("asset_folders_trashed_via_idx").on(table.trashedViaFolderId),
    index("asset_folders_status_trashed_at_idx").on(table.status, table.trashedAt),
    // Sibling names are unique among live folders, case-insensitively. Root
    // folders have no parent; coalesce so NULLs collide too.
    uniqueIndex("asset_folders_live_sibling_name_unique")
      .on(
        table.ownerId,
        sql`coalesce(${table.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`lower(${table.name})`,
      )
      .where(sql`${table.status} = 'active'`),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    uploaderId: uuid("uploader_id").references(() => users.id, {
      onDelete: "set null",
    }),
    storageDriver: text("storage_driver").notNull().default("r2"),
    storageBucket: text("storage_bucket").notNull(),
    storageKey: text("storage_key").notNull(),
    originalFilename: text("original_filename").notNull(),
    displayName: text("display_name").notNull(),
    description: text("description"),
    altText: text("alt_text"),
    mimeType: text("mime_type").notNull(),
    detectedMimeType: text("detected_mime_type").notNull(),
    fileExtension: text("file_extension").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    /** Pixel size after EXIF orientation; filled when renditions are made. */
    width: integer("width"),
    height: integer("height"),
    kind: text("kind").$type<AssetKind>().notNull(),
    renditionStatus: text("rendition_status")
      .$type<AssetRenditionStatus>()
      .notNull()
      .default("none"),
    renditionVersion: integer("rendition_version"),
    /**
     * When the photo was taken (EXIF), as the camera's wall clock stored as
     * UTC (`lib/exif-date.ts`); filled when renditions are made. Null if unknown.
     */
    takenAt: timestamp("taken_at", { withTimezone: true }),
    /** Video length, measured by the uploader's browser with the poster. */
    durationMs: integer("duration_ms"),
    /** Media library folder; null = the library root. */
    folderId: uuid("folder_id").references(() => assetFolders.id, {
      onDelete: "set null",
    }),
    /** Set when binned along with a folder (see `assetFolders`); null otherwise. */
    trashedViaFolderId: uuid("trashed_via_folder_id").references(
      () => assetFolders.id,
      { onDelete: "set null" },
    ),
    visibility: text("visibility").$type<AssetVisibility>().notNull().default("private"),
    status: text("status").$type<AssetStatus>().notNull().default("pending"),
    checksumSha256: text("checksum_sha256"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** When the asset entered the Bin; set only while `status = 'trashed'`. */
    trashedAt: timestamp("trashed_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("assets_owner_id_idx").on(table.ownerId),
    index("assets_status_trashed_at_idx").on(table.status, table.trashedAt),
    index("assets_folder_id_idx").on(table.folderId),
    index("assets_trashed_via_folder_id_idx").on(table.trashedViaFolderId),
    index("assets_kind_idx").on(table.kind),
    index("assets_visibility_status_idx").on(table.visibility, table.status),
    index("assets_created_at_idx").on(table.createdAt),
    index("assets_deleted_at_idx").on(table.deletedAt),
    uniqueIndex("assets_storage_key_unique").on(table.storageKey),
  ],
);

/**
 * People a media folder is shared with (docs/39_SHARED_MEDIA_FOLDERS_PLAN.md):
 * a role on the folder and its live subtree. Files they add belong to the
 * folder's owner. Ask `server/asset-folder-access.ts`, never this table.
 */
export const assetFolderPermissions = pgTable(
  "asset_folder_permissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => assetFolders.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<FolderRole>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("asset_folder_permissions_folder_user_unique").on(table.folderId, table.userId),
    index("asset_folder_permissions_user_id_idx").on(table.userId),
    check("asset_folder_permissions_role", sql`${table.role} in ('viewer', 'editor')`),
  ],
);

/**
 * A folder's join link, if it has one: a signed-in member who opens it and
 * agrees gets an `asset_folder_permissions` row with this role. Turning it off
 * deletes the row; a new link is a new row, so the old URL stops working. The
 * token is derived from the id (`lib/share-token.ts`), never stored.
 */
export const assetFolderJoinLinks = pgTable(
  "asset_folder_join_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => assetFolders.id, { onDelete: "cascade" }),
    role: text("role").$type<FolderRole>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("asset_folder_join_links_folder_unique").on(table.folderId),
    check("asset_folder_join_links_role", sql`${table.role} in ('viewer', 'editor')`),
  ],
);

/**
 * "Anyone with the link" access to a media folder (its live subtree) or one
 * asset (docs/26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md §4.3, §9). No token is
 * stored: the URL token is the row id plus an HMAC of it under `AUTH_SECRET`
 * (`lib/share-token.ts`), so a link can be shown again at any time and a
 * database leak alone can't forge one. A link works while it is not revoked,
 * not expired, and its target is live (binning the folder pauses it).
 */
export const assetShareLinks = pgTable(
  "asset_share_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    folderId: uuid("folder_id").references(() => assetFolders.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "cascade" }),
    allowDownload: boolean("allow_download").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index("asset_share_links_owner_id_idx").on(table.ownerId),
    check(
      "asset_share_links_one_target",
      sql`(${table.folderId} is null) <> (${table.assetId} is null)`,
    ),
    // At most one live link per target; "reset link" revokes, then creates.
    uniqueIndex("asset_share_links_active_folder_unique")
      .on(table.folderId)
      .where(sql`${table.revokedAt} is null and ${table.folderId} is not null`),
    uniqueIndex("asset_share_links_active_asset_unique")
      .on(table.assetId)
      .where(sql`${table.revokedAt} is null and ${table.assetId} is not null`),
  ],
);

/**
 * In-flight direct-to-R2 multipart uploads (large files). The asset row exists
 * as `status = 'pending'` with its declared size already reserved against the
 * owner's quota; this row holds what completing or aborting needs. Deleted on
 * completion or abort; rows past `expires_at` are swept (abort + release quota)
 * the next time their owner starts an upload.
 */
export const assetUploads = pgTable(
  "asset_uploads",
  {
    assetId: uuid("asset_id")
      .primaryKey()
      .references(() => assets.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** R2's multipart UploadId. */
    uploadId: text("upload_id").notNull(),
    partSizeBytes: bigint("part_size_bytes", { mode: "number" }).notNull(),
    partCount: integer("part_count").notNull(),
    /** Whether the user held the any-file-type grant when the upload began. */
    allowAnyFileType: boolean("allow_any_file_type").notNull(),
    /** Document to link on completion; edit access is rechecked then. */
    documentId: uuid("document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    shareLinkId: text("share_link_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("asset_uploads_user_id_idx").on(table.userId),
    index("asset_uploads_expires_at_idx").on(table.expiresAt),
  ],
);

export const documentAssets = pgTable(
  "document_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    linkedBy: uuid("linked_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("document_assets_document_asset_unique").on(
      table.documentId,
      table.assetId,
    ),
    index("document_assets_document_id_idx").on(table.documentId),
    index("document_assets_asset_id_idx").on(table.assetId),
    index("document_assets_linked_by_idx").on(table.linkedBy),
  ],
);

export const tags = pgTable(
  "tags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    displayName: text("display_name").notNull(),
    category: text("category").$type<TagCategory>().notNull().default("general"),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("tags_slug_unique").on(table.slug),
    index("tags_category_idx").on(table.category),
  ],
);

export const tagAliases = pgTable(
  "tag_aliases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    aliasSlug: text("alias_slug").notNull(),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("tag_aliases_alias_slug_unique").on(table.aliasSlug),
    index("tag_aliases_tag_id_idx").on(table.tagId),
  ],
);

export const documentMetadata = pgTable(
  "document_metadata",
  {
    documentId: uuid("document_id")
      .primaryKey()
      .references(() => documents.id, { onDelete: "cascade" }),
    aliases: jsonb("aliases")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    summary: text("summary"),
    status: text("status"),
    project: text("project"),
    // The page's look, from frontmatter `icon:` (an emoji) and `cover:` (an
    // asset). Kept here so listings (Files, tabs, search) show the icon
    // without reading bodies.
    icon: text("icon"),
    coverAssetId: uuid("cover_asset_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index("document_metadata_status_idx").on(table.status),
    index("document_metadata_project_idx").on(table.project),
  ],
);

export const documentTags = pgTable(
  "document_tags",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    primaryKey({ columns: [table.documentId, table.tagId] }),
    index("document_tags_tag_id_idx").on(table.tagId),
  ],
);

/**
 * One row per task line in a document (`lib/tasks/parse.ts`), regenerated
 * wholesale whenever the document is reindexed. `id` is therefore NOT a stable
 * task identity: write-back addresses a task by line + exact source text. See
 * `docs/24_TASKS_AND_AGENDA_PLAN.md` §4-5.
 */
export const documentTasks = pgTable(
  "document_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    line: integer("line").notNull(),
    rawLine: text("raw_line").notNull(),
    parentOrdinal: integer("parent_ordinal"),
    status: text("status").$type<DocumentTaskStatus>().notNull(),
    text: text("text").notNull(),
    note: text("note"),
    heading: text("heading"),
    dueDay: date("due_day", { mode: "string" }),
    dueTime: text("due_time"),
    doneDay: date("done_day", { mode: "string" }),
    priority: text("priority").$type<"high" | "medium" | "low">(),
    repeat: text("repeat"),
  },
  (table) => [
    uniqueIndex("document_tasks_document_ordinal_idx").on(
      table.documentId,
      table.ordinal,
    ),
    index("document_tasks_open_due_idx")
      .on(table.dueDay)
      .where(sql`${table.status} in ('open', 'in_progress')`),
  ],
);

/**
 * Freshness stamp per indexed document, including documents with no tasks, so
 * a task-free document is not reparsed on every agenda read. The index is
 * refreshed lazily: a document whose `updated_at` is newer than
 * `source_updated_at` is reparsed before tasks are read.
 */
export const documentTaskIndex = pgTable("document_task_index", {
  documentId: uuid("document_id")
    .primaryKey()
    .references(() => documents.id, { onDelete: "cascade" }),
  sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }).notNull(),
  indexedAt: timestamp("indexed_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const assetTags = pgTable(
  "asset_tags",
  {
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    primaryKey({ columns: [table.assetId, table.tagId] }),
    index("asset_tags_tag_id_idx").on(table.tagId),
  ],
);

export const contentLikes = pgTable(
  "content_likes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    targetKind: text("target_kind").$type<ContentTargetKind>().notNull(),
    documentId: uuid("document_id").references(() => documents.id, {
      onDelete: "cascade",
    }),
    assetId: uuid("asset_id").references(() => assets.id, {
      onDelete: "cascade",
    }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("content_likes_document_user_unique").on(
      table.documentId,
      table.userId,
    ),
    uniqueIndex("content_likes_asset_user_unique").on(table.assetId, table.userId),
    index("content_likes_target_kind_idx").on(table.targetKind),
    index("content_likes_created_at_idx").on(table.createdAt),
  ],
);

export const contentViews = pgTable(
  "content_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    targetKind: text("target_kind").$type<ContentTargetKind>().notNull(),
    documentId: uuid("document_id").references(() => documents.id, {
      onDelete: "cascade",
    }),
    assetId: uuid("asset_id").references(() => assets.id, {
      onDelete: "cascade",
    }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    anonymousHash: text("anonymous_hash"),
    viewDay: text("view_day").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("content_views_document_user_day_unique").on(
      table.documentId,
      table.userId,
      table.viewDay,
    ),
    uniqueIndex("content_views_document_anon_day_unique").on(
      table.documentId,
      table.anonymousHash,
      table.viewDay,
    ),
    uniqueIndex("content_views_asset_user_day_unique").on(
      table.assetId,
      table.userId,
      table.viewDay,
    ),
    uniqueIndex("content_views_asset_anon_day_unique").on(
      table.assetId,
      table.anonymousHash,
      table.viewDay,
    ),
    index("content_views_target_kind_idx").on(table.targetKind),
    index("content_views_created_at_idx").on(table.createdAt),
  ],
);

export const foldersRelations = relations(folders, ({ one, many }) => ({
  owner: one(users, {
    fields: [folders.ownerId],
    references: [users.id],
  }),
  parent: one(folders, {
    fields: [folders.parentId],
    references: [folders.id],
    relationName: "folder_parent",
  }),
  children: many(folders, { relationName: "folder_parent" }),
  permissions: many(folderPermissions),
  documents: many(documents),
}));

export const folderPermissionsRelations = relations(
  folderPermissions,
  ({ one }) => ({
    folder: one(folders, {
      fields: [folderPermissions.folderId],
      references: [folders.id],
    }),
    user: one(users, {
      fields: [folderPermissions.userId],
      references: [users.id],
    }),
  }),
);

export const documentsRelations = relations(documents, ({ one, many }) => ({
  owner: one(users, {
    fields: [documents.ownerId],
    references: [users.id],
  }),
  folder: one(folders, {
    fields: [documents.folderId],
    references: [folders.id],
  }),
  owningGroup: one(groups, {
    fields: [documents.owningGroupId],
    references: [groups.id],
  }),
  collabState: one(documentCollabStates, {
    fields: [documents.id],
    references: [documentCollabStates.documentId],
  }),
  permissions: many(documentPermissions),
  versions: many(documentVersions),
  shareLinks: many(documentShareLinks),
  extensionStates: many(documentExtensionStates),
  assets: many(documentAssets),
  metadata: one(documentMetadata, {
    fields: [documents.id],
    references: [documentMetadata.documentId],
  }),
  tags: many(documentTags),
}));

export const documentPermissionsRelations = relations(
  documentPermissions,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentPermissions.documentId],
      references: [documents.id],
    }),
    user: one(users, {
      fields: [documentPermissions.userId],
      references: [users.id],
    }),
  }),
);

export const documentVersionsRelations = relations(
  documentVersions,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentVersions.documentId],
      references: [documents.id],
    }),
    author: one(users, {
      fields: [documentVersions.createdBy],
      references: [users.id],
    }),
  }),
);

export const documentShareLinksRelations = relations(
  documentShareLinks,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentShareLinks.documentId],
      references: [documents.id],
    }),
    creator: one(users, {
      fields: [documentShareLinks.createdBy],
      references: [users.id],
    }),
  }),
);

export const documentCollabStatesRelations = relations(
  documentCollabStates,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentCollabStates.documentId],
      references: [documents.id],
    }),
  }),
);

export const documentExtensionStatesRelations = relations(
  documentExtensionStates,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentExtensionStates.documentId],
      references: [documents.id],
    }),
    creator: one(users, {
      fields: [documentExtensionStates.createdBy],
      references: [users.id],
    }),
    updater: one(users, {
      fields: [documentExtensionStates.updatedBy],
      references: [users.id],
    }),
  }),
);

export const userSettingsRelations = relations(userSettings, ({ one }) => ({
  user: one(users, {
    fields: [userSettings.userId],
    references: [users.id],
  }),
}));

export const userExtensionSettingsRelations = relations(
  userExtensionSettings,
  ({ one }) => ({
    user: one(users, {
      fields: [userExtensionSettings.userId],
      references: [users.id],
    }),
  }),
);

export const assetsRelations = relations(assets, ({ one, many }) => ({
  owner: one(users, {
    fields: [assets.ownerId],
    references: [users.id],
  }),
  uploader: one(users, {
    fields: [assets.uploaderId],
    references: [users.id],
  }),
  documentAssets: many(documentAssets),
}));

export const documentAssetsRelations = relations(documentAssets, ({ one }) => ({
  document: one(documents, {
    fields: [documentAssets.documentId],
    references: [documents.id],
  }),
  asset: one(assets, {
    fields: [documentAssets.assetId],
    references: [assets.id],
  }),
  linker: one(users, {
    fields: [documentAssets.linkedBy],
    references: [users.id],
  }),
}));

// User-authored CSS snippets. `sourceCss` is what the author wrote;
// `compiledCss` is the sanitized, scope-placeholdered output that is the ONLY
// thing ever served to viewers. Raw source is never delivered to a browser.
export const snippets = pgTable(
  "snippets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    sourceCss: text("source_css").notNull().default(""),
    compiledCss: text("compiled_css").notNull().default(""),
    compiledHash: text("compiled_hash").notNull().default(""),
    status: text("status").$type<SnippetStatus>().notNull().default("ok"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("snippets_owner_name_unique").on(table.ownerId, table.name),
    index("snippets_owner_id_idx").on(table.ownerId),
  ],
);

// Explicit per-document attachment of a snippet, ordered. Applied for every
// permitted viewer of the document.
export const documentSnippets = pgTable(
  "document_snippets",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    snippetId: uuid("snippet_id")
      .notNull()
      .references(() => snippets.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    primaryKey({ columns: [table.documentId, table.snippetId] }),
    index("document_snippets_document_id_idx").on(table.documentId),
    index("document_snippets_snippet_id_idx").on(table.snippetId),
  ],
);

export const snippetsRelations = relations(snippets, ({ one, many }) => ({
  owner: one(users, {
    fields: [snippets.ownerId],
    references: [users.id],
  }),
  documentSnippets: many(documentSnippets),
}));

export const documentSnippetsRelations = relations(
  documentSnippets,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentSnippets.documentId],
      references: [documents.id],
    }),
    snippet: one(snippets, {
      fields: [documentSnippets.snippetId],
      references: [snippets.id],
    }),
  }),
);

export const friendRequests = pgTable(
  "friend_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requesterId: uuid("requester_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").$type<FriendRequestStatus>().notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("friend_requests_requester_recipient_unique").on(
      table.requesterId,
      table.recipientId,
    ),
    index("friend_requests_requester_id_idx").on(table.requesterId),
    index("friend_requests_recipient_id_idx").on(table.recipientId),
    index("friend_requests_status_idx").on(table.status),
  ],
);

export const friendships = pgTable(
  "friendships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userLowId: uuid("user_low_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userHighId: uuid("user_high_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("friendships_user_pair_unique").on(table.userLowId, table.userHighId),
    index("friendships_user_low_id_idx").on(table.userLowId),
    index("friendships_user_high_id_idx").on(table.userHighId),
  ],
);

export const officialDocs = pgTable(
  "official_docs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    category: text("category").notNull().default("Guides"),
    sortOrder: integer("sort_order").notNull().default(0),
    markdown: text("markdown").notNull().default(""),
    status: text("status")
      .$type<OfficialDocStatus>()
      .notNull()
      .default("draft"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("official_docs_slug_unique").on(table.slug),
    index("official_docs_status_updated_at_idx").on(
      table.status,
      table.updatedAt,
    ),
    index("official_docs_category_sort_idx").on(table.category, table.sortOrder),
    index("official_docs_created_by_idx").on(table.createdBy),
  ],
);

export const officialDocsRelations = relations(officialDocs, ({ one }) => ({
  creator: one(users, {
    fields: [officialDocs.createdBy],
    references: [users.id],
  }),
  updater: one(users, {
    fields: [officialDocs.updatedBy],
    references: [users.id],
  }),
}));

// --- MCP OAuth (self-hosted authorization server for the MCP endpoint) ---

// OAuth clients registered via Dynamic Client Registration (RFC 7591). MCP
// clients (e.g. Claude) register themselves; they are public PKCE clients, so
// no client secret is stored.
export const mcpClients = pgTable("mcp_clients", {
  id: text("id").primaryKey(), // client_id
  clientName: text("client_name"),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  grantTypes: jsonb("grant_types").$type<string[]>().notNull(),
  responseTypes: jsonb("response_types").$type<string[]>().notNull(),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method")
    .notNull()
    .default("none"),
  scope: text("scope"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

// Short-lived authorization codes (PKCE). The plaintext code is never stored —
// only its SHA-256 hash. One-time use: deleted on exchange.
export const mcpAuthCodes = pgTable(
  "mcp_auth_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpClients.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    codeChallengeMethod: text("code_challenge_method").notNull(),
    scope: text("scope"),
    resource: text("resource"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [index("mcp_auth_codes_expires_at_idx").on(table.expiresAt)],
);

// Issued access/refresh tokens, stored as SHA-256 hashes. Revocable via
// revokedAt; the access token is audience-bound to the MCP resource (RFC 8707).
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    accessTokenHash: text("access_token_hash").primaryKey(),
    refreshTokenHash: text("refresh_token_hash").unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => mcpClients.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    scope: text("scope"),
    resource: text("resource"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index("mcp_tokens_user_id_idx").on(table.userId),
    index("mcp_tokens_refresh_token_hash_idx").on(table.refreshTokenHash),
  ],
);

// Records each embed boot token (see lib/embed-boot-token.ts) as it is
// redeemed by `GET /embed/editor/[docId]`, enforcing single-use via the `jti`
// primary key: a replayed token collides on insert and is rejected. Rows are
// opportunistically pruned past `expiresAt` by the consuming query rather than
// a cron job, since tokens live at most 60 seconds.
export const embedBootTokenUses = pgTable(
  "embed_boot_token_uses",
  {
    jti: text("jti").primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    usedAt: timestamp("used_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("embed_boot_token_uses_expires_at_idx").on(table.expiresAt)],
);

/**
 * Redeemed desktop app sign-in codes (docs/04 "Desktop app sign-in"). Mirrors
 * `embed_boot_token_uses`: the code's `jti` is inserted on redemption, so a
 * second redemption of the same code conflicts and fails. Codes live at most
 * 60 seconds; `server/desktop-auth.ts` prunes expired rows on each exchange.
 * No user foreign key on purpose: the row only records that a code was spent.
 */
export const desktopLoginCodeUses = pgTable(
  "desktop_login_code_uses",
  {
    jti: text("jti").primaryKey(),
    usedAt: timestamp("used_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("desktop_login_code_uses_expires_at_idx").on(table.expiresAt)],
);

export const servicesRelations = relations(services, ({ one, many }) => ({
  principal: one(users, {
    fields: [services.principalUserId],
    references: [users.id],
  }),
  oauthClient: one(mcpClients, {
    fields: [services.oauthClientId],
    references: [mcpClients.id],
  }),
  groups: many(groups),
  tokens: many(serviceTokens),
}));

export const groupsRelations = relations(groups, ({ one, many }) => ({
  service: one(services, {
    fields: [groups.serviceId],
    references: [services.id],
  }),
  members: many(groupMembers),
  documents: many(documents),
}));

export const groupMembersRelations = relations(groupMembers, ({ one }) => ({
  group: one(groups, {
    fields: [groupMembers.groupId],
    references: [groups.id],
  }),
  user: one(users, {
    fields: [groupMembers.userId],
    references: [users.id],
  }),
}));

export const serviceTokensRelations = relations(serviceTokens, ({ one }) => ({
  service: one(services, {
    fields: [serviceTokens.serviceId],
    references: [services.id],
  }),
}));

/**
 * Cached daily foreign-exchange rates for the `:calc` extension
 * (docs/19_CALC_EXTENSION_PLAN.md §6).
 *
 * Not user data: this is a shared, provider-sourced cache with no owner and no
 * permission model — every row is public reference data, so nothing here needs
 * an access check.
 *
 * Day-scoped, not timestamped. A finance report needs "the rate on 2026-09-08",
 * not "the rate right now"; pinning a document to a date is what makes its
 * totals reproducible instead of drifting on every page load.
 *
 * Rows are stored per pair but written a whole base table at a time (one
 * provider request covers every conversion in every document that day).
 * `rate` is `numeric`, never a float — it feeds money arithmetic.
 */
export const fxRates = pgTable(
  "fx_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Currency the rate is quoted against, e.g. `EUR`. */
    base: text("base").notNull(),
    /** Currency being priced, e.g. `CAD`. */
    quote: text("quote").notNull(),
    /** Publication day, `YYYY-MM-DD`. */
    rateDate: date("rate_date", { mode: "string" }).notNull(),
    /** Units of `quote` per 1 `base`. */
    rate: numeric("rate", { precision: 24, scale: 12 }).notNull(),
    /** Provider id, shown in the value's provenance tooltip. */
    provider: text("provider").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex("fx_rates_base_quote_date_unique").on(
      table.base,
      table.quote,
      table.rateDate,
    ),
    // Serves "the most recent table on or before X", the lookup every render
    // makes, including the weekend case where the requested day never published.
    index("fx_rates_base_date_idx").on(table.base, table.rateDate),
  ],
);

/**
 * Code execution jobs (`docs/22_CODE_BLOCKS_AND_EXECUTION_PLAN.md` §7).
 *
 * `source`, `stdin` and every output column are **private user data**: they
 * belong to the submitting user, never enter Markdown, collaboration, public
 * pages or MCP, and are deleted by retention rather than kept. Output is stored
 * as inert text and must be rendered as text — never as HTML, Markdown, or with
 * terminal escapes interpreted.
 */
export const codeJobs = pgTable(
  "code_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Authorizes the feature. It is NOT a claim that `source` was ever saved. */
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    operation: text("operation").$type<CodeJobOperation>().notNull(),
    /** Catalog id from `lib/code/languages.ts`, never a command or image name. */
    languageId: text("language_id").notNull(),
    /** Server-side runtime profile id, resolved at submission. */
    profileId: text("profile_id").notNull(),
    /** Pinned image the attempt actually used; recorded with every result. */
    imageDigest: text("image_digest"),
    runtimeVersion: text("runtime_version"),

    /** Editor snapshot, which may be newer than the debounced document save. */
    source: text("source").notNull(),
    stdin: text("stdin").notNull().default(""),
    /** Lets the editor mark a result stale once the block's text moves on. */
    sourceHash: text("source_hash").notNull(),

    state: text("state").$type<CodeJobState>().notNull().default("queued"),
    /** Client-supplied; deduplicates browser retries. Unique per user. */
    requestId: text("request_id").notNull(),

    // Lease bookkeeping. Delivery is at-least-once, so `attemptId` is what
    // makes a late result from a superseded attempt rejectable.
    workerId: text("worker_id"),
    attemptId: uuid("attempt_id"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),

    compilerOutput: text("compiler_output"),
    stdout: text("stdout"),
    stderr: text("stderr"),
    exitCode: integer("exit_code"),
    signal: text("signal"),
    outputTruncated: boolean("output_truncated").notNull().default(false),

    queueMs: integer("queue_ms"),
    prepareMs: integer("prepare_ms"),
    compileMs: integer("compile_ms"),
    runMs: integer("run_ms"),

    queuedAt: timestamp("queued_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Retention deadline; a sweeper deletes rows past it. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    // A browser retry of the same click must not become a second execution.
    uniqueIndex("code_jobs_user_request_unique").on(table.userId, table.requestId),
    // The claim query: oldest queued job, filtered by profile.
    index("code_jobs_claimable_idx").on(table.state, table.queuedAt),
    // "My recent jobs", and the per-user admission count.
    index("code_jobs_user_queued_idx").on(table.userId, table.queuedAt),
    // Lease reclamation sweeps by expiry across non-terminal rows.
    index("code_jobs_lease_idx").on(table.leaseExpiresAt),
    index("code_jobs_expires_idx").on(table.expiresAt),
  ],
);

export const codeJobsRelations = relations(codeJobs, ({ one }) => ({
  user: one(users, { fields: [codeJobs.userId], references: [users.id] }),
  document: one(documents, {
    fields: [codeJobs.documentId],
    references: [documents.id],
  }),
}));
