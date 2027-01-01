# Retired copies (golden-test references)

Byte-for-byte copies of the scripts devkit replaces, so the golden tests can run old and new side by side.
Never edited. Origins are in `tools/ORIGINS.md`.

| File | Copy of |
| --- | --- |
| `lab.master-v1.2.sh` | VM-LAB-STANDARD v1.2 §10 = IceFin Player `scripts/lab.sh` |
| `lab.master-v1.4.sh` | VM-LAB-STANDARD v1.4 §10 (with the 12 Dec safety-net edit) = DisplayCaps `scripts/lab.sh`; a known copy, not a golden baseline |
| `lab.master-v1.6.sh` | VM-LAB-STANDARD v1.6 §10 (the console-hook fix and `hook`); a known copy, not a golden baseline |
| `progress.master-v1.1.mjs` | PROGRESS-BAR-STANDARD v1.1 reference script; a known copy, and the reference for the v1.1 phase parser |
| `postmortem.master-v1.1.mjs` | POST-MORTEM-STANDARD v1.1 reference script = DisplayCaps `scripts/postmortem.mjs`; a known copy, and the reference for its phase parser |
| `lab.audiocaps-origin.sh` | AudioCaps `scripts/lab.sh` on `origin/main` (`put`, pool default `default`) |
| `lab.audiocaps-local.sh` | AudioCaps `scripts/lab.sh` on local `main` (the 3 unpushed 21 Nov commits: VMDisks default and `doctor` check) |
| `progress.icefin.mjs` | IceFin Player `scripts/progress.mjs` (per-phase fills, current phase, badge) |
| `progress.audiocaps.mjs` | AudioCaps `scripts/progress.mjs` = PROGRESS-BAR-STANDARD v1 §8 |
| `pii-redaction-standard.v1.md` | PII-REDACTION-STANDARD v1, the published text, which `icesuite update --standards` must recognize |
