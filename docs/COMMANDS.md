# Commands

`icesuite <command> [args]`. Every command runs on Node 22 or later with no dependencies. The repository
root is `$ICESUITE_ROOT`, else the nearest folder upward with `.icesuite.json`, else the nearest with `.git`.
When the running devkit is not the version the repository pins, every command except `doctor`, `init`,
`update`, `version` and `help` prints one warning line on stderr (`ICESUITE_NO_PIN_WARNING=1` silences it).

A command's flags and output format are its API: removing one is a major version.

| Command | Replaces | Standard |
| --- | --- | --- |
| [`lab`](#lab) | `scripts/lab.sh` | VM Lab Standard v1.6 |
| [`progress`](#progress) | `scripts/progress.mjs` | Progress Bar Standard v1.1 |
| [`alert`](#alert) | `scripts/phone-alerts.mjs` | Phone Alerts Standard v1 |
| [`pii`](#pii) | `scripts/pii-scan.mjs` | PII Redaction Standard v1.3 |
| [`repo-check`](#repo-check) | `scripts/repo-check.mjs` | Repo Structure Standard v1.1 |
| [`postmortem`](#postmortem) | `scripts/postmortem.mjs` | Post-Mortem Standard v1.1 |
| [`audit`](#audit) | ai-assets `tools/asset-audit` | all |
| [`locks`](#locks) | — | — |
| [`init`](#init), [`update`](#update), [`doctor`](#doctor) | copying files by hand | — |

## lab

```bash
icesuite lab doctor                      # host check: libvirt, KVM, network, pool, base volume, key, guest count
icesuite lab up [role]                   # create or start lab-<project>-<role>, open it in virt-manager
icesuite lab run [-r role] 'npm test'    # push the working tree, then run in the guest (mirrored to its console)
icesuite lab exec [-r role] 'cmd'        # run without pushing
icesuite lab push [role] | pull GUEST_PATH HOST_DIR [role] | put HOST_PATH GUEST_DIR [role]
icesuite lab snap NAME [role] | revert NAME [role] | snaps [role]
icesuite lab ip [role] | ssh [role] | view [role] | down [role] | destroy ROLE | list
icesuite lab hook [role]                 # rewrite the guest's live-console hook (guests made before devkit's fix)
icesuite lab trim [role]                 # give a shut-off guest's unused disk blocks back to the pool's drive
```

Reads the project's `lab.env` (or the file `.icesuite.json` → `lab.env` names; `LAB_ENV=lab.lxc.env` picks
another). Settings come, lowest first, from the script's defaults, `~/.config/vm-lab/machine.env` (the VM Lab
Standard v1.4 machine file), `machine.json` → `lab`, the environment, then `lab.env`. When both machine files
exist, `machine.json` wins.

- `LAB_BASE=<name>` in `lab.env` picks a base volume named in `machine.json` → `lab.bases`.
- `machine.json` → `lab.maxGuests` makes `up` refuse a guest beyond that many running IceSuite guests on the host.
  Only IceSuite's names count, on `qemu:///system` and `qemu:///session` together, and guests that run without libvirt
  too; `LAB_SUITE_GUESTS` adds patterns, `lab.maxGuestsIgnore` leaves some out. If system or session gives no answer,
  `up` refuses; one that isn't installed is no reason to.
  With `maxGuests` above 3, a guest beyond the third also needs 32 GB available (`LAB_EXTRA_GUEST_MB`, default
  32768; 0 turns it off), the rule icesuite-lab's `win11-dev.sh` has.
  The count covers `lab-*` guests on `LAB_URI` only. A suite guest elsewhere, such as one on `qemu:///session` or
  without the `lab-` prefix, isn't seen: count those by hand (`virsh -c qemu:///session list`) before `up`.
  This guest cap is a devkit feature, not part of the VM Lab Standard (the owner, 12 Dec): the stand-alone
  `scripts/lab.sh` has no cap.
- `up` asks a plug-in where to create a new guest when one offers placement (1.3.0; icesuite-lab's `place`, which
  reads `machine.json` → `lab.hosts`). The hook runs as `node <file> <words…> --project P --role R`, plus
  `--ram-mb` and `--disk-gb` when the project or machine sets them. Exit 0: its stdout line
  `LAB_URI=<uri> LAB_HOST=<name>` sets where the guest is created, and `up` prints `place: <name> (<uri>)`. Exit 3:
  no host fits; `up` stops with exit 3 after the hook's reasons on stderr. Exit 2: a usage error, `up` exits 2.
  A guest that already exists is started where it is, without asking. With no such plug-in, `up` is unchanged.
- `push` (and `run`) copy the working tree without `.git` and what `.gitignore` excludes. In a git repository they
  send exactly the files git lists, so a file kept by a `!` exception (a tracked `.npmrc` under `.*`) arrives too
  (1.3.1).
- `put` copies a host file or folder into the guest (from AudioCaps' copy).
- `hook` rewrites `/etc/profile.d/zz-lab-console.sh` in a running guest. The hook starts the live feed only in
  interactive text logins (VM Lab Standard v1.6); guests made before that keep a hook that also caught a display
  manager's login shell on tty1 and hung the desktop.
- `run` warns, and `doctor` reports, when one of this project's running guests has less than `LAB_GUEST_FREE_GB`
  (in `lab.env`; default 5 GB, 0 turns it off) free inside, on the filesystem that holds `LAB_DEST`. It never stops
  a command: a full guest disk otherwise shows up only as a terse apt, dpkg or cargo error deep in a build.
- `up` keeps the pool's drive above a free-space floor (`LAB_FREE_FLOOR_GB`, default 40 GB, counting the new disk's
  `LAB_DISK_GB`) and says why when it refuses. `doctor` shows the drive's free space. New guests' disks use
  `discard=unmap`, so `fstrim` inside a guest returns space to the pool.
- `trim` gives the blocks a guest no longer uses back to the pool's drive, without copying the disk. It sets
  `discard=unmap` if the guest was made before that, starts the guest, runs `fstrim -av` in it, shuts it down and
  prints the size of the disk file and the drive's free space, before and after. Snapshots stay, and blocks that
  were in use when one was taken come free only when it is deleted. It refuses unless the guest is shut off, and
  other `icesuite lab` commands refuse the guest until it is done. `qemu-img check` runs before and after if you
  can read the disk file; otherwise `trim` says that it didn't.
- `doctor` warns about this project's guests whose disk lacks `discard=unmap` (`LAB_CHECK_DISCARD=0` turns it off).
  Going back to an older snapshot can bring such a definition back.

The script is `tools/lab.sh`, the VM Lab Standard's §10 text with the changes listed in `tools/ORIGINS.md`.

## progress

```bash
icesuite progress [path/to/progress.config.json]
```

Writes the progress page (and, with `"badge"` in the config, a README badge SVG) from the plan's checkboxes.
Without an argument it uses `.icesuite.json` → `progress.config`, else `progress.config.json` in the current
folder. IceFin Player's generator: each phase fills its own section of the bar, the current phase pulses,
and a phase with work done shows *In progress*.

## alert

```bash
icesuite alert check | install | install-user | test | session-start | notify
```

The Phone Alerts Standard's tool. The backup channel comes from `.claude/phone-alerts.local.json`, else
`.claude/phone-alerts.json`, else `machine.json` → `alerts.backup`. Hooks installed by `install` call
`scripts/phone-alerts.mjs`, which the shim forwards here.

## pii

```bash
icesuite pii init | scan [paths…] | scan --staged | fix [paths…] [--apply] | history [--write-rewrite-files] | install-hooks
```

The PII Redaction Standard v1.3 scanner (§10), verbatim. The identity file stays in
`~/.config/pii-redaction/identity.json`, never in a repository. Run `scan` (and `history` for a new
public repository) before every push, tag and release.

- `scan <paths…>` and `fix <paths…>` read each path where it is, inside the repository or not, so
  `icesuite pii scan /tmp/release-pkg` checks a release package; a folder is scanned whole. A path that does
  not exist, or names nothing that can be scanned, exits 2 with a message on stderr, never CLEAN (1.3.2).
- `scan` lists each compiled or binary file it doesn't read as a warning, which fails nothing, and reads a text
  file over 5 MB in parts. `/root/` followed by a name fails like any home directory; for a harmless one, put the
  value (`/root/` and that name) in the `allow` list, or `pii-scan: allow` on the line.

### pii archive

```bash
icesuite pii archive <release file…> [--unread-ok 'GLOB']… [--all]
```

The check for the file you publish. `pii scan` is for source trees: it only lists the compiled files it
doesn't read. `pii archive` reads them.

- **What it opens:** tar, zip, gzip, zstd, xz, bzip2, `.deb` and other ar archives, and Flatpak bundles, at any depth,
  plus a zip attached to a program. Inside files it reads PDB symbols, compressed ELF sections, PNG text and PDF streams.
- **What it reads:** the whole of a text file; ASCII and UTF-16 text in a compiled one; the names, link targets,
  comments and owners the archive itself carries.
- **What fails (exit 1):** anything the standard's scanner fails on; any home directory (`/home/…`, `/Users/…`,
  `/root/…`, `C:\Users\…`), a build machine's too; and **anything it can't read** (7-Zip, RAR, encrypted or damaged
  archives, WOFF2 fonts …). `--unread-ok 'demo.zip!*.woff2'` turns a named one into a warning.
- **Rules:** the project's `.pii-redaction.json` `allow` list applies; its `skip` list doesn't. With a private
  identity file on the machine its values are checked too; the last line says which. In CI only the rules apply.
- It never prints a value it found, only a masked form. `--all` lists every finding.
- xz, bzip2 and Flatpak need the `xz`, `bzip2` and `flatpak` programs. Without one, that file fails as unreadable.
  Nothing in the release is installed or run.
- **E-mail addresses in a compiled file** must look real: 3 characters or more before the @, a domain part of 2 or more
  and a known ending. Machine code is full of very short look-alikes. Text files keep the scanner's own rule, and an
  address in the private identity file counts whatever it looks like.
- **Third-party files:** in a Flatpak, licences and libraries bring their own authors' addresses and build paths, and
  they count too. Allow each one the project has looked at in `.pii-redaction.json`.
- **Time:** a second for a small release; about 13 minutes for a 200 MB Flatpak with 65,000 files.
- **What it can't see:** accented names in compiled files, and data a program compresses or encrypts in its own way.

## locks

```bash
icesuite locks [--base <repo or Cargo.lock>] <repo or Cargo.lock>…
```

Compares the `Cargo.lock` files of repositories whose crates end up in one program. A bundle links the versions its own
lock file names, so the libraries in it should be tested with those.

- `--base icecaps audiocaps displaycaps inputcaps` lists each shared crate of which a library locks a version the
  bundle doesn't (marked `*`). The bundle may hold more versions, for crates of its own.
- Without `--base` it lists every crate that two or more of the files lock differently.
- Exit 0: nothing differs. 1: something does. 2: usage, or a file that can't be read or holds no crates.

## repo-check

```bash
icesuite repo-check check [--all] | scaffold | progress | log <kind> "<text>" [--why "<reason>"] [--by user|claude]
```

The Repo Structure Standard's checker, unchanged. `progress` refreshes the README progress block and
`docs/progress/progress.svg`; `log` appends to `docs/DECISIONS.md`.

## postmortem

```bash
icesuite postmortem mine [--transcripts DIR]… [--since YYYY-MM-DD] [--no-transcripts]
icesuite postmortem check [docs/postmortem/findings.json]
icesuite postmortem report [docs/postmortem/findings.json] [--html-only]
```

The Post-Mortem Standard's tool, generalized from IceBreaker's copy: the plan is the one
`progress.config.json` names, transcripts from every git worktree of the repository are mined, and
Playwright is found next to devkit when the project has none (any Chromium-family browser also works;
`PM_BROWSER` picks one).

## audit

```bash
icesuite audit [--workspace DIR]… [--ai-assets DIR] [--out DIR] [--only a,b] [--expect a,b] [--latest X.Y.Z] [--no-checks] [--no-plugin-checks]
```

Reads every repository under the workspaces (`machine.json` → `workspaces`) and writes
`audit-<date>.md` and `audit-<date>.json` to `--out` (default `~/.local/state/icesuite/audit/`). It never
writes inside a repository or ai-assets. Exit 1 when anything fails.

| Check | Fails | Warns | Note |
| --- | --- | --- | --- |
| `pin` | `.icesuite.json` invalid | pin behind the latest devkit | no `.icesuite.json` yet |
| `standard-copy` | copy differs from the master at the same version, or claims a newer one | copy is an older version; standard left at the root | — |
| `script-copy` | copy matches no known version (local edits) | devkit's own copy or a known retired copy: move to a shim | — |
| `lab-pool` | `LAB_POOL=default` | — | — |
| `repo-check`, `pii` | the standard's own check fails | — | — |
| `drift` | one tool's copies differ across repositories while claiming the same version | — | — |
| `devkit-tool` | a master's script changed with no version bump, or the master is older than the version devkit follows | a newer master version changed the script: update devkit's tool | no such master in ai-assets |
| `plugin:<name>` | the plug-in's check reports a failure | its warnings, or output it can't read | its notes |
| `ai-assets` | the ai-assets folder audit finds errors | its warnings | — |

A repository's `.icesuite.json` → `audit.intended` turns a listed difference into a note (with its reason),
and `audit.skip` drops a check; record either in the decision log. `devkit-tool` isn't about a repository: it compares
the running devkit's own `tools/` with the masters, using the versions recorded in `lib/tool-masters.json`. `--expect` lists repositories that must
be found.

## init

```bash
icesuite init [--name N] [--title T] [--kind app|library|tool|service|site|docs] [--shims] [--force] [--dry-run]
```

Writes `.icesuite.json` from what the repository already has: its name, GitHub remote, the standards under
`docs/standards/` with their versions, `lab.env` (and `lab.*.env`), `progress.config.json`,
`.pii-redaction.json`. An existing file is kept unless `--force`.

`--shims` replaces `scripts/lab.sh`, `progress.mjs`, `phone-alerts.mjs`, `pii-scan.mjs`, `repo-check.mjs`
and `postmortem.mjs` with shims, but only a copy devkit recognizes (its own, or any version found in the
suite's histories, `lib/known-copies.json`). A copy with local edits is kept and `init` exits 1: fold the
edit into devkit first, or pass `--force`. Shims call `icesuite`, or, when it isn't installed, the pinned
release through `npx`. A shim from an older devkit is replaced with the current one, so run
`init --shims` again after `update`.

## update

```bash
icesuite update [--to X.Y.Z] [--yes] [--allow-downgrade] [--standards [NAME,…]]
```

Shows the changelog between the pin and this devkit's version, then moves the pin (asks, or `--yes`).
To move to a newer devkit, run that version's `update`:
`npx -y --package=https://github.com/Stealthx3/icesuite-devkit/releases/download/vX.Y.Z/icesuite-devkit-X.Y.Z.tgz icesuite update`.

`--standards` also brings the repository's copies of the standards to the versions this devkit carries: those in
`docs/standards/` (or the root), a script copied from one into `scripts/`, and their versions in `.icesuite.json`.
`--standards pii-redaction` updates only that one. The pin moves with it, because a shim runs the pinned devkit; a
repository without `.icesuite.json` has no pin, and only its copies change.

- It replaces an older version of a standard, and a script that is a known copy. **KEPT** marks what it leaves alone:
  a newer version, a file edited here, or a difference listed in `audit.intended`. It adds no standard the repository
  doesn't have.
- It never edits `CLAUDE.md`; it prints the lines there that still name the old version.
- After a new PII Redaction Standard it runs the new scanner and shows what it finds.

## doctor

```bash
icesuite doctor
```

Checks Node, `.icesuite.json` (and each plug-in's own section), the files it names, the pin, installed
plug-ins and `machine.json`. Exit 1 on a problem; CI runs it first.

## Plug-ins

A plug-in is an npm package listed in `.icesuite.json` → `plugins` (name → exact version) whose
`package.json` declares:

```json
"icesuite": {
  "commands": { "fork": "bin/fork.mjs" },
  "sections": { "fork": "schemas/fork.schema.json" }
}
```

`icesuite fork …` then runs `node <package>/bin/fork.mjs …` with `ICESUITE_ROOT`, `ICESUITE_DEVKIT` and
`ICESUITE_DEVKIT_VERSION` set, and `doctor` validates the `fork` section with the plug-in's schema. A plug-in
reads its section with `import { loadManifest, section } from 'icesuite-devkit/manifest'`. Plug-ins are found
in `$ICESUITE_PLUGIN_PATH`, the repository's `node_modules`, next to devkit's install, and npm's global folder.

A plug-in's own repository isn't one of those places. Run its commands there with
`ICESUITE_PLUGIN_PATH="$PWD" icesuite …`, and list the plug-in under `plugins` in its `.icesuite.json`. When the
repository is a plug-in devkit can't see, a command or `lab` subcommand it declares prints that hint instead of
help, and `doctor` warns about it.

Since 1.2.0 a plug-in can also extend `lab` and `audit`:

```json
"icesuite": {
  "commands": { "labkit": "bin/labkit.mjs" },
  "lab": { "run": "bin/labkit.mjs", "subcommands": ["server", "image", "win", "guests"] },
  "audit": "bin/labkit.mjs guests --json"
}
```

- **`lab`:** `icesuite lab server up …` runs `node <package>/bin/labkit.mjs server up …` with the lab environment
  (machine settings, `LAB_ROOT`) and the `ICESUITE_*` variables. `lab.sh`'s own subcommands (`doctor`, `up`,
  `run` …) always stay devkit's, so a plug-in can't take them over.
- **Placement (1.3.0):** `"lab": { …, "place": "bin/labkit.mjs labkit place" }` names the hook as a file and fixed
  words; a plug-in that lists `place` in `lab.subcommands` and has no `lab.place` gets `<lab.run> place`. `lab up`
  calls the first listed plug-in's hook before creating a guest (see `lab` above) with the `ICESUITE_*` variables.
- **`audit`:** `icesuite audit` runs the command once for the machine, for every installed plug-in that an audited
  repository lists. The command prints `{"findings": [{"level": "fail|warn|note|ok", "id", "where", "text"}]}` on
  stdout. Its findings join the report under the check `plugin:<name>`, and a `fail` fails the audit. Output it
  can't read becomes one warning. `--no-plugin-checks` skips plug-in checks.

## In CI

```yaml
- uses: actions/setup-node@v4
  with: { node-version: 24 }
- uses: Stealthx3/icesuite-devkit@v1.3.2   # installs the version .icesuite.json pins, runs icesuite doctor
- run: icesuite pii scan
```
