// Devkit plug-ins: npm packages that add `icesuite <command>` subcommands and own manifest sections.
//
// A plug-in's package.json carries:
//   "icesuite": {
//     "commands": { "fork": "bin/fork.mjs" },        // icesuite fork … runs node <pkg>/bin/fork.mjs …
//     "sections": { "fork": "schemas/fork.schema.json" }, // manifest sections it owns, with their schemas
//     "lab": { "run": "bin/labkit.mjs", "subcommands": ["server", "image"] }, // icesuite lab server … (1.2.0)
//     "audit": "bin/labkit.mjs guests --json"   // a check icesuite audit runs once (1.2.0)
//   }
// A plug-in that offers placement either names it, "lab": { …, "place": "bin/labkit.mjs labkit place" }
// (a file, then fixed words), or lists "place" in lab.subcommands, which means "<lab.run> place". `lab up`
// calls it before creating a guest (1.3.0; see pluginPlace).
// `lab` subcommands never replace devkit's own (doctor, up, run …). An `audit` command prints
// {"findings": [{"level": "fail|warn|note|ok", "id", "where", "text"}]} as JSON on stdout.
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
    const lab = meta.lab && typeof meta.lab.run === 'string' && Array.isArray(meta.lab.subcommands)
      ? { file: path.resolve(dir, meta.lab.run), subcommands: meta.lab.subcommands.map(String) } : null;
    const audit = typeof meta.audit === 'string' && meta.audit.trim() ? meta.audit.trim().split(/\s+/) : null;
    let place = null;
    if (meta.lab && typeof meta.lab.place === 'string' && meta.lab.place.trim()) {
      const [file, ...words] = meta.lab.place.trim().split(/\s+/);
      place = { file: path.resolve(dir, file), args: words };
    } else if (lab && lab.subcommands.includes('place')) place = { file: lab.file, args: ['place'] };
    out.push({ name, version: pkg.version, dir, commands, sections, sectionErrors, lab, audit, place });
  }
  return out;
}

/** The plug-in that handles `icesuite lab <sub>`, or null. */
export function pluginLab(plugins, sub) {
  for (const p of plugins) if (p.lab && p.lab.subcommands.includes(sub)) return { plugin: p, file: p.lab.file };
  return null;
}

/**
 * The placement hook `lab up` calls before creating a guest: { plugin, file, args } from the first listed
 * plug-in that declares one, or null (then `lab up` behaves as before 1.3.0). It runs as
 * `node <file> <args…> --project P --role R [--ram-mb N] [--disk-gb N]`; exit 0 prints
 * `LAB_URI=<uri> LAB_HOST=<name>` on stdout, 3 means no host fits (its stderr says why), 2 a usage error.
 */
export function pluginPlace(plugins) {
  for (const p of plugins) if (p.place) return { plugin: p, file: p.place.file, args: p.place.args };
  return null;
}

/** The plug-in command for `cmd`, or null. */
export function pluginCommand(plugins, cmd) {
  for (const p of plugins) if (p.commands[cmd]) return { plugin: p, file: p.commands[cmd] };
  return null;
}

/**
 * The plug-in the repository at `root` is itself (its package.json has an `icesuite` block), or null:
 * { name, commands: [cmd], labSubcommands: [sub], seen: devkit found it, listed: .icesuite.json lists it }.
 * Lets `icesuite` explain an unknown command instead of only printing help.
 */
export function repoPlugin(root, plugins, manifest) {
  let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return null; }
  const meta = pkg && pkg.icesuite; if (!meta || typeof meta !== 'object' || !pkg.name) return null;
  const commands = Object.keys(meta.commands || {});
  const labSubcommands = meta.lab && Array.isArray(meta.lab.subcommands) ? meta.lab.subcommands.map(String) : [];
  if (!commands.length && !labSubcommands.length) return null;
  const listed = !!(manifest && manifest.data && manifest.data.plugins && pkg.name in manifest.data.plugins);
  return { name: pkg.name, commands, labSubcommands, seen: plugins.some((p) => p.name === pkg.name), listed };
}

/** What to do so devkit sees the repository's own plug-in: the lines to print. */
export function repoPluginHint(rp, root) {
  const out = [];
  if (!rp.listed) out.push(`add "${rp.name}" to "plugins" in .icesuite.json (devkit only loads the plug-ins it lists)`);
  out.push(`devkit finds plug-ins through ICESUITE_PLUGIN_PATH, node_modules or npm's global folder; from this repository run: ICESUITE_PLUGIN_PATH="${root}" icesuite …  (or export it, or npm install -g .)`);
  return out;
}
