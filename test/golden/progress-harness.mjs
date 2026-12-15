// Run a progress.mjs copy on a config and plan in a scratch folder with a frozen clock.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
export const NEW = path.resolve(here, '../../tools/progress.mjs');
export const OLD_ICEFIN = path.join(here, 'old/progress.icefin.mjs');
export const OLD_AUDIOCAPS = path.join(here, 'old/progress.audiocaps.mjs');
export const MASTER_V11 = path.join(here, 'old/progress.master-v1.1.mjs');
/** The page names the standard's version in one CSS comment; the retired v1 copies say v1. Compare without it. */
export const unlabel = (html) => (html == null ? html : html.replace(/\(PROGRESS-BAR-STANDARD v[\d.]+\)/, '(PROGRESS-BAR-STANDARD)'));
const FREEZE = path.join(here, 'freeze-date.mjs');

/** Returns { status, stdout, stderr, html, badge } with the scratch path replaced by <dir>. */
export function render(script, config, plan, { now } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'progress-golden-'));
  const cfg = { plan: 'docs/PLAN.md', out: 'docs/progress/index.html', ...config };
  fs.mkdirSync(path.join(d, path.dirname(cfg.plan)), { recursive: true });
  fs.writeFileSync(path.join(d, cfg.plan), plan);
  fs.writeFileSync(path.join(d, 'progress.config.json'), JSON.stringify(cfg, null, 2));
  const env = { ...process.env, ...(now ? { FREEZE_DATE: now } : {}) };
  const r = spawnSync(process.execPath, ['--import', FREEZE, script], { cwd: d, env, encoding: 'utf8' });
  const read = (rel) => (rel && fs.existsSync(path.join(d, rel)) ? fs.readFileSync(path.join(d, rel), 'utf8') : null);
  const norm = (s) => (s == null ? s : s.replaceAll(d, '<dir>'));
  return { status: r.status, stdout: norm(r.stdout), stderr: norm(r.stderr), html: read(cfg.out), badge: read(cfg.badge) };
}
