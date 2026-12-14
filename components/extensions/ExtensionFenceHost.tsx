"use client";

import { lazy, Suspense, useSyncExternalStore, type ComponentType, type LazyExoticComponent } from "react";

import { ExtensionErrorBoundary } from "@/components/extensions/ExtensionErrorBoundary";
import { PendingVisual, VisualSource } from "@/components/markdown/visuals/VisualBlock";
import { renderModules } from "@/extensions/registry.render";
import type { ExtensionRenderContext, FenceProps } from "@/lib/extension-api";

const subscribeNever = () => () => {};

/**
 * The one component every extension-drawn fence renders through, in Read mode,
 * on public pages and in Live mode (`docs/23_EXTENSION_SDK_PLAN.md` §6). Like
 * `ExtensionBlockHost` it loads the component only where a document uses it,
 * and falls back to the source when it throws. Unlike a block, a fence is
 * never rendered on the server: its source is readable text, which is what
 * readers without JavaScript and static snapshots get.
 */
export function ExtensionFenceHost({
  ctx,
  name,
  source,
  showSource = true,
}: {
  ctx: ExtensionRenderContext;
  name: string;
  source: string;
  showSource?: boolean;
}) {
  const interactive = useSyncExternalStore(subscribeNever, () => true, () => false);
  const Fence = lazyFences.get(`${ctx.extensionId}:${name}`);

  if (!interactive || !Fence) return <PendingVisual kind={name} source={source} />;

  return (
    <ExtensionErrorBoundary
      extensionId={ctx.extensionId}
      label={name}
      fallback={(error) => <VisualSource source={source} show={showSource} note={error ?? "This block could not be drawn."} />}
    >
      <Suspense fallback={<PendingVisual kind={name} source={source} />}>
        {/* eslint-disable-next-line react-hooks/static-components -- looked up,
            not created: every entry in `lazyFences` is made once at module load. */}
        <Fence ctx={ctx} name={name} source={source} showSource={showSource} />
      </Suspense>
    </ExtensionErrorBoundary>
  );
}

const lazyFences: ReadonlyMap<string, LazyExoticComponent<ComponentType<FenceProps>>> = new Map(
  renderModules.flatMap((renderModule) =>
    Object.entries(renderModule.fences).map(([name, contribution]) => [
      `${renderModule.manifestId}:${name.toLowerCase()}`,
      lazy(contribution.load),
    ]),
  ),
);
