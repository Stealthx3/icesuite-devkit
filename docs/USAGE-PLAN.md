# Usage Plan — icesuite-devkit
_Standard: TOKEN-USAGE-OPTIMIZATION-STANDARD v1.3 · Created 2026-12-03_
_Plan: Claude Max · weekly reset Wednesday ~21:00 Pacific · project share per IceSuite/SUITE-USAGE-PLAN.md_

devkit 1.0 is released; what's left is maintenance releases, about one session of work at a time (§2).

## Routing (A)
Project default effort (`.claude/settings.json` → `effortLevel`): medium
| Task type | Tier | Effort | Why |
|---|---|---|---|
| Planning, reviews, gates, `icesuite audit` triage | opus | high | API and drift decisions are hard to reverse |
| Fixes and features to an agreed plan | sonnet | medium | executing planned work |
| Lookups, test runs, regenerating the progress page | haiku | low | mechanical, conclusion only |

## Agents (B)
| Agent | Model | Effort | Tools | Used for |
|---|---|---|---|---|
| scout | haiku | low | Read, Grep, Glob | find code, compare copies against `lib/known-copies.json` |
| runner | haiku | low | Bash | `npm test`, golden tests, PII scans in the lab guest; failures only |

## Tools (C)
| Tool | Path | Scope | Replaces |
|---|---|---|---|
| icesuite audit / doctor / pii | bin/icesuite.mjs | shared | reading repositories by hand to find drift |
| gate-p2 | test/golden/gate-p2.sh | project | running each tool on real clones by hand |
Candidates to watch: none

## Pacing (D)
§6.1: one L or two S/M sessions per 5-hour window; checkpoint (commit, tick the plan, handoff note) at ~80% of a window.
The weekly 80% headroom and 70% tight-week rules apply after the owner's 2–9 Dec usage check; budgets are suspended until then.
| Session | Covers | Size | Checkpoint |
|---|---|---|---|
| next | a 1.0.x fix or the asset-audit/standards drafts | S | PR open |

## Context (E)
- Never read by default: `node_modules/`, `test/golden/old/`, `docs/progress/index.html`, `docs/images/`
- On-demand docs: `docs/standards/`, `docs/COMMANDS.md`, `docs/CONFIG.md`, `tools/ORIGINS.md`
- CLAUDE.md line budget: 60

## Log
- 2026-12-03 — adopted v1.3

## Handoff
v1.0.0 released 30 Nov; AudioCaps pinned (audiocaps#2), IceFin issue #256 open. Development paused by the owner;
next work waits on the ai-assets draft order in IceSuite's SITTING-QUEUE.md.
