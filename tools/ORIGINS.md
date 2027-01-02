# Where each tool came from

devkit's tools started as the newest copy of each script in the IceSuite repositories, read on
29 November 2026. Each row records the source and what changed. "Verbatim" means byte-identical to the source.
Hashes are the first 12 hex digits of SHA-256.

| Tool | Command | Source | Source SHA-256 | Same as | Changes in devkit |
| --- | --- | --- | --- | --- | --- |
| `tools/lab.sh` | `icesuite lab` | AudioCaps `scripts/lab.sh`, local `main` at `b5f1d56` (3 unpushed commits on `origin/main` `da20513`) | `1f52e43ba1ce` | VM-LAB-STANDARD v1.2 §10 (`07e23713df48`) plus `put` | See *lab.sh* below |
| `tools/progress.mjs` | `icesuite progress` | IceFin Player `scripts/progress.mjs` at `426dd69` (last change `ce5e50d`, 9 Nov) | `e2d1f3791b58` | — | The v1.1 phase parser (1.0.3), see *progress.mjs* below |
| `tools/phone-alerts.mjs` | `icesuite alert` | PHONE-ALERTS-STANDARD v1 §8 | `23ba53875efc` | IceFin Player and AudioCaps copies | Default backup channel from `machine.json` (Phase 2) |
| `tools/pii-scan.mjs` | `icesuite pii` | PII-REDACTION-STANDARD v1.3 §10 (1.4.0; v1.2 `b042e3b6ef0c` from 1.3.2, v1.1 `1fbb2f7fe353` from 1.2.1, v1 `4c798cb4ebd3` before) | `3466abfb3712` | IceFin Player, AudioCaps and IceBreaker copies (v1) | Verbatim |
| `tools/repo-check.mjs` | `icesuite repo-check` | REPO-STRUCTURE-STANDARD v1.1 §10 (1.0.3; v1 `b7831aec75ea` before) | `0e02f435060b` | — | Verbatim |
| `tools/asset-audit.mjs` | part of `icesuite audit` | ai-assets `tools/asset-audit/audit.mjs` v1.1 | `6cec04ac78a6` | — | Verbatim; run read-only (`--json`, never `--accept`) on the ai-assets folder |
| `tools/postmortem.mjs` | `icesuite postmortem` | POST-MORTEM-STANDARD v1.1 §11 (1.0.3; v1 `b7eaf7ff1620` before) | `1c7190ba945a` | DisplayCaps copy at `07b1c2b` | Generalized in Phase 2 (below); those three changes are carried over onto v1.1 |

`lib/tool-masters.json` records the version and hash of the master script each tool was last brought in line with, and
`icesuite audit` compares them with ai-assets. After updating a tool to a new master, update its entry there and here.

## The two drifted copies

### lab.sh

Three copies existed, all labelled v1.2:

| Copy | Pool default | `doctor` fails on `LAB_POOL=default` | `put` |
| --- | --- | --- | --- |
| Master (§10) = IceFin Player | `VMDisks` | yes | no |
| AudioCaps `origin/main` | `default` | no | yes |
| AudioCaps local `main` (21 Nov, unpushed) | `VMDisks` | yes | yes |

devkit takes AudioCaps' local copy (master + `put`) and changes only:

1. The header names `icesuite lab` and lists `put`, so the usage text (printed for an unknown command) differs
   in its first two lines.
2. `ROOT` honours `LAB_ROOT`, which `icesuite` sets to the project root; without it, the script's parent folder
   is used as before.

The golden tests (`test/golden/lab.test.mjs`) run every command of every copy against stubbed libvirt tools
and compare output, exit codes and the exact commands issued: devkit equals the master and AudioCaps' local
copy everywhere except `put` (absent from the master) and the usage header; it equals AudioCaps' pushed copy
except where `LAB_POOL` is unset or `default` (the VMDisks fix).

### progress.mjs

IceFin Player's copy is the v1 master plus per-phase fills, a "current phase" marker (a phase with work done
but not current shows *In progress*, not *Not started*) and an optional README badge (`"badge"` in the config).
devkit took it verbatim for 1.0.0; 1.0.3 adds the v1.1 phase parser (a phase ends at the next heading of the same or
a higher level) and the v1.1 label, and keeps IceFin Player's drawing. On AudioCaps' config the numbers are unchanged; the bar is drawn the IceFin way.
`test/golden/progress.test.mjs` checks both; `test/golden/real-configs.mjs` runs it on the real configs.

## Phase 2 changes (machine settings and generalization)

Every change is inert unless its new setting is present, so the golden tests above still hold unchanged.

| Tool | Change | Trigger |
| --- | --- | --- |
| `lab.sh` | `LAB_BASE=<name>` picks a named base volume (and its OS variant) from `machine.json` `lab.bases`; an unknown name stops with exit 2 | `LAB_BASE` set |
| `lab.sh` | Sources `~/.config/vm-lab/machine.env` (or `$LAB_MACHINE_ENV`) before `lab.env`, keeping any `LAB_*` already set, so `machine.json` (passed in the environment by `icesuite lab`) wins over it; the same text as VM-LAB-STANDARD v1.4 §10 (1.0.2) | the file exists |
| `lab.sh` | `up` refuses to start a guest when `LAB_MAX_GUESTS` `lab-*` guests already run on the host, not counting names that match `LAB_MAX_GUESTS_IGNORE`; `doctor` prints the count | `LAB_MAX_GUESTS` set (`machine.json` `lab.maxGuests`) |
| `lab.sh` | `up` refuses to create or start a guest when the pool's drive would be left under `LAB_FREE_FLOOR_GB` (default 40), counting `LAB_DISK_GB` for a new guest; `doctor` reports the drive's free space (1.2.0) | on by default; `LAB_FREE_FLOOR_GB=0` turns it off (the golden tests do) |
| `lab.sh` | New guests' disks get `discard=unmap`, so `fstrim` in a guest gives space back to the pool (1.2.0) | every new guest |
| `lab.sh` | `run` warns, and `doctor` reports, when this project's running guest has under `LAB_GUEST_FREE_GB` (default 5) free inside, on `LAB_DEST`'s filesystem; it never stops a command | on by default; `LAB_GUEST_FREE_GB=0` turns it off (the golden tests do) |
| `lab.sh` | The guest's console hook starts the live feed only in interactive text logins (`XDG_SESSION_TYPE` unset or `tty`), and `hook [role]` rewrites it in a running guest; the usage text gains a `hook` line and no longer prints `set -euo pipefail`. Taken from VM-LAB-STANDARD v1.6 §10 | every guest; `hook` when run |
| `lab.sh` | `up` calls a plug-in's placement hook (`LAB_PLACE_SCRIPT`, set by `icesuite lab` from the plug-in's declaration) before creating a guest: exit 0's `LAB_URI=… LAB_HOST=…` sets where it is created, exit 3 stops with 3, exit 2 with 2; an existing guest is started without it (1.3.0) | a listed plug-in declares `place` |
| `lab.sh` | `push` in a git work tree also sends every file git lists (tracked, or untracked and not ignored) that the `:- .gitignore` filter would skip, through include rules ahead of it, so git's `!` exceptions reach the guest; deletion of stale files and protection of the guest's ignored files stay as before (1.3.1) | the project is a git work tree |
| `lab.sh` | `trim [role]` sets `discard=unmap` on a shut-off guest's disk, starts it, runs `fstrim -av`, shuts it down and prints the sizes; while it runs, the other commands refuse that guest. The usage text gains a `trim` line (1.5.0) | `trim` when run |
| `lab.sh` | `doctor` warns about this project's guests whose disk has no `discard=unmap` (1.5.0) | on by default; `LAB_CHECK_DISCARD=0` turns it off (the golden tests do) |
| `lab.sh` | `up` refuses a guest beyond the third unless `LAB_EXTRA_GUEST_MB` (default 32768) MB are available on the host, as icesuite-lab's `win11-dev.sh` does (1.3.3) | `LAB_MAX_GUESTS` above 3, and three counted guests running; `LAB_EXTRA_GUEST_MB=0` turns it off |
| `lab.sh` | The count behind `LAB_MAX_GUESTS` is icesuite-lab's: the block between `guest count` and `end of guest count` is the same text as in its `lib/cap.sh`, and a test compares the two. IceSuite's names only, on system and session and by QEMU process; a URI that gives no answer makes `up` refuse, and `doctor` warns. The project's own guests count whatever its name, and `doctor` says when the shared list lacks it (1.5.0) | `LAB_MAX_GUESTS` set |
| `pii-scan.mjs` | Identity entries that are common words (`and`, `the`, …) or under 3 characters are left out of discovery and ignored by the scan; `scan` and `history` warn about each one in the identity file and say how to remove it (1.2.0). Taken into the master as PII-REDACTION-STANDARD v1.1, so verbatim again since 1.2.1 | such an entry exists |
| `pii-scan.mjs` | `scan [paths…]` and `fix [paths…]` read each named path where it is, inside the repository or not (an outside file is shown by its full path, home as `~`); a named folder is scanned whole (git's list for one inside the repository). A path that does not exist, or names no file that can be scanned, stops with exit 2 and a message on stderr. Before, named paths were joined onto the repository root and anything that was not a file there was dropped, so `scan /tmp/pkg` or `scan docs` read nothing and reported CLEAN (1.3.2). Taken into the master as PII-REDACTION-STANDARD v1.2, so verbatim again in the same release | `scan` or `fix` given paths |
| `pii-scan.mjs` | `scan` lists every compiled or binary file it doesn't read as a warning (before: only documents and archives, by their ending), reads a text file over 5 MB in parts (before: a warning, not read), and fails on `/root/` followed by a name. The change was made in the master, PII-REDACTION-STANDARD v1.3, and is verbatim here (1.4.0) | such a file or path exists |
| `phone-alerts.mjs` | The backup channel defaults to `machine.json` `alerts.backup`; a project's own config still wins | `ICESUITE_ALERT_BACKUP` set by `icesuite alert` |
| `postmortem.mjs` | The plan is the one `progress.config.json` names (else `docs/PLAN.md`) | a `plan` key |
| `postmortem.mjs` | Transcripts from every git worktree of the repository are mined, not just the main folder's | other worktrees with transcripts |
| `postmortem.mjs` | Playwright is also found next to devkit's own install, so non-Node projects can render the PDF | no project-local Playwright |
