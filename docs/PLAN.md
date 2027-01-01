# icesuite-devkit plan

The working plan for devkit 1.0, from the binding development plan (IceSuite master plan, Phase 1b,
week 2: 30 November – 6 December 2026). Each phase ends at a gate the owner reviews. The progress page
is generated from the checkboxes below (Progress Bar Standard).

## Phase 0 — Scaffold
- [x] **0.1** Repository with the MIT license, README, decision log and changelog
- [x] **0.2** The `.icesuite.json` schema, with its loader and validator
- [x] **0.3** The `machine.json` schema for per-machine settings, with its loader
- [x] **0.4** Standards vendored under `docs/standards/`, named in `CLAUDE.md`
- [x] **0.5** CI on Node 22 and 24: tests, `shellcheck`, PII scan of the repository
- [x] **0.6** Progress page and README progress block
- [x] **0.7** Gate: CI green, schemas reviewed by the owner

## Phase 1 — Reconcile
- [x] **1.1** Import the newest copy of each tool with its origin recorded
- [x] **1.2** Merge the two `lab.sh` copies: AudioCaps' `put`, the VMDisks pool default and its `doctor` check
- [x] **1.3** Merge the two `progress.mjs` copies on IceFin Player's version; AudioCaps' config unchanged
- [x] **1.4** Golden tests: old copies and new commands on IceFin Player's and AudioCaps' real configs
- [x] **1.5** Gate: progress pages identical or every difference approved; `icesuite lab doctor` passes on both

## Phase 2 — Package
- [x] **2.1** The `icesuite` dispatcher with every tool as a subcommand
- [x] **2.2** Per-machine settings from `machine.json` feed the lab and phone alerts
- [x] **2.3** `icesuite init` and `icesuite update` (changelog shown first)
- [x] **2.4** Shims for `scripts/*.sh` and `scripts/*.mjs`
- [x] **2.5** `icesuite postmortem` generalized from IceBreaker's copy
- [x] **2.6** Plug-in commands (for icesuite-forkkit) and a GitHub Action that installs the pin
- [x] **2.7** Gate: IceFin Player and AudioCaps run every tool through devkit in their lab guests

## Phase 3 — Audit
- [x] **3.1** `icesuite audit`: each standard's own check in each repository
- [x] **3.2** Standards copies and script copies against the ai-assets masters
- [x] **3.3** Devkit pins behind the latest release; `asset-audit`'s checks folded in
- [x] **3.4** One Markdown report and one JSON file; intended differences as notes
- [x] **3.5** Gate: over all eight repositories it reports the known drift and nothing false; a planted mismatch is caught

## Phase 4 — Release 1.0
- [x] **4.1** README, a guide per command, changelog
- [x] **4.2** The v1.0.0 tag and GitHub release with the npm package (released 30 Nov)
- [x] **4.3** IceFin Player issue and AudioCaps pull request for their pins
- [x] **4.4** Gate: the owner's go-ahead to publish v1.0.0

## Phase 5 — Maintenance (next devkit release)
- [x] **5.1** `tools/progress.mjs`, `tools/repo-check.mjs` and `tools/postmortem.mjs` follow the Progress Bar, Repo Structure and Post-Mortem v1.1 phase parser (a phase ends at the next heading of the same or a higher level), with the golden tests updated; no repository's counts change today
- [x] **5.2** `icesuite audit` compares devkit's own `tools/` with the scripts embedded in the ai-assets masters, apart from the changes `tools/ORIGINS.md` records; today it reads only a repository's `docs/standards/` and `scripts/`, so it missed `postmortem.mjs` falling behind v1.1

## Phase 6 — After 1.4.0
- [ ] **6.1** `icesuite threads`: the shared check that a library survives several threads using it for the first time at once. AudioCaps (`scripts/gate-threads.sh`), DisplayCaps and InputCaps each get their own first; this replaces them
  - The project gives a program that takes the number of threads and the names of the parts to use, and starts all threads at the same moment. Each thread has a context of its own
  - Many short processes, because only a process's first use counts. 300 by default: a fault that kills 1 process in 100 is then missed with a chance of 5 %
  - glibc's per-thread cache is off (`GLIBC_TUNABLES=glibc.malloc.tcache_count=0`), or damage to the heap may not show. A second pass runs with the normal setting
  - It runs all parts together, then each part alone, so that a death names its part. A second case has threads of the app use the same system libraries
  - It can repeat a case with environment variables set or unset (`XAUTHORITY` was the switch for the libXau fault of 1 January 2027)
  - Every death counts, by signal and message, with a core file and its backtrace. A missing tool or a missing device is a failure, not a skip
  - A control first: a program that makes the mistake on purpose must be caught, or the check proves nothing
  - One run under valgrind's helgrind, which fails on the functions the project names; system libraries report too many harmless races for more
  - It runs in a lab guest or CI, never on the host
- [ ] **6.2** `icesuite lab push`: a build in the guest notices every file that changed
  - Push keeps each file's time. After a change of branch, a file can be new to the guest but older than the last build, and cargo then reuses the old part. Seen on 1 January 2027: AudioCaps' `main` didn't compile after `release/1.2.x`, both version 1.2.0
  - Idea: compare contents and give only changed files the time of the push, so that unchanged parts stay built. Otherwise clear the build folder when the branch changes
  - Until then: delete `target/` in the guest when changing between branches
