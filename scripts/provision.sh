#!/usr/bin/env bash
# Provision the devkit lab guest (idempotent): Node 22 and 24 from nodejs.org with checksums verified,
# plus ShellCheck and rsync from Debian. Run inside the guest: tools/lab.sh run 'bash scripts/provision.sh'
set -euo pipefail
NODE_MAJORS="${NODE_MAJORS:-22 24}"
PREFIX=/opt/node
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq shellcheck rsync git curl xz-utils ca-certificates >/dev/null
arch=$(dpkg --print-architecture); case "$arch" in amd64) arch=x64 ;; arm64) arch=arm64 ;; esac
for major in $NODE_MAJORS; do
  if [ -x "$PREFIX/$major/bin/node" ]; then echo "node $major: $("$PREFIX/$major/bin/node" --version) (present)"; continue; fi
  base="https://nodejs.org/dist/latest-v${major}.x"
  sums=$(curl -fsSL "$base/SHASUMS256.txt")
  file=$(printf '%s\n' "$sums" | awk -v a="linux-$arch.tar.xz" '$2 ~ a"$" {print $2; exit}')
  [ -n "$file" ] || { echo "no linux-$arch tarball for node $major" >&2; exit 1; }
  tmp=$(mktemp -d); curl -fsSL -o "$tmp/$file" "$base/$file"
  (cd "$tmp" && printf '%s\n' "$sums" | grep " $file\$" | sha256sum -c --quiet -)
  sudo mkdir -p "$PREFIX/$major"; sudo tar -xJf "$tmp/$file" -C "$PREFIX/$major" --strip-components=1; rm -rf "$tmp"
  echo "node $major: $("$PREFIX/$major/bin/node" --version) (installed)"
done
default=$(echo "$NODE_MAJORS" | awk '{print $1}')
sudo ln -sf "$PREFIX/$default/bin/node" /usr/local/bin/node
sudo ln -sf "$PREFIX/$default/bin/npm" /usr/local/bin/npm
sudo ln -sf "$PREFIX/$default/bin/npx" /usr/local/bin/npx
