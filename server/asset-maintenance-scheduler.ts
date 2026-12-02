import "server-only";


const FIRST_CHECK_MS = 5 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;

declare global {
  var __vaultAssetMaintenanceScheduled: boolean | undefined;
}

/**
 * Whether this deployment opted in to running the asset cleanup: only the
 * production server sets `ASSET_MAINTENANCE=on` (docker-compose.production.yml).
 * Anything else, including a production build run anywhere else, is off. It
 * used to be on by default for every production build, and on 2026-12-02 one
 * run on a laptop deleted every file in the live bucket.
 */
export function assetMaintenanceOptedIn() {
  return process.env.ASSET_MAINTENANCE === "on";
}

/** Whether this server runs the cleanup on its own (opted in, production, R2 set). */
export function isAssetMaintenanceScheduled() {
  return (
    assetMaintenanceOptedIn() &&
    process.env.NODE_ENV === "production" &&
    Boolean(process.env.R2_BUCKET && process.env.R2_ENDPOINT)
  );
}

/**
 * Started once per server process from `instrumentation.ts`. Checks hourly;
 * `runAssetMaintenance` itself decides whether a run is due (~daily) and holds
 * a lease, so restarts and multiple processes do not multiply runs.
 */
export function startAssetMaintenanceSchedule() {
  if (globalThis.__vaultAssetMaintenanceScheduled) return;

  if (!isAssetMaintenanceScheduled()) return;

  globalThis.__vaultAssetMaintenanceScheduled = true;

  const check = () => {
    void import("@/server/asset-maintenance")
      .then(({ runAssetMaintenance }) => runAssetMaintenance({ trigger: "schedule" }))
      .then((result) => {
        if (result) {
          console.info("[asset-maintenance] scheduled run", result);
        }
      })
      .catch((error) => console.error("[asset-maintenance] scheduled check failed", error));
  };

  setTimeout(() => {
    check();
    setInterval(check, CHECK_EVERY_MS).unref?.();
  }, FIRST_CHECK_MS).unref?.();
}
