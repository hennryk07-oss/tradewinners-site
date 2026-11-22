# No-cost OCI deployment (Python engine)

This guide prepares the Python engine for an Oracle Cloud Infrastructure (OCI) Always Free VM. It does not create cloud resources or configure secrets automatically.

## Cost boundary

Use only OCI **Always Free** resources in the tenancy's home region. Oracle currently lists up to 2 OCPUs and 12 GB RAM of Ampere A1 compute (1,500 OCPU-hours and 9,000 GB-hours monthly), plus up to 200 GB total block-volume storage. The Always Free compute capacity must be created in the home region. If OCI offers only a paid shape, asks you to upgrade to Pay As You Go, or displays a charge, stop and do not accept it.

The previously selected home region is South Africa Central (Johannesburg). Choose an ARM-based Ampere A1 shape only if the console marks the selected resources as Always Free eligible. Capacity is not guaranteed.

## 1. Create the VM

In OCI Console:

1. Open **Compute → Instances → Create instance**.
2. Select the home region **South Africa Central (Johannesburg)**.
3. Choose Ubuntu 22.04 or 24.04, **aarch64/ARM64**.
4. Choose `VM.Standard.A1.Flex` and stay within the Always Free allocation (at most 2 OCPUs and 12 GB memory across the tenancy).
5. Keep boot/block volume within the Always Free allowance. Do not select paid add-ons.
6. Add your SSH public key and create the instance.
7. In the VCN security list, allow SSH (TCP 22) only from your own IP. Do not open port 8000. The Cloudflare Tunnel connector makes an outbound connection.

If A1 capacity is unavailable, do not switch to a paid shape. Retry later or stop.

## 2. Install Docker on the VM

Connect over SSH, then run:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=arm64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Sign out and back in, then confirm `docker compose version`.

## 3. Copy the engine files

Copy the repository's `engine/` directory to the VM (for example with `scp -r engine ubuntu@VM_IP:~/tradewinners-engine`) or check out the repository on the VM. Then:

```bash
cd ~/tradewinners-engine
```

Create a private `.env` file with a random key generated on the VM using `openssl rand -hex 32`:

```dotenv
TRADEWINNERS_ENGINE_API_KEY=REPLACE_WITH_RANDOM_SECRET
TRADEWINNERS_DERIV_APP_ID=351cxvdGd2hNjSeFppaO4
```

Do not commit or share `.env`. The compose file mounts SQLite at `/var/lib/tradewinners/tradewinners.sqlite3` in a persistent Docker volume. Back up this volume before upgrades.

## 4. Connect through Cloudflare Tunnel

A named public-application Tunnel requires a domain managed by your Cloudflare account. If you have one:

1. In Cloudflare Dashboard, open **Networking → Tunnels** and create a tunnel.
2. Add a **Published application** route such as `python-engine.your-domain.example` with service URL `http://engine:8000`.
3. Copy the tunnel token. Put it in the VM's `.env` as `CLOUDFLARE_TUNNEL_TOKEN=...`. Do not put it in GitHub or the repository.
4. Start both services:

```bash
docker compose --profile tunnel up -d --build
docker compose ps
docker compose logs --tail=100 engine cloudflared
```

The engine port is not published on the VM; only the Cloudflare Tunnel container can reach it on the private Compose network. Cloudflare Tunnel is available on all Cloudflare plans and uses an outbound-only connection. Keep the tunnel token private.

If you do not have a domain on Cloudflare, do not invent a permanent URL. A Quick Tunnel can provide a temporary `trycloudflare.com` URL for a short Demo connectivity test, but its hostname is temporary and must not be treated as a production endpoint.

## 5. Configure the Worker only after the engine is healthy

Check `https://YOUR_TUNNEL_HOSTNAME/health`. Expected fields include:

- `status: healthy`
- `python_buy_endpoint: true`
- `execution_unlocked: true`

Then configure the Cloudflare Worker:

- Variable `PYTHON_RISK_ENGINE_URL`: the HTTPS origin, for example `https://python-engine.your-domain.example`.
- Secret `TRADEWINNERS_ENGINE_API_KEY`: exactly the same random key configured in the engine's `.env`.

Use Worker **Settings → Variables and Secrets** or Wrangler. Cloudflare documents that variables are plaintext configuration and secrets are encrypted; the API key must be a Secret, not a variable. Changing a Worker secret deploys a new Worker version.

Do not put a Deriv token in the VM environment, compose file, or GitHub. The browser passes the selected account's short-lived token to the Worker, which forwards it server-to-server.

## 6. Verification order

1. Confirm engine health and that the tunnel is healthy.
2. Confirm the Worker can reach the engine with a protected preflight request.
3. Use a Deriv Demo account only. Verify account mode, proposal, risk rejection behavior, one BUY, contract ID, settlement refresh, and broker reconciliation.
4. Confirm a restart preserves the SQLite order ledger.
5. Only after Demo passes should the user deliberately select Real. Real remains selectable; it is not disabled.

The current risk profile may reject a $1 account because 2% of $1 is below the configured $0.35 minimum stake. Never raise the stake automatically to bypass that rule. No profit is guaranteed.

## Operations

```bash
docker compose ps
docker compose logs -f engine cloudflared
docker compose restart engine
docker compose down
```

Do not run `docker compose down -v`: that deletes the persistent order-ledger volume.
