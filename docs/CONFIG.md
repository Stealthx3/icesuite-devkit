# Configuration files

devkit reads three layers of settings, so nothing personal or machine-specific lands in a repository:

| Layer | File | Committed | Holds |
| --- | --- | --- | --- |
| Repository | `.icesuite.json` at the root | yes | the devkit pin, project settings, adopted standards, plug-in sections |
| Tool config | `lab.env`, `progress.config.json`, `.pii-redaction.json`, `.claude/phone-alerts.json` | yes | each standard's own config, unchanged |
| Machine | `~/.config/icesuite/machine.json` | never | lab pool and base images, guest limit, workspaces, ai-assets path, alert channel |

Schemas: [`schemas/icesuite.schema.json`](../schemas/icesuite.schema.json) and
[`schemas/machine.schema.json`](../schemas/machine.schema.json). Examples: [`examples/`](../examples/).
`icesuite doctor` validates both files.

## `.icesuite.json`

```json
{
  "$schema": "https://raw.githubusercontent.com/Stealthx3/icesuite-devkit/v1.3.2/schemas/icesuite.schema.json",
  "schemaVersion": 1,
  "devkit": "1.3.2",
  "project": { "name": "audiocaps", "title": "AudioCaps", "repo": "Stealthx3/audiocaps", "kind": "library" },
  "standards": { "VM-LAB-STANDARD": "v1.2", "PROGRESS-BAR-STANDARD": "v1" },
  "lab": { "env": "lab.env", "roles": ["main", "snap"] },
  "progress": { "config": "progress.config.json" }
}
```

| Key | Required | Meaning |
| --- | --- | --- |
| `schemaVersion` | yes | `1`. Changes only with a devkit major version. |
| `devkit` | yes | The exact version (no ranges). CI installs that tag; the CLI warns when its own version differs. `icesuite update` moves it. |
| `project.name` | yes | Kebab-case id, usually the repository name. Also `title`, `repo` (`owner/name`), `kind` (`app`, `library`, `tool`, `service`, `site`, `docs`), `visibility` (`private` = never pushed). |
| `standards` | no | Adopted ai-assets standards by file stem, with the version of the copy under `docs/standards/`. The audit compares copies with the masters. |
| `lab` | no | `env` (default `lab.env`), `roles` (first is the default), `extraEnvs` (e.g. `lab.lxc.env`). |
| `progress` | no | `config` (default `progress.config.json`). |
| `pii` | no | `config` (default `.pii-redaction.json`). |
| `plugins` | no | Plug-in package → exact version, e.g. `{ "icesuite-forkkit": "1.0.0" }`. |
| `audit` | no | `skip` (check ids not run here) and `intended` (`{ check, path, why }` differences reported as notes, not failures). |
| *plug-in sections* | no | A top-level section owned by a listed plug-in, e.g. `fork` for icesuite-forkkit. Validated by the plug-in. |
| `x-*` | no | Free-form, ignored. |

Any other top-level key is an error, so a typo can't silently do nothing.

**For plug-ins:** `import { loadManifest, section } from 'icesuite-devkit/manifest'`. `loadManifest(root)`
never throws; it returns `{ root, file, exists, data, errors, warnings }`. `section(m, 'fork')` returns the
plug-in's section for its own schema check.

## `machine.json`

Lives at `$ICESUITE_MACHINE`, else `$XDG_CONFIG_HOME/icesuite/machine.json`, else
`~/.config/icesuite/machine.json`. Every key is optional and a missing file is valid: CI has none.
One file serves every devkit version the repositories pin, so a key this devkit doesn't know (one a
newer devkit added) is a warning in `icesuite doctor`, not an error, and is ignored. Devkit 1.0.3 and
earlier still reject unknown keys: add a new key only once every pin is on a devkit that knows it.

```json
{
  "schemaVersion": 1,
  "workspaces": ["~/Projects/Git"],
  "aiAssets": "~/ai-assets",
  "lab": { "pool": "lab-pool", "baseVol": "lab-base-debian13.qcow2", "osVariant": "debian13", "maxGuests": 3,
           "bases": { "debian13": { "vol": "lab-base-debian13.qcow2", "osVariant": "debian13" } } },
  "alerts": { "backup": { "type": "ntfy", "url": "https://ntfy.example.org/your-topic" } }
}
```

| Key | Used by | Meaning |
| --- | --- | --- |
| `workspaces` | audit | Folders whose children with a `.git` are the repositories. `~` is expanded. |
| `aiAssets` | audit | Folder of the ai-assets standards masters. |
| `lab.uri`, `net`, `pool`, `baseVol`, `osVariant`, `sshKey`, `hostReserveMb` | lab | Defaults for `LAB_URI`, `LAB_NET`, `LAB_POOL`, `LAB_BASE_VOL`, `LAB_OS_VARIANT`, `LAB_SSH_KEY`, `LAB_HOST_RESERVE_MB`. |
| `lab.maxGuests` | lab | `LAB_MAX_GUESTS`: IceSuite guests allowed to run at once on this host, across its projects; `up` refuses beyond it. It counts the names icesuite-lab counts (`lab-ice*`, `lab-audiocaps-*`, …; `LAB_SUITE_GUESTS` adds patterns) on `qemu:///system` and `qemu:///session`, and refuses when one of them gives no answer. A devkit feature; the VM Lab Standard has no guest cap. |
| `lab.freeFloorGb` | lab | `LAB_FREE_FLOOR_GB`: GB the pool's drive keeps free. `up` refuses to create a guest (counting its `LAB_DISK_GB`) or start one that would leave less. Default 40; 0 turns it off. Also settable in `~/.config/vm-lab/machine.env`. |
| `lab.maxGuestsIgnore` | lab | `LAB_MAX_GUESTS_IGNORE`: guest-name patterns (shell globs) left out of that count, for other projects' guests on a shared host, e.g. `["lab-ti-*"]`. Added to those that never count (`lab-ti-*`, `lab-jobs-*`, …). |
| `lab.hosts` | lab plug-ins | The lab hosts by short name (`^[a-z0-9][a-z0-9-]*$`), each `{ "uri" (required), "pool", "memoryMb", "gpu", "qemuIcesuite", "maxGuests", "reserveMb", "ssh" }`, for icesuite-lab's `hosts` and `place` (schema copied from icesuite-lab `schemas/hosts.schema.json`). Devkit validates it and maps none of it into `LAB_*` variables: labkit reads the file itself. Since 1.3.0; older devkits warn that the key is unknown. |
| `lab.bases` | lab | Named base volumes, so a `lab.env` can say `LAB_BASE=debian13` instead of a file name. |
| `alerts.backup` | alert | The phone-alert backup channel when a project has none in `.claude/phone-alerts.local.json`. |

**Precedence for the lab** (lowest first): `lab.sh`'s built-in defaults, the VM Lab Standard v1.4 machine file
`~/.config/vm-lab/machine.env`, `machine.json`, the environment you run it in, then the project's `lab.env`. That is today's order with `machine.json` slotted under the
environment, so every existing `lab.env` behaves exactly as before; a `lab.env` that drops `LAB_POOL` and
`LAB_BASE_VOL` takes them from the machine.
