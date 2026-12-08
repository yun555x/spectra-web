# Named tunnel plus your own domain: a recognizer address that never changes

## Why this is needed

Measured on 2026-10-19 from a campus network in mainland China:

| Domain | Direct access from China |
|---|---|
| `*.trycloudflare.com` (quick tunnel) | blocked (DNS resolves, IP layer does not) |
| `workers.dev` | blocked |
| `www.cloudflare.com` and custom domains | works normally |

Attaching the tunnel to **your own domain** therefore gives an address that is both permanent and
directly reachable.

## Three steps

### Step 1: buy a domain (about ¥9–30 for the first year; real-name registration required in China)

Any of these work:

- **Alibaba Cloud (Wanwang)**: `wanwang.aliyun.com`, search for `.top`, `.xyz` or `.icu`, often
  ¥9–15 for the first year.
- **Tencent Cloud**: `dnspod.cloud.tencent.com`, similar prices.
- **NameSilo or Cloudflare Registrar**: no real-name requirement, transparent pricing in USD, and
  access from China is about the same.

> `.top` and `.xyz` are the cheapest; `.com` runs ¥55–70 a year. Avoid suffixes that require an ICP
> filing before DNS resolves: the DNS will live at Cloudflare, with no server in mainland China.
>
> Chinese registrars require **real-name verification** (upload an ID; usually 30 minutes to one
> working day).

### Step 2: add the domain to Cloudflare (the free plan is enough)

1. Sign in at `dash.cloudflare.com`, choose **Add a site**, and enter the domain.
2. Select the **Free** plan.
3. Cloudflare scans the existing DNS records; choose **Continue**.
4. It gives you two nameservers such as `xxx.ns.cloudflare.com`; set them at your registrar.
5. Back in Cloudflare, choose **Done, check nameservers** and wait for the status to become
   **Active** (usually 10 minutes, at most 24 hours).

### Step 3: configure the tunnel

Double-click `setup-named-tunnel.cmd` and enter `ocr.your-domain.com` when prompted. The script
performs five steps:

```
[1/5] check Cloudflare authorisation  (skip if already authorised; otherwise open a browser)
[2/5] create the tunnel spectra-ocr
[3/5] bind DNS: ocr.your-domain.com -> tunnel
[4/5] write ~/.cloudflared/config.yml and config/tunnel-*.txt
[5/5] start the daemon and write the address back to the shared cloud table
```

The recognizer address is then **permanently fixed** at `https://ocr.your-domain.com/predict`.

## Autostart

Run `install-autostart.cmd` to enable it and `uninstall-autostart.cmd` to remove it. When the
daemon finds `config/tunnel-name.txt` and `config/tunnel-url.txt`, it switches from a quick tunnel
to the named one (`cloudflared tunnel run spectra-ocr`).

## Verify

```bash
curl https://ocr.your-domain.com/health     # should return {"status":"ok"}
```

The recognizer settings in the website should then show **● Online**; otherwise paste a structure
screenshot and try.

## Fallback: a free domain

If cost is the only obstacle, DigitalPlat FreeDomain (`dpdns.org`) is free and supports Cloudflare
nameservers. Such domains can be reclaimed without notice, so they are unsuitable for sharing with
others over the long term.
