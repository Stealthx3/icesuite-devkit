# CLAUDE.md — icesuite-devkit

The IceSuite standards' tools as one versioned npm package with one `icesuite` command. Read this file,
`docs/DECISIONS.md` and `docs/PLAN.md` before changing anything. The binding development plan lives in the
IceSuite planning folder (`plan/components/devkit.md`), outside this repository.

## Standards in force

These ai-assets standards apply, vendored under `docs/standards/`:

- `docs/standards/REPO-STRUCTURE-STANDARD.md` (v1.1)
- `docs/standards/PROGRESS-BAR-STANDARD.md` (v1.1)
- `docs/standards/PII-REDACTION-STANDARD.md` (v1.1)
- `docs/standards/VM-LAB-STANDARD.md` (v1.4)
- `docs/standards/TOKEN-USAGE-OPTIMIZATION-STANDARD.md` (v1.3)

## Rules

- **No dependencies.** Node 22+ built-in modules only; `tools/lab.sh` stays bash.
- **Drop-in replacements.** Each `icesuite` command behaves exactly like the copy it retires; any intended
  difference is recorded in `tools/ORIGINS.md` and approved at a gate.
- **Nothing machine-specific or personal in the repository.** Pools, paths and endpoints belong in
  `~/.config/icesuite/machine.json`. Placeholders in examples and tests. Run `node tools/pii-scan.mjs scan`
  before every push, tag or release.
- **Lab.** Build/test only in lab guests via `tools/lab.sh` (see `docs/LAB.md`); CI runs on GitHub. At most
  3 lab guests at once on the host, across all projects.
- **Git.** Branch `<type>/<kebab-case>`, Conventional Commits, never push to `main`: every change goes
  through a pull request the owner merges. Identity: Stealthx3 with the GitHub no-reply address.
- **API.** A command's flags and output format are its API: removing one is a major version.
- Progress page: `docs/progress/index.html`, generated from `docs/PLAN.md` and published by GitHub Pages at https://stealthx3.github.io/icesuite-devkit/ (`.github/workflows/pages.yml`).
