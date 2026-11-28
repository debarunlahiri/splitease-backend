#!/usr/bin/env bash
# Runs ON the Lightsail server (called by the CD workflow over SSH).
# The CI job has already built the code and uploaded it to ~/splitease-backend/dist.new,
# so the server only installs production dependencies (the box has < 1 GB of RAM).
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/splitease-backend}"
APP_NAME="${APP_NAME:-splitease-backend}"
BRANCH="${BRANCH:-main}"
PORT_TO_CHECK="${PORT_TO_CHECK:-9890}"

cd "$APP_DIR"

if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ]; then
    echo "WARNING: no swap configured; npm ci may be killed by the OOM killer (see README)." >&2
fi

[ -d dist.new ] || { echo "dist.new missing: the CI build was not uploaded" >&2; exit 1; }

PREVIOUS="$(git rev-parse HEAD)"
git fetch --prune origin "$BRANCH"
git reset --hard "origin/$BRANCH"

# Install first, so a failed install leaves the running app and dist untouched.
NODE_OPTIONS="--max-old-space-size=384" npm ci --omit=dev --no-audit --no-fund

rm -rf dist.prev
[ -d dist ] && mv dist dist.prev
mv dist.new dist

pm2 restart "$APP_NAME" --update-env || pm2 start npm --name "$APP_NAME" -- start
pm2 save

for _ in $(seq 1 20); do
    if curl -fsS "http://127.0.0.1:${PORT_TO_CHECK}/health" >/dev/null; then
        echo "Deployed $(git rev-parse --short HEAD): healthy"
        exit 0
    fi
    sleep 3
done

echo "Health check failed, rolling back to ${PREVIOUS}" >&2
if [ -d dist.prev ]; then rm -rf dist && mv dist.prev dist; fi
git reset --hard "$PREVIOUS"
NODE_OPTIONS="--max-old-space-size=384" npm ci --omit=dev --no-audit --no-fund
pm2 restart "$APP_NAME" --update-env
exit 1
