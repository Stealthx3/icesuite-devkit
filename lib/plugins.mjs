// Devkit plug-ins: npm packages that add `icesuite <command>` subcommands and own manifest sections.
//
// A plug-in's package.json carries:
//   "icesuite": {
//     "commands": { "fork": "bin/fork.mjs" },        // icesuite fork … runs node <pkg>/bin/fork.mjs …
//     "sections": { "fork": "schemas/fork.schema.json" }  // manifest sections it owns, with their schemas
//   }
// Commands run with ICESUITE_ROOT (the repository), ICESUITE_DEVKIT (devkit's folder) and
// ICESUITE_DEVKIT_VERSION set; a plug-in reads its section with icesuite-devkit/manifest.
//
// Plug-ins are looked up, first match wins, in: $ICESUITE_PLUGIN_PATH (colon-separated folders that hold
// package folders, or are one), <root>/node_modules, the node_modules devkit itself is installed in, and
// npm's global folder next to this Node.
import fs from 'node:fs';
import path from 'node:path';
import { validate, formatErrors } from './schema.mjs';
import { section } from './manifest.mjs';
import { fileURLToPath } from 'node:url';

const DEVKIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function searchPath(root, env = process.env) {
  const dirs = (env.ICESUITE_PLUGIN_PATH || '').split(':').filter(Boolean).map((d) => path.resolve(d));
  dirs.push(path.join(root, 'node_modules'));
  const parent = path.dirname(DEVKIT);
  if (path.basename(parent) === 'node_modules') dirs.push(parent);
  else if (path.basename(path.dirname(parent)) === 'node_modules') dirs.push(path.dirname(parent)); // @scope/devkit
  dirs.push(path.resolve(path.dirname(process.execPath), '..', 'lib', 'node_modules'));
  return [...new Set(dirs)];
}

/** Find one plug-in package by name; returns its folder or null. */
export function locate(name, root, env = process.env) {
  for (const d of searchPath(root, env)) {
    for (const cand of [path.join(d, name), d]) {
      const pj = path.join(cand, 'package.json');
      try { if (JSON.parse(fs.readFileSync(pj, 'utf8')).name === name) return cand; } catch {}
    }
  }
  return null;
}

/**
 * The plug-ins a manifest lists that are installed here:
 * [{ name, version, dir, commands: { cmd: file }, sections: { name: schemaFile|null }, sectionErrors }].
 * Each owned section in the manifest is validated against the plug-in's schema when it ships one.
 */
export function findPlugins(manifest, env = process.env) {
  const listed = (manifest && manifest.data && manifest.data.plugins) || {};
  const out = [];
  for (const name of Object.keys(listed)) {
    const dir = locate(name, manifest.root, env); if (!dir) continue;
    let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { continue; }
    const meta = pkg.icesuite || {};
    const commands = Object.fromEntries(Object.entries(meta.commands || {}).map(([c, f]) => [c, path.resolve(dir, f)]));
    const sections = Array.isArray(meta.sections) ? Object.fromEntries(meta.sections.map((s) => [s, null])) : (meta.sections || {});
    const sectionErrors = [];
    for (const [s, schemaRel] of Object.entries(sections)) {
      const data = section(manifest, s); if (data === undefined || !schemaRel) continue;
      try {
        const schema = JSON.parse(fs.readFileSync(path.resolve(dir, schemaRel), 'utf8'));
        sectionErrors.push(...formatErrors(validate(schema, data, [s])));
      } catch (e) { sectionErrors.push(`cannot read the schema for "${s}": ${e.message}`); }
    }
    out.push({ name, version: pkg.version, dir, commands, sections, sectionErrors });
  }
  return out;
}

/** The plug-in command for `cmd`, or null. */
export function pluginCommand(plugins, cmd) {
  for (const p of plugins) if (p.commands[cmd]) return { plugin: p, file: p.commands[cmd] };
  return null;
}
