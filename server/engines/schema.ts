import { z } from "zod";

type Json = Record<string, unknown>;
const DROP = new Set(["$schema", "default", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "minItems", "maxItems", "pattern"]);

/** zod → JSON Schema gửi cho engine: root object, không min/max/pattern, oneOf → anyOf, additionalProperties false. */
export function toEngineSchema(schema: z.ZodType): Json {
  return fix(z.toJSONSchema(schema)) as Json;
}

function fix(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(fix);
  if (!v || typeof v !== "object") return v;
  const out: Json = {};
  for (const [k, val] of Object.entries(v as Json)) {
    if (DROP.has(k)) continue;
    out[k === "oneOf" ? "anyOf" : k] = fix(val);
  }
  if (out.type === "object") out.additionalProperties = false;
  return out;
}
