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
- **2026-12-12** · approval · Tag and release v1.0.1 (shims resolve paths with fileURLToPath; init refreshes old shims)
- **2026-12-12** · decision · ai-assets drafts: the VM Lab per-machine settings draft goes first, prepared as a note for the owner's yes before anything enters ai-assets — _why:_ owner's answer on 12 Dec to the sitting-queue question
- **2026-12-12** · decision · VM Lab v1.4 draft: the per-machine file is ~/.config/vm-lab/machine.env, in bash format — _why:_ owner's answer on 12 Dec; the stand-alone lab.sh can source it with no dependency
- **2026-12-12** · decision · LAB_MAX_GUESTS (machine.json → lab.maxGuests) stays a devkit-only feature, not part of the VM Lab Standard — _why:_ owner's answer on 12 Dec
- **2026-12-12** · approval · VM Lab Standard v1.4 added to ai-assets: the per-machine file ~/.config/vm-lab/machine.env (pool, bases, network), sourced by lab.sh below the environment; LAB_MAX_GUESTS stays devkit-only. Projects vendor v1.4 in their own sessions
- **2026-12-12** · decision · VM Lab v1.4: a lab.env may repeat the machine's pool (LAB_POOL=VMDisks) as a safety net; only a different pool needs a Host-exceptions entry. ai-assets v1.4 edited in place, no version bump — _why:_ owner's choice on 12 Dec ('Keep it in both'), reconciling the global rule that every lab.env sets LAB_POOL=VMDisks with v1.4 §4
- **2026-12-12** · decision · The GitHub profile display name on the root commit and account stays as it is; accepted as public, not flagged again — _why:_ owner's decision on 12 Dec
- **2026-12-15** · approval · Tag and release v1.0.3 (progress, repo-check and postmortem follow the v1.1 phase parser; new known copies)
- **2026-12-17** · decision · The 3-guest lab cap counts IceSuite guests only; other projects' guests on the host (Tick-Tock/TAPE, lab-ti-*) don't count. devkit gets machine.json lab.maxGuestsIgnore for it — _why:_ the owner's rule of 17 Dec ("IceSuite only"), relayed by the coordinating session
- **2026-12-17** · decision · machine.json: a key this devkit doesn't know is a warning, not an error, so a newer machine.json never breaks an older pinned devkit; until every pin knows a key, it stays out of machine.json (maxGuestsIgnore: export LAB_MAX_GUESTS_IGNORE meanwhile) — _why:_ rollout of devkit#22; devkit 1.0.3 and earlier reject unknown keys _(by claude)_
- **2026-12-17** · decision · The guest cap counts lab-* guests on LAB_URI only; suite guests on qemu:///session or without the lab- prefix (IceBreaker's argosy-lab-fedora-kde) are counted by hand, documented in COMMANDS — _why:_ counting other URIs and names would need per-machine lists of what is a suite guest; one hand check before up is simpler and the cap is advisory _(by claude)_
- **2026-12-17** · action · v1.1.0 tagged and released (the owner's "Proceed" of 17 Dec)
- **2026-12-17** · decision · The progress page is published by GitHub Pages (https://stealthx3.github.io/icesuite-devkit/), like AudioCaps', instead of the private Claude artifact; the artifact stays as a copy — _why:_ repo-check needs the page public by link; Pages updates on every merge, and enabling Pages is the owner's one setting _(by claude)_
- **2026-12-17** · decision · icesuite lab keeps the pool's drive above a free-space floor (LAB_FREE_FLOOR_GB, default 40 GB, as icesuite-lab's lib/space.sh) and gives new guests discard=unmap disks — _why:_ the VMDisks drive filled on 17 Dec and paused a guest mid-build; requested by icesuite-lab through the coordinating session _(by claude)_
- **2026-12-18** · action · v1.2.0 tagged at 06b8751 and released (the owner's approval, relayed 18 Dec); install links and action refs moved to v1.2.0
- **2026-12-25** · decision · machine.json gains lab.hosts (schema copied from icesuite-lab's hosts.schema.json, validated, not mapped into LAB_*), and lab up gets a generic placement hook: a listed plug-in's declared `place` runs before a new guest is created; exit 0 gives LAB_URI and LAB_HOST, 3 stops, 2 is a usage error; an existing guest starts where it is; no declaration means no change. The hook is found through the plug-in's declaration (lab.place, or place in lab.subcommands), not a fixed command name — _why:_ icesuite-lab Phase 4 (PLAN 4.1) and the coordinating session's decision of 24 Dec recorded in icesuite-lab DECISIONS; reversible _(by claude)_
