# Internal deployment

Serves the viewer over HTTPS at `https://<hostname>/viewer/`, to listed networks only, from one Docker container on a virtual machine. `/` redirects to `/viewer/`. The image is built on the machine from a checkout, which needs Docker with the Compose plugin but not Node.

**This setup is for synthetic data only.** The build generates the synthetic dataset and fails if `dist/data/` holds anything else (`npm run check-synthetic-build`). It takes no build arguments, so `DATASET` or `VITE_ASSISTANT` set on the host have no effect. There is no login: anyone on a listed network can open the site. People can still drop their own folder onto the page; its files stay in their browser.

| File | What it is |
|---|---|
| `Dockerfile` | builds the viewer with Node, then copies only `dist/` into a [Caddy](https://caddyserver.com) image |
| `compose.yaml` | the one service: ports 80 and 443, certificate storage, log limits |
| `deploy/Caddyfile.example` | the web server's settings, with placeholders |
| `deploy/Caddyfile` | your copy, with the real hostname and networks (gitignored; never commit it) |

## First start

The hostname must already point at the machine. Let's Encrypt has to reach port 80 or 443 from the internet to issue a certificate, so the firewall must leave at least one open; the allowlist is applied by Caddy, not the firewall.

1. In the checkout, switch to the [release](releasing.md) to run with `git checkout vX.Y.Z`. Copy the settings, then fill in the email, the hostname and the networks after `remote_ip` (CIDR ranges, separated by spaces). Uncomment the `acme_ca` line, so that the first attempts use Let's Encrypt's staging service and do not count against its production limits.

   ```bash
   cp deploy/Caddyfile.example deploy/Caddyfile
   ```

2. Build and start, then watch the log until the certificate is obtained.

   ```bash
   docker compose up -d --build
   docker compose logs -f
   ```

3. Open `https://<hostname>/viewer/` from a listed network. The browser warns about the staging certificate. Then try from a network that is not listed, such as a phone hotspot: it must get the 403 page.
4. Check the `remote_ip` of both visits in the log. They must be the visitors' own addresses. **If they are a Docker address (`172.x`), run `docker compose down` and fix that first.** Caddy cannot tell visitors apart in that case, and listing the Docker address would let everyone in.
5. Comment out the `acme_ca` line again and restart, to get the real certificate.

   ```bash
   docker compose restart
   ```

   If the staging certificate is still served, remove the stored certificates and start again:

   ```bash
   docker compose down
   docker volume rm zmap-viewer_caddy_data
   docker compose up -d
   ```

6. Reboot the machine and check that the site comes back.

## Changing the settings

Edit `deploy/Caddyfile`, check it, and restart:

```bash
docker compose run --rm --no-deps viewer caddy validate --config /etc/caddy/Caddyfile
docker compose restart
```

An update does not change `deploy/Caddyfile`. If `deploy/Caddyfile.example` changed, copy over what you need.

## Updating

Hosts run a tagged [release](releasing.md). Fetch the tags, check out the one to run, and rebuild:

```bash
git fetch --tags
git tag --sort=-v:refname        # the releases, newest first
git checkout vX.Y.Z
docker compose up -d --build
```

Git reports a "detached HEAD", which is expected. `git describe --tags` shows which release is checked out.

The old version is served until the new image is built. If the build fails, it stays up. Certificates are in a volume and survive rebuilds. Browsers check for a new version on each visit.

To also pick up newer Node and Caddy base images:

```bash
docker compose build --pull
docker compose up -d
```

## Rolling back

Check out the earlier release and rebuild:

```bash
git checkout vX.Y.Z
docker compose up -d --build
```

## Testing changes

```bash
scripts/smoke-docker.sh
```

Builds the image as `zmap-viewer:smoke` and requests pages from it over plain HTTP on a free port of this machine: redirects, caching, range requests, and the 403 from outside the allowed networks. It uses `deploy/Caddyfile.example`, not your `deploy/Caddyfile`, and does not touch the running site. CI runs it on every pull request and push to `main`. It does not cover certificates or whether the server sees visitors' real addresses.

## Logs

```bash
docker compose logs -f --tail 100
```

Each request is a JSON line with the visitor's address (`remote_ip`), the path and the `status`. At most 3 files of 10 MB are kept, and they are removed with the container. To stop recording visits, remove `log` from `deploy/Caddyfile` and restart.

## Cleaning up

Each rebuild leaves the previous image behind. These remove untagged images and unused build cache, for everything on the machine:

```bash
docker image prune
docker builder prune
```

## If someone gets a 403

The page says that the viewer is not available from their network.

1. Ask them to connect to the VPN and reload. Some VPN profiles send only part of the traffic through the VPN, and then the site still sees their home address.
2. Find their request in the log and compare its `remote_ip` with the listed networks.
3. If the address belongs to a network that should have access, add its range to `remote_ip` in `deploy/Caddyfile` and restart.

Anyone can use the [public site](https://data-exp-lab.github.io/zmap-viewer/), which has the same synthetic dataset.

## If it does not start

- `bind source path does not exist: …/deploy/Caddyfile`: copy the example first (step 1).
- `port is already allocated` or `address already in use`: another web server on the machine is using port 80 or 443.
