# Oracle Always Free deployment path

This is a low-cost hosting option for a **single-owner private runtime**, not a public multi-tenant release. Do not expose this runtime to strangers: the current backend uses one shared bearer token and is not yet a secure public SaaS.

## Why this option

Oracle's Always Free allowance currently includes up to 2 Ampere A1 OCPUs and 12 GB RAM, plus 200 GB of block-volume storage in the tenancy's home region. It is enough to test a small ARM64 Docker host with SkySource and a compact local model. Always Free capacity is not guaranteed in every region.

Official limits and sign-up details:
- [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/)

Important caveats:
- Oracle may reclaim an Always Free VM if CPU, network and (for A1) memory usage all remain below its stated thresholds over a seven-day period.
- Most users need a phone number and payment card to verify an Oracle account. Oracle says the card is not charged unless the account is upgraded; do not upgrade or provision paid resources.
- Capacity errors can prevent an Always Free VM from being created.
- This is one shared VM, not one VM per agent. The bootstrap builds an isolated per-agent shell/browser container image; the containers remain resource-limited and share the VM's finite CPU/RAM budget.
- The 2 OCPU/12 GB limit is shared by the entire account. Stay inside the Always Free labels and quotas.

## Provisioning outline

1. Create an Oracle Cloud Free Tier account yourself. Select the home region carefully; Oracle Always Free compute must be provisioned in that region.
2. Create an Ubuntu ARM64 VM using the **VM.Standard.A1.Flex Always Free shape**, allocating no more than 2 OCPUs and 12 GB RAM. Do not select a paid shape or upgrade the account.
3. Allocate a boot volume within the Always Free storage allowance and assign a public IPv4 address.
4. In the VCN security list or network security group, allow inbound TCP 22 from your own IP only, and TCP 80/443 from the internet. Do not open port 8000 or 11434.
5. Paste `cloud-init.yaml` from this folder into the instance's cloud-init/user-data field when creating the VM. It installs Docker, clones SkySource, builds the per-agent sandbox image and starts the local runtime. The initial model and Chromium downloads can take a while.
6. SSH into the VM and run `sudo /opt/skysource/deploy/oracle/setup-duckdns.sh`. The script asks for a DuckDNS subdomain and token, updates DNS, and configures Caddy to obtain HTTPS automatically.
7. Keep the bearer token in `/opt/skysource/.env` private. The browser will ask for it when you first use the app.

## Address

The intended free hostname is `skysource.duckdns.org`, if available. DuckDNS subdomains are free; the setup script lets you enter a different available name. DuckDNS requires a free account and token. Caddy obtains and renews the TLS certificate after DNS points at the VM.

- [DuckDNS](https://www.duckdns.org/)
- [DuckDNS update API](https://www.duckdns.org/spec.jsp)
- [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

## Runtime details

- Docker Compose runs SkySource and Ollama. The bootstrap also builds a separate image used for per-agent shell and browser containers.
- Each cloud agent gets a shell container on a dedicated egress-only Docker network and a separate browser container on the private Compose network. The host firewall blocks shell-container access to the app network, host services, RFC1918 ranges and cloud metadata, disables communication between agent shell containers, and allows public package registries and GitHub. The browser service has a per-agent token, persistent profile, public-URL and WebSocket filtering, no host port and no Docker socket. Both containers run as an unprivileged user with memory/CPU/PID limits. The firewall readiness flag is required before account-mode terminal/browser actions are enabled.
- The backend container receives the host Docker socket so it can create these isolated containers. Keep the API private behind Caddy/HTTPS and keep the image updated; never mount the Docker socket into an agent container.
- The model defaults to `qwen3:1.7b` to fit the small free ARM host more comfortably. A larger model may be slower or exceed available memory.
- Data is persisted in `/opt/skysource/data` and the Ollama Docker volume.
- Shell approvals remain enabled.
- The app binds to loopback on port 8000; Caddy is the only public web entry point.
- The bootstrap starts in private single-owner token mode. To enable account mode later, set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `/opt/skysource/.env`, configure the Supabase Auth redirect allowlist for the final HTTPS hostname, then restart the stack. Account mode validates user sessions and scopes projects/settings by owner. Keep the public hostname private until that configuration and the full deployment smoke tests are complete.

## Update

```bash
cd /opt/skysource
git pull --ff-only
docker compose -f docker-compose.yml -f deploy/oracle/compose.override.yml up -d --build
```

Back up `/opt/skysource/data`, `/opt/skysource/.env`, and the Docker volume before updates. Do not publish the bearer token or DuckDNS token.
