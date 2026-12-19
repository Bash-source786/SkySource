#!/usr/bin/env bash
set -euo pipefail

ROOT=/opt/skysource
ENV_FILE="$ROOT/.env"
DNS_ENV=/etc/skysource/duckdns.env

if [[ ! -f "$ENV_FILE" ]]; then
  echo "SkySource has not completed first boot. Check cloud-init status first." >&2
  exit 1
fi

read -rp "DuckDNS subdomain (without .duckdns.org) [skysource]: " SUBDOMAIN
SUBDOMAIN="${SUBDOMAIN:-skysource}"
if [[ ! "$SUBDOMAIN" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]]; then
  echo "Invalid subdomain. Use lowercase letters, numbers and hyphens." >&2
  exit 1
fi

read -rsp "DuckDNS token: " TOKEN
printf '\n'
if [[ ! "$TOKEN" =~ ^[A-Fa-f0-9-]{20,64}$ ]]; then
  echo "The DuckDNS token format is invalid." >&2
  exit 1
fi

read -rp "ACME email for TLS certificate notices: " ACME_EMAIL
if [[ -z "$ACME_EMAIL" || "$ACME_EMAIL" != *@*.* ]]; then
  echo "Enter a valid email address for certificate notices." >&2
  exit 1
fi

DOMAIN="$SUBDOMAIN.duckdns.org"
install -d -m 0700 /etc/skysource
umask 077
cat > "$DNS_ENV" <<EOF
DUCKDNS_SUBDOMAIN=$SUBDOMAIN
DUCKDNS_TOKEN=$TOKEN
EOF
chmod 0600 "$DNS_ENV"

cat > /usr/local/sbin/skysource-duckdns-update <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
source /etc/skysource/duckdns.env
curl --fail --silent --show-error --get \
  --data-urlencode "domains=$DUCKDNS_SUBDOMAIN" \
  --data-urlencode "token=$DUCKDNS_TOKEN" \
  --data-urlencode "ip=" \
  https://www.duckdns.org/update
EOF
chmod 0750 /usr/local/sbin/skysource-duckdns-update

cat > /etc/systemd/system/skysource-duckdns.service <<'EOF'
[Unit]
Description=Update SkySource DuckDNS address

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/skysource-duckdns-update
EOF

cat > /etc/systemd/system/skysource-duckdns.timer <<'EOF'
[Unit]
Description=Refresh SkySource DuckDNS address

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min
Persistent=true

[Install]
WantedBy=timers.target
EOF

python3 - "$ENV_FILE" "$DOMAIN" "$ACME_EMAIL" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
domain, email = sys.argv[2], sys.argv[3]
lines = [line for line in path.read_text().splitlines()
         if not line.startswith(("SKYSOURCE_DOMAIN=", "ACME_EMAIL="))]
lines.extend([f"SKYSOURCE_DOMAIN={domain}", f"ACME_EMAIL={email}"])
path.write_text("\n".join(lines) + "\n")
path.chmod(0o600)
PY

systemctl daemon-reload
systemctl enable --now skysource-duckdns.timer
DNS_RESULT="$(/usr/local/sbin/skysource-duckdns-update)"
if [[ "$DNS_RESULT" != "OK" ]]; then
  echo "DuckDNS did not confirm the update: $DNS_RESULT" >&2
  exit 1
fi
cd "$ROOT"
docker compose -f docker-compose.yml -f deploy/oracle/compose.override.yml up -d
echo
echo "DNS update requested. Allow DNS propagation, then visit https://$DOMAIN"
echo "Caddy will obtain HTTPS automatically once the DNS record points to this VM."
echo "Keep $ENV_FILE and $DNS_ENV private. This deployment is single-owner only."
