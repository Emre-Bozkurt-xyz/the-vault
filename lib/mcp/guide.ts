import { sliceMarkdownByHeading } from "@/lib/mcp/markdown-slice";
import { failure, text } from "@/lib/mcp/tool-result";
import { getRepoDocBySlug } from "@/lib/repo-docs";

/** A shipped user guide (`content/docs`) as a tool's result, whole or one section. */
export async function guideResult(slug: string, tool: string, section?: string) {
  const guide = await getRepoDocBySlug(slug);
  if (!guide) return failure("The guide is not available.");
  if (!section) return text(guide.markdown);

  const slice = sliceMarkdownByHeading(guide.markdown, section);
  return slice
    ? text(slice.markdown)
    : failure(`No section "${section}" in the guide. Call ${tool} without a section to read it whole.`);
}
