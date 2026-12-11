// A small JSON Schema (2020-12 subset) interpreter: plain Node, no install. It knows only the keywords below and
// REFUSES any other keyword at compile time, so a schema can never use something this file silently ignores.
// Errors read `$.path.to[0].field: message`.

const ANNOTATIONS = new Set(['$schema', '$id', '$comment', '$defs', 'title', 'description', 'default', 'examples']);
const KEYWORDS = new Set([
  '$ref', 'type', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems',
  'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'pattern',
  'if', 'then', 'else', 'allOf',
]);

/** Walk the schema once and throw on any keyword this interpreter does not implement. */
function audit(node, at) {
  if (typeof node === 'boolean') return;
  if (!node || typeof node !== 'object' || Array.isArray(node)) throw new Error(`schema at ${at} is not an object`);
  for (const [k, v] of Object.entries(node)) {
    if (ANNOTATIONS.has(k)) {
      if (k === '$defs') for (const [name, d] of Object.entries(v)) audit(d, `${at}/$defs/${name}`);
      continue;
    }
    if (!KEYWORDS.has(k)) throw new Error(`unsupported schema keyword "${k}" at ${at}`);
    if (k === 'properties') for (const [name, p] of Object.entries(v)) audit(p, `${at}/properties/${name}`);
    else if (k === 'allOf') v.forEach((s, i) => audit(s, `${at}/allOf/${i}`));
    else if (['items', 'additionalProperties', 'if', 'then', 'else'].includes(k) && typeof v === 'object') audit(v, `${at}/${k}`);
  }
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v, t) => t === typeOf(v) || (t === 'number' && typeof v === 'number' && Number.isFinite(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const child = (path, key) => (typeof key === 'number' ? `${path}[${key}]` : `${path}.${key}`);

/** Compile a schema into `validate(value) → string[]` (empty = valid). */
export function compileSchema(root) {
  audit(root, '#');
  const resolve = (ref) => {
    if (!ref.startsWith('#/')) throw new Error(`only local $ref is supported: ${ref}`);
    const target = ref.slice(2).split('/').reduce((n, k) => n?.[k], root);
    if (target === undefined) throw new Error(`unresolved $ref ${ref}`);
    return target;
  };

  function check(s, v, path, out) {
    if (s === true) return;
    if (s === false) { out.push(`${path}: not allowed`); return; }
    if (s.$ref) check(resolve(s.$ref), v, path, out);
    if (s.allOf) for (const sub of s.allOf) check(sub, v, path, out);
    if (s.if !== undefined) {
      const probe = [];
      check(s.if, v, path, probe);
      const branch = probe.length === 0 ? s.then : s.else;
      if (branch !== undefined) check(branch, v, path, out);
    }
    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => isType(v, t))) { out.push(`${path}: must be ${types.join(' or ')}`); return; }
    }
    if (s.const !== undefined && !same(v, s.const)) out.push(`${path}: must be ${JSON.stringify(s.const)}`);
    if (s.enum && !s.enum.some((e) => same(e, v))) out.push(`${path}: must be one of ${s.enum.map((e) => JSON.stringify(e)).join(', ')} (got ${JSON.stringify(v)})`);
    if (typeof v === 'number') {
      if (s.minimum !== undefined && v < s.minimum) out.push(`${path}: must be ≥ ${s.minimum}`);
      if (s.maximum !== undefined && v > s.maximum) out.push(`${path}: must be ≤ ${s.maximum}`);
      if (s.exclusiveMinimum !== undefined && v <= s.exclusiveMinimum) out.push(`${path}: must be > ${s.exclusiveMinimum}`);
      if (s.exclusiveMaximum !== undefined && v >= s.exclusiveMaximum) out.push(`${path}: must be < ${s.exclusiveMaximum}`);
    }
    if (typeof v === 'string') {
      if (s.minLength !== undefined && v.length < s.minLength) out.push(`${path}: must be at least ${s.minLength} characters`);
      if (s.pattern !== undefined && !new RegExp(s.pattern, 'u').test(v)) out.push(`${path}: must match ${s.pattern}`);
    }
    if (Array.isArray(v)) {
      if (s.minItems !== undefined && v.length < s.minItems) out.push(`${path}: needs at least ${s.minItems} items`);
      if (s.maxItems !== undefined && v.length > s.maxItems) out.push(`${path}: allows at most ${s.maxItems} items`);
      if (s.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) out.push(`${path}: items must be unique`);
      if (s.items !== undefined) v.forEach((x, i) => check(s.items, x, child(path, i), out));
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const r of s.required ?? []) if (!(r in v)) out.push(`${path}: missing required "${r}"`);
      const props = s.properties ?? {};
      for (const [k, x] of Object.entries(v)) {
        if (k in props) check(props[k], x, child(path, k), out);
        else if (s.additionalProperties === false) out.push(`${path}: unknown field "${k}"`);
        else if (typeof s.additionalProperties === 'object') check(s.additionalProperties, x, child(path, k), out);
      }
    }
  }

  return (value) => { const out = []; check(root, value, '$', out); return out; };
}
