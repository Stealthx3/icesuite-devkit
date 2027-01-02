# Changelog

All notable changes to icesuite-devkit. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/): a command's flags and output format are its API,
so removing one is a major version.

## [Unreleased]

### Added

- `icesuite locks`: compares repositories' `Cargo.lock` files, or checks libraries against the bundle that links them
  (`--base`).
- `icesuite pii archive <release file…>`: the PII check for a release file. `pii scan` on an unpacked release skipped
  compiled files without a word and large text files with only a warning. This command unpacks the file, archives
  inside archives included, and gives the text of every file to the standard's scanner. It refuses any home
  directory, a build machine's too, and fails on anything it can't read. No private identity file is needed.
- `lab up` refuses a guest beyond the third unless 32 GB of memory are available (`LAB_EXTRA_GUEST_MB`, default 32768;
  0 turns it off). It applies only where `lab.maxGuests` allows more than three, and matches icesuite-lab's rule.
- `icesuite lab trim [role]`: gives the disk blocks a shut-off guest no longer uses back to the pool's drive, and sets
  `discard=unmap` first on a guest made before devkit 1.2.0. `lab doctor` names this project's guests without it.
- `icesuite update --standards [NAME,…]`: brings a repository's copied standards, a script copied from one and the
  versions in `.icesuite.json` to what this devkit carries, along with the pin. It keeps files edited in the
  repository, never edits `CLAUDE.md`, and runs the new scanner after a new PII standard. The package now ships
  `docs/standards/`.

### Changed

- `lab up` and `lab doctor` count IceSuite's guests as icesuite-lab does: by the same names, on `qemu:///system` and
  `qemu:///session`, and those that run without libvirt. Before, every `lab-*` guest counted, and only those on the
  project's own URI. If one of the two gives no answer, `up` refuses instead of counting none there. This applies only
  where `lab.maxGuests` is set. A project's own guests always count for it, and `lab doctor` says when its name is
  missing from the shared list.
- `tools/pii-scan.mjs` is the PII Redaction Standard v1.3 script, verbatim, and the standard is vendored at v1.3.
  `pii scan` used to say CLEAN about files it didn't read. It now lists every compiled or binary file as a warning
  and reads a text file over 5 MB in parts. **`/root/` followed by a name now fails**, like any home directory; a
  harmless one goes in the `allow` list of `.pii-redaction.json`. `icesuite audit` and `init --shims` know the v1.2
  copy.

## [1.3.2] - 2026-12-30

A fix to `pii scan` and `pii fix` with named paths, so a patch release. No upgrade steps; a scan that read nothing
and passed before now exits 2, so a release check that named a wrong path will now say so.

### Fixed

- `pii scan <paths…>` (and `pii fix <paths…>`) silently read nothing for a path outside the current repository or
  for a folder, and reported CLEAN: named paths were joined onto the repository root and anything that was not a
  file there was dropped. Each path is now read where it is, a folder is scanned whole, and a path that does not
  exist or names nothing to scan exits 2 with a message, so a release package in `/tmp` is really checked.

### Changed

- `tools/pii-scan.mjs` is the PII Redaction Standard v1.2 script, verbatim again: ai-assets took the fix above into
  the standard. Only the version strings differ from #44 (`VERSION` is now `v1.2`). The standard is vendored at
  v1.2, and `icesuite audit` and `init --shims` know the v1.1 copy.

## [1.3.1] - 2026-12-27

A fix to `lab push`, so a patch release. Nothing else changes; no upgrade steps.

### Fixed

- `lab push` (and `lab run`) in a git repository sends exactly what git sees. rsync's `.gitignore` filter ignored
  git's `!` exceptions, so tracked files under a pattern like `.*` or `*.sh` (a `.npmrc`, a `test.sh`) never reached
  the guest. Files git tracks, or would add, are now sent even when a `.gitignore` pattern matches them; ignored files
  still stay home, stale files in the guest are still deleted, and the guest's own ignored build output is kept.
  Outside git nothing changes.

## [1.3.0] - 2026-12-27

New `lab` behaviour (a placement hook, `lab hook`, a low-disk warning) and a new `machine.json` key, so a minor
release. Nothing is removed. Upgrade notes: guests created before 1.3.0 keep the old console hook until you run
`icesuite lab hook [role]` (or recreate them); new guests get the fixed one. Devkit 1.2.0 warns about, and ignores,
`lab.hosts`, so it can go in `machine.json` before every pin moves.

### Fixed

- `lab`: the guest's live-console hook (`/etc/profile.d/zz-lab-console.sh`) started the feed (`tail -F`) in every
  login shell of the lab user on tty1, including a display manager's session wrapper, so a graphical login
  (autologin above all) hung on a black screen. It now runs only in interactive text logins (`XDG_SESSION_TYPE`
  unset or `tty`). From VM Lab Standard v1.6.

### Added

- `lab hook [role]` rewrites that hook in a running guest made before the fix; reboot the guest if a desktop login
  is stuck. New guests get the fixed hook from cloud-init.
- `machine.json` → `lab.hosts`: the lab host list icesuite-lab's `hosts` and `place` read (each host's `uri`, `pool`,
  `memoryMb`, `gpu`, `qemuIcesuite`, `maxGuests`, `reserveMb`, `ssh`). Devkit validates it, with no unknown-key warning,
  and maps none of it into `LAB_*` variables.
- `lab up` placement hook: when a listed plug-in declares `place` (`icesuite.lab.place`, or `place` in
  `lab.subcommands`), `up` calls it before creating a guest, with `--project`, `--role` and the sizes the project
  sets, and creates the guest on the `LAB_URI` it prints. Exit 3 (no host fits) stops `up` with 3, exit 2 with 2.
  An existing guest is started where it is; without such a plug-in nothing changes.
- `lab run` warns, and `lab doctor` reports, when one of the project's running guests has less than
  `LAB_GUEST_FREE_GB` (`lab.env`; default 5 GB, 0 turns it off) free inside. A full guest disk used to show up only
  as a terse dpkg error deep in a build (AudioCaps 1.1.3's tarball build). It warns and never stops a command.

### Changed

- The VM Lab Standard is vendored at v1.6 (`docs/standards/VM-LAB-STANDARD.md`); `lib/tool-masters.json` records
  `lab.sh` against v1.6 §10, and the v1.6 §10 `lab.sh` is a known copy, so `icesuite init --shims` replaces it.
  v1.5 added the long-run rules (a host timer, not a Claude session, for unattended checks), which are guidance with
  no tooling in devkit.
- `tools/pii-scan.mjs` is the PII Redaction Standard v1.1 script, verbatim again: ai-assets took devkit 1.2.0's
  common-word fix into the standard. Only the version strings change (`VERSION` is now `v1.1`). The standard is
  vendored at v1.1, and `icesuite audit` knows both the v1 copy and devkit 1.2.0's copy.
- devkit's own progress page is published with GitHub Pages (https://stealthx3.github.io/icesuite-devkit/), so
  `repo-check` passes for this repository.

## [1.2.0] - 2026-12-17

New `lab` behaviour and plug-in hooks, so a minor release. Nothing is removed. One upgrade note: the free-space floor
is on by default, so `icesuite lab up` now refuses on a host whose pool drive is under 40 GB free (plus the new
disk's size). Set `lab.freeFloorGb` (or `LAB_FREE_FLOOR_GB`) to change it, or 0 to turn it off. Devkit 1.1.0 warns
about, and ignores, the new `machine.json` keys, so they can go in before every pin moves.

### Added
- `icesuite lab up` refuses to create or start a guest that would leave the pool's drive under a free-space floor
  (`LAB_FREE_FLOOR_GB`, `machine.json` → `lab.freeFloorGb`, default 40 GB, 0 turns it off), and says why. `lab doctor`
  shows the drive's free space. New guests' disks get `discard=unmap`, so `fstrim` in a guest frees pool space.
- Plug-ins can add `lab` subcommands (`icesuite.lab`: `icesuite lab server …` runs the plug-in; `lab.sh`'s own
  subcommands stay devkit's) and an audit check (`icesuite.audit`: its JSON findings join `icesuite audit` as
  `plugin:<name>`; `--no-plugin-checks` skips them). For icesuite-lab, which ships as `icesuite labkit …` until then.

### Fixed
- `icesuite pii`: an identity entry that is a common word (such as "and") or under 3 characters matched everywhere
  (370 false hits in one tree scan). Discovery no longer records such entries, the scan ignores them, and `scan` and
  `history` print a warning for each one in the identity file, saying how to remove it (`init` rediscovers; a list
  you added yourself is edited by hand).
- In a repository that is itself a plug-in devkit can't find, a command or `lab` subcommand the plug-in declares
  (such as `icesuite labkit …` in icesuite-lab) now says so and gives the `ICESUITE_PLUGIN_PATH` hint, rather
  than printing "unknown command" and the help text. `icesuite doctor` warns about it too.

## [1.1.0] - 2026-12-17

New `machine.json` settings and audit checks, so a minor release. Nothing is removed and every 1.0.x flag and output
keeps working. Before adding `lab.maxGuestsIgnore` to a machine's `machine.json`, move every repository's pin to
1.1.0: 1.0.3 and earlier reject keys they don't know.

### Changed
- A `machine.json` key this devkit doesn't know is a warning in `icesuite doctor`, not an error, and is ignored,
  so a key a newer devkit added doesn't break a repository pinned to an older one. A known key with a bad value
  is still an error.

### Added
- `machine.json` → `lab.maxGuestsIgnore`: guest-name patterns (e.g. `lab-ti-*`) left out of the `maxGuests` count, so
  other projects' guests on a shared host don't block `icesuite lab up`.
- `icesuite audit` checks devkit's own tools against the scripts in the ai-assets masters (`devkit-tool`): it warns
  when a newer standard changed its script, and fails when a script changed without a version bump.

### Fixed
- `icesuite init` names the project after its GitHub repository, not the folder, so a worktree or a renamed folder
  gets the right name. Without a GitHub remote it still uses the folder name.

## [1.0.3] - 2026-12-15

### Changed
- `icesuite progress`, `icesuite repo-check` and `icesuite postmortem` follow the Progress Bar, Repo Structure
  and Post-Mortem Standards v1.1: a phase ends at the next heading of the same or a higher level. A checkbox
  under a later heading, such as `## Open questions`, no longer counts toward the last phase. Plans with every
  checkbox inside a phase keep their numbers. The generated page's comment names v1.1. `postmortem` also reads
  phase headings and `*` checkboxes the way `progress` does, and leaves phases with no tasks out of its phase
  count.

### Fixed
- `icesuite audit` and `icesuite init --shims` recognize the VM Lab v1.4 `lab.sh` and the v1.1 reference copies of
  `progress.mjs`, `repo-check.mjs` and `postmortem.mjs` as known copies, not local edits.

## [1.0.2] - 2026-12-12

### Changed
- `icesuite lab` follows the VM Lab Standard v1.4: `tools/lab.sh` also reads this machine's values from
  `~/.config/vm-lab/machine.env` (or `LAB_MACHINE_ENV`), below `machine.json`, the environment and `lab.env`.
  Without that file nothing changes.

## [1.0.1] - 2026-12-11

### Changed
- `icesuite lab` follows the VM Lab Standard v1.3: the master versions the 21 Nov per-machine pool changes
  `tools/lab.sh` already had, so only the version in its header changes.

### Fixed
- Shims and devkit's own module paths now use `fileURLToPath`, so a repository whose path has a space or a
  `%`-escape is found correctly (the `.mjs` shims gave a percent-encoded `ICESUITE_ROOT` before).
- `icesuite init --shims` replaces a shim written by an older devkit with this version's, instead of
  skipping it as already done. Run it after `icesuite update` to pick up fixed shims.
- The real-config golden job compares against a repository's last own copy once it is on devkit.

## [1.0.0] - 2026-11-30

First release: the six standards' tools as one `icesuite` command, each a drop-in replacement for the copy it
retires (golden-tested against every retired copy), plus `init`, `update`, `doctor`, plug-ins and the suite audit.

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
- The `icesuite` dispatcher: `lab`, `progress`, `alert`, `pii`, `repo-check`, `postmortem`, `init`, `update`,
  `doctor`, `version`, `help`; a one-line warning when the running devkit is not the repository's pin.
- `machine.json` feeds the lab (pool, base, named bases with `LAB_BASE`, a host-wide guest limit) and the
  phone-alert backup channel.
- `icesuite init` (detects the manifest; `--shims` replaces known script copies with shims) and `icesuite update`
  (changelog first, `--yes` to apply).
- Plug-ins: npm packages that add commands and own manifest sections, validated by their own schemas.
- `action.yml`: a GitHub Action that installs the pinned devkit and runs `icesuite doctor`.
- `icesuite audit`: every repository under the machine's workspaces against the standards. It checks the pin,
  standards copies against the ai-assets masters byte for byte, script copies (shim, devkit's own, a known retired
  copy, or unknown edits), `LAB_POOL=default`, each adopted standard's own check, and drift across repositories.
  It folds in the ai-assets folder audit (`asset-audit`, vendored, read-only). Output is one Markdown and one JSON
  report, outside every repository. A manifest's `audit.intended` and `audit.skip` turn expected differences into notes.
- `postmortem`: the plan from `progress.config.json`, transcripts from every worktree, Playwright from devkit.
- Golden tests: every `lab.sh` command against the retired copies with stubbed libvirt tools, and
  `progress.mjs` against both retired copies, in CI and on IceFin Player's and AudioCaps' real configs.

[Unreleased]: https://github.com/Stealthx3/icesuite-devkit/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Stealthx3/icesuite-devkit/releases/tag/v1.0.0
