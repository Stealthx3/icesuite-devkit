// devkit's own tools/ against the ai-assets masters they come from. tool-masters.json records, per tool, the
// master script devkit's copy was last brought in line with: its standard's version and its SHA-256. The changes
// devkit makes on top are listed in tools/ORIGINS.md. When a master script changes, the hash no longer matches and
// `icesuite audit` says so; after updating the tool, record the new version and hash here.
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from './shims.mjs';
import { compareVersions } from './manifest.mjs';

export const TOOL_MASTERS = JSON.parse(fs.readFileSync(new URL('./tool-masters.json', import.meta.url), 'utf8')).tools;

/** The script a standard embeds: its first fenced block that starts with a #! line, or null. */
export function embeddedScript(markdown) {
  const m = markdown.match(/^```[a-z]*\n(#!\/usr\/bin\/env (?:node|bash)\n[\s\S]*?)^```/m);
  return m ? m[1] : null;
}
const titleVersion = (text) => (text.split('\n', 1)[0].match(/\((v\d+(?:\.\d+)*)\)/) || [])[1] || null;

/** Findings for each devkit tool against the masters folder: [{ check, level, path, msg }]. */
export function auditTools(masters, recorded = TOOL_MASTERS) {
  return Object.entries(recorded).map(([tool, rec]) => {
    const f = (level, msg) => ({ check: 'devkit-tool', level, path: `tools/${tool}`, msg });
    const rel = rec.file || `${rec.standard}.md`; const p = path.join(masters, rel);
    if (!fs.existsSync(p)) return f('note', `no master ${rel} in ai-assets to compare with`);
    const text = fs.readFileSync(p, 'utf8');
    const script = rec.file ? text : embeddedScript(text);
    if (script === null) return f('warn', `found no script in ${rel}: cannot compare`);
    if (sha256(script) === rec.sha256) return f('ok', `in line with ${rel}${rec.version ? ` (${rec.version})` : ''}`);
    const v = rec.file ? null : titleVersion(text);
    const c = v && rec.version ? compareVersions(rec.version.slice(1), v.slice(1)) : 0;
    if (c < 0) return f('warn', `follows ${rec.standard} ${rec.version}, the master is ${v} and its script changed: update the tool`);
    if (c > 0) return f('fail', `follows ${rec.standard} ${rec.version}, newer than the master ${v}`);
    return f('fail', rec.file ? `the master ${rel} changed: update the tool` : `the script in ${rel} changed while both say ${rec.version}`);
  });
}
