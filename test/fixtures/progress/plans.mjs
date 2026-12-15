// Synthetic plans covering the Progress Bar Standard §2 and §4 rules.
export const PLANS = {
  fresh: `# Plan

## Phase 0 — Set up
- [ ] **0.1** First task
- [ ] 0.2 Second task
- [ ] Third task without an id

## Phase 1: Build
- [ ] **1.1** Build it
`,
  middle: `# Plan

Intro text that is ignored.

## Phase 0 — Scaffold
- [x] **0.1** Repository and \`license\`
- [x] **0.2** CI <green> & "quoted"
  - [ ] an indented sub-step, ignored
- [x] 0.3 Schemas

### Phase 1 – Reconcile (two copies)
- [x] **1.1** Import tools
- [ ] **1.2** Merge lab.sh
- [ ] **1.3** Merge progress.mjs, a task with a long first line that runs well past seventy characters to be cut

## Phase 2 - Package
- [x] **2.1** Started early: a phase with work done that is not the current phase
- [ ] **2.2** Shims

## Phase 3 — Audit
- [ ] **3.1** Audit
`,
  done: `## Phase 1 — Only
- [x] **1.1** One
- [x] **1.2** Two
`,
  gapsAndEmpty: `## Phase 0 — Empty phase

## Phase 1 — Real
- [x] 1.1 Done
- [ ] 1.2 Open

Not a task line
- [ ] Orphan after text still counts under Phase 1
`,
};

// Checkboxes outside any phase: 2/4 under v1.1, 2/7 under v1.
export const V11_PLAN = `# Plan

- [ ] Not a task: before any phase

## Phase 1 — Build
- [x] **1.1** One

### Details
- [x] **1.2** Under a deeper heading, still Phase 1
- [ ] **1.3** Three

## Open questions
- [ ] Not a task: a question

### Phase 2 — Ship
- [ ] **2.1** Four

### Notes
- [ ] Not a task: same level as Phase 2

# Appendix
- [ ] Not a task: a higher level
`;

export const CONFIGS = {
  plain: { pageTitle: 'Demo Progress', eyebrow: 'demo · test', heading: 'Demo progress', timezone: 'America/Los_Angeles' },
  themed: {
    pageTitle: 'Themed Progress', heading: 'Themed', timezone: 'UTC', badge: 'docs/progress/progress-bar.svg',
    theme: { light: { brand: '#0A6F99', 'brand-soft': '#d6e7ef' }, dark: { brand: '#2DD7FF', 'brand-soft': '#0b3e50' } },
    fonts: { href: '' },
  },
  // AudioCaps' real config keys (artifactUrl, artifactPublic) must keep working unchanged.
  audiocapsShape: { pageTitle: 'X Progress', eyebrow: 'X · Linux 1.0 roadmap', heading: 'Road to Linux 1.0', timezone: 'America/Los_Angeles', artifactUrl: 'https://example.org/x/', artifactPublic: true },
};
