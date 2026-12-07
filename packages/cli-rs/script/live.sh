#!/bin/sh
# Runs krnl-native against the elected krnl background service, as the root `dev:live` does for the
# TypeScript TUI: the dev storage channel, the service's URL, and its private password.
#
# Usage: script/live.sh [krnl-native arguments...]
set -eu

rs=$(cd "$(dirname "$0")/.." && pwd)
server=$(krnl service status)
KRNL_PASSWORD=$(krnl service get password)
KRNL_TUI_CHANNEL=dev
export KRNL_PASSWORD KRNL_TUI_CHANNEL
# Builds from the workspace so cargo reads .cargo/config.toml, then runs in the caller's directory.
(cd "$rs" && cargo build --quiet --bin krnl-native)
exec "$rs/target/debug/krnl-native" "$@" --server "$server"
