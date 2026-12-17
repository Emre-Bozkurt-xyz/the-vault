import { describe, expect, it } from "vitest";
import { z } from "zod";

import { schemaSignature } from "@/lib/mcp/schema-signature";

const signature = (schema: z.ZodType) => schemaSignature(z.toJSONSchema(schema, { io: "input" }));

describe("schemaSignature", () => {
  it("writes fields with what is needed to fill them in", () => {
    expect(
      signature(
        z.object({
          text: z.string().min(1).max(2000),
          day: z.string().describe("YYYY-MM-DD."),
          status: z.enum(["open", "done"]),
          limit: z.number().int().min(1).max(500).default(50),
          note: z.string().max(80).nullable().optional(),
        }),
      ),
    ).toBe(
      '{ text: string, day: string /* YYYY-MM-DD */, status: "open" | "done", limit?: number /* 1 to 500; default 50 */, note?: string | null }',
    );
  });

  it("handles lists, records, unions of objects and no input", () => {
    expect(signature(z.object({ tags: z.array(z.enum(["a", "b"])).max(3) }))).toBe(
      '{ tags: ("a" | "b")[] /* at most 3 items */ }',
    );
    expect(signature(z.record(z.string(), z.number()))).toBe("Record<string, number>");
    expect(
      signature(
        z.discriminatedUnion("op", [
          z.object({ op: z.literal("add"), name: z.string() }),
          z.object({ op: z.literal("clear") }),
        ]),
      ),
    ).toBe('{ op: "add", name: string } | { op: "clear" }');
    expect(signature(z.object({}))).toBe("{}");
  });

  it("stops at a type that contains itself", () => {
    type Node = { name: string; children: Node[] };
    const node: z.ZodType<Node> = z.lazy(() => z.object({ name: z.string(), children: z.array(node) }));
    expect(signature(z.object({ root: node }))).toContain("children: object[]");
  });
});
