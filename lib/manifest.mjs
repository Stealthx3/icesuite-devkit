// .icesuite.json: find a repository's root, load and validate its manifest.
// This module is devkit's public API for plug-ins (import from "icesuite-devkit/manifest"):
// a plug-in reads its own section with section(manifest, name) and validates it with its own schema.
import fs from 'node:fs';
import path from 'node:path';
import { validate, formatErrors } from './schema.mjs';

export const MANIFEST = '.icesuite.json';
const SCHEMA_FILE = new URL('../schemas/icesuite.schema.json', import.meta.url);
let schemaCache;
export const manifestSchema = () => (schemaCache ??= JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')));

/** Top-level sections devkit itself owns. Anything else needs a plug-in or an "x-" prefix. */
export const CORE_SECTIONS = Object.freeze(Object.keys(manifestSchema().properties));
/** Sections known to belong to a plug-in, so an error can name the package to add. */
export const PLUGIN_SECTIONS = Object.freeze({ fork: 'icesuite-forkkit' });

/**
 * The repository root for `start`: $ICESUITE_ROOT if set, else the nearest folder upward holding
 * .icesuite.json, else the nearest holding .git, else `start` itself.
 */
export function findRoot(start = process.cwd(), env = process.env) {
  if (env.ICESUITE_ROOT) return path.resolve(env.ICESUITE_ROOT);
  const up = (marker) => {
    for (let d = path.resolve(start); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, marker))) return d;
      if (path.dirname(d) === d) return null;
    }
  };
  return up(MANIFEST) || up('.git') || path.resolve(start);
}

/**
 * Check a parsed manifest. `owned` maps section names to the installed plug-in that declares them (from
 * its package.json "icesuite.sections"). A section is accepted when a listed plug-in owns it; a section no
 * known plug-in claims is a warning while some listed plug-in is not installed (it may own it), else an error.
 * Returns { errors: string[], warnings: string[] }.
 */
export function checkManifest(data, { owned = {} } = {}) {
  const errors = formatErrors(validate(manifestSchema(), data));
  const warnings = [];
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const plugins = Object.keys(data.plugins || {});
    const installed = new Set(Object.values(owned));
    const unknown = plugins.filter((p) => !installed.has(p));
    for (const key of Object.keys(data)) {
      if (CORE_SECTIONS.includes(key) || key.startsWith('x-')) continue;
      const owner = owned[key] || PLUGIN_SECTIONS[key];
      if (owner && plugins.includes(owner)) continue;
      if (owner) { errors.push(`/${key}: section belongs to plug-in ${owner}; add it to "plugins"`); continue; }
      if (unknown.length) { warnings.push(`/${key}: not checked (may belong to ${unknown.join(', ')}, not installed here)`); continue; }
      errors.push(`/${key}: unknown section (not devkit's, no plug-in claims it; use an "x-" prefix for free-form data)`);
    }
  }
  return { errors, warnings };
}

/**
 * Load <root>/.icesuite.json. Never throws for a bad file: returns
 * { root, file, exists, data, errors, warnings }. `data` is null when missing or unparsable.
 */
export function loadManifest(root = findRoot(), opts = {}) {
  const file = path.join(root, MANIFEST);
  const out = { root, file, exists: fs.existsSync(file), data: null, errors: [], warnings: [] };
  if (!out.exists) return out;
  try { out.data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { out.errors.push(`${MANIFEST}: not valid JSON (${e.message})`); return out; }
  Object.assign(out, checkManifest(out.data, opts), { root, file, exists: true, data: out.data });
  return out;
}

/** A section of the manifest, or `fallback` when absent. */
export const section = (manifest, name, fallback = undefined) =>
  (manifest && manifest.data && manifest.data[name] !== undefined ? manifest.data[name] : fallback);

/** Resolve a manifest path setting (e.g. lab.env) against the root, with its schema default. */
export function manifestPath(manifest, sectionName, key, fallback) {
  const rel = (section(manifest, sectionName, {}) || {})[key] ?? fallback;
  return path.resolve(manifest.root, rel);
}

/** Compare two semver strings: -1, 0, 1. Pre-releases sort before their release. */
export function compareVersions(a, b) {
  const parse = (v) => { const [core, pre] = String(v).replace(/^v/, '').split('-', 2); return { n: core.split('.').map(Number), pre }; };
  const A = parse(a), B = parse(b);
  for (let i = 0; i < 3; i++) if ((A.n[i] || 0) !== (B.n[i] || 0)) return (A.n[i] || 0) < (B.n[i] || 0) ? -1 : 1;
  if (A.pre === B.pre) return 0;
  if (!A.pre) return 1;
  if (!B.pre) return -1;
  return A.pre < B.pre ? -1 : 1;
}
