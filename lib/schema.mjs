// A small JSON Schema validator: the subset devkit's own schemas use, with no dependencies.
// Supported keywords: type, const, enum, pattern, minLength, minimum, required, properties,
// patternProperties, additionalProperties (boolean or schema), propertyNames, items, uniqueItems.
// Annotation keywords (title, description, default, $id, $schema) are ignored.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v, t) => (t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t);
const ptr = (path) => (path.length ? '/' + path.map((p) => String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('/') : '(root)');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Validate `value` against `schema`. Returns a list of { path, message }; empty means valid. */
export function validate(schema, value, path = []) {
  const errs = [];
  const err = (message, at = path) => errs.push({ path: ptr(at), message });
  if (schema === true || schema === undefined) return errs;
  if (schema === false) { err('not allowed'); return errs; }

  if (schema.type !== undefined) {
    const types = [].concat(schema.type);
    if (!types.some((t) => isType(value, t))) { err(`must be ${types.join(' or ')}, got ${typeOf(value)}`); return errs; }
  }
  if ('const' in schema && !same(value, schema.const)) err(`must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => same(e, value))) err(`must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) err(`must be at least ${schema.minLength} character(s)`);
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) err(`must match ${schema.pattern}`);
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum) err(`must be >= ${schema.minimum}`);

  if (Array.isArray(value)) {
    if (schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, [...path, i])));
    if (schema.uniqueItems) {
      const seen = new Set();
      value.forEach((v, i) => { const k = JSON.stringify(v); if (seen.has(k)) err('duplicate item', [...path, i]); seen.add(k); });
    }
  }

  if (typeOf(value) === 'object') {
    for (const k of schema.required || []) if (!(k in value)) err(`missing required "${k}"`);
    const props = schema.properties || {};
    const pats = Object.entries(schema.patternProperties || {}).map(([p, s]) => [new RegExp(p, 'u'), s]);
    for (const [k, v] of Object.entries(value)) {
      const at = [...path, k];
      if (schema.propertyNames) for (const e of validate(schema.propertyNames, k, at)) errs.push({ path: e.path, message: `key ${JSON.stringify(k)} ${e.message}` });
      let matched = false;
      if (k in props) { matched = true; errs.push(...validate(props[k], v, at)); }
      for (const [re, s] of pats) if (re.test(k)) { matched = true; errs.push(...validate(s, v, at)); }
      if (!matched && schema.additionalProperties !== undefined) {
        if (schema.additionalProperties === false) err(`unknown key "${k}"`, at);
        else errs.push(...validate(schema.additionalProperties, v, at));
      }
    }
  }
  return errs;
}

/** One line per error, for CLI output. */
export const formatErrors = (errs) => errs.map((e) => `${e.path}: ${e.message}`);
