#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
version=$(cat .nvmrc)
bin="${NVM_DIR:-$HOME/.nvm}/versions/node/v$version/bin"
if [ -x "$bin/node" ]; then
  export PATH="$bin:$PATH"
fi
if [ "$(node -v)" != "v$version" ]; then
  echo "Node $version required. Run nvm install and nvm use in the backend directory." >&2
  exit 1
fi
echo "Backend runtime: $(node -v)"
if [ -n "${DATABASE_URL:-}" ]; then
  exec node dist/main.js
fi
exec python3 scripts/local-stack.py --backend-only
