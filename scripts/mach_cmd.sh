#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.cargo/bin:$PATH"
export RUSTUP_TOOLCHAIN="stable-x86_64-pc-windows-msvc"
cd "${ATOM_FF_SRC:-$HOME/atom-build/firefox-153.9.0}"
./mach "$@"
