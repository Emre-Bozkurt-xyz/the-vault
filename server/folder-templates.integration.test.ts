import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Folder templates against a real Postgres (docs/31_FOLDER_TEMPLATES_PLAN.md):
 * the server walks up through the folders the creator can see and takes the
 * nearest `.template` they can read, never one above an unseen folder; the
 * `{{folderPath}}` macro shows only folders the creator can see; "Edit
 * folder template" finds only the folder's own; and task listings leave dot
 * documents out at listing time, so a rename needs no reindex. Throwaway
 * users, cascaded away afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/folder-templates
 */

// `server/assets` (reached through the documents data layer) reads the
// session through Auth.js; nothing here needs it.
vi.mock("@/auth", () => ({ auth: async () => null }));

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("folder templates (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let documentsData: typeof import("@/server/documents-data");
  let templates: typeof import("@/server/folder-templates-data");
  let tasks: typeof import("@/server/tasks-data");

  const owner = randomUUID();
  const member = randomUUID();
  const stranger = randomUUID();
  const userIds = [owner, member, stranger];

  // owner's tree: food > recipes > soups, plus bare (no template anywhere)
  let food: string;
  let recipes: string;
  let soups: string;
  let bare: string;
  let foodTemplate: string;
  let recipesTemplate: string;
  let rootTemplate: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    documentsData = await import("@/server/documents-data");
    templates = await import("@/server/folder-templates-data");
    tasks = await import("@/server/tasks-data");

    await db.insert(schema.users).values(userIds.map((id, n) => ({ id, name: `Folder template user ${n}` })));
    [{ id: food }, { id: bare }] = await db
      .insert(schema.folders)
      .values([
        { ownerId: owner, name: "Food" },
        { ownerId: owner, name: "Bare" },
      ])
      .returning({ id: schema.folders.id });
    [{ id: recipes }] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Recipes", parentId: food })
      .returning({ id: schema.folders.id });
    [{ id: soups }] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Soups", parentId: recipes })
      .returning({ id: schema.folders.id });

    foodTemplate = (
      await documentsData.createDocumentForUser(owner, {
        title: ".template",
        folderId: food,
        markdown: "Back to [[Food]]\n\n- [ ] Shop for {{title}}\n",
      })
    ).id;
    recipesTemplate = (
      await documentsData.createDocumentForUser(owner, {
        title: ".Template",
        folderId: recipes,
        markdown: "## Ingredients\n",
      })
    ).id;
    rootTemplate = (
      await documentsData.createDocumentForUser(owner, { title: ".template", markdown: "root" })
    ).id;

    // The member edits Soups only and sees no folder above it; Food's
    // template is shared with them directly.
    await db.insert(schema.folderPermissions).values({ folderId: soups, userId: member, role: "editor" });
    await db.insert(schema.documentPermissions).values({ documentId: foodTemplate, userId: member, role: "viewer" });
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.documents).where(orm.inArray(schema.documents.ownerId, userIds));
    await db.delete(schema.folders).where(orm.inArray(schema.folders.ownerId, userIds));
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  it("takes the folder's own template, else the nearest ancestor's", async () => {
    expect((await templates.resolveFolderTemplateForUser(owner, recipes))?.id).toBe(recipesTemplate);
    const inherited = await templates.resolveFolderTemplateForUser(owner, soups);
    expect(inherited).toMatchObject({ id: recipesTemplate, folderId: recipes, markdown: "## Ingredients\n" });
    expect((await templates.resolveFolderTemplateForUser(owner, food))?.id).toBe(foodTemplate);
  });

  it("applies nothing where no folder on the way up has one (a root .template does not count)", async () => {
    expect(rootTemplate).toBeTruthy();
    expect(await templates.resolveFolderTemplateForUser(owner, bare)).toBeNull();
  });

  it("walks up only through folders the creator can see", async () => {
    // The member sees Soups alone. Food's template is shared with them
    // directly, but it sits above folders they cannot see, so it does not
    // apply: the New document dialog could not offer it either.
    expect(await templates.resolveFolderTemplateForUser(member, soups)).toBeNull();
    expect(await templates.resolveFolderTemplateForUser(stranger, soups)).toBeNull();

    // With Recipes shared too (read-only), its template applies to Soups.
    await db.insert(schema.folderPermissions).values({ folderId: recipes, userId: member, role: "viewer" });
    expect((await templates.resolveFolderTemplateForUser(member, soups))?.id).toBe(recipesTemplate);
    await db
      .delete(schema.folderPermissions)
      .where(
        orm.and(
          orm.eq(schema.folderPermissions.folderId, recipes),
          orm.eq(schema.folderPermissions.userId, member),
        ),
      );
    expect(await templates.resolveFolderTemplateForUser(member, soups)).toBeNull();
  });

  it("fills {{folder}} and {{folderPath}} from the folders the creator can see", async () => {
    expect(await templates.folderMacroValuesForUser(owner, soups)).toEqual({
      folder: "Soups",
      folderPath: "Food/Recipes/Soups",
    });
    // The member sees Soups only: its unshared parents' names stay hidden.
    expect(await templates.folderMacroValuesForUser(member, soups)).toEqual({ folder: "Soups", folderPath: "Soups" });
    expect(await templates.folderMacroValuesForUser(stranger, soups)).toEqual({ folder: "", folderPath: "" });
  });

  describe("MCP create_document body", () => {
    const now = "2026-12-06T14:07:09";

    it("starts from the filled template when markdown is omitted", async () => {
      await db
        .update(schema.users)
        .set({ name: "Ada", username: "ada_t", email: "ada@example.com" })
        .where(orm.eq(schema.users.id, owner));

      const plan = await templates.planMcpDocumentBody(owner, { title: "Pho", folderId: recipes, now });
      expect(plan).toEqual({
        markdown: "## Ingredients\n",
        template: { id: recipesTemplate, path: "Food/Recipes/.Template" },
        applied: true,
      });

      const filled = await templates.planMcpDocumentBody(owner, { title: "Pho", folderId: food, now });
      expect(filled.markdown).toBe("Back to [[Food]]\n\n- [ ] Shop for Pho\n");
      expect(filled.applied).toBe(true);
    });

    it("fills date, folder and author macros and drops the cursor", async () => {
      const id = (
        await documentsData.createDocumentForUser(owner, {
          title: ".template",
          folderId: bare,
          markdown: "{{date:YYYY-MM-DD}} {{time}} {{folderPath}} by {{author}}{{cursor}}",
        })
      ).id;
      const plan = await templates.planMcpDocumentBody(owner, { folderId: bare, now });
      expect(plan.markdown).toBe("2026-12-06 14:07 Bare by Ada");
      expect(plan.template?.id).toBe(id);
      await db.delete(schema.documents).where(orm.eq(schema.documents.id, id));
    });

    it("keeps a supplied body (even empty) and names the template", async () => {
      const own = { id: recipesTemplate, path: "Food/Recipes/.Template" };
      expect(
        await templates.planMcpDocumentBody(owner, { title: "Pho", markdown: "mine", folderId: recipes, now }),
      ).toEqual({ markdown: "mine", template: own, applied: false });
      expect(
        await templates.planMcpDocumentBody(owner, { title: "Pho", markdown: "", folderId: recipes, now }),
      ).toEqual({ markdown: "", template: own, applied: false });
    });

    it("behaves as before with no folder or no template", async () => {
      expect(await templates.planMcpDocumentBody(owner, { markdown: "x", folderId: null, now })).toEqual({
        markdown: "x",
        template: null,
        applied: false,
      });
      expect(await templates.planMcpDocumentBody(owner, { folderId: null })).toEqual({
        markdown: undefined,
        template: null,
        applied: false,
      });
      expect(await templates.planMcpDocumentBody(owner, { folderId: bare, now })).toEqual({
        markdown: undefined,
        template: null,
        applied: false,
      });
    });

    it("neither applies nor names a template above folders the user cannot see", async () => {
      // The member sees Soups alone; Food's template is shared with them
      // directly and still must not be applied or named.
      for (const markdown of [undefined, "mine"]) {
        expect(await templates.planMcpDocumentBody(member, { markdown, folderId: soups, now })).toEqual({
          markdown,
          template: null,
          applied: false,
        });
      }
    });
  });

  it("finds only the folder's own template for editing", async () => {
    expect(await templates.findOwnFolderTemplateForUser(owner, recipes)).toEqual({
      id: recipesTemplate,
      title: ".Template",
    });
    expect(await templates.findOwnFolderTemplateForUser(owner, soups)).toBeNull();
    expect(await templates.findOwnFolderTemplateForUser(stranger, recipes)).toBeNull();
  });

  it("keeps a dot document's tasks out of listings until it is renamed, without a reindex", async () => {
    const listed = async () =>
      (await tasks.listAgentTasks(owner, {})).filter((task) => task.documentId === foodTemplate);

    expect(await listed()).toEqual([]);
    // A title-only change, as a rename makes it: the task index is untouched.
    await db
      .update(schema.documents)
      .set({ title: "Shopping" })
      .where(orm.eq(schema.documents.id, foodTemplate));
    expect((await listed()).map((task) => task.text)).toEqual(["Shop for {{title}}"]);
    await db
      .update(schema.documents)
      .set({ title: ".template" })
      .where(orm.eq(schema.documents.id, foodTemplate));
    expect(await listed()).toEqual([]);
  });
});
