#!/usr/bin/env bash
# Builds the deployment image, checks its settings, and requests pages from it over plain HTTP.
# Needs Docker and curl. Does not read deploy/Caddyfile. See docs/deployment.md.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=zmap-viewer:smoke
EXAMPLE=deploy/Caddyfile.example
EXAMPLE_NETWORKS='203.0.113.0/24 198.51.100.0/24'
TILED=/viewer/data/images/synthetic_map_tiled.tif
tmp=$(mktemp -d)
containers=()

cleanup() {
  status=$?
  for c in ${containers[@]+"${containers[@]}"}; do
    if [ "$status" -ne 0 ]; then docker logs --tail 20 "$c" >&2 || true; fi
    docker rm -f "$c" >/dev/null || true
  done
  rm -rf "$tmp"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

# expect <description> <expected> <actual>
expect() {
  [ "$2" = "$3" ] || fail "$1: expected '$2', got '$3'"
  echo "ok: $1"
}

# get <curl write-out format> <url> [curl options]
get() { local format=$1 url=$2; shift 2; curl -s -o /dev/null -w "$format" "$@" "$url"; }

# serve <Caddyfile>: starts a container and sets $url
serve() {
  local id
  id=$(docker run -d -p 127.0.0.1::80 -v "$1:/etc/caddy/Caddyfile:ro" "$IMAGE")
  containers+=("$id")
  url="http://$(docker port "$id" 80/tcp | head -n 1)"
  curl -s -o /dev/null --retry 20 --retry-delay 1 --retry-all-errors "$url/" || fail "the server did not start"
}

docker build -t "$IMAGE" .
docker compose config -q
docker run --rm -v "$PWD/$EXAMPLE:/etc/caddy/Caddyfile:ro" "$IMAGE" caddy validate --config /etc/caddy/Caddyfile

# The example without its global options (certificates), on plain HTTP. Its networks are reserved
# ranges, so requests from this machine are outside them; the second copy lets this machine in.
sed -e '/^{$/,/^}$/d' -e 's/^viewer\.example\.edu {/:80 {/' "$EXAMPLE" > "$tmp/outside"
sed "s#$EXAMPLE_NETWORKS#private_ranges#" "$tmp/outside" > "$tmp/inside"
grep -q '^:80 {' "$tmp/outside" || fail "no site block for viewer.example.edu in $EXAMPLE"
grep -q 'remote_ip private_ranges' "$tmp/inside" || fail "no example networks in $EXAMPLE"

serve "$tmp/inside"
expect '/ redirects' "302 $url/viewer/" "$(get '%{http_code} %{redirect_url}' "$url/")"
expect '/viewer redirects' "302 $url/viewer/" "$(get '%{http_code} %{redirect_url}' "$url/viewer")"
expect 'the page' '200 text/html; charset=utf-8' "$(get '%{http_code} %{content_type}' "$url/viewer/")"
expect 'the dataset' '200 application/json' "$(get '%{http_code} %{content_type}' "$url/viewer/data/layout.json")"

asset=$(curl -s "$url/viewer/" | grep -o '/viewer/assets/[^"]*\.js' | head -n 1) || fail 'the page names no script'
cache_control() { curl -s -o /dev/null -D - "$1" | tr -d '\r' | sed -n 's/^[Cc]ache-[Cc]ontrol: //p'; }
expect 'a script' 200 "$(get '%{http_code}' "$url$asset")"
expect 'a script is cached' 'public, max-age=31536000, immutable' "$(cache_control "$url$asset")"
expect 'the page is checked on each visit' no-cache "$(cache_control "$url/viewer/")"
expect 'a missing script' 404 "$(get '%{http_code}' "$url/viewer/assets/missing.js")"
expect 'a missing script is not cached' no-cache "$(cache_control "$url/viewer/assets/missing.js")"

curl -s -o "$tmp/whole" "$url$TILED"
tail -c +1001 "$tmp/whole" | head -c 5000 > "$tmp/expected" || true
for encoding in identity gzip; do
  code=$(curl -s -o "$tmp/part" -w '%{http_code}' -H "Accept-Encoding: $encoding" -H 'Range: bytes=1000-5999' "$url$TILED")
  expect "a range request ($encoding)" 206 "$code"
  cmp "$tmp/expected" "$tmp/part" || fail "a range request ($encoding) returned the wrong bytes"
done

serve "$tmp/outside"
for path in / /viewer /viewer/ "$asset" /viewer/data/layout.json "$TILED"; do
  expect "$path from outside the allowed networks" 403 "$(get '%{http_code}' "$url$path")"
done
echo 'All checks passed'
