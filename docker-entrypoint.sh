#!/bin/sh
set -e

PUID="${PUID:-99}"
PGID="${PGID:-100}"
DATA_DIR="${DATA_DIR:-/data}"
AUTO_TLS="${AUTO_TLS:-true}"
TLS_CERT_PATH="${TLS_CERT_PATH:-$DATA_DIR/certs/cert.pem}"
TLS_KEY_PATH="${TLS_KEY_PATH:-$DATA_DIR/certs/key.pem}"
TLS_SANS="${TLS_SANS:-}"

mkdir -p "$DATA_DIR" "$DATA_DIR/uploads" "$DATA_DIR/backups"

# Generate persistent self-signed TLS certificate on first boot when AUTO_TLS is enabled
if [ "$AUTO_TLS" = "true" ] && { [ ! -f "$TLS_CERT_PATH" ] || [ ! -f "$TLS_KEY_PATH" ]; }; then
  mkdir -p "$(dirname "$TLS_CERT_PATH")" "$(dirname "$TLS_KEY_PATH")"
  SAN="DNS:localhost,IP:127.0.0.1"
  if [ -n "$TLS_SANS" ]; then
    SAN="$SAN,$TLS_SANS"
  fi
  echo "[PairBasket] Generating self-signed TLS certificate at $TLS_CERT_PATH ($SAN)..."
  openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 3650 \
    -subj "/CN=PairBasket" \
    -addext "subjectAltName=$SAN" \
    -keyout "$TLS_KEY_PATH" \
    -out "$TLS_CERT_PATH" 2>/dev/null
  chmod 600 "$TLS_KEY_PATH"
fi

# Ensure group exists
if ! getent group "$PGID" >/dev/null 2>&1; then
  addgroup -g "$PGID" pairbasket
fi

# Ensure user exists
if ! getent passwd "$PUID" >/dev/null 2>&1; then
  adduser -D -H -u "$PUID" -G "$(getent group "$PGID" | cut -d: -f1)" pairbasket
fi

# Give the data folder to PUID:PGID, changing only what isn't already theirs: a recursive
# chown on every start rewrites every file, which is slow with many photos and backups.
find "$DATA_DIR" \( ! -user "$PUID" -o ! -group "$PGID" \) -exec chown "$PUID:$PGID" {} +

exec su-exec "$PUID:$PGID" "$@"
