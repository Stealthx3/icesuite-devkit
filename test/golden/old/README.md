# Retired copies (golden-test references)

Byte-for-byte copies of the scripts devkit replaces, so the golden tests can run old and new side by side.
Never edited. Origins are in `tools/ORIGINS.md`.

| File | Copy of |
| --- | --- |
| `lab.master-v1.2.sh` | VM-LAB-STANDARD v1.2 §10 = IceFin Player `scripts/lab.sh` |
| `lab.master-v1.4.sh` | VM-LAB-STANDARD v1.4 §10 (with the 12 Dec safety-net edit) = DisplayCaps `scripts/lab.sh`; a known copy, not a golden baseline |
| `lab.audiocaps-origin.sh` | AudioCaps `scripts/lab.sh` on `origin/main` (`put`, pool default `default`) |
| `lab.audiocaps-local.sh` | AudioCaps `scripts/lab.sh` on local `main` (the 3 unpushed 21 Nov commits: VMDisks default and `doctor` check) |
| `progress.icefin.mjs` | IceFin Player `scripts/progress.mjs` (per-phase fills, current phase, badge) |
| `progress.audiocaps.mjs` | AudioCaps `scripts/progress.mjs` = PROGRESS-BAR-STANDARD v1 §8 |
