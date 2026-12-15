// Golden tests for progress.mjs: devkit's copy must equal IceFin Player's byte for byte, apart from the standard's
// version in one comment, on every plan whose checkboxes all sit in a phase,
// and, against AudioCaps' (the v1 master), give the same numbers with only the bar drawn differently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render, unlabel, NEW, OLD_ICEFIN, OLD_AUDIOCAPS, MASTER_V11 } from './progress-harness.mjs';
import { PLANS, V11_PLAN, CONFIGS } from '../fixtures/progress/plans.mjs';

for (const [pn, plan] of Object.entries(PLANS)) for (const [cn, config] of Object.entries(CONFIGS)) {
  test(`progress ${pn} × ${cn}: identical to IceFin Player's copy`, () => {
    const n = render(NEW, config, plan), o = render(OLD_ICEFIN, config, plan);
    assert.equal(n.status, 0, n.stderr);
    assert.deepEqual({ ...n, html: unlabel(n.html) }, { ...o, html: unlabel(o.html) });
  });
  test(`progress ${pn} × ${cn}: same numbers as AudioCaps' copy`, () => {
    const n = render(NEW, config, plan), o = render(OLD_AUDIOCAPS, config, plan);
    assert.equal(n.status, o.status);
    assert.equal(n.stdout, o.stdout, 'console summary (done/total, %, phase, next) must match');
    const facts = (h) => [h.match(/<div class="stats">[\s\S]*?<div class="rail"/)[0], ...[...h.matchAll(/<span class="cnt">([^<]*)<\/span>/g)].map((m) => m[1])];
    assert.deepEqual(facts(n.html), facts(o.html), 'stats and per-phase counts must match');
    assert.equal(o.badge, null, 'the v1 master writes no badge');
  });
}

test('progress v1.1: a phase ends at the next heading of its level or higher; a deeper heading keeps it open', () => {
  const n = render(NEW, CONFIGS.plain, V11_PLAN), master = render(MASTER_V11, CONFIGS.plain, V11_PLAN), v1 = render(OLD_ICEFIN, CONFIGS.plain, V11_PLAN);
  assert.match(n.stdout, /^progress: 2\/4 \(50%\)/); assert.equal(n.stdout, master.stdout, 'same summary as the v1.1 master');
  assert.match(v1.stdout, /^progress: 2\/7 /, 'v1 counted the checkboxes under later headings');
  assert.doesNotMatch(n.html, /Not a task/);
  const counts = (h) => [...h.matchAll(/<span class="cnt">([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(counts(n.html), ['2/3', '0/1']); assert.deepEqual(counts(n.html), counts(master.html));
});

test('progress: the clock is frozen, so pages are reproducible', () => {
  const a = render(NEW, CONFIGS.plain, PLANS.middle), b = render(NEW, CONFIGS.plain, PLANS.middle, { now: '2027-01-02T03:04:00Z' });
  assert.notEqual(a.html, b.html);
  assert.match(a.html, /Dec 1, 2026/);
});
