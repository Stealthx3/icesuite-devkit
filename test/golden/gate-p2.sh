#!/usr/bin/env bash
# P2 gate: run every tool in a real repository twice, once with its own script copies and once through
# devkit's shims (icesuite init --shims), and compare stdout, stderr and exit codes.
#   test/golden/gate-p2.sh <repo-tree> [label]     (run inside a lab guest; needs node 22+ on PATH)
set -uo pipefail
src="$(cd "${1:?repo tree}" && pwd)"; label="${2:-$(basename "$src")}"
devkit="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"; bin="$work/bin"; mkdir -p "$bin"; ln -s "$devkit/bin/icesuite.mjs" "$bin/icesuite"
name="$(basename "$src")"; mkdir -p "$work/old" "$work/new"
cp -a "$src" "$work/old/$name"; cp -a "$src" "$work/new/$name"
(cd "$work/new/$name" && PATH="$bin:$PATH" icesuite init --shims >"$work/init.log" 2>&1
 git add -A >/dev/null 2>&1 && git -c user.name=gate -c user.email=gate@example.invalid commit -qm "gate: shims" >/dev/null 2>&1)
sed 's/^/  /' "$work/init.log"
export NODE_OPTIONS="--import $devkit/test/golden/freeze-date.mjs"
export ICESUITE_NO_PIN_WARNING=1 ICESUITE_MACHINE="$work/none.json"
cmds=(
  "node scripts/progress.mjs"
  "node scripts/pii-scan.mjs scan"
  "node scripts/repo-check.mjs check"
  "node scripts/repo-check.mjs nope"
  "node scripts/phone-alerts.mjs check"
  "node scripts/postmortem.mjs check"
  "bash scripts/lab.sh doctor"
  "bash scripts/lab.sh nope"
)
same=0; diff=0; skipped=0
for c in "${cmds[@]}"; do
  f="${c#* }"; f="${f%% *}"
  if [ ! -e "$work/old/$name/$f" ]; then skipped=$((skipped+1)); echo "  skip  $c (no $f)"; continue; fi
  for side in old new; do
    (cd "$work/$side/$name" && PATH="$bin:$PATH" bash -c "$c" >"$work/$side.out" 2>"$work/$side.err"; echo $? >"$work/$side.rc")
    sed -i -e "s#$work/$side#<repo>#g" -e 's/[0-9]\{1,2\}:[0-9]\{2\} [AP]M/<time>/g' -e 's/RAM, [0-9]* MB free/RAM, <n> MB free/' "$work/$side.out" "$work/$side.err"
  done
  # generated files must match too
  extra=""
  if [[ "$c" == *progress.mjs* ]]; then cmp -s "$work/old/$name/docs/progress/index.html" "$work/new/$name/docs/progress/index.html" || extra=" (page differs)"; fi
  if cmp -s "$work/old.out" "$work/new.out" && cmp -s "$work/old.err" "$work/new.err" && cmp -s "$work/old.rc" "$work/new.rc" && [ -z "$extra" ]; then
    same=$((same+1)); echo "  same  $c (exit $(cat "$work/new.rc"))"
  elif [[ "$c" == "bash scripts/lab.sh nope" ]] && cmp -s <(tail -n +3 "$work/old.out" | sed 's% / put HOST_PATH GUEST_DIR \[role\]%%') <(tail -n +3 "$work/new.out" | sed 's% / put HOST_PATH GUEST_DIR \[role\]%%'); then
    same=$((same+1)); echo "  same  $c (usage text names icesuite lab and lists put: intended)"
  elif [[ "$c" == *progress.mjs* ]] && cmp -s "$work/old.out" "$work/new.out" && [ "${INTENDED_PAGE_STYLE:-}" = 1 ]; then
    same=$((same+1)); echo "  same  $c (numbers identical; page drawn in IceFin's style: approved at the P1 gate)"
  else
    diff=$((diff+1)); echo "  DIFF  $c$extra (exit $(cat "$work/old.rc") → $(cat "$work/new.rc"))"; diff -u "$work/old.out" "$work/new.out" | head -n 12 | sed 's/^/        /'
  fi
done
echo "$label: $same same · $diff different · $skipped skipped"
[ "$diff" -eq 0 ]
