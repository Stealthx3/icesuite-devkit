// Golden tests for progress.mjs: devkit's copy must equal IceFin Player's byte for byte on every input,
// and, against AudioCaps' (the v1 master), give the same numbers with only the bar drawn differently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render, NEW, OLD_ICEFIN, OLD_AUDIOCAPS } from './progress-harness.mjs';
import { PLANS, CONFIGS } from '../fixtures/progress/plans.mjs';

for (const [pn, plan] of Object.entries(PLANS)) for (const [cn, config] of Object.entries(CONFIGS)) {
  test(`progress ${pn} × ${cn}: identical to IceFin Player's copy`, () => {
    const n = render(NEW, config, plan), o = render(OLD_ICEFIN, config, plan);
    assert.equal(n.status, 0, n.stderr);
    assert.deepEqual(n, o);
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

test('progress: the clock is frozen, so pages are reproducible', () => {
  const a = render(NEW, CONFIGS.plain, PLANS.middle), b = render(NEW, CONFIGS.plain, PLANS.middle, { now: '2027-01-02T03:04:00Z' });
  assert.notEqual(a.html, b.html);
  assert.match(a.html, /Dec 1, 2026/);
});
