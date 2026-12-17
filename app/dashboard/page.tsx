import { redirect } from "next/navigation";

// Stay dynamic so production never serves a statically prerendered `200
// text/x-component` response with a cached `location: /workspace` header.
// Next.js's Server Action redirect handler copies headers from its internal
// target fetch onto the action's `303` response; a `location` header there
// makes the browser follow the 303 to HTML and crash the action into
// `app/error.tsx`.
export const dynamic = "force-dynamic";

export default function DashboardPage() {
  redirect("/workspace");
}
