#!/bin/sh
# Open Pet Alert installer for Linux and macOS. No admin rights needed.
#   install:    curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install.sh | sh
#   uninstall:  curl -fsSL https://raw.githubusercontent.com/champix/open-pet-alert/main/install.sh | sh -s -- uninstall
# Everything is inside main(), so a download cut short runs nothing.
# ${root:?} and ${tmp:?} stop the script if the variable is ever empty.

main() {
  set -eu
  OPENCODE_VERSION=2.7.0
  APP_URL=${OPA_APP_URL:-https://github.com/champix/open-pet-alert/archive/refs/heads/main.tar.gz}

  say() { printf '%s\n' "$*"; }
  die() { say "Error: $*" >&2; exit 1; }
  if command -v curl >/dev/null 2>&1; then
    download() { curl -fsSL --retry 2 -o "$2" "$1"; }
  elif command -v wget >/dev/null 2>&1; then
    download() { wget -qO "$2" "$1"; }
  else die "curl or wget is needed."; fi
  if command -v sha256sum >/dev/null 2>&1; then
    sha256() { sha256sum "$1" | cut -d' ' -f1; }
  else sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }; fi

  case $(uname -s) in
    Linux) os=linux; root=${OPA_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/open-pet-alert} ;;
    Darwin) os=darwin; root=${OPA_HOME:-$HOME/Library/Application Support/open-pet-alert} ;;
    *) die "this system is not supported." ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) cpu=x64-baseline ;;
    aarch64 | arm64) cpu=arm64 ;;
    *) die "this processor is not supported: $(uname -m)" ;;
  esac
  # A shell running under Rosetta reports x86_64 on an Apple Silicon Mac.
  if [ "$os" = darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then cpu=arm64; fi
  if [ "$os" = linux ] && ls /lib/ld-musl-* >/dev/null 2>&1; then cpu=$cpu-musl; fi
  case $os-$cpu in
    linux-x64-baseline) sum=da3079ad0a80fa2c4c751ac5a14e1d6f7877f2529cbc417a039fe563e7171c60 ;;
    linux-x64-baseline-musl) sum=36e0e3b5ab6675c37cbbb5311b46c295526e64d3bff998725e2dffe44f352383 ;;
    linux-arm64) sum=15ed34ebf68256a86b808ccbd99d32e9ab654186487c06d8199acb662edb498a ;;
    linux-arm64-musl) sum=f20b75477ccf5240b260adece64540e8b597f7999ee1ff7c0eee8fa029814202 ;;
    darwin-x64-baseline) sum=9bcce90660ab5f1e95e255d6f4fb7c4eaabfbd521fedd701e72d24b6bfa5c2bd ;;
    darwin-arm64) sum=241b846a3008c6b5ca091f50d9cedcfcebd21b298d51e9b83c451bb2821a055c ;;
  esac

  # Works with OpenCode 2, which must also be able to run our own code.
  # Its folders are redirected, so that nothing is left behind in the home folder.
  usable() {
    case $(XDG_CONFIG_HOME="$tmp/h" XDG_DATA_HOME="$tmp/h" XDG_STATE_HOME="$tmp/h" XDG_CACHE_HOME="$tmp/h" "$1" --version 2>/dev/null) in *v2.* | 2.*) ;; *) return 1 ;; esac
    [ "$(BUN_BE_BUN=1 "$1" -e 'console.log("opa-ok")' 2>/dev/null)" = opa-ok ]
  }

  if [ "${1:-install}" = uninstall ]; then
    [ -x "$root/open-pet-alert" ] || die "Open Pet Alert is not installed."
    "$root/open-pet-alert" uninstall
    for part in app bin opencode alike data open-pet-alert; do rm -rf "${root:?}/${part:?}"; done
    rmdir "$root" 2>/dev/null || true
    say "Open Pet Alert is uninstalled."
    exit 0
  fi

  tmp=$(mktemp -d)
  trap 'rm -rf "${tmp:?}"' EXIT
  mkdir -p "$root"

  opencode=
  for c in "$(command -v opencode 2>/dev/null || true)" "$HOME/.opencode/bin/opencode" "$root/bin/opencode"; do
    if [ -n "$c" ] && [ -x "$c" ] && usable "$c"; then opencode=$c; break; fi
  done
  if [ -n "$opencode" ]; then
    say "Using OpenCode already on this computer: $opencode"
  else
    say "Downloading OpenCode $OPENCODE_VERSION (about 130 MB)..."
    ext=tar.gz
    if [ "$os" = darwin ]; then ext=zip; fi
    download "https://github.com/anomalyco/opencode/releases/download/v$OPENCODE_VERSION/opencode-$os-$cpu.$ext" "$tmp/oc" || die "could not download OpenCode."
    [ "$(sha256 "$tmp/oc")" = "$sum" ] || die "the OpenCode download is damaged. Please try again."
    mkdir -p "$tmp/x" "$root/bin"
    if [ "$ext" = zip ]; then unzip -q "$tmp/oc" -d "$tmp/x"; else tar -xzf "$tmp/oc" -C "$tmp/x"; fi
    bin=$(find "$tmp/x" -type f -name opencode | head -n 1)
    [ -n "$bin" ] || die "unexpected OpenCode archive."
    chmod +x "$bin"
    mv -f "$bin" "$root/bin/opencode"
    opencode=$root/bin/opencode
    usable "$opencode" || die "OpenCode does not run on this computer."
  fi

  say "Installing Open Pet Alert..."
  download "$APP_URL" "$tmp/app.tar.gz" || die "could not download Open Pet Alert."
  mkdir "$tmp/app"
  tar -xzf "$tmp/app.tar.gz" -C "$tmp/app" --strip-components=1
  [ -f "$tmp/app/src/main.js" ] || die "unexpected Open Pet Alert archive."
  say "Setting up..."
  rm -rf "${root:?}/app"
  mv "$tmp/app" "$root/app"

  BUN_BE_BUN=1 BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 "$opencode" "$root/app/src/main.js" install
  say "Installed in $root"
  if [ -z "${OPA_NO_OPEN:-}" ]; then
    nohup "$root/open-pet-alert" ui >"$root/ui.out" 2>&1 </dev/null &
    i=0
    while [ $i -lt 20 ] && ! grep -q http "$root/ui.out" 2>/dev/null; do sleep 0.5; i=$((i + 1)); done
    say "If your browser did not open, copy this address into it:"
    grep -o 'http://[^ ]*' "$root/ui.out" | head -n 1 || true
    rm -f "${root:?}/ui.out"
  fi
}

main "$@"
