#!/bin/sh
# Writes argent.config.json from the container's environment when it starts:
#   JELLYFIN_URL   fills in the server address on the sign-in page
#   TMDB_API_KEY   gives everyone trending films and series in Top 10
# With neither set, the file is left alone (the built-in one, or one you mounted).
set -eu

config=/usr/share/nginx/html/argent.config.json

if [ -z "${JELLYFIN_URL:-}" ] && [ -z "${TMDB_API_KEY:-}" ]; then
  exit 0
fi

if [ -e "$config" ] && [ ! -w "$config" ]; then
  echo "argent: $config is read-only, so JELLYFIN_URL and TMDB_API_KEY are ignored" >&2
  exit 0
fi

# Backslashes and quotes are the only characters that need escaping in these values.
escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

printf '{ "defaultServerUrl": "%s", "mediaBar": { "lock": [] }, "tmdbApiKey": "%s" }\n' \
  "$(escape "${JELLYFIN_URL:-}")" "$(escape "${TMDB_API_KEY:-}")" > "$config"
echo "argent: wrote $config from the environment"
