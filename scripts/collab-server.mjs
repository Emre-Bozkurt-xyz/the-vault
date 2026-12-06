import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import nextEnv from "@next/env";
import { Server } from "@hocuspocus/server";
import postgres from "postgres";
import * as Y from "yjs";

import {
  ACCESS_CHANNEL,
  ACCESS_REVOKED,
  checkEditAccess,
  connectionsForNotice,
  parseAccessNotice,
} from "./collab-access.mjs";

nextEnv.loadEnvConfig(process.cwd());

const port = Number(process.env.COLLAB_PORT ?? 1234);
const databaseUrl = process.env.DATABASE_URL;
const automaticVersionIntervalMs = 10 * 60 * 1000;
const significantVersionAbsoluteDiff = 2_000;
const significantVersionRelativeDiff = 0.25;
const assetEmbedPattern =
  /!\[\[asset:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\|([^\]\n]+))?\]\](?:\{([^}\n]*)\})?/gi;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for the collaboration server");
}

const db = postgres(databaseUrl, { max: 5 });

/** How often every open connection's access is re-checked (backstop). */
const accessRecheckIntervalMs = 2 * 60 * 1000;
/** Retries for a document whose store failed (database down), with backoff. */
const storeRetryDelaysMs = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];

/**
 * Live-update notices (server/live-events.ts, docs/29_LIVE_UPDATES_PLAN.md).
 * Payloads use the `vault_events` wire format (lib/live/wire.ts):
 * `{"t": topic, "i": [ids]}`; the web process resolves who hears them.
 *
 * - `tasks` (docs/24_TASKS_AND_AGENDA_PLAN.md §5.4): only when the document's
 *   task lines or headings changed since this process last stored it, so
 *   typing prose sends nothing. The signature is seeded when a document loads.
 * - `docs`: at most once per `docsNoticeIntervalMs` per document, so open file
 *   trees and recent lists pick up the new `updated_at` without a notice per
 *   keystroke batch; at once when the frontmatter `icon` changed (seeded when
 *   a document loads), since the tree and tabs show it.
 */
const liveEventsChannel = "vault_events";
const docsNoticeIntervalMs = 60_000;
const lastDocsNoticeAt = new Map();
const documentIcons = new Map();
const taskSignatures = new Map();
// Deliberately looser than lib/tasks/parse.ts (it ignores fences and HTML
// blocks): a false positive only costs one refetch of an unchanged index.
const taskSourceLinePattern = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX/-]\](?=[ \t]|$)|#{1,6}[ \t])/;

const server = new Server({
  port,
  name: "vault-collab",
  debounce: 1500,
  maxDebounce: 10000,
  quiet: process.env.NODE_ENV === "production",

  async onAuthenticate({ documentName, token }) {
    const payload = verifyCollabToken(token);

    if (!payload || payload.documentId !== documentName) {
      throw Object.assign(new Error("Unauthorized collaboration room"), { reason: "unauthorized" });
    }

    const access = await checkEditAccess(db, {
      documentId: documentName,
      userId: payload.userId,
      shareLinkId: payload.shareLinkId ?? null,
    });

    if (access !== "ok") {
      // The editor treats this reason as final: no retries, read-only.
      throw Object.assign(new Error("Forbidden collaboration room"), { reason: `${ACCESS_REVOKED}:${access}` });
    }

    // Becomes the connection's context, which the access re-checks read.
    return payload;
  },

  async onLoadDocument({ documentName }) {
    const [document] = await db`
      select d.markdown, dcs.yjs_state
      from documents d
      left join document_collab_states dcs
        on dcs.document_id = d.id
      where d.id = ${documentName}
        and d.deleted_at is null
      limit 1
    `;

    if (!document) {
      throw new Error("Document not found");
    }

    if (document.yjs_state) {
      return document.yjs_state;
    }

    const ydoc = new Y.Doc();
    const ytext = ydoc.getText("markdown");
    ytext.insert(0, document.markdown ?? "");
    const seededState = Buffer.from(Y.encodeStateAsUpdate(ydoc));

    await db`
      insert into document_collab_states (document_id, yjs_state)
      values (${documentName}, ${seededState})
      on conflict (document_id) do update
      set yjs_state = excluded.yjs_state,
          updated_at = now()
    `;

    return ydoc;
  },

  async onStoreDocument({ document, documentName }) {
    try {
      await storeDocument(document, documentName);
      clearStoreRetry(documentName);
    } catch (error) {
      // Hocuspocus keeps the document in memory after a failed store, but
      // nothing stores it again until the next edit; schedule that here.
      scheduleStoreRetry(document, documentName, error);
      throw error;
    }
  },

  async afterLoadDocument({ document, documentName }) {
    const markdown = document.getText("markdown").toString();
    taskSignatures.set(documentName, taskSourceSignature(markdown));
    documentIcons.set(documentName, parseDocumentMetadata(markdown).icon);
  },

  async afterUnloadDocument({ documentName }) {
    taskSignatures.delete(documentName);
    lastDocsNoticeAt.delete(documentName);
    documentIcons.delete(documentName);
    clearStoreRetry(documentName);
  },
});

async function storeDocument(document, documentName) {
    const markdown = document.getText("markdown").toString();
    const yjsState = Buffer.from(Y.encodeStateAsUpdate(document));
    const taskSignature = taskSourceSignature(markdown);
    const tasksChanged = taskSignatures.get(documentName) !== taskSignature;
    const icon = parseDocumentMetadata(markdown).icon;
    const iconChanged = documentIcons.has(documentName) && documentIcons.get(documentName) !== icon;

    await maybeCreateAutomaticDocumentVersion(documentName, markdown);

    await db.begin(async (tx) => {
      const updated = await tx`
        update documents
        set markdown = ${markdown},
            updated_at = now()
        where id = ${documentName}
          and deleted_at is null
        returning owner_id
      `;

      // Deleted (in the Bin, or gone for good) while it was open: keep none of
      // it. Writing metadata or collab state for it would either fail on a
      // foreign key or leave the collab state ahead of the stored Markdown.
      if (!updated[0]) {
        return;
      }

      // Delivered on commit, so a listener's refetch sees the stored text.
      if (tasksChanged) {
        await tx`select pg_notify(${liveEventsChannel}, ${JSON.stringify({ t: "tasks", i: [documentName] })})`;
      }
      const now = Date.now();
      if (iconChanged || now - (lastDocsNoticeAt.get(documentName) ?? 0) >= docsNoticeIntervalMs) {
        lastDocsNoticeAt.set(documentName, now);
        await tx`select pg_notify(${liveEventsChannel}, ${JSON.stringify({ t: "docs", i: [documentName] })})`;
      }

      await reconcileDocumentAssetLinks(tx, documentName, markdown);
      await syncDocumentMetadata(tx, documentName, markdown);

      await tx`
        insert into document_collab_states (document_id, yjs_state)
        values (${documentName}, ${yjsState})
        on conflict (document_id) do update
        set yjs_state = excluded.yjs_state,
            updated_at = now()
      `;
    });

    taskSignatures.set(documentName, taskSignature);
    documentIcons.set(documentName, icon);
}

const storeRetries = new Map();

function scheduleStoreRetry(document, documentName, error) {
  // Only an outage is worth retrying: a data or constraint error (Postgres
  // classes 22 and 23) fails the same way every time.
  if (typeof error?.code === "string" && /^2[23]/.test(error.code)) {
    console.error(`[collab] storing ${documentName} failed permanently; not retrying`, error);
    clearStoreRetry(documentName);
    return;
  }
  const attempt = storeRetries.get(documentName)?.attempt ?? 0;
  clearStoreRetry(documentName);
  const delay = storeRetryDelaysMs[Math.min(attempt, storeRetryDelaysMs.length - 1)];
  console.error(`[collab] storing ${documentName} failed (attempt ${attempt + 1}); retrying in ${delay / 1000}s`, error);
  const timer = setTimeout(() => {
    storeDocument(document, documentName).then(
      () => {
        storeRetries.delete(documentName);
        console.log(`[collab] stored ${documentName} after ${attempt + 1} failed attempt(s)`);
      },
      (retryError) => {
        storeRetries.set(documentName, { attempt: attempt + 1, timer: null });
        scheduleStoreRetry(document, documentName, retryError);
      },
    );
  }, delay);
  timer.unref?.();
  storeRetries.set(documentName, { attempt: attempt + 1, timer });
}

function clearStoreRetry(documentName) {
  const pending = storeRetries.get(documentName);
  if (pending?.timer) clearTimeout(pending.timer);
  storeRetries.delete(documentName);
}

// ---------------------------------------------------------------------------
// Access during the session (docs/28_COLLAB_HARDENING_PLAN.md §2.1)
// ---------------------------------------------------------------------------

/** Every open, authenticated connection with what its access depends on. */
function openConnections() {
  const result = [];
  for (const document of server.hocuspocus.documents.values()) {
    for (const connection of document.getConnections()) {
      const context = connection.context ?? {};
      if (typeof context.userId !== "string") continue;
      result.push({
        connection,
        documentName: document.name,
        userId: context.userId,
        shareLinkId: context.shareLinkId ?? null,
      });
    }
  }
  return result;
}

/**
 * Re-checks the given connections and closes the ones that lost edit access.
 * One query per distinct (document, user, share link).
 */
async function recheckAccess(entries) {
  const results = new Map();
  for (const entry of entries) {
    const key = `${entry.documentName}\0${entry.userId}\0${entry.shareLinkId ?? ""}`;
    if (!results.has(key)) {
      results.set(
        key,
        checkEditAccess(db, {
          documentId: entry.documentName,
          userId: entry.userId,
          shareLinkId: entry.shareLinkId,
        }).catch((error) => {
          // A database hiccup is not a revocation: keep the session.
          console.error("[collab] access re-check failed", error);
          return "ok";
        }),
      );
    }
    const access = await results.get(key);
    if (access !== "ok") {
      console.log(`[collab] closing ${entry.userId} on ${entry.documentName}: ${access}`);
      entry.connection.close({ code: 4403, reason: `${ACCESS_REVOKED}:${access}` });
    }
  }
}

let recheckRunning = false;
async function recheckAll() {
  if (recheckRunning) return;
  recheckRunning = true;
  try {
    await recheckAccess(openConnections());
  } finally {
    recheckRunning = false;
  }
}

const recheckTimer = setInterval(() => void recheckAll(), accessRecheckIntervalMs);
recheckTimer.unref?.();

// The web app reports changes that can remove access (server/collab-access-events.ts).
const accessListener = await db.listen(
  ACCESS_CHANNEL,
  (payload) => {
    const notice = parseAccessNotice(payload);
    if (!notice) return;
    void recheckAccess(connectionsForNotice(openConnections(), notice));
  },
  // Also runs after postgres.js re-establishes the LISTEN connection: notices
  // sent while it was down are lost, so check everything once.
  () => void recheckAll(),
);

await server.listen(port, () => {
  console.log(`Vault collaboration server listening on ${port}`);
});

/**
 * A digest of the lines the task index reads: task lines, the indented lines
 * right under them (notes and nested items), and headings (each task's
 * heading context). Empty when the document has no task lines, so a heading
 * edit in a task-free document stays silent.
 */
function taskSourceSignature(markdown) {
  const kept = [];
  let hasTask = false;
  let inTask = false;

  for (const line of markdown.split("\n")) {
    if (taskSourceLinePattern.test(line)) {
      const isHeading = /^[ \t>]*#/.test(line);
      hasTask ||= !isHeading;
      inTask = !isHeading;
      kept.push(line);
    } else if (inTask && /^[ \t>]*[ \t]\S/.test(line)) {
      kept.push(line);
    } else {
      inTask = false;
    }
  }

  return hasTask ? createHash("sha1").update(kept.join("\n")).digest("base64") : "";
}

async function shutdown() {
  clearInterval(recheckTimer);
  await accessListener.unlisten().catch(() => undefined);
  await server.destroy();
  await db.end({ timeout: 5 });
}

process.on("SIGINT", () => {
  void shutdown().then(() => process.exit(0));
});

process.on("SIGTERM", () => {
  void shutdown().then(() => process.exit(0));
});

function verifyCollabToken(token) {
  const [version, encodedPayload, signature] = String(token ?? "").split(".");

  if (version !== "v1" || !encodedPayload || !signature) {
    return null;
  }

  const expectedSignature = createHmac("sha256", getSecret())
    .update(encodedPayload)
    .digest("base64url");

  if (!safeEqual(signature, expectedSignature)) {
    return null;
  }

  const payload = JSON.parse(
    Buffer.from(encodedPayload, "base64url").toString("utf8"),
  );

  if (payload.expiresAt < Math.floor(Date.now() / 1000)) {
    return null;
  }

  if (payload.role !== "owner" && payload.role !== "editor") {
    return null;
  }

  return payload;
}

function safeEqual(a, b) {
  const aBuffer = Buffer.from(a);
  const bBuffer = Buffer.from(b);

  return aBuffer.length === bBuffer.length && timingSafeEqual(aBuffer, bBuffer);
}

function getSecret() {
  const secret =
    process.env.AUTH_SECRET ??
    (process.env.NODE_ENV === "production"
      ? undefined
      : "vault-development-only-auth-secret");

  if (!secret) {
    throw new Error("AUTH_SECRET is required for collaboration tokens");
  }

  return secret;
}

async function maybeCreateAutomaticDocumentVersion(documentId, nextMarkdown) {
  const [currentDocument] = await db`
    select id, title, markdown
    from documents
    where id = ${documentId}
      and deleted_at is null
    limit 1
  `;

  if (!currentDocument || currentDocument.markdown === nextMarkdown) {
    return;
  }

  const [latestVersion] = await db`
    select title, markdown, created_at
    from document_versions
    where document_id = ${documentId}
    order by created_at desc
    limit 1
  `;

  if (
    latestVersion &&
    latestVersion.title === currentDocument.title &&
    latestVersion.markdown === currentDocument.markdown
  ) {
    return;
  }

  const latestAgeMs = latestVersion
    ? Date.now() - new Date(latestVersion.created_at).getTime()
    : Number.POSITIVE_INFINITY;
  const diffSize = Math.abs(currentDocument.markdown.length - nextMarkdown.length);
  const relativeDiff =
    diffSize / Math.max(currentDocument.markdown.length, nextMarkdown.length, 1);
  const shouldSnapshot =
    !latestVersion ||
    latestAgeMs >= automaticVersionIntervalMs ||
    diffSize >= significantVersionAbsoluteDiff ||
    relativeDiff >= significantVersionRelativeDiff;

  if (!shouldSnapshot) {
    return;
  }

  await db`
    insert into document_versions (document_id, title, markdown, reason)
    values (
      ${documentId},
      ${currentDocument.title},
      ${currentDocument.markdown},
      'collab'
    )
  `;
}

async function reconcileDocumentAssetLinks(tx, documentId, markdown) {
  // The page cover (frontmatter `cover:`) is the document's file too.
  const coverAssetId = parseDocumentMetadata(markdown).coverAssetId;
  const embeddedAssetIds = [...new Set([...extractAssetEmbedIds(markdown), ...(coverAssetId ? [coverAssetId] : [])])];

  if (embeddedAssetIds.length === 0) {
    await tx`
      delete from document_assets
      where document_id = ${documentId}
    `;
    return;
  }

  await tx`
    delete from document_assets
    where document_id = ${documentId}
      and asset_id not in ${tx(embeddedAssetIds)}
  `;
}

function extractAssetEmbedIds(markdown) {
  return [...new Set(
    Array.from(String(markdown ?? "").matchAll(assetEmbedPattern), (match) =>
      match[1].toLowerCase(),
    ),
  )];
}

async function syncDocumentMetadata(tx, documentId, markdown) {
  const metadata = parseDocumentMetadata(markdown);

  await tx`
    insert into document_metadata (
      document_id,
      aliases,
      summary,
      status,
      project,
      icon,
      cover_asset_id
    )
    values (
      ${documentId},
      ${JSON.stringify(metadata.aliases)}::jsonb,
      ${metadata.summary},
      ${metadata.status},
      ${metadata.project},
      ${metadata.icon},
      ${metadata.coverAssetId}
    )
    on conflict (document_id) do update
    set aliases = excluded.aliases,
        summary = excluded.summary,
        status = excluded.status,
        project = excluded.project,
        icon = excluded.icon,
        cover_asset_id = excluded.cover_asset_id,
        updated_at = now()
  `;

  await tx`
    delete from document_tags
    where document_id = ${documentId}
  `;

  if (metadata.tags.length === 0) {
    return;
  }

  const tagRows = metadata.tags.map((slug) => ({
    slug,
    display_name: tagDisplayName(slug),
  }));

  await tx`
    insert into tags ${tx(tagRows, "slug", "display_name")}
    on conflict (slug) do nothing
  `;

  const existingTags = await tx`
    select id, slug
    from tags
    where slug in ${tx(metadata.tags)}
  `;
  const tagIds = metadata.tags
    .map((slug) => existingTags.find((tag) => tag.slug === slug)?.id)
    .filter(Boolean);

  if (tagIds.length === 0) {
    return;
  }

  await tx`
    insert into document_tags ${tx(
      tagIds.map((tagId) => ({ document_id: documentId, tag_id: tagId })),
      "document_id",
      "tag_id",
    )}
    on conflict do nothing
  `;
}

function parseDocumentMetadata(markdown) {
  const frontmatter = String(markdown ?? "").match(
    /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/,
  )?.[1];

  if (!frontmatter) {
    return emptyDocumentMetadata();
  }

  const fields = parseSimpleYamlFields(frontmatter);
  return {
    tags: normalizeTagList(fields.get("tags")),
    aliases: normalizeStringList(fields.get("aliases"), 160).slice(0, 32),
    summary: normalizeOptionalString(fields.get("summary"), 500),
    status: normalizeOptionalString(fields.get("status"), 80),
    project: normalizeOptionalString(fields.get("project"), 80),
    // Mirrors parseDocumentAppearance in lib/content-metadata.ts.
    icon: normalizeOptionalString(fields.get("icon"), 16),
    coverAssetId:
      normalizeOptionalString(fields.get("cover"), 80)
        ?.match(/^(?:asset:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1]
        .toLowerCase() ?? null,
  };
}

function emptyDocumentMetadata() {
  return {
    tags: [],
    aliases: [],
    summary: null,
    status: null,
    project: null,
    icon: null,
    coverAssetId: null,
  };
}

function normalizeTagList(value) {
  const rawTags = Array.isArray(value)
    ? value.flatMap((item) => splitTagInput(String(item ?? "")))
    : splitTagInput(String(value ?? ""));

  return [...new Set(
    rawTags
      .map((tag) =>
        tag
          .trim()
          .toLowerCase()
          .replace(/,/g, " ")
          .replace(/\s+/g, " ")
          .split(" ")
          .filter(Boolean)
          .map((part) =>
            part
              .replace(/-/g, "_")
              .replace(/[^a-z0-9_]/g, "")
              .replace(/_+/g, "_")
              .replace(/^_+|_+$/g, "")
              .slice(0, 64),
          )
          .filter(Boolean)
          .join(" "),
      )
      .flatMap(splitTagInput)
      .filter(Boolean),
  )].slice(0, 64);
}

function splitTagInput(value) {
  return value
    .split(/\s+/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function normalizeStringList(value, maxLength) {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(
    values
      .map((item) => String(item ?? "").trim().slice(0, maxLength))
      .filter(Boolean),
  )];
}

function normalizeOptionalString(value, maxLength) {
  const normalized = Array.isArray(value)
    ? String(value[0] ?? "").trim()
    : String(value ?? "").trim();

  return normalized ? normalized.slice(0, maxLength) : null;
}

function parseSimpleYamlFields(raw) {
  const fields = new Map();
  const lines = raw.split(/\r?\n/);
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (!line.trim() || line.trim().startsWith("#")) {
      index += 1;
      continue;
    }

    const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/);

    if (!match) {
      index += 1;
      continue;
    }

    const key = match[1].trim();
    const inlineValue = stripYamlQuotes(match[2].trim());

    // A flow list, `aliases: [Lisbon, "Lisboa, PT"]` (mirrors lib/content-metadata.ts).
    const flowList = inlineValue.match(/^\[(.*)\]$/);
    if (flowList) {
      fields.set(key, splitYamlFlowList(flowList[1]));
      index += 1;
      continue;
    }

    if (inlineValue) {
      fields.set(key, inlineValue);
      index += 1;
      continue;
    }

    const list = [];
    let cursor = index + 1;

    while (cursor < lines.length) {
      const listMatch = (lines[cursor] ?? "").match(/^\s*-\s*(.+)$/);

      if (!listMatch) {
        break;
      }

      list.push(stripYamlQuotes(listMatch[1].trim()));
      cursor += 1;
    }

    fields.set(key, list.length > 0 ? list : "");
    index = cursor;
  }

  return fields;
}

function stripYamlQuotes(value) {
  return value.replace(/^["']|["']$/g, "");
}

function tagDisplayName(slug) {
  return slug
    .split("_")
    .filter(Boolean)
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1))
    .join(" ");
}

function splitYamlFlowList(inside) {
  const items = [];
  let current = "";
  let quote = null;
  for (const char of inside) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ",") {
      items.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  items.push(current.trim());
  return items.filter(Boolean);
}
