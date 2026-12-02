import { runMultipartUpload, type UploadProgress } from "@/lib/asset-upload-client";
import type { MissingAsset } from "@/lib/asset-restore";

/**
 * Browser side of "Restore missing files" (`server/asset-restore.ts`): read
 * the list of files whose contents are gone, and put one back from the
 * owner's local copy. The bytes go straight to storage in parts, exactly like
 * a large upload; the server writes nothing until "complete" has re-checked
 * that the asset's key is still empty, and then verifies what landed.
 */

const HEAD_BYTES = 64 * 1024;
const RATE_LIMIT_RETRIES = 3;

export async function fetchMissingAssets(signal?: AbortSignal): Promise<MissingAsset[]> {
  const response = await fetch("/api/assets/missing", { cache: "no-store", signal });
  const payload = (await response.json().catch(() => null)) as {
    missing?: MissingAsset[];
    error?: string;
  } | null;
  if (!response.ok || !Array.isArray(payload?.missing)) {
    throw new Error(payload?.error ?? "Could not check for missing files.");
  }
  return payload.missing;
}

export type RestoreResult = { id: string; kind: string; renditionsReset: boolean; replaced: boolean };

/**
 * Restores one asset from `file`. Throws with the server's message on refusal.
 * `replace` ("Restore from a file") lets the size and format differ.
 */
export async function restoreMissingAsset(
  asset: Pick<MissingAsset, "id">,
  file: Blob,
  options: { signal?: AbortSignal; onProgress?: (progress: UploadProgress) => void; replace?: boolean } = {},
): Promise<RestoreResult> {
  const base = `/api/assets/missing/${encodeURIComponent(asset.id)}/upload`;
  options.onProgress?.({ phase: "starting", loadedBytes: 0, totalBytes: file.size });

  let plan: { token: string; partSizeBytes: number; partCount: number } | null = null;
  for (let attempt = 0; plan === null; attempt += 1) {
    const form = new FormData();
    form.set("head", file.slice(0, Math.min(HEAD_BYTES, file.size)));
    form.set("size", String(file.size));
    if (options.replace) form.set("replace", "1");
    const response = await fetch(base, { method: "POST", body: form, signal: options.signal });
    const payload = (await response.json().catch(() => null)) as
      | { token?: string; partSizeBytes?: number; partCount?: number; error?: string }
      | null;

    if (response.status === 429 && attempt < RATE_LIMIT_RETRIES) {
      await wait(20_000 * (attempt + 1), options.signal);
      continue;
    }
    if (!response.ok || !payload?.token || !payload.partSizeBytes || !payload.partCount) {
      throw new Error(payload?.error ?? "Could not start the restore.");
    }
    plan = { token: payload.token, partSizeBytes: payload.partSizeBytes, partCount: payload.partCount };
  }

  const completed = await runMultipartUpload<{ restored: RestoreResult }>(
    file,
    { base: `${base}/${encodeURIComponent(plan.token)}`, partSizeBytes: plan.partSizeBytes, partCount: plan.partCount },
    options,
  );
  return completed.restored;
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

/**
 * Runs `jobs` with at most `limit` in flight, in order. Resolves when all have
 * settled; `run` reports each job's own outcome.
 */
export async function runWithConcurrency<T>(
  jobs: readonly T[],
  limit: number,
  run: (job: T, index: number) => Promise<void>,
) {
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next;
      next += 1;
      await run(jobs[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, jobs.length)) }, worker));
}
