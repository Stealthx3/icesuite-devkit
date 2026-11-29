# Decision & action log

User decisions and actions on this project, oldest first. Maintained by Claude per REPO-STRUCTURE-STANDARD;
add entries with `icesuite repo-check log <kind> "<text>" --why "<reason>"` (or `node tools/repo-check.mjs log …`).

- **2026-11-28** · approval · Approved the eight foundational projects, one repository each, icesuite-devkit among them
- **2026-11-28** · decision · Visibility and license: public, MIT
- **2026-11-28** · decision · Repositories get devkit as an npm package installed from a tagged GitHub release, pinned in `.icesuite.json`
- **2026-11-28** · decision · `asset-audit` folds into `icesuite audit`; its removal from ai-assets goes to the owner as a draft first
- **2026-11-28** · decision · The Steam shortcut helper goes to icesuite-desktop, not devkit — _why:_ it is app runtime code
- **2026-11-28** · decision · Machine-specific lab settings (storage pool, base images) move to a per-machine file, `~/.config/icesuite/machine.json`; the VM Lab Standard change goes as a draft
- **2026-11-29** · note · Budgets suspended until the 9 December reset: work at full pace
- **2026-11-29** · action · Repository created as `Stealthx3/icesuite-devkit` at Phase 0, per the session brief (veto open until sitting 1)
