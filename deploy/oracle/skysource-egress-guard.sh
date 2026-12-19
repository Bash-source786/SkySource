#!/usr/bin/env bash
set -euo pipefail

APP_NETWORK="${SKYSOURCE_DOCKER_NETWORK:-skysource_default}"
SHELL_NETWORK="${SKYSOURCE_SHELL_NETWORK:-skysource-agent-egress}"
READY_FILE="/opt/skysource/data/.egress-guard-ready"
rm -f "$READY_FILE"

# Create the dedicated egress-only network with inter-container communication disabled.
if docker network inspect "$SHELL_NETWORK" >/dev/null 2>&1; then
  ICC="$(docker network inspect "$SHELL_NETWORK" --format '{{index .Options "com.docker.network.bridge.enable_icc"}}' 2>/dev/null || true)"
  if [[ "$ICC" != "false" ]]; then
    docker network rm "$SHELL_NETWORK" >/dev/null
    docker network create --driver bridge --opt com.docker.network.bridge.enable_icc=false "$SHELL_NETWORK" >/dev/null
  fi
else
  docker network create --driver bridge --opt com.docker.network.bridge.enable_icc=false "$SHELL_NETWORK" >/dev/null
fi

APP_SUBNET=""
for _ in $(seq 1 60); do
  APP_SUBNET="$(docker network inspect "$APP_NETWORK" --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}' 2>/dev/null || true)"
  if [[ -n "$APP_SUBNET" ]]; then break; fi
  sleep 2
done
SHELL_SUBNET="$(docker network inspect "$SHELL_NETWORK" --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}')"
if [[ -z "$APP_SUBNET" || -z "$SHELL_SUBNET" ]]; then
  echo "SkySource Docker networks are not ready." >&2
  exit 1
fi

# Agent shell containers may reach public package registries and GitHub, but
# cannot reach the app network, cloud metadata, host/private IP ranges, or
# the host Docker API. They do not share a network with the backend.
iptables -N SKYSOURCE-EGRESS 2>/dev/null || true
iptables -F SKYSOURCE-EGRESS
iptables -A SKYSOURCE-EGRESS -s "$SHELL_SUBNET" -d "$APP_SUBNET" -j DROP
iptables -A SKYSOURCE-EGRESS -s "$SHELL_SUBNET" -d 169.254.0.0/16 -j DROP
iptables -A SKYSOURCE-EGRESS -s "$SHELL_SUBNET" -d 10.0.0.0/8 -j DROP
iptables -A SKYSOURCE-EGRESS -s "$SHELL_SUBNET" -d 172.16.0.0/12 -j DROP
iptables -A SKYSOURCE-EGRESS -s "$SHELL_SUBNET" -d 192.168.0.0/16 -j DROP
iptables -A SKYSOURCE-EGRESS -s "$SHELL_SUBNET" -d 100.64.0.0/10 -j DROP
iptables -A SKYSOURCE-EGRESS -s "$SHELL_SUBNET" -d 198.18.0.0/15 -j DROP
iptables -A SKYSOURCE-EGRESS -j RETURN
iptables -C DOCKER-USER -j SKYSOURCE-EGRESS 2>/dev/null || iptables -I DOCKER-USER 1 -j SKYSOURCE-EGRESS
iptables -C INPUT -s "$SHELL_SUBNET" -j DROP 2>/dev/null || iptables -I INPUT 1 -s "$SHELL_SUBNET" -j DROP
install -d -o 10001 -g 10001 -m 0750 /opt/skysource/data
cat > "$READY_FILE" <<EOF
app_network=$APP_NETWORK
app_subnet=$APP_SUBNET
shell_network=$SHELL_NETWORK
shell_subnet=$SHELL_SUBNET
EOF
chown 10001:10001 "$READY_FILE"
chmod 0644 "$READY_FILE"
