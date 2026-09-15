# WAHA on a VPS — server, TLS, firewall

Detailed walkthrough for §3 of `docs/production-deploy.md`. About 30 minutes
end to end. Commands assume **Ubuntu 24.04 LTS**; adjust package manager
elsewhere.

By the end: `https://waha.uselabel.io` answering only over TLS, with the WAHA
port unreachable from the internet.

---

## 1. Provision the box

| Sessions | Spec | Hetzner | Rough cost |
|---|---|---|---|
| Getting started (<20) | 2 vCPU / 4 GB | CX22 | ~€4/mo |
| ~100 | 4 vCPU / 8 GB | CX32 | ~€8/mo |
| ~500 | 8 vCPU / 32 GB | CX52 | ~€30/mo |

Those are the GOWS numbers from the feasibility doc. Start small — resizing is
a reboot, and you will learn your real per-session cost from live sessions
rather than from a table.

Pick **Ubuntu 24.04**, add your SSH key at creation (not a password).

### DNS

An `A` record for `waha.uselabel.io` → the VPS IPv4. Do this **first** — Caddy
issues the certificate by proving control of the name, so it must resolve
before §4. Check it has propagated:

```bash
dig +short waha.uselabel.io
```

---

## 2. Harden the server

```bash
ssh root@<vps-ip>

apt update && apt upgrade -y

# Work as a non-root user from here on.
adduser --disabled-password --gecos "" label
usermod -aG sudo label
rsync --archive --chown=label:label ~/.ssh /home/label

# Unattended security updates — this box is internet-facing and will outlive
# your attention span for patching it.
apt install -y unattended-upgrades
dpkg-reconfigure -f noninteractive unattended-upgrades
```

Disable password logins and root SSH:

```bash
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl restart ssh
```

⚠️ **Open a second terminal and confirm `ssh label@<vps-ip>` works before
closing this one.** If the key copy failed, that setting locks you out and the
only way back is the provider's rescue console.

---

## 3. Install Docker

Official repository, not the distro package (which lags badly):

```bash
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker label
newgrp docker

docker --version && docker compose version
```

---

## 4. Run WAHA

```bash
sudo mkdir -p /opt/labelcrm && sudo chown label:label /opt/labelcrm
cd /opt/labelcrm
```

Copy `docker-compose.yml` from this repo (scp, or paste it). Then:

Generate a fresh key — never reuse one that has appeared in a file, a chat, or
this repo's history:

```bash
openssl rand -hex 24
```

```bash
export WAHA_API_KEY=<the value you just generated>

cat > .env <<EOF
# Container listens on 3000 internally; published to loopback only.
WAHA_PORT=3000
WAHA_BIND=127.0.0.1
WAHA_API_KEY=$WAHA_API_KEY
WAHA_DASHBOARD_ENABLED=false
# What WAHA writes into media.url on webhook events (Spec 8 §13.2).
WAHA_BASE_URL=https://waha.uselabel.io
EOF
chmod 600 .env

docker compose up -d waha
docker compose logs -f waha
```

The compose file also turns on media download, keeps received files for a
day (`WHATSAPP_FILES_LIFETIME=86400`, instead of WAHA's 180-second default)
and puts them on the `waha-media` volume. The app copies every file into
Supabase Storage within seconds, so that volume is a buffer, not an archive —
it does not need backing up. See "Media" in `docs/waha-setup.md`.

Wait for it to report ready, then confirm **on the box**:

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "X-Api-Key: $WAHA_API_KEY" \
  http://127.0.0.1:3000/api/sessions
```

`200` = WAHA is healthy. `401` = the key in `.env` doesn't match what you're
sending.

### The loopback bind is the security control

`WAHA_BIND=127.0.0.1` is not cosmetic. **Docker publishes ports by inserting
iptables rules that are evaluated before ufw's**, so a container published as
`3000:3000` stays reachable from the internet even with `ufw deny 3000` — a
trap that has exposed a lot of databases. Binding to loopback is what actually
closes it. Caddy still reaches WAHA over `127.0.0.1`.

Verify from **your laptop**, not the box:

```bash
curl -m 5 http://<vps-ip>:3000/api/sessions    # must hang or refuse
```

If that returns anything, stop and fix the bind before continuing.

---

## 5. TLS with Caddy

WAHA speaks plain HTTP. Without a proxy the API key — an admin credential for
every tenant session — travels in clear.

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

```bash
sudo tee /etc/caddy/Caddyfile > /dev/null <<'EOF'
waha.uselabel.io {
    reverse_proxy 127.0.0.1:3000

    # WAHA holds long-lived connections; don't cut them short.
    request_body {
        max_size 50MB
    }

    log {
        output file /var/log/caddy/waha.log
        format json
    }
}
EOF

sudo systemctl reload caddy
sudo journalctl -u caddy -f     # watch the certificate get issued
```

Caddy obtains and renews the certificate automatically. From **your laptop**:

```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -H "X-Api-Key: $WAHA_API_KEY" \
  https://waha.uselabel.io/api/sessions
```

`200` = done. `502` = Caddy is up but WAHA isn't (check `docker compose ps`).
Certificate errors = DNS hadn't propagated when Caddy first tried; `sudo
systemctl restart caddy` after `dig` looks right.

---

## 6. Firewall

Order matters — **allow SSH before enabling**, or you lock yourself out:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp     # required: Caddy renews certificates over HTTP
sudo ufw allow 443/tcp
sudo ufw --force enable
sudo ufw status verbose
```

Port 3000 needs no rule — it isn't published externally at all (§4). Leaving
80 open is not optional: closing it breaks certificate renewal, and you find
out 90 days later when the certificate silently expires.

### Optional: restrict to Vercel

Only Vercel needs to reach this host. Vercel's egress IPs aren't stable on all
plans, so **verify yours before relying on this** — a wrong allowlist takes
WhatsApp down for every customer. The API key plus TLS is already the primary
control; treat IP restriction as defence in depth, not a substitute.

---

## 7. Back up the sessions volume

This volume holds **every customer's WhatsApp pairing**. Lose it and all of
them must re-scan a QR code — the single worst failure mode of this setup.

```bash
sudo tee /usr/local/bin/waha-backup.sh > /dev/null <<'EOF'
#!/bin/bash
set -euo pipefail
DEST=/opt/labelcrm/backups
mkdir -p "$DEST"
STAMP=$(date +%F-%H%M)
docker run --rm \
  -v labelcrm_waha-sessions:/data:ro \
  -v "$DEST":/backup \
  alpine tar czf "/backup/waha-sessions-$STAMP.tar.gz" -C /data .
# Keep 14 days.
find "$DEST" -name 'waha-sessions-*.tar.gz' -mtime +14 -delete
EOF
sudo chmod +x /usr/local/bin/waha-backup.sh

echo "0 4 * * * root /usr/local/bin/waha-backup.sh" | sudo tee /etc/cron.d/waha-backup
```

Confirm the volume name first — Compose prefixes it with the directory:

```bash
docker volume ls | grep waha
```

Run it once by hand and check the archive is non-trivial in size. **Copy these
off the box** (S3, Backblaze, anywhere else) — a backup that only exists on the
machine it protects isn't one.

---

## 8. Day-two operations

```bash
cd /opt/labelcrm

docker compose ps                 # is it up
docker compose logs -f waha       # live logs
docker compose restart waha       # restart, sessions survive
docker compose down               # stop; volume persists
```

**Upgrading** — the tag is pinned on purpose:

```bash
# 1. back up first
/usr/local/bin/waha-backup.sh
# 2. edit the image tag in docker-compose.yml
docker compose pull && docker compose up -d
# 3. re-test the connect flow immediately
```

WhatsApp protocol changes are the usual cause of breakage, so never bump the
tag and walk away.

**Monitoring** — the app already polls this for you every 15 minutes
(`/api/cron/waha-health`), and reports to Sentry when the server is
unreachable. To check by hand:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://www.uselabel.io/api/cron/waha-health
```

`summary.needsUser` is the number of customers who must re-scan a QR.

---

## Checklist

- [ ] DNS resolves `waha.uselabel.io` to the VPS
- [ ] SSH works as `label`, root + password login disabled
- [ ] `docker compose ps` shows waha healthy
- [ ] `http://<vps-ip>:3000` refuses from outside
- [ ] `https://waha.uselabel.io/api/sessions` returns 200 with the key
- [ ] ufw active: 22, 80, 443 only
- [ ] Backup cron installed, one archive verified and copied off-box
- [ ] `WAHA_BASE_URL=https://waha.uselabel.io` set in Vercel
- [ ] `WAHA_BASE_URL=https://waha.uselabel.io` also in the box's `.env`, and
      `docker compose up -d` run after pulling the media settings
- [ ] `supabase db push` done for `20260915150000_whatsapp_media_storage.sql`
      (creates the `whatsapp-media` bucket)

Then continue at §4 of `docs/production-deploy.md`.
