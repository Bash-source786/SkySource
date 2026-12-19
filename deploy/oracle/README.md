# Oracle Always Free deployment path

This guide provisions the **full SkySource agent runtime** on one Oracle Always Free ARM64 VM. It is a single-host service with public account authentication and per-agent isolated execution containers. It is not a high-availability or unlimited-compute service.

## Free-host constraints

Oracle's Always Free allowance currently includes up to 2 Ampere A1 OCPUs and 12 GB RAM, plus 200 GB of block-volume storage in the tenancy's home region. Capacity is not guaranteed in every region.

- [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/)

Important caveats:
- Oracle may reclaim an Always Free VM if CPU, network and (for A1) memory usage all remain below its stated thresholds over a seven-day period.
- Most users need a phone number and payment card to verify an Oracle account. Oracle says the card is not charged unless the account is upgraded; do not upgrade or provision paid resources.
- Capacity errors can prevent an Always Free VM from being created.
- The whole service shares one VM's finite CPU/RAM budget. Limits are four concurrent runs globally, two per account, five workspaces and 20 agents per account, plus 100 MB per agent workspace. These limits are deliberate protection for a small free host.
- The default local model is Qwen 3 1.7B. It is free to run but much smaller and less capable than premium hosted models. Users can configure their own optional provider keys.

## Provision the VM

1. Create an Oracle Cloud Free Tier account yourself. Choose the home region carefully; Always Free compute must be provisioned there.
2. Create an Ubuntu ARM64 VM using the **VM.Standard.A1.Flex Always Free shape**, allocating no more than 2 OCPUs and 12 GB RAM. Do not select a paid shape or upgrade the account.
3. Allocate a boot volume within the Always Free storage allowance and assign a public IPv4 address.
4. In the VCN security list or network security group, allow inbound TCP 22 from your own IP only, and TCP 80/443 from the internet. Do not open ports 8000, 11434 or the Docker API.
5. Paste `cloud-init.yaml` from this folder into the instance's cloud-init/user-data field when creating the VM. It installs Docker, clones SkySource, builds the ARM64 agent sandbox image, starts the local model and applies the egress firewall. The first boot can take several minutes.
6. SSH into the VM and run `sudo /opt/skysource/deploy/oracle/setup-duckdns.sh`. It asks for a DuckDNS subdomain, token and certificate email, updates DNS and starts Caddy HTTPS.

## Free hostname

The intended hostname is `skysource.duckdns.org`, if available. If it is taken, choose another short `.duckdns.org` subdomain in the setup script. DuckDNS requires a free account and token.

- [DuckDNS](https://www.duckdns.org/)
- [DuckDNS update API](https://www.duckdns.org/spec.jsp)
- [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

The final hostname is not reserved until the user registers it in DuckDNS and the update returns `OK`. Caddy can issue HTTPS only after public DNS points to the VM and ports 80/443 are reachable.

## Account authentication

The bootstrap configures SkySource to use the existing Supabase project and its public publishable key. No Supabase service-role key is used. The browser supports email/password registration and sign-in; the backend validates every session against Supabase Auth and scopes workspaces, agents, tasks, approvals, events and settings to the authenticated account. Provider and GitHub tokens saved in settings are encrypted at rest.

Before users can complete email confirmation, add the final HTTPS hostname to the Supabase project's Auth URL Configuration:
- Site URL: the final `https://<your-subdomain>.duckdns.org` address.
- Redirect URLs: the same exact HTTPS origin (and, if needed, its `/**` path pattern).

The Supabase project already used by SkySource is `vemddzmdagamlvbiorvq`. Do not use a service-role key in the browser or deployment. If you later rotate the publishable key, update both `static/auth.js` and `SUPABASE_PUBLISHABLE_KEY` in `/opt/skysource/.env`.

## Runtime and isolation

- SkySource and Ollama run in the main Compose stack. The agent sandbox image is built separately.
- Each account-mode agent receives a separate shell container and a separate browser container/profile. The browser container is stopped after 15 minutes without activity to conserve free-host memory; its profile and cookies remain on persistent storage and the browser is restarted on the next action.
- Shell containers run as an unprivileged user with read-only root filesystems, no Linux capabilities, no-new-privileges, CPU/RAM/PID limits and a dedicated egress network. The host firewall blocks the app network, private IPv4 ranges and cloud metadata, and disables shell-container intercommunication. Browser containers have no host-published ports and no Docker socket; browser requests are restricted to public HTTP(S) destinations.
- The backend receives the Docker socket to create and manage these containers. This is a privileged host capability: keep the backend and images patched, keep the backend private behind Caddy, and never mount the socket into an agent container.
- Shell approvals remain enabled. Do not enable automatic approval on a public instance. Terminal working directories are stored per agent and restored between commands.
- The backend binds to loopback on port 8000; Caddy is the only public entry point.
- If the firewall readiness marker is missing or stale, cloud terminal/browser actions fail closed rather than falling back to unsandboxed host execution.

## Update and backup

```bash
cd /opt/skysource
git pull --ff-only
docker build -f deploy/sandbox/Dockerfile -t skysource-agent-sandbox:latest deploy/sandbox
docker compose -f docker-compose.yml -f deploy/oracle/compose.override.yml up -d --build
sudo systemctl restart skysource-egress-guard.service
```

Back up `/opt/skysource/data`, `/opt/skysource/.env`, `/etc/skysource/duckdns.env` and the `ollama_models` Docker volume. Keep the access token, DuckDNS token and encryption key private.
