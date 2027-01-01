// The shims that replace a repository's copied scripts during the move to devkit (removed in the cleanup).
// Each finds the repository root from its own location and calls `icesuite <command>`, falling back to the
// pinned devkit through npx when `icesuite` is not on PATH.
import crypto from 'node:crypto';
import fs from 'node:fs';

export const SHIMS = Object.freeze({
  'scripts/lab.sh': 'lab',
  'scripts/progress.mjs': 'progress',
  'scripts/phone-alerts.mjs': 'alert',
  'scripts/pii-scan.mjs': 'pii',
  'scripts/repo-check.mjs': 'repo-check',
  'scripts/postmortem.mjs': 'postmortem',
});
export const TOOL_FILE = Object.freeze({
  lab: 'lab.sh', progress: 'progress.mjs', alert: 'phone-alerts.mjs', pii: 'pii-scan.mjs', 'repo-check': 'repo-check.mjs', postmortem: 'postmortem.mjs',
});
export const MARKER = 'icesuite-devkit shim';
export const RELEASE = 'https://github.com/Stealthx3/icesuite-devkit/releases/download';

export function shimText(file, command) {
  if (file.endsWith('.sh')) return `#!/usr/bin/env bash
# ${MARKER}: moved to icesuite-devkit as \`icesuite ${command}\` (version pinned in .icesuite.json). Removed in the cleanup.
ICESUITE_ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"; export ICESUITE_ROOT
if command -v icesuite >/dev/null 2>&1; then exec icesuite ${command} "$@"; fi
v="$(sed -n 's/.*"devkit": *"\\([^"]*\\)".*/\\1/p' "$ICESUITE_ROOT/.icesuite.json")"
exec npx -y --package="${RELEASE}/v$v/icesuite-devkit-$v.tgz" icesuite ${command} "$@"
`;
  return `#!/usr/bin/env node
// ${MARKER}: moved to icesuite-devkit as \`icesuite ${command}\` (version pinned in .icesuite.json). Removed in the cleanup.
import { spawnSync } from 'node:child_process'; import { readFileSync } from 'node:fs'; import { dirname, resolve } from 'node:path'; import { fileURLToPath } from 'node:url';
const root = process.env.ICESUITE_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..'); const env = { ...process.env, ICESUITE_ROOT: root };
let r = spawnSync('icesuite', ['${command}', ...process.argv.slice(2)], { stdio: 'inherit', env });
if (r.error && r.error.code === 'ENOENT') { const v = JSON.parse(readFileSync(resolve(root, '.icesuite.json'), 'utf8')).devkit;
  r = spawnSync('npx', ['-y', \`--package=${RELEASE}/v\${v}/icesuite-devkit-\${v}.tgz\`, 'icesuite', '${command}', ...process.argv.slice(2)], { stdio: 'inherit', env }); }
process.exit(r.status ?? 1);
`;
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
let known;
const copies = () => (known ??= JSON.parse(fs.readFileSync(new URL('./known-copies.json', import.meta.url), 'utf8')));
export const knownCopies = () => copies().tools;
/** SHA-256 of every published text of a standard: { 'PII-REDACTION-STANDARD': […], … }. */
export const knownStandards = () => copies().standards;
export const isShim = (text) => text.includes(MARKER);
