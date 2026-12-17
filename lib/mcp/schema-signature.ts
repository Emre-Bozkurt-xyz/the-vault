/**
 * A JSON Schema as the TypeScript-like type an agent can write a call from,
 * at about a fifth of the schema's size:
 *
 *   { text: string, status: "open" | "done", limit?: number }
 *
 * with what each field means in a comment after it.
 *
 * Only what helps to write a valid call is kept. Anything lost here (a regular
 * expression, say) still reaches the agent in the validation error.
 */

type JsonSchema = {
  type?: string | string[];
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
  format?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
};

/** zod writes these for plain integers; they say nothing. */
const isRealBound = (value: number | undefined): value is number =>
  value !== undefined && Math.abs(value) < Number.MAX_SAFE_INTEGER;

/** Text limits an agent is unlikely to meet are left to the validation error. */
const SHORT_TEXT = 300;

function notes(schema: JsonSchema): string[] {
  const parts: string[] = [];
  if (schema.description) parts.push(schema.description.replace(/\s+/g, " ").replace(/\*\//g, "* /").replace(/\.$/, ""));
  if (schema.format === "uuid" && !schema.description) parts.push("id");
  if (isRealBound(schema.minimum) && isRealBound(schema.maximum)) {
    parts.push(`${schema.minimum} to ${schema.maximum}`);
  } else if (isRealBound(schema.minimum) && schema.minimum !== 0) {
    parts.push(`at least ${schema.minimum}`);
  } else if (isRealBound(schema.maximum)) {
    parts.push(`at most ${schema.maximum}`);
  }
  if (schema.maxLength !== undefined && schema.maxLength < SHORT_TEXT) {
    parts.push(`at most ${schema.maxLength} characters`);
  }
  if (schema.maxItems !== undefined) parts.push(`at most ${schema.maxItems} items`);
  if (schema.default !== undefined) parts.push(`default ${JSON.stringify(schema.default)}`);
  return parts;
}

export function schemaSignature(root: unknown): string {
  const defs = (root as JsonSchema).$defs ?? {};

  function typeOf(schema: JsonSchema, open: readonly string[]): string {
    if (schema.$ref) {
      const name = schema.$ref.split("/").at(-1) ?? "";
      const target = defs[name];
      // A type that contains itself is named, not unrolled forever.
      return target && !open.includes(name) ? typeOf(target, [...open, name]) : "object";
    }
    if (schema.const !== undefined) return JSON.stringify(schema.const);
    if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");

    const choices = schema.anyOf ?? schema.oneOf;
    if (choices) return [...new Set(choices.map((choice) => typeOf(choice, open)))].join(" | ");
    if (schema.allOf) return schema.allOf.map((part) => typeOf(part, open)).join(" & ");

    if (Array.isArray(schema.type)) {
      return schema.type.map((type) => typeOf({ ...schema, type }, open)).join(" | ");
    }

    switch (schema.type) {
      case "object":
        return objectOf(schema, open);
      case "array": {
        const item = schema.items ? typeOf(schema.items, open) : "unknown";
        return item.includes(" | ") && !item.startsWith("{") ? `(${item})[]` : `${item}[]`;
      }
      case "integer":
        return "number";
      case "string":
      case "number":
      case "boolean":
      case "null":
        return schema.type;
      default:
        return "unknown";
    }
  }

  function objectOf(schema: JsonSchema, open: readonly string[]): string {
    const properties = Object.entries(schema.properties ?? {});
    if (properties.length === 0) {
      return typeof schema.additionalProperties === "object"
        ? `Record<string, ${typeOf(schema.additionalProperties, open)}>`
        : "{}";
    }
    const required = new Set(schema.required ?? []);
    const fields = properties.map(([name, property]) => {
      const note = notes(property).join("; ");
      return `${name}${required.has(name) ? "" : "?"}: ${typeOf(property, open)}${note ? ` /* ${note} */` : ""}`;
    });
    return `{ ${fields.join(", ")} }`;
  }

  return typeOf(root as JsonSchema, []);
}
