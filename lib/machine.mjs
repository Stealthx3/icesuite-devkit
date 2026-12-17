// ~/.config/icesuite/machine.json: this machine's lab pool, base images, endpoints and paths.
// Never inside a repository. A missing file is fine (CI has none): every setting has a default or a clear skip.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validate, formatErrors } from './schema.mjs';

const SCHEMA_FILE = new URL('../schemas/machine.schema.json', import.meta.url);
let schemaCache;
export const machineSchema = () => (schemaCache ??= JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')));

/** Where the file lives: $ICESUITE_MACHINE, else $XDG_CONFIG_HOME/icesuite/machine.json, else ~/.config/icesuite/machine.json. */
export function machinePath(env = process.env) {
  if (env.ICESUITE_MACHINE) return path.resolve(expandHome(env.ICESUITE_MACHINE));
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'icesuite', 'machine.json');
}

export const expandHome = (p) => (typeof p === 'string' ? p.replace(/^~(?=$|\/)/, os.homedir()) : p);

/**
 * Load and validate. Returns { file, exists, data, errors, warnings }; `data` is {} when the file is missing.
 * A key this devkit doesn't know is a warning, not an error: one machine.json serves every pinned devkit,
 * so a key a newer devkit added must not break an older one.
 */
export function loadMachine(env = process.env) {
  const file = machinePath(env);
  const out = { file, exists: fs.existsSync(file), data: {}, errors: [], warnings: [] };
  if (!out.exists) return out;
  try { out.data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { out.errors.push(`machine.json: not valid JSON (${e.message})`); out.data = {}; return out; }
  const all = validate(machineSchema(), out.data);
  const unknown = (e) => /^unknown key "/.test(e.message);
  out.errors = formatErrors(all.filter((e) => !unknown(e)));
  out.warnings = formatErrors(all.filter(unknown));
  return out;
}

/** machine.json lab keys → the LAB_* variables lab.sh reads. */
export const LAB_ENV_KEYS = Object.freeze({
  uri: 'LAB_URI', net: 'LAB_NET', pool: 'LAB_POOL', baseVol: 'LAB_BASE_VOL', osVariant: 'LAB_OS_VARIANT',
  sshKey: 'LAB_SSH_KEY', hostReserveMb: 'LAB_HOST_RESERVE_MB', maxGuests: 'LAB_MAX_GUESTS', freeFloorGb: 'LAB_FREE_FLOOR_GB',
});

/**
 * Environment for lab.sh from machine.json. Values already in `env` are kept (they are the user's
 * explicit choice), and lab.sh sources lab.env afterwards, so a project's lab.env still wins.
 * Named bases are passed as LAB_BASES="name=vol:variant ..." for LAB_BASE=<name>.
 */
export function labEnv(machine, env = process.env) {
  const lab = (machine && machine.data && machine.data.lab) || {};
  const out = {};
  for (const [k, v] of Object.entries(LAB_ENV_KEYS)) if (lab[k] !== undefined && env[v] === undefined) out[v] = String(k === 'sshKey' ? expandHome(lab[k]) : lab[k]);
  // Other projects' guests left out of the LAB_MAX_GUESTS count, as space-separated patterns.
  if (Array.isArray(lab.maxGuestsIgnore) && lab.maxGuestsIgnore.length && env.LAB_MAX_GUESTS_IGNORE === undefined) out.LAB_MAX_GUESTS_IGNORE = lab.maxGuestsIgnore.join(' ');
  if (lab.bases && env.LAB_BASES === undefined) {
    out.LAB_BASES = Object.entries(lab.bases).map(([n, b]) => `${n}=${b.vol}:${b.osVariant || ''}`).join(' ');
  }
  return out;
}
