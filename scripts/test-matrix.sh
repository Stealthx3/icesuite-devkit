#!/usr/bin/env bash
# Run the test suite on every provisioned Node major (inside the lab guest), then shellcheck.
set -uo pipefail
status=0
for n in /opt/node/*/bin/node; do
  v=$("$n" --version)
  if PATH="$(dirname "$n"):$PATH" npm test >"/tmp/test-$v.log" 2>&1; then echo "node $v: pass ($(grep -E "^(# |ℹ )pass" "/tmp/test-$v.log"))"
  else echo "node $v: FAIL"; tail -n 40 "/tmp/test-$v.log"; status=1; fi
done
mapfile -t files < <(git ls-files '*.sh' test/golden/stubs/stub 2>/dev/null | grep -v '^test/golden/old/')
# the lab guest gets the tree without .git
[ "${#files[@]}" -gt 0 ] || mapfile -t files < <(find tools scripts -name '*.sh'; echo test/golden/stubs/stub)
if shellcheck --severity=warning "${files[@]}"; then echo "shellcheck: clean"; else status=1; fi
exit $status
