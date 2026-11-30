# Lab

icesuite-devkit builds and tests in libvirt lab guests (VM Lab Standard v1.2) through devkit's own `tools/lab.sh` (from Phase 1), watchable in Virtual Machine
Manager. CI runs the same tests on GitHub's runners.

## Host (from lab.sh doctor)

Recorded per machine in `~/.config/icesuite/machine.json`, never here.

## Guest decision (§2)

VM: plain userspace Node tests, but `icesuite lab` itself needs libvirt and a disposable guest to test
against, so the guest is a full VM on the Debian 13 base.

## Guests (watch in virt-manager → QEMU/KVM)

| Guest | Role | Use |
| --- | --- | --- |
| `lab-icesuite-devkit-main` | main | Node 22 and 24, `npm test`, `shellcheck`, golden tests |

At most 3 lab guests run at once on the host, across every project. Shut the guest down (`down`) at the
end of each work unit.

## Provisioning

- `scripts/provision.sh`: Node 22 and 24 from the official release tarballs (checksums verified), `shellcheck`, `rsync`.

## Commands

- Tests: `tools/lab.sh run 'npm test 2>&1 | tail -n 30'`
- Both Node versions: `tools/lab.sh run 'bash scripts/test-matrix.sh'`

## Host exceptions

None.

## Log

- 2026-11-29: lab set up (`lab.env`); the guest waits for a free slot (3 guests were already running).
