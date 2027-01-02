#!/usr/bin/env bash
# lab.sh — VM Lab Standard v1.6 (icesuite-devkit: `icesuite lab`). Manage libvirt lab guests for this project.
# Usage: icesuite lab (or scripts/lab.sh) <doctor|up|view|ip|ssh|exec|push|run|pull|put|snap|revert|snaps|down|destroy|list|hook|trim> [args]
#   up [role]            create/start lab-<project>-<role> (default role: main)
#   view [role]          open the guest's console in Virtual Machine Manager
#   exec [-r role] CMD   run CMD in guest (in $LAB_DEST), mirrored to the live console
#   run  [-r role] CMD   push working tree, then exec CMD
#   push [role] / pull GUEST_PATH HOST_DIR [role] / put HOST_PATH GUEST_DIR [role]
#   snap NAME [role] / revert NAME [role] / snaps [role]
#   down [role] / destroy role / list
#   hook [role]          rewrite the guest's live-console hook (guests made before v1.6)
#   trim [role]          give the blocks a shut-off guest no longer uses back to the pool's drive
set -euo pipefail

ROOT="${LAB_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"   # icesuite sets LAB_ROOT to the project root
# This machine's values (§5), below the environment: keep any LAB_* already set, then source the file.
# icesuite: `icesuite lab` passes machine.json's values in the environment, so they win over machine.env.
MACHF="${LAB_MACHINE_ENV:-${XDG_CONFIG_HOME:-$HOME/.config}/vm-lab/machine.env}"
if [ -f "$MACHF" ]; then
  _keep="$(for v in $(compgen -v LAB_); do declare -p "$v"; done)"
  # shellcheck disable=SC1090
  source "$MACHF"
  eval "$_keep"; unset _keep
fi
ENVF="${LAB_ENV:-lab.env}"; [[ "$ENVF" == /* ]] || ENVF="$ROOT/$ENVF"   # LAB_ENV=lab.lxc.env selects another config
[ -f "$ENVF" ] || { echo "lab: missing $ENVF (see VM-LAB-STANDARD §5)" >&2; exit 2; }
# shellcheck disable=SC1090
source "$ENVF"

# LAB_BASE=<name> picks a base named in LAB_BASES ("name=volume:osvariant ...", from machine.env or machine.json).
if [ -n "${LAB_BASE:-}" ]; then
  for b in ${LAB_BASES:-}; do
    if [ "${b%%=*}" = "$LAB_BASE" ]; then v="${b#*=}"; LAB_BASE_VOL="${v%%:*}"; [ -n "${v#*:}" ] && LAB_OS_VARIANT="${v#*:}"; fi
  done
  [[ " ${LAB_BASES:-} " == *" $LAB_BASE="* ]] || { echo "lab: LAB_BASE=$LAB_BASE is not a base named in LAB_BASES (machine.env, or machine.json → lab.bases)" >&2; exit 2; }
fi

# What the project or machine gave, before defaults fill in (the placement hook is told only those).
_ram_given="${LAB_RAM_MB:-}"; _disk_given="${LAB_DISK_GB:-}"
: "${LAB_PROJECT:?}" "${LAB_URI:=qemu:///system}" "${LAB_KIND:=vm}" "${LAB_NET:=default}"
: "${LAB_POOL:=VMDisks}" "${LAB_BASE_VOL:=}" "${LAB_OS_VARIANT:=debian12}" "${LAB_VCPUS:=2}"
: "${LAB_RAM_MB:=4096}" "${LAB_DISK_GB:=20}" "${LAB_USER:=lab}" "${LAB_SSH_KEY:=$HOME/.ssh/id_ed25519.pub}"
: "${LAB_DEST:=/home/$LAB_USER/src}" "${LAB_HOST_RESERVE_MB:=4096}" "${LAB_LXC_ROOTFS:=}"
: "${LAB_GRAPHICS:=spice,listen=none}" "${LAB_AUTO_VIEW:=1}"

[ "$LAB_KIND" = lxc ] && URI="lxc:///" || URI="$LAB_URI"
V() { virsh -q -c "$URI" "$@"; }
KEY="${LAB_SSH_KEY%.pub}"
SSH_OPTS=(-i "$KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5)

die() { echo "lab: $*" >&2; exit 1; }
name_of() { echo "lab-${LAB_PROJECT}-${1:-main}"; }
guard() {
  [[ "$1" == lab-* ]] || die "refusing to touch non-lab domain '$1'"
  local l; l="$(trim_lock "$1")"   # icesuite: nobody else uses a guest while `trim` has it
  [ -n "${TRIMMING:-}" ] || [ ! -e "$l" ] || flock -n -s "$l" true || die "$1 is being trimmed (icesuite lab trim): try again when it is off"
}
trim_lock() { echo "${XDG_STATE_HOME:-$HOME/.local/state}/icesuite/lab/$1.trim.lock"; }
exists() { V dominfo "$1" >/dev/null 2>&1; }
state() { V domstate "$1" 2>/dev/null | head -n1; }

ip_of() {
  local n="$1" ip=""
  for _ in $(seq 1 60); do
    ip="$(V domifaddr "$n" --source lease 2>/dev/null | awk '/ipv4/ {split($4,a,"/"); print a[1]; exit}')"
    [ -n "$ip" ] && { echo "$ip"; return 0; }
    sleep 2
  done
  return 1
}

gexec() { # gexec NAME CMD — runs via guest's lab-run (mirrors to console) when present
  local n="$1"; shift
  local q; q="$(printf %q "$*")"
  local remote="if command -v lab-run >/dev/null 2>&1; then lab-run $q; else bash -c $q; fi"
  if [ "$LAB_KIND" = lxc ]; then
    sudo virsh -c lxc:/// lxc-enter-namespace "$n" --noseclabel /bin/bash -c "$remote"
  else
    local ip; ip="$(ip_of "$n")" || die "no IP for $n (is it running?)"
    ssh "${SSH_OPTS[@]}" "$LAB_USER@$ip" "$remote"
  fi
}

wait_ssh() {
  local n="$1" ip; ip="$(ip_of "$n")" || die "no DHCP lease for $n after 120s"
  for _ in $(seq 1 60); do
    ssh "${SSH_OPTS[@]}" "$LAB_USER@$ip" true 2>/dev/null && return 0
    sleep 2
  done
  die "SSH to $n ($ip) not ready after 120s"
}

# icesuite: the running guests that count toward LAB_MAX_GUESTS: IceSuite's own, on this computer's system and session
# (and on the lab host's URI, when that is another one). CAP_GUEST is a guest left out of the count. This project's own
# guests count too, whatever its name; doctor says when the shared list doesn't have it, since others then miss them.
CAP_GUEST=''
project_guests() { ( LAB_SUITE_GUESTS="${LAB_SUITE_GUESTS:-} lab-$LAB_PROJECT-*"; "$@" ) }
project_listed() { # listed, missing, or ignored (a project left out on purpose, which then doesn't count here either)
  local g="lab-$LAB_PROJECT-main"
  if [ -n "$(LAB_SUITE_GUESTS='' suite_only <<< "$g")" ]; then echo listed
  elif [ -n "$(project_guests suite_only <<< "$g")" ]; then echo missing; else echo ignored; fi
}
# --- guest count: the same text in icesuite-devkit's tools/lab.sh, whose tests compare the two ---
# The guests that count toward the cap: IceSuite's own names (lib/guests.mjs SUITE_GUESTS, plus LAB_SUITE_GUESTS),
# less other projects' guests (OTHER_GUESTS, plus LAB_MAX_GUESTS_IGNORE and machine.json's lab.maxGuestsIgnore).
suite_patterns() { echo "lab-ice* lab-audiocaps-* lab-displaycaps-* lab-inputcaps-* lab-jfsso-* themeable-* argosy-lab-* ${LAB_SUITE_GUESTS:-}"; }
ignore_patterns() {
  local m="${XDG_CONFIG_HOME:-$HOME/.config}/icesuite/machine.json"
  echo "lab-ti-* lab-jobs-* lab-tick-tock-* lab-th-* lab-altered-* lab-hookfix-* ${LAB_MAX_GUESTS_IGNORE:-}"
  [ -r "$m" ] && python3 -c 'import json,sys; print(" ".join(json.load(open(sys.argv[1])).get("lab", {}).get("maxGuestsIgnore", [])))' "$m" 2>/dev/null || true
}
suite_only() { # names on stdin -> those that count (CAP_GUEST itself never does)
  local pats=() incl=() g p hit skip
  read -r -a pats <<< "$(ignore_patterns | tr '\n' ' ')"
  read -r -a incl <<< "$(suite_patterns)"
  while read -r g; do
    [ -n "$g" ] && [ "$g" != "$CAP_GUEST" ] || continue
    hit=0; skip=0
    # shellcheck disable=SC2053 # the patterns are meant to match
    for p in "${incl[@]}"; do [[ "$g" == $p ]] && hit=1; done
    # shellcheck disable=SC2053
    for p in "${pats[@]}"; do [[ "$g" == $p ]] && skip=1; done
    if (( hit && ! skip )); then echo "$g"; fi
  done
}
guest_processes() { # the names of all guests whose QEMU runs here, libvirt's or not (hw av's is a plain one)
  ps -eo args= | sed -n 's/^[^ ]*qemu[^ ]* .*-name \(guest=\)\{0,1\}\([^, ]*\).*/\2/p'
}
virsh_guests() { # virsh_guests URI: the guests holding memory there; fails, and names the URI, if it gives no answer
  local names err
  names="$(LC_ALL=C virsh -c "$1" list --name 2>/dev/null)" && { echo "$names"; return 0; }
  # A local libvirt that isn't there has no guests to list; what runs all the same is found by its process.
  if [[ "$1" == qemu:///* ]]; then
    command -v virsh >/dev/null || return 0
    err="$(LC_ALL=C virsh -c "$1" list --name 2>&1 >/dev/null)" || true
    [[ ! "$err" =~ "No such file or directory"|"no connection driver available"|"Cannot find '"[^\']*"' in path" ]] || return 0
  fi
  echo "virsh gives no answer on $1" >&2; return 1
}
suite_running() { # suite_running [URI]: the guests that count, of this computer's system and user; or of another host's URI
  local u names='' more uris=(qemu:///system qemu:///session)
  case "${1:-}" in ''|qemu:///*) ;; *:///*) uris+=("$1") ;; *) uris=("$1") ;; esac
  for u in "${uris[@]}"; do more="$(virsh_guests "$u")" || return 1; names+="$more"$'\n'; done
  if [ ${#uris[@]} -gt 1 ]; then while read -r more; do grep -qxF -- "$more" <<< "$names" || names+="$more"$'\n'; done < <(guest_processes); fi
  suite_only <<< "$names"
}
suite_active() { local names; names="$(suite_running "$@")" || return 1; grep -c . <<< "$names" || true; } # how many; fails like suite_running
# --- end of guest count ---

check_guests() { # icesuite: LAB_MAX_GUESTS (machine.json lab.maxGuests) caps running IceSuite guests on this host
  [ -n "${LAB_MAX_GUESTS:-}" ] || return 0
  local running; running="$(project_guests suite_active "$URI" 2>&1)" || die "guest limit: $running, so the running guests can't be counted (LAB_MAX_GUESTS=$LAB_MAX_GUESTS)"
  (( running < LAB_MAX_GUESTS )) || die "guest limit: $running IceSuite guests already running (LAB_MAX_GUESTS=$LAB_MAX_GUESTS${LAB_MAX_GUESTS_IGNORE:+, not counting $LAB_MAX_GUESTS_IGNORE}); shut one down first"
  # A guest beyond the third needs LAB_EXTRA_GUEST_MB free (default 32768, 0 turns it off): icesuite-lab's rule too.
  local extra="${LAB_EXTRA_GUEST_MB:-32768}" avail
  (( running >= 3 && extra > 0 )) || return 0
  avail="$(awk '/^MemAvailable/ {print int($2/1024)}' "${LAB_MEMINFO:-/proc/meminfo}")"
  (( avail >= extra )) || die "guest limit: $running IceSuite guests already running, and one more needs ${extra} MB available; there are ${avail:-0} MB (LAB_EXTRA_GUEST_MB)"
}

# icesuite: the pool's drive keeps LAB_FREE_FLOOR_GB free (machine.json lab.freeFloorGb or machine.env; default
# 40, 0 turns it off), counting NEED_GB the guest may grow by. Same rule as icesuite-lab's lib/space.sh.
check_space() { # NEED_GB WHAT
  local floor="${LAB_FREE_FLOOR_GB:-40}" need="$1" what="$2" path free
  (( floor > 0 )) || return 0
  path="$(V pool-dumpxml "$LAB_POOL" 2>/dev/null | sed -n 's:.*<path>\(.*\)</path>.*:\1:p' | head -1)"
  [ -n "$path" ] || die "space: can't read where pool $LAB_POOL lives, so its free space can't be checked (LAB_FREE_FLOOR_GB=$floor; 0 skips the check)"
  free="$(df -B1G --output=avail "$path" 2>/dev/null | tail -1 | tr -d ' G')"
  [[ "$free" =~ ^[0-9]+$ ]] || die "space: can't read the free space on $path"
  (( free - need >= floor )) || die "space: refusing $what: the drive under pool $LAB_POOL ($path) has ${free} GB free, $what may need ${need} GB, and the floor is ${floor} GB (LAB_FREE_FLOOR_GB). Free space first."
}

# icesuite: free space inside a guest. A full guest disk otherwise shows up only as a terse apt, dpkg or cargo
# error deep in a build. LAB_GUEST_FREE_GB (lab.env; default 5, 0 turns it off) is the least `run` and `doctor` accept.
guest_free_gb() { # NAME — GB free on the filesystem holding LAB_DEST, or nothing when it can't be read
  local n="$1" q; q="$(printf %q "df -B1G --output=avail $LAB_DEST 2>/dev/null || df -B1G --output=avail / 2>/dev/null")"
  if [ "$LAB_KIND" = lxc ]; then
    sudo -n virsh -c lxc:/// lxc-enter-namespace "$n" --noseclabel /bin/bash -c "bash -c $q" 2>/dev/null
  else
    local ip; ip="$(V domifaddr "$n" --source lease 2>/dev/null | awk '/ipv4/ {split($4,a,"/"); print a[1]; exit}')"
    [ -n "$ip" ] && ssh "${SSH_OPTS[@]}" "$LAB_USER@$ip" "bash -c $q" 2>/dev/null
  fi | tail -1 | tr -d ' G'
}

check_guest_space() { # NAME — warns (never stops) when the guest is under LAB_GUEST_FREE_GB free
  local floor="${LAB_GUEST_FREE_GB:-5}" free
  (( floor > 0 )) || return 0
  free="$(guest_free_gb "$1")"
  [[ "$free" =~ ^[0-9]+$ ]] || return 0
  (( free >= floor )) || echo "lab: warning: $1 has ${free} GB free inside the guest, under LAB_GUEST_FREE_GB=${floor}: builds may fail on a full disk. Free space in the guest first (build output, caches)." >&2
}

# icesuite: a guest's disks, one line each: "TARGET DISCARD FILE", DISCARD being unmap when blocks the guest frees go
# back to the pool's drive, else "-".
guest_disks() {
  V dumpxml --inactive "$1" 2>/dev/null | awk '
    function val(k) { return match($0, " " k "=[\047\"][^\047\"]*") ? substr($0, RSTART + length(k) + 3, RLENGTH - length(k) - 3) : "" }
    /<disk / { on = (val("device") == "disk" || val("device") == ""); t = "?"; d = "-"; f = "?" }
    on && /<driver / { if (val("discard") == "unmap") d = "unmap" }
    on && /<source / && f == "?" { f = val("file") val("volume"); sub(".*/", "", f) }
    on && /<target / { t = val("dev") }
    /<\/disk>/ { if (on) print t, d, f; on = 0 }'
}

check_ram() {
  local avail; avail="$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)"
  (( avail - LAB_RAM_MB >= LAB_HOST_RESERVE_MB )) || \
    die "not enough host RAM: ${avail}MB free, guest wants ${LAB_RAM_MB}MB, reserve ${LAB_HOST_RESERVE_MB}MB"
}

cmd_view() {
  local n; n="$(name_of "${1:-main}")"; guard "$n"
  command -v virt-manager >/dev/null || die "virt-manager not installed on host"
  [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || die "no graphical session here; open virt-manager and double-click $n"
  nohup virt-manager --connect "$URI" --show-domain-console "$n" >/dev/null 2>&1 &
  echo "view: opened $n in Virtual Machine Manager ($URI)"
}

auto_view() { [ "$LAB_AUTO_VIEW" = 1 ] && { ( cmd_view "$1" ) || true; }; return 0; }

user_data() { # cloud-config: user, key, live-console feed on tty1/ttyS0, lab-run helper
  cat <<'EOF' | sed -e "s|@USER@|$LAB_USER|g" -e "s|@NAME@|$1|g" -e "s|@KEY@|$(cat "$LAB_SSH_KEY")|g"
#cloud-config
hostname: @NAME@
users:
  - name: @USER@
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    ssh_authorized_keys:
      - @KEY@
package_update: true
packages: [rsync, git, ca-certificates]
write_files:
  - path: /usr/local/bin/lab-run
    permissions: '0755'
    content: |
      #!/bin/bash
      # lab-run CMD: run CMD, mirror it to the live console log, keep its exit code.
      log=/var/log/lab/run.log; [ -w "$log" ] || log=/dev/null
      printf '\n\033[1;36m[%s] $ %s\033[0m\n' "$(date +%T)" "$*" >>"$log"
      bash -c "$*" 2>&1 | tee -a "$log"
      rc=${PIPESTATUS[0]}
      printf '\033[2m[exit %s]\033[0m\n' "$rc" >>"$log"
      exit "$rc"
  - path: /etc/systemd/system/getty@tty1.service.d/lab-autologin.conf
    content: |
      [Service]
      ExecStart=
      ExecStart=-/sbin/agetty --autologin @USER@ --noclear %I $TERM
  - path: /etc/systemd/system/serial-getty@ttyS0.service.d/lab-autologin.conf
    content: |
      [Service]
      ExecStart=
      ExecStart=-/sbin/agetty --autologin @USER@ --keep-baud 115200,57600,38400,9600 %I $TERM
  - path: /etc/profile.d/zz-lab-console.sh
    content: |
      # Live feed of lab commands on the virt-manager console. Ctrl-C for a shell.
      # Interactive text logins only: a display manager's session wrapper is a login shell
      # on tty1 too (XDG_SESSION_TYPE=x11/wayland), and the feed would hold its desktop back.
      case "$-:$(tty 2>/dev/null)" in
        *i*:/dev/tty1|*i*:/dev/ttyS0)
          if [ "${XDG_SESSION_TYPE:-tty}" = tty ] && [ "$(id -un)" = "@USER@" ] && [ -z "${LAB_CONSOLE_SHELL:-}" ]; then
            export LAB_CONSOLE_SHELL=1
            clear
            echo "== @NAME@ : live log of lab commands (Ctrl-C for a shell) =="
            tail -n 200 -F /var/log/lab/run.log
          fi ;;
      esac
runcmd:
  - install -d -o @USER@ -m 0755 /var/log/lab
  - install -o @USER@ -m 0644 /dev/null /var/log/lab/run.log
  - systemctl daemon-reload
  - systemctl restart getty@tty1.service serial-getty@ttyS0.service || true
EOF
}

cmd_doctor() {
  local bad=0
  ok() { printf '  ok   %s\n' "$*"; }
  no() { printf '  FAIL %s\n' "$*"; bad=1; }
  wa() { printf '  warn %s\n' "$*"; }
  echo "lab doctor ($LAB_PROJECT, kind=$LAB_KIND)"
  for b in virsh virt-install qemu-img rsync ssh; do command -v "$b" >/dev/null && ok "$b" || no "$b not installed"; done
  command -v virt-manager >/dev/null && ok "virt-manager (live viewing)" || wa "virt-manager not installed: guests run but can't be watched"
  if command -v virt-install >/dev/null; then
    local vi; vi="$(virt-install --version 2>/dev/null || echo 0)"
    [ "${vi%%.*}" -ge 3 ] 2>/dev/null && ok "virt-install $vi (cloud-init ok)" || no "virt-install $vi < 3.0 (no --cloud-init)"
  fi
  [ -r /dev/kvm ] && [ -w /dev/kvm ] && ok "/dev/kvm usable" || no "/dev/kvm missing or no access (kvm group?)"
  if virsh -q -c "$LAB_URI" version >/dev/null 2>&1; then ok "connect $LAB_URI (shown in virt-manager as QEMU/KVM)"
  else no "cannot connect $LAB_URI without sudo (libvirt group? libvirtd running?)"; fi
  virsh -q -c "$LAB_URI" net-info "$LAB_NET" 2>/dev/null | grep 'Active:.*yes' >/dev/null && ok "network $LAB_NET active" || no "network $LAB_NET not active"
  virsh -q -c "$LAB_URI" pool-info "$LAB_POOL" 2>/dev/null | grep 'State:.*running' >/dev/null && ok "pool $LAB_POOL running" || no "pool $LAB_POOL not running"
  if (( ${LAB_FREE_FLOOR_GB:-40} > 0 )); then # icesuite: the free-space floor (check_space)
    local pp pf; pp="$(virsh -q -c "$LAB_URI" pool-dumpxml "$LAB_POOL" 2>/dev/null | sed -n 's:.*<path>\(.*\)</path>.*:\1:p' | head -1)"
    pf="$([ -n "$pp" ] && df -B1G --output=avail "$pp" 2>/dev/null | tail -1 | tr -d ' G')"
    if [[ "$pf" =~ ^[0-9]+$ ]]; then
      (( pf >= ${LAB_FREE_FLOOR_GB:-40} )) && ok "pool drive: ${pf} GB free (floor ${LAB_FREE_FLOOR_GB:-40} GB)" \
        || wa "pool drive: ${pf} GB free, under the ${LAB_FREE_FLOOR_GB:-40} GB floor: up will refuse"
    fi
  fi
  if (( ${LAB_GUEST_FREE_GB:-5} > 0 )); then # icesuite: free space inside this project's running guests
    local g gf
    while read -r g; do
      [[ "$g" == "lab-${LAB_PROJECT}-"* ]] || continue
      gf="$(guest_free_gb "$g")"
      if [[ "$gf" =~ ^[0-9]+$ ]]; then
        (( gf >= ${LAB_GUEST_FREE_GB:-5} )) && ok "guest $g: ${gf} GB free inside" \
          || wa "guest $g: ${gf} GB free inside, under LAB_GUEST_FREE_GB=${LAB_GUEST_FREE_GB:-5}: builds may fail"
      else wa "guest $g: can't read its free space"; fi
    done < <(V list --name --state-running 2>/dev/null)
  fi
  if [ "$LAB_KIND" = vm ] && [ "${LAB_CHECK_DISCARD:-1}" != 0 ]; then # icesuite: guests made before 1.2.0, or put back to a snapshot from before, keep freed blocks
    local dg dd
    while read -r dg; do
      [[ "$dg" == "lab-${LAB_PROJECT}-"* ]] || continue
      dd="$(guest_disks "$dg" | awk '$2 != "unmap" {print $1}' | paste -sd, -)"
      [ -z "$dd" ] || wa "guest $dg: disk $dd has no discard=unmap, so blocks freed inside stay in the pool: icesuite lab trim ${dg#"lab-${LAB_PROJECT}-"} (while it is off) sets it and frees them"
    done < <(V list --all --name 2>/dev/null)
  fi
  [ "$LAB_POOL" = default ] && no "LAB_POOL=default: lab disks belong in the VMDisks pool (§4)"
  if [ "$LAB_KIND" = vm ]; then
    [ -n "$LAB_BASE_VOL" ] && virsh -q -c "$LAB_URI" vol-info --pool "$LAB_POOL" "$LAB_BASE_VOL" >/dev/null 2>&1 \
      && ok "base volume $LAB_BASE_VOL" || no "base volume '$LAB_BASE_VOL' not in pool $LAB_POOL (VM-LAB-STANDARD §4)"
  fi
  [ -f "$LAB_SSH_KEY" ] && [ -f "$KEY" ] && ok "ssh key $LAB_SSH_KEY" || no "ssh key pair $KEY(.pub) missing"
  virsh -q -c lxc:/// version >/dev/null 2>&1 && ok "LXC driver available (virt-manager: File > Add Connection > LXC)" || wa "LXC driver not available (VMs only)"
  if [ "$LAB_KIND" = lxc ]; then [ -d "$LAB_LXC_ROOTFS" ] && ok "LXC rootfs $LAB_LXC_ROOTFS" || no "LAB_LXC_ROOTFS not a directory"; fi
  [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && ok "graphical session (lab.sh view works)" || wa "no DISPLAY here: lab.sh view can't open windows; open virt-manager manually"
  echo "  host: $(nproc) CPUs, $(awk '/MemTotal/ {print int($2/1048576)}' /proc/meminfo) GB RAM, $(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo) MB free"
  echo "  lab guests: $(virsh -q -c "$LAB_URI" list --all --name 2>/dev/null | grep -c '^lab-' || true)"
  if [ -n "${LAB_MAX_GUESTS:-}" ]; then
    local running
    if running="$(project_guests suite_active "$URI" 2>&1)"; then echo "  running IceSuite guests: $running of LAB_MAX_GUESTS=$LAB_MAX_GUESTS${LAB_MAX_GUESTS_IGNORE:+ (not counting $LAB_MAX_GUESTS_IGNORE)}"
    else wa "$running, so the running guests can't be counted: up will refuse"; fi
    case "$(project_listed)" in
      missing) wa "lab-$LAB_PROJECT-* is not in the shared list of IceSuite's guests: they count here, but other projects don't see them. Add the name to suite_patterns in icesuite-lab's lib/cap.sh, its lib/guests.mjs and this lab.sh" ;;
      ignored) wa "lab-$LAB_PROJECT-* is left out of the count (the fixed list, or maxGuestsIgnore): these guests take no place" ;;
    esac
  fi
  [ $bad -eq 0 ] && echo "doctor: OK" || { echo "doctor: FAILED"; exit 1; }
}

# Placement (icesuite 1.3.0): when a plug-in offers it, `icesuite lab` sets LAB_PLACE_SCRIPT (and LAB_PLACE_NODE,
# LAB_PLACE_ARGS, LAB_PLACE_FROM). Before a new guest is created the hook picks the host: exit 0 prints
# "LAB_URI=<uri> LAB_HOST=<name>", 3 means no host fits (its stderr says why), 2 a usage error. Unset: no change.
place_guest() {
  [ -n "${LAB_PLACE_SCRIPT:-}" ] || return 0
  local who="${LAB_PLACE_FROM:-plug-in} place" a=(--project "$LAB_PROJECT" --role "$1") out rc=0 uri="" host="" w
  [ -n "$_ram_given" ] && a+=(--ram-mb "$LAB_RAM_MB")
  [ -n "$_disk_given" ] && a+=(--disk-gb "$LAB_DISK_GB")
  # shellcheck disable=SC2086 # LAB_PLACE_ARGS is fixed words from the plug-in's declaration
  out="$("${LAB_PLACE_NODE:-node}" "$LAB_PLACE_SCRIPT" ${LAB_PLACE_ARGS:-} "${a[@]}")" || rc=$?
  case $rc in
    0) ;;
    3) echo "lab: no lab host fits $(name_of "$1") ($who; its reasons are above)" >&2; exit 3 ;;
    2) echo "lab: $who reported a usage error" >&2; exit 2 ;;
    *) die "$who failed (exit $rc)" ;;
  esac
  for w in $out; do case "$w" in LAB_URI=*) uri="${w#LAB_URI=}" ;; LAB_HOST=*) host="${w#LAB_HOST=}" ;; esac; done
  [ -n "$uri" ] || die "$who printed no LAB_URI=… on stdout"
  LAB_URI="$uri"; URI="$uri"; LAB_HOST="$host"; export LAB_URI LAB_HOST
  echo "place: ${host:-?} ($uri)"
}

cmd_up() {
  local role="${1:-main}" n; n="$(name_of "$role")"; guard "$n"
  local meta="title=lab $LAB_PROJECT ($role),description=lab:$LAB_PROJECT"
  if exists "$n"; then
    [ "$(state "$n")" = running ] || { check_guests; check_ram; [ "$LAB_KIND" = lxc ] || check_space 0 "starting $n"; V start "$n" >/dev/null; }
    auto_view "$role"
    if [ "$LAB_KIND" = vm ]; then wait_ssh "$n"; echo "up: $n running"; echo "ip: $(ip_of "$n")"
    else echo "up: $n running (lxc)"; fi
    return 0
  fi
  [ "$LAB_KIND" = lxc ] || place_guest "$role"
  check_guests
  check_ram
  [ "$LAB_KIND" = lxc ] || check_space "$LAB_DISK_GB" "creating $n"
  if [ "$LAB_KIND" = lxc ]; then
    local fs="/var/lib/libvirt/lxc/$n"
    echo "lab: creating LXC rootfs copy at $fs (needs sudo)"
    sudo mkdir -p "$fs" && sudo cp -a "$LAB_LXC_ROOTFS/." "$fs/"
    virt-install --connect lxc:/// --name "$n" --memory "$LAB_RAM_MB" --vcpus "$LAB_VCPUS" \
      --filesystem "$fs,/" --network "network=$LAB_NET" --metadata "$meta" \
      --console pty --noautoconsole >/dev/null
    auto_view "$role"
    echo "up: $n (lxc) created; in virt-manager use the LXC connection"; return 0
  fi
  local ud md; ud="$(mktemp)"; md="$(mktemp)"; trap 'rm -f "$ud" "$md"' RETURN
  user_data "$n" >"$ud"; printf 'instance-id: %s\nlocal-hostname: %s\n' "$n" "$n" >"$md"
  V vol-create-as "$LAB_POOL" "$n.qcow2" "${LAB_DISK_GB}G" --format qcow2 \
    --backing-vol "$LAB_BASE_VOL" --backing-vol-format qcow2 >/dev/null
  virt-install --connect "$LAB_URI" --name "$n" --memory "$LAB_RAM_MB" --vcpus "$LAB_VCPUS" \
    --cpu host-passthrough --os-variant "$LAB_OS_VARIANT" --import \
    --disk "vol=$LAB_POOL/$n.qcow2,bus=virtio,discard=unmap" --network "network=$LAB_NET,model=virtio" \
    --cloud-init "user-data=$ud,meta-data=$md" --graphics "$LAB_GRAPHICS" --serial pty --console pty,target_type=serial \
    --metadata "$meta" --noautoconsole >/dev/null
  auto_view "$role"
  wait_ssh "$n"
  gexec "$n" "cloud-init status --wait >/dev/null 2>&1 || true; mkdir -p '$LAB_DEST'"
  V snapshot-create-as "$n" clean --atomic >/dev/null && echo "snapshot: clean"
  echo "up: $n created (virt-manager: QEMU/KVM > $n)"; echo "ip: $(ip_of "$n")"
}

parse_role() { ROLE=main; if [ "${1:-}" = -r ]; then ROLE="$2"; shift 2; fi; ARGS=("$@"); }

# In a git work tree, rsync's ':- .gitignore' filter misses git's '!' exceptions (a tracked .npmrc under '.*').
# git_includes writes rsync include rules for every file git lists (tracked, or untracked and not ignored) that the
# filter would leave out, with its parent folders, so push sends exactly what git sees. Prints nothing outside git.
git_includes() {
  command -v git >/dev/null && git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 0
  local empty; empty="$(mktemp -d)"
  comm -23 \
    <(git -C "$ROOT" ls-files -z --cached --others --exclude-standard | tr '\0' '\n' | LC_ALL=C sort -u) \
    <(rsync -an --exclude .git --filter=':- .gitignore' --out-format='%n' "$ROOT/" "$empty/" | grep -v '/$' | LC_ALL=C sort -u) |
    while IFS= read -r f; do
      [ -e "$ROOT/$f" ] || continue   # deleted but still in the index
      local d="$f" esc
      while [ "$d" != "${d%/*}" ]; do d="${d%/*}"; printf '+ /%s/\n' "$(printf %s "$d" | sed 's/[][*?\\]/\\&/g')"; done
      esc="$(printf %s "$f" | sed 's/[][*?\\]/\\&/g')"; printf '+ /%s\n' "$esc"
    done | LC_ALL=C sort -u
  rmdir "$empty"
}

cmd_push() {
  local n; n="$(name_of "${1:-main}")"; guard "$n"
  [ "$LAB_KIND" = vm ] || die "push: not supported for lxc; copy into /var/lib/libvirt/lxc/$n with sudo"
  local ip; ip="$(ip_of "$n")" || die "no IP for $n"
  ssh "${SSH_OPTS[@]}" "$LAB_USER@$ip" "mkdir -p '$LAB_DEST'"
  local inc; inc="$(git_includes)"
  if [ -n "$inc" ]; then
    rsync -az --delete --exclude .git --include-from=<(printf '%s\n' "$inc") --filter=':- .gitignore' \
      -e "ssh ${SSH_OPTS[*]}" "$ROOT/" "$LAB_USER@$ip:$LAB_DEST/"
  else
    rsync -az --delete --exclude .git --filter=':- .gitignore' \
      -e "ssh ${SSH_OPTS[*]}" "$ROOT/" "$LAB_USER@$ip:$LAB_DEST/"
  fi
}

cmd_exec() { parse_role "$@"; local n; n="$(name_of "$ROLE")"; guard "$n"; gexec "$n" "cd '$LAB_DEST' && ${ARGS[*]}"; }
cmd_run()  { parse_role "$@"; local n; n="$(name_of "$ROLE")"; (( ${LAB_GUEST_FREE_GB:-5} > 0 )) && [ "$(state "$n")" = running ] && check_guest_space "$n"; cmd_push "$ROLE"; gexec "$n" "cd '$LAB_DEST' && ${ARGS[*]}"; }

cmd_pull() {
  local src="${1:?guest path}" dst="${2:?host dir}" n; n="$(name_of "${3:-main}")"; guard "$n"
  local ip; ip="$(ip_of "$n")" || die "no IP for $n"
  mkdir -p "$dst"
  rsync -az -e "ssh ${SSH_OPTS[*]}" "$LAB_USER@$ip:$src" "$dst/"
}

cmd_put() {
  local src="${1:?host path}" dst="${2:?guest dir}" n; n="$(name_of "${3:-main}")"; guard "$n"
  local ip; ip="$(ip_of "$n")" || die "no IP for $n"
  ssh "${SSH_OPTS[@]}" "$LAB_USER@$ip" "mkdir -p '$dst'"
  rsync -az -e "ssh ${SSH_OPTS[*]}" "$src" "$LAB_USER@$ip:$dst/"
}

cmd_snap()   { local s="${1:?name}" n; n="$(name_of "${2:-main}")"; guard "$n"; [[ "$s" =~ ^[a-z0-9-]+$ ]] || die "bad snapshot name"; V snapshot-create-as "$n" "$s" --atomic >/dev/null; echo "snapshot: $s"; }
cmd_revert() { local s="${1:?name}" n; n="$(name_of "${2:-main}")"; guard "$n"; V snapshot-revert "$n" "$s" --running; wait_ssh "$n"; echo "reverted: $n -> $s"; }
cmd_snaps()  { local n; n="$(name_of "${1:-main}")"; guard "$n"; V snapshot-list "$n" --name; }
cmd_ip()     { local n; n="$(name_of "${1:-main}")"; guard "$n"; ip_of "$n"; }
cmd_ssh()    { local n; n="$(name_of "${1:-main}")"; guard "$n"; exec ssh "${SSH_OPTS[@]}" "$LAB_USER@$(ip_of "$n")"; }

cmd_down() {
  local n; n="$(name_of "${1:-main}")"; guard "$n"
  [ "$(state "$n")" = running ] || { echo "down: $n not running"; return 0; }
  V shutdown "$n" >/dev/null
  for _ in $(seq 1 30); do [ "$(state "$n")" = running ] || { echo "down: $n"; return 0; }; sleep 2; done
  V destroy "$n" >/dev/null; echo "down: $n (forced)"
}

cmd_destroy() {
  local n; n="$(name_of "${1:?role (explicit, e.g. main)}")"; guard "$n"
  exists "$n" || die "$n does not exist"
  [ "$(state "$n")" = running ] && V destroy "$n" >/dev/null
  if [ "$LAB_KIND" = lxc ]; then
    V undefine "$n" >/dev/null; echo "destroyed: $n (rootfs left at /var/lib/libvirt/lxc/$n; remove with sudo)"
  else
    for s in $(V snapshot-list "$n" --name 2>/dev/null); do V snapshot-delete "$n" "$s" >/dev/null; done
    V undefine "$n" --nvram >/dev/null 2>&1 || V undefine "$n" >/dev/null
    V vol-delete --pool "$LAB_POOL" "$n.qcow2" >/dev/null 2>&1 || true
    echo "destroyed: $n (overlay removed; base untouched)"
  fi
}

cmd_list() { V list --all | awk '$2 ~ /^lab-/'; }

cmd_hook() { # rewrite the guest's live-console hook from user_data (guests made before v1.6 hang a desktop login)
  local n; n="$(name_of "${1:-main}")"; guard "$n"
  [ "$(state "$n")" = running ] || die "$n is not running (lab.sh up ${1:-main})"
  local h; h="$(user_data "$n" | awk '$0 == "  - path: /etc/profile.d/zz-lab-console.sh" {f = 1; next}
    f && /^    content: \|$/ {c = 1; next}
    c && /^      / {print substr($0, 7); next}
    c {exit}')"
  [ -n "$h" ] || die "hook: console hook not found in user_data"
  gexec "$n" "sudo -n tee /etc/profile.d/zz-lab-console.sh >/dev/null" <<<"$h"
  echo "hook: $n updated; it applies from the next login (reboot the guest to restart a stuck desktop login)"
}

# icesuite: trim [role] — off, discard=unmap on the disk if it isn't there, start, fstrim, off, and the sizes before
# and after. Snapshots stay, and keep the blocks they need. No free-space floor here: this is how space is made.
gib() { awk -v b="$1" 'BEGIN {printf "%.1f", b / 1073741824}'; }
trim_sizes() { echo "$(( $(stat -c '%b * %B' "$1") )) $(df -B1 --output=avail "$(dirname "$1")" | tail -1 | tr -d ' ')"; }
trim_check() { # PATH WHEN — qemu-img check; leaked clusters only waste space, anything else stops
  local out rc=0
  [ -r "$1" ] || { echo "trim: no qemu-img check $2: $1 isn't readable for you"; return 0; }
  out="$(qemu-img check "$1" 2>&1)" || rc=$?
  case $rc in
    0) echo "trim: qemu-img check $2: no errors" ;;
    3) echo "trim: qemu-img check $2: leaked clusters, no damage" ;;
    *) printf '%s\n' "$out" >&2; die "trim: qemu-img check $2 failed (exit $rc)" ;;
  esac
}
trim_end() { # however it ends, the guest it started goes off again
  [ -n "${TRIM_ON:-}" ] && [ "$(state "$TRIM_ON")" != "shut off" ] || return 0
  cmd_down "$TRIM_ROLE" || echo "lab: trim: $TRIM_ON may still be running: icesuite lab down $TRIM_ROLE" >&2
}
cmd_trim() {
  local role="${1:-main}" n lock disks dev dis file path before after diff
  n="$(name_of "$role")"; guard "$n"
  [ "$LAB_KIND" = vm ] || die "trim: only for VMs"
  exists "$n" || die "$n does not exist"
  lock="$(trim_lock "$n")"; mkdir -p "$(dirname "$lock")"
  exec 9>>"$lock"; flock -n 9 || die "$n is being trimmed already"
  TRIMMING=1 TRIM_ROLE="$role"
  [ "$(state "$n")" = "shut off" ] || die "trim: $n is $(state "$n"); somebody may be using it. Shut it down first (icesuite lab down $role)"
  ! LC_ALL=C V dominfo "$n" | grep -q '^Managed save: *yes' || die "trim: $n has a saved state, which would start with the old settings; start it and shut it down first"
  disks="$(guest_disks "$n")"
  [ "$(grep -c . <<<"$disks")" = 1 ] || die "trim: $n has not exactly one disk; nothing was changed"
  read -r dev dis file <<<"$disks"
  [ "$file" = "$n.qcow2" ] || die "trim: the disk of $n is $file, not $n.qcow2; nothing was changed"
  path="$(V vol-path --pool "$LAB_POOL" "$file")" && [ -f "$path" ] || die "trim: $file is not in pool $LAB_POOL on this machine"
  check_guests; check_ram
  trim_check "$path" before
  before="$(trim_sizes "$path")"
  if [ "$dis" != unmap ]; then
    command -v virt-xml >/dev/null || die "trim: virt-xml not installed (package virtinst)"
    diff="$(LC_ALL=C virt-xml --connect "$URI" "$n" --edit "target=$dev" --disk driver.discard=unmap --print-diff)" || die "trim: virt-xml can't make the change"
    diff="$(grep -E '^[-+]' <<<"$diff" | grep -vE '^(---|\+\+\+) ' || true)"
    [ "$(grep -c '^-' <<<"$diff")" = 1 ] && [ "$(grep -c '^+' <<<"$diff")" = 1 ] && [[ "$diff" == *discard=* ]] ||
      die "trim: setting discard=unmap would change more than one line of $n; nothing was changed:
$diff"
    virt-xml --connect "$URI" "$n" --edit "target=$dev" --disk driver.discard=unmap --define >/dev/null
    [ "$(guest_disks "$n")" = "$dev unmap $file" ] || die "trim: discard=unmap is not in the definition of $n after the change"
    echo "trim: set discard=unmap on $dev of $n"
  fi
  trap trim_end EXIT; TRIM_ON="$n"
  V start "$n" >/dev/null; wait_ssh "$n"
  gexec "$n" "sudo -n fstrim -av" || die "trim: fstrim failed in $n"
  cmd_down "$role"
  [ "$(state "$n")" = "shut off" ] || die "trim: $n is not off"
  TRIM_ON=''
  trim_check "$path" after
  after="$(trim_sizes "$path")"
  echo "trim: $n: file $(gib "${before% *}") -> $(gib "${after% *}") GiB, pool drive $(gib "${before#* }") -> $(gib "${after#* }") GiB free"
  dis="$(V snapshot-list "$n" --name 2>/dev/null | grep -c . || true)"
  [ "$dis" = 0 ] || echo "trim: its $dis snapshot(s) are kept. Blocks that were in use when one was taken come free only when it is deleted; going back to one can undo discard=unmap (doctor says so)"
}

c="${1:-}"; shift || true
case "$c" in
  doctor|up|view|ip|ssh|exec|push|run|pull|put|snap|revert|snaps|down|destroy|list|hook|trim) "cmd_$c" "$@" ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
