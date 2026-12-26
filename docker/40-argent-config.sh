#!/bin/sh
# Sets Argent up from the container's environment when it starts:
#   JELLYFIN_URL     fills in the server address on the sign-in page
#   TMDB_API_KEY     gives everyone trending films and series in Top 10
#   JELLYSEERR_URL   lets everyone request titles through Jellyseerr: the address this
#                    container reaches it at. nginx passes /seerr/ on to it.
# The first two go in argent.config.json. With none set, that file is left alone (the
# built-in one, or one you mounted).
set -eu

config="${ARGENT_CONFIG:-/usr/share/nginx/html/argent.config.json}"
proxy="${ARGENT_SEERR_CONF:-/tmp/argent-seerr.conf}"

rm -f "$proxy"
requests=false
if [ -n "${JELLYSEERR_URL:-}" ]; then
  address="${JELLYSEERR_URL%/}"
  # It goes into nginx's configuration, so only what an address is made of.
  if printf '%s' "$address" | grep -Eq '^https?://[][A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$'; then
    # Looked up as requests come in: nginx wouldn't start at all while Jellyseerr is down.
    resolver="$(awk '$1 == "nameserver" { print ($2 ~ /:/) ? "[" $2 "]" : $2; exit }' "${ARGENT_RESOLV:-/etc/resolv.conf}" 2>/dev/null || true)"
    # Without a path of its own, proxy_pass sends the rewritten one on, properly escaped.
    origin="$(printf '%s' "$address" | sed -E 's|^(https?://[^/]+).*|\1|')"
    cat > "$proxy" <<CONF
location /seerr/api/v1/ {
    ${resolver:+resolver $resolver valid=30s;}
    set \$seerr "$origin";
    rewrite ^/seerr(/.*)\$ ${address#"$origin"}\$1 break;
    proxy_pass \$seerr;
    proxy_set_header Host \$proxy_host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_ssl_server_name on;
    proxy_read_timeout 30s;
}
CONF
    requests=true
    echo "argent: requests go to Jellyseerr at $address"
  else
    echo "argent: JELLYSEERR_URL isn't a web address, so it's ignored" >&2
  fi
fi

if [ -z "${JELLYFIN_URL:-}" ] && [ -z "${TMDB_API_KEY:-}" ] && [ "$requests" = false ]; then
  exit 0
fi

if [ -e "$config" ] && [ ! -w "$config" ]; then
  echo "argent: $config is read-only, so it wasn't changed. Set defaultServerUrl, tmdbApiKey and jellyseerrProxy in it yourself." >&2
  exit 0
fi

# Backslashes and quotes are the only characters that need escaping in these values.
escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

printf '{ "defaultServerUrl": "%s", "mediaBar": { "lock": [] }, "tmdbApiKey": "%s", "jellyseerrProxy": %s }\n' \
  "$(escape "${JELLYFIN_URL:-}")" "$(escape "${TMDB_API_KEY:-}")" "$requests" > "$config"
echo "argent: wrote $config from the environment"
