import { describe, expect, it } from "vitest";

import {
  KNOWLEDGE_BASE_MISSING_HINT,
  buildKnowledgeBaseContext,
  findKnowledgeBase,
  renderKnowledgeBaseContext,
  type KnowledgeBaseDocument,
  type KnowledgeBaseFolder,
  type KnowledgeBaseSnapshot,
} from "@/lib/mcp/knowledge-base";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function folder(
  folderId: string,
  name: string,
  parentId: string | null,
  path: string,
  access: KnowledgeBaseFolder["access"] = "owner",
): KnowledgeBaseFolder {
  return { id: folderId, name, parentId, path, access };
}

function doc(
  docId: string,
  title: string,
  folderId: string | null,
  folderPath: string | null,
  markdown: string,
  source: KnowledgeBaseDocument["source"] = "owned",
): KnowledgeBaseDocument {
  return {
    id: docId,
    title,
    markdown,
    folderId,
    folderPath,
    path: folderPath ? `${folderPath}/${title}` : title,
    source,
    updatedAt: 0,
  };
}

const kb = folder("f-kb", ".kb", null, ".kb");
const projects = folder("f-projects", "projects", "f-kb", ".kb/projects");
const archive = folder("f-archive", "archive", "f-projects", ".kb/projects/archive");
const me = folder("f-me", "me", "f-kb", ".kb/me");
const work = folder("f-work", "Work", null, "Work");

const readme = doc(id(1), "README", kb.id, kb.path, "# Rules\nRead the index first.");
const index = doc(id(2), "Index", kb.id, kb.path, `# Index\n- [[doc:${id(3)}|Deploy pipeline]]`);
const deploy = doc(
  id(3),
  "Deploy pipeline",
  projects.id,
  projects.path,
  `---\nsummary: How the app deploys\ntype: project\nstatus: active\nupdated: 2026-12-06\n---\n# Deploy pipeline\nPush to master deploys. See [[doc:${id(4)}|Profile]] and [[doc:${id(9)}|Ops]].`,
);
const profile = doc(
  id(4),
  "Profile",
  me.id,
  me.path,
  "---\nsummary: Who the user is\ntype: person\n---\nPrefers short deploy notes.",
);
const oldProject = doc(
  id(5),
  "Old deploy scripts",
  archive.id,
  archive.path,
  "---\nsummary: Retired deploy scripts\n---\nThe old deploy ran by hand.",
);
const ops = doc(id(9), "Ops", work.id, work.path, "---\nsummary: Work ops\n---\nNot in the kb.");

function snapshot(
  documents: KnowledgeBaseDocument[] = [readme, index, deploy, profile, oldProject, ops],
  folders: KnowledgeBaseFolder[] = [kb, projects, archive, me, work],
): KnowledgeBaseSnapshot {
  return { folders, documents };
}

describe("findKnowledgeBase", () => {
  it("finds the owned root .kb folder, any case, with every nested note", () => {
    const upper = folder("f-kb", ".KB", null, ".KB");
    const found = findKnowledgeBase(snapshot(undefined, [upper, projects, archive, me, work]));

    expect(found?.folder.id).toBe("f-kb");
    expect(found?.documents.map((document) => document.id).sort()).toEqual(
      [id(1), id(2), id(3), id(4), id(5)].sort(),
    );
  });
});

describe("buildKnowledgeBaseContext", () => {
  it("returns a hint, not an error, when there is no .kb folder", () => {
    expect(buildKnowledgeBaseContext(snapshot([ops], [work]), { task: "deploy" })).toEqual({
      knowledgeBase: null,
      hint: KNOWLEDGE_BASE_MISSING_HINT,
    });
  });

  it("ignores a .kb folder someone else shared", () => {
    const shared = folder("f-kb", ".kb", null, ".kb", "editor");
    const context = buildKnowledgeBaseContext(
      snapshot(
        [{ ...readme, source: "shared" }, { ...index, source: "shared" }],
        [shared],
      ),
    );

    expect(context.knowledgeBase).toBeNull();
  });

  it("ignores a .kb folder that is not at the root", () => {
    const nested = folder("f-nested", ".kb", work.id, "Work/.kb");
    const context = buildKnowledgeBaseContext(
      snapshot(
        [doc(id(6), "README", nested.id, nested.path, "rules")],
        [work, nested],
      ),
    );

    expect(context.knowledgeBase).toBeNull();
  });

  it("gives rules and index only when there is no task", () => {
    const context = buildKnowledgeBaseContext(snapshot());

    expect(context).toEqual({
      knowledgeBase: { path: ".kb", noteCount: 5 },
      rules: { id: id(1), path: ".kb/README", markdown: readme.markdown },
      index: { id: id(2), path: ".kb/Index", markdown: index.markdown },
    });
    // A task with no searchable words is the same as none.
    expect(buildKnowledgeBaseContext(snapshot(), { task: " ... " })).toEqual(context);
  });

  it("leaves the rules out with includeRules false, and reports missing notes as null", () => {
    const withoutRules = buildKnowledgeBaseContext(snapshot(), { includeRules: false });
    expect(withoutRules).not.toHaveProperty("rules");
    expect(withoutRules).toHaveProperty("index");

    const bare = buildKnowledgeBaseContext(snapshot([deploy], [kb, projects]));
    expect(bare).toMatchObject({ rules: null, index: null });
  });

  it("ranks the other notes, nested ones included, and never README or Index", () => {
    const context = buildKnowledgeBaseContext(snapshot(), {
      task: "Fix the deploy index and the readme rules",
    });
    if (!context.knowledgeBase) throw new Error("expected a knowledge base");

    const paths = context.relevant?.map((note) => note.path) ?? [];
    expect(paths).toContain(".kb/projects/archive/Old deploy scripts");
    expect(paths).not.toContain(".kb/README");
    expect(paths).not.toContain(".kb/Index");
    expect(paths).not.toContain("Work/Ops");
    expect(paths[0]).toBe(".kb/projects/Deploy pipeline");

    expect(context.relevant?.[0]).toMatchObject({ id: id(3), markdown: deploy.markdown });
    // Its text already carries its links' ids, so they are not repeated.
    expect(context.relevant?.[0]).not.toHaveProperty("links");
    expect(context.relevant?.[0]).not.toHaveProperty("rest");
  });

  it("lists links the text names only by title", () => {
    const titled = doc(id(7), "Release notes", projects.id, projects.path, "release steps: see [[Ops]]");
    const context = buildKnowledgeBaseContext(snapshot([readme, index, titled, ops]), { task: "release" });
    if (!context.knowledgeBase) throw new Error("expected a knowledge base");
    // Links reach outside the kb, within what the caller can read.
    expect(context.relevant?.[0]?.links).toEqual([{ id: id(9), path: "Work/Ops", summary: "Work ops" }]);
  });

  it("names the other notes, and the Index by its matching lines", () => {
    const context = buildKnowledgeBaseContext(snapshot(), { task: "retired scripts" });
    if (!context.knowledgeBase) throw new Error("expected a knowledge base");
    expect(context.relevant?.map((note) => note.id)).toEqual([id(5)]);
    expect(context.others).toEqual([".kb/me/Profile", ".kb/projects/Deploy pipeline"]);
    expect(context.index).toEqual({ id: id(2), path: ".kb/Index", hits: [] });

    const deployIndex = buildKnowledgeBaseContext(snapshot(), { task: "deploy" });
    expect(deployIndex).toMatchObject({ index: { hits: [{ line: 2 }] } });
  });

  it("respects limit", () => {
    const context = buildKnowledgeBaseContext(snapshot(), { task: "deploy", limit: 1 });
    if (!context.knowledgeBase) throw new Error("expected a knowledge base");
    expect(context.relevant).toHaveLength(1);
  });

  it("shows the first part of a best match that is too long, never leaves it out", () => {
    const line = `deploy ${"x".repeat(92)}`;
    const big = doc(id(7), "Deploy deploy", projects.id, projects.path, Array(100).fill(line).join("\n"));
    const small = doc(id(8), "Deploy tip", projects.id, projects.path, "deploy");
    const context = buildKnowledgeBaseContext(snapshot([readme, index, big, small]), {
      task: "deploy",
      maxChars: 2000,
    });
    if (!context.knowledgeBase) throw new Error("expected a knowledge base");

    const [first, second] = context.relevant ?? [];
    expect(first?.id).toBe(id(7));
    // 60% of the budget, in whole lines, so the next note still fits.
    expect(first?.markdown.split("\n")).toHaveLength(12);
    expect(first?.rest).toEqual({ startLine: 13, chars: 88 * 100 - 1 });
    expect(second).toEqual({ id: id(8), path: ".kb/projects/Deploy tip", markdown: "deploy" });
  });

  it("lists what there is no room for, with its size", () => {
    const big = doc(id(7), "Deploy deploy", projects.id, projects.path, `---\nsummary: Big one\n---\ndeploy ${"x".repeat(5000)}`);
    const context = buildKnowledgeBaseContext(snapshot([readme, index, big]), { task: "deploy", maxChars: 1000 });
    expect(context).toMatchObject({
      relevant: [],
      more: [{ id: id(7), summary: "Big one", chars: big.markdown.length }],
    });
  });

  it("lists a weak match instead of spending the budget on it", () => {
    const strong = doc(id(7), "Garden watering schedule", projects.id, projects.path, "garden watering schedule");
    const weak = doc(id(8), "Car", projects.id, projects.path, `${"y ".repeat(50)} schedule`);
    const context = buildKnowledgeBaseContext(snapshot([readme, index, strong, weak]), {
      task: "garden watering schedule",
    });
    if (!context.knowledgeBase) throw new Error("expected a knowledge base");
    expect(context.relevant?.map((note) => note.id)).toEqual([id(7)]);
    expect(context.more?.map((note) => note.id)).toEqual([id(8)]);
  });

  it("says so when no note matches the task", () => {
    const context = buildKnowledgeBaseContext(snapshot(), { task: "zebra" });
    // The Index is then the way in, so it comes whole.
    expect(context).toMatchObject({ relevant: [], index: { markdown: index.markdown } });
    expect(renderKnowledgeBaseContext(context)).toMatch(/No note matched/);
  });

  it("renders notes as written, what answers the task first and the rules last", () => {
    // Agents read top down, and a client may cut a long result at the end.
    const rendered = renderKnowledgeBaseContext(buildKnowledgeBaseContext(snapshot(), { task: "deploy" }));
    const order = [`=== .kb/projects/Deploy pipeline [${id(3)}]`, `=== .kb/Index [${id(2)}]`, `=== .kb/README [${id(1)}]`];
    const places = order.map((heading) => rendered.indexOf(heading));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(rendered).toContain(deploy.markdown);
    expect(renderKnowledgeBaseContext(buildKnowledgeBaseContext(snapshot([ops], [work])))).toBe(
      KNOWLEDGE_BASE_MISSING_HINT,
    );
  });
});
