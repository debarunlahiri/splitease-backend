#!/usr/bin/env bash
# Runs ON the Lightsail server (called by the CD workflow over SSH).
# Pulls the commit, installs, builds and reloads the PM2 process.
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/splitease-backend}"
APP_NAME="${APP_NAME:-splitease-backend}"
BRANCH="${BRANCH:-main}"
PORT_TO_CHECK="${PORT_TO_CHECK:-9890}"

cd "$APP_DIR"
PREVIOUS="$(git rev-parse HEAD)"

git fetch --prune origin "$BRANCH"
git reset --hard "origin/$BRANCH"
npm ci
npm run build
pm2 restart "$APP_NAME" --update-env || pm2 start npm --name "$APP_NAME" -- start
pm2 save

# Health check; roll back to the previous commit if the new one does not come up.
for _ in $(seq 1 20); do
    if curl -fsS "http://127.0.0.1:${PORT_TO_CHECK}/health" >/dev/null; then
        echo "Deployed $(git rev-parse --short HEAD): healthy"
        exit 0
    fi
    sleep 3
done

echo "Health check failed, rolling back to ${PREVIOUS}" >&2
git reset --hard "$PREVIOUS"
npm ci
npm run build
pm2 restart "$APP_NAME" --update-env
exit 1
