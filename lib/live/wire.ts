/**
 * The `vault_events` wire format (docs/29_LIVE_UPDATES_PLAN.md §2.2), kept
 * free of server imports so it is unit-testable and shared by the publisher
 * and the listener. `scripts/collab-server.mjs` writes the same shape by hand.
 */
export const LIVE_EVENTS_CHANNEL = "vault_events";

export const liveTopics = [
  "docs",
  "folders",
  "assets",
  "tasks",
  "friends",
  "settings",
  "public",
  // Document ids whose attached snippet CSS changed; their readers' open
  // pages re-render (docs/29_LIVE_UPDATES_PLAN.md §5).
  "styles",
] as const;

export type LiveTopic = (typeof liveTopics)[number];

export function isLiveTopic(value: unknown): value is LiveTopic {
  return typeof value === "string" && (liveTopics as readonly string[]).includes(value);
}

export type LiveEventInput = {
  topic: LiveTopic;
  /** Ids within the topic. Omit for "anything in the topic changed". */
  ids?: readonly string[];
  /** Users told in addition to the topic's resolved audience (revocations, personal topics). */
  users?: readonly string[];
  /** Every connected user. Only for public data. */
  all?: boolean;
};

export type LiveEventPayload = {
  t: LiveTopic;
  i?: string[];
  u?: string[];
  all?: true;
};

/** Postgres refuses a NOTIFY payload of 8000 bytes or more; stay well clear. */
export const maxPayloadBytes = 7000;
const idChunk = 100;
const userChunk = 100;

function byteLength(text: string) {
  return new TextEncoder().encode(text).length;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    out.push(items.slice(index, index + size));
  }
  return out;
}

/**
 * One or more NOTIFY payloads for an event. Small events are one payload.
 * Large ones are split: the ids in chunks (each resolved on its own) and the
 * explicit users in chunks carrying no ids, which those users read as "the
 * whole topic changed" — correct, only a little more refetching.
 */
export function encodeLiveEventPayloads(input: LiveEventInput): string[] {
  const ids = [...new Set(input.ids ?? [])];
  const users = [...new Set(input.users ?? [])];
  const base: LiveEventPayload = { t: input.topic };
  if (input.all) base.all = true;

  const whole: LiveEventPayload = { ...base };
  if (ids.length) whole.i = ids;
  if (users.length) whole.u = users;
  const wholeText = JSON.stringify(whole);
  if (byteLength(wholeText) <= maxPayloadBytes) return [wholeText];

  const payloads: string[] = [];
  if (ids.length) {
    for (const part of chunk(ids, idChunk)) payloads.push(JSON.stringify({ ...base, i: part }));
  } else if (input.all) {
    payloads.push(JSON.stringify(base));
  }
  for (const part of chunk(users, userChunk)) payloads.push(JSON.stringify({ t: input.topic, u: part }));
  return payloads;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const strings = value.filter((item): item is string => typeof item === "string" && item.length > 0);
  return strings.length ? strings : undefined;
}

/** Parses a NOTIFY payload; null for anything malformed. */
export function parseLiveEventPayload(raw: string): LiveEventPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (!isLiveTopic(record.t)) return null;

  const payload: LiveEventPayload = { t: record.t };
  const ids = stringArray(record.i);
  const users = stringArray(record.u);
  if (ids) payload.i = ids;
  if (users) payload.u = users;
  if (record.all === true) payload.all = true;
  return payload;
}

/** What a browser receives: the topic and, when known, the ids. Never `u`. */
export type LiveNotice = { topic: LiveTopic; ids: string[] | null };

export function formatLiveNoticeFrame(notice: LiveNotice): string {
  const data: { t: LiveTopic; i?: string[] } = { t: notice.topic };
  if (notice.ids?.length) data.i = notice.ids;
  return `event: live\ndata: ${JSON.stringify(data)}\n\n`;
}
