// Minimal JSON Schema validator (no dependencies). Supports only the keywords used by
// schemas/release-analysis.schema.json: $ref (local), type, enum, const, pattern, minLength,
// minimum, required, properties, additionalProperties (boolean), items, oneOf.
// Unsupported keywords are ignored, so keep the schema within this subset (a test enforces it).

export const SUPPORTED_KEYWORDS = new Set([
  "$schema", "$id", "$defs", "$ref", "title", "description", "type", "enum", "const", "pattern",
  "minLength", "minimum", "required", "properties", "additionalProperties", "items", "oneOf",
]);

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

export function findUnsupportedKeywords(schema) {
  const found = [];
  (function walk(node, where) {
    if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${where}[${i}]`));
    if (node === null || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      const isMapOfSchemas = where.endsWith("properties") || where.endsWith("$defs");
      if (!isMapOfSchemas && !SUPPORTED_KEYWORDS.has(key)) found.push(`${where}.${key}`);
      if (key !== "enum" && key !== "const" && key !== "required") walk(value, `${where}.${key}`);
    }
  })(schema, "$");
  return found;
}

export function validate(rootSchema, data) {
  const errors = [];
  const resolveRef = (ref) => ref.slice(2).split("/").reduce((node, key) => node[key], rootSchema);

  function check(schema, value, where) {
    if (schema.$ref) return check(resolveRef(schema.$ref), value, where);
    if (schema.oneOf) {
      const matches = schema.oneOf.filter((s) => {
        const saved = errors.length;
        check(s, value, where);
        const ok = errors.length === saved;
        errors.length = saved;
        return ok;
      });
      if (matches.length !== 1) errors.push(`${where}: expected exactly one oneOf match, got ${matches.length}`);
      return;
    }
    if (schema.const !== undefined && value !== schema.const) errors.push(`${where}: expected const ${JSON.stringify(schema.const)}`);
    if (schema.enum && !schema.enum.includes(value)) errors.push(`${where}: ${JSON.stringify(value)} not in enum`);
    if (schema.type) {
      const actual = typeOf(value);
      const allowed = [].concat(schema.type);
      const ok = allowed.some((t) => t === actual || (t === "number" && actual === "integer"));
      if (!ok) {
        errors.push(`${where}: expected ${allowed.join("|")}, got ${actual}`);
        return;
      }
    }
    if (typeof value === "string") {
      if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${where}: does not match ${schema.pattern}`);
      if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${where}: shorter than ${schema.minLength}`);
    }
    if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum) errors.push(`${where}: below minimum ${schema.minimum}`);
    if (Array.isArray(value) && schema.items) value.forEach((item, i) => check(schema.items, item, `${where}[${i}]`));
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      for (const key of schema.required ?? []) if (!(key in value)) errors.push(`${where}: missing required "${key}"`);
      const props = schema.properties ?? {};
      for (const [key, v] of Object.entries(value)) {
        if (key in props) check(props[key], v, `${where}.${key}`);
        else if (schema.additionalProperties === false) errors.push(`${where}: unexpected property "${key}"`);
      }
    }
  }

  check(rootSchema, data, "$");
  return errors;
}
