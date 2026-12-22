#!/bin/sh
# Railway boot for the google-tasks service when it runs from the public
# node:22-alpine image instead of a GitHub-linked build.
# Start command:
#   /bin/sh -c "wget -qO /tmp/boot.sh https://raw.githubusercontent.com/PavloJedi/google-tasks-mcp/<sha>/deploy/boot-google.sh && exec sh /tmp/boot.sh <sha>"
# No secrets here: they come from Railway variables.
set -eu
REF="${1:?usage: boot-google.sh <commit-sha>}"

rm -rf /tmp/repo && mkdir -p /tmp/repo
wget -qO /tmp/repo.tgz "https://codeload.github.com/PavloJedi/google-tasks-mcp/tar.gz/$REF"
tar xzf /tmp/repo.tgz -C /tmp/repo && rm /tmp/repo.tgz
cd /tmp/repo/*/

echo "boot: installing dependencies for $REF"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
echo "boot: starting server"
exec node src/http.js
