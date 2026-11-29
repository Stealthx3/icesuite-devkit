# Changelog

All notable changes to icesuite-devkit. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/): a command's flags and output format are its API,
so removing one is a major version.

## [Unreleased]

### Added
- `.icesuite.json` schema (format 1): the devkit pin, project settings, adopted standards, lab, progress and
  PII config paths, plug-ins and the sections they own, audit exceptions.
- `machine.json` schema (format 1) for per-machine settings outside every repository: workspaces, the
  ai-assets path, lab defaults (pool, base images, guest limit) and the phone-alert backup channel.
- Loaders and a dependency-free validator, exported for plug-ins as `icesuite-devkit/manifest`.
- `icesuite doctor`, `icesuite version`.
- The six tools imported with their origins (`tools/ORIGINS.md`): `lab.sh` (VM Lab v1.2 with AudioCaps' `put`
  and the VMDisks pool default), `progress.mjs` (IceFin Player's: per-phase fills, current phase, badge),
  `phone-alerts.mjs`, `pii-scan.mjs`, `repo-check.mjs`, `postmortem.mjs`.
- Golden tests: every `lab.sh` command against the retired copies with stubbed libvirt tools, and
  `progress.mjs` against both retired copies, in CI and on IceFin Player's and AudioCaps' real configs.
