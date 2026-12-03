#!/usr/bin/env bash
# Generate fresh credentials only; never overwrite existing secrets.
set -euo pipefail
umask 077
dir="${1:?Usage: bash create-staging-secrets.sh /absolute/private/directory}"
[[ "$dir" == /* && "$dir" != / ]]
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
dir="$(realpath -m "$dir")"
case "$dir/" in "$root/"*) echo "Secrets must be outside the repository." >&2; exit 1;; esac
mkdir -m 700 -- "$dir"
for name in db-admin-password app.demo.slot-a.app-password app.demo.slot-b.app-password app.demo.slot-a.reset-password app.demo.slot-b.reset-password; do
  openssl rand -hex 32 | tr -d '\n' > "$dir/$name"
done
for name in app.demo.jwt.secret security.jwt.secret; do
  openssl rand -base64 32 | tr -d '\n' > "$dir/$name"
done
for slot in a b; do
  python3 -c 'import uuid; print(uuid.uuid4(), end="")' > "$dir/app.demo.slot-$slot.marker"
done
# Compose file-backed secrets are bind-mounted. The isolated directory remains
# 0700 on the host; files must be readable by the distinct container UIDs.
chmod 0444 "$dir"/*
echo "Created fresh staging secrets in a private host directory."
