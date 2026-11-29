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
