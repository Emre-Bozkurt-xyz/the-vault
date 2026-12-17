import { failure, text, type ToolResult } from "@/lib/mcp/tool-result";
import { sliceMarkdownByHeading } from "@/lib/mcp/markdown-slice";
import { outlineWithLines } from "@/lib/mcp/workspace-index";
import { getRepoDocBySlug, listRepoDocs } from "@/lib/repo-docs";
import { slugify } from "@/lib/slug";

/**
 * The shipped user guides (`content/docs`) for agents: the same pages people
 * read, so exact syntax has one home and is never repeated in a tool
 * description or a skill.
 */

/** A guide up to this long is sent whole; a longer one by its sections. */
const WHOLE_GUIDE_CHARS = 10_000;

/** Every guide's name, grouped, to choose one from. */
export async function guideList(): Promise<ToolResult> {
  const byCategory = new Map<string, string[]>();
  for (const guide of await listRepoDocs()) {
    const names = byCategory.get(guide.category) ?? [];
    names.push(guide.title.toLowerCase() === guide.slug.replace(/-/g, " ") ? guide.slug : `${guide.slug} (${guide.title})`);
    byCategory.set(guide.category, names);
  }
  return text(
    [
      "Pass one as `guide`:",
      ...[...byCategory].map(([category, names]) => `${category}: ${names.join(", ")}`),
    ].join("\n"),
  );
}

async function findGuide(name: string) {
  const bySlug = (await getRepoDocBySlug(name.trim())) ?? (await getRepoDocBySlug(slugify(name)));
  if (bySlug) return bySlug;
  const wanted = name.trim().toLowerCase();
  return (await listRepoDocs()).find((guide) => guide.title.toLowerCase() === wanted) ?? null;
}

/**
 * A guide: whole when short, else its opening and its sections to pick from,
 * or the sections asked for. Naming the guide's own title gets all of it.
 */
export async function guideResult(
  name: string,
  section?: string | readonly string[],
): Promise<ToolResult> {
  const guide = await findGuide(name);
  if (!guide) {
    const names = (await listRepoDocs()).map((entry) => entry.slug).join(", ");
    return failure(`No guide "${name}". There are: ${names}.`);
  }

  const headings = outlineWithLines(guide.markdown);
  const sections = headings.filter((heading) => heading.level === 2);
  const wanted = section === undefined ? [] : typeof section === "string" ? [section] : section;

  if (wanted.length > 0) {
    const found = wanted.map((heading) => sliceMarkdownByHeading(guide.markdown, heading));
    const missing = wanted.filter((_, index) => !found[index]);
    if (missing.length > 0) {
      return failure(
        `No section "${missing.join('", "')}" in the guide "${guide.title}". Its sections: ${sections.map((heading) => heading.text).join("; ")}.`,
      );
    }
    return text(found.map((slice) => slice!.markdown.trim()).join("\n\n"));
  }

  if (guide.markdown.length <= WHOLE_GUIDE_CHARS || sections.length < 2) {
    return text(guide.markdown);
  }

  const lines = guide.markdown.replace(/\r\n/g, "\n").split("\n");
  const size = (index: number) =>
    lines.slice(sections[index]!.line - 1, (sections[index + 1]?.line ?? lines.length + 1) - 1).join("\n").length;

  return text(
    [
      lines.slice(0, sections[0]!.line - 1).join("\n").trim(),
      "",
      `This guide is long (${guide.markdown.length.toLocaleString("en")} characters). Call again with the sections you need, several at once if useful, as \`section\`:`,
      ...sections.map((heading, index) => `- ${heading.text} (${size(index).toLocaleString("en")})`),
    ].join("\n"),
  );
}
