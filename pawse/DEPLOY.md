# Deploying Pawse

Two separate things ship here:

1. **The extension** → the Chrome Web Store (uploaded as a `.zip`).
2. **The website** (`site/`) → any static host. These steps use **Cloudflare Pages**.

They're independent, but the website hosts the **privacy policy** that the Web Store listing has to link to, so do the site first (or at least have the privacy URL ready).

---

## Part 1 — Publish the extension to the Chrome Web Store

### What the dashboard wants

The dashboard asks for a **`.zip` with `manifest.json` at the root of the zip** (not inside a subfolder). Don't zip the repo — zip the contents of `extension/`. The `npm run package` script does exactly this.

### 1. One-time setup

- Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) with the Google account that will own the item (use a shared team account, not a personal one).
- Pay the **one-time $5 registration fee** if this account hasn't published before.

### 2. Build the zip

From the repo (the `pawse/` folder that holds `package.json`):

```bash
npm run package
```

This runs `scripts/package.sh`, which:
- reads the version from `extension/manifest.json`,
- zips the **contents** of `extension/` (so `manifest.json` is at the zip root),
- excludes dotfiles and `__MACOSX`,
- writes `dist/pawse-<version>.zip` and prints the file list so you can confirm.

Current version is in `extension/manifest.json` (`"version"`). Bump it before every new upload — the Web Store rejects a re-upload of the same version.

> No Node/npm handy? You can build the same zip manually: `cd extension && zip -r ../pawse.zip . -x ".*"`. The only requirement is that `manifest.json` sits at the top level of the zip.

### 3. Create the item and upload

1. Dashboard → **Add new item**.
2. Upload `dist/pawse-<version>.zip`.
3. Wait for it to process. If it complains about the manifest, you zipped the folder instead of its contents — rebuild with `npm run package`.

### 4. Fill in the store listing

Everything you need is in [`store/STORE_LISTING.md`](store/STORE_LISTING.md):

- **Name, summary, description** — copy from that file.
- **Category:** Developer Tools. **Language:** English.
- **Graphics:** upload `store/icon-128.png` and `store/screenshot-1280x800.png`. (The store also wants a 440×280 small promo tile; you can crop the screenshot or skip it for unlisted/private.)

### 5. Privacy practices (important for this extension)

- **Single purpose** and the **four permission justifications** — paste from `store/STORE_LISTING.md`.
- **Remote code:** answer **No** (all code is bundled).
- **Data collection:** declare **none**. Pawse collects nothing.
- **Privacy policy URL:** paste the URL where you host the policy — e.g. `https://<your-domain>/privacy.html` from Part 2, or any public copy of `store/STORE_LISTING.md`'s policy text.

> The `debugger` permission triggers a **closer review**. Keep the justification specific (it's there to pause and edit requests in one tab the user explicitly arms) and allow a few extra days.

### 6. Choose visibility

| Visibility | Who can install | Good for |
| --- | --- | --- |
| **Private** | Your Google Workspace domain, or named testers/Groups | An internal QA tool (recommended) |
| **Unlisted** | Anyone with the link; not in search | Sharing outside the org without listing |
| **Public** | Everyone; appears in search | A general release |

All three go through the same review.

### 7. Submit, then roll out

- **Submit for review.** Approval usually takes a few days.
- Once approved, share the store link, or have a Workspace admin **force-install** it: Admin console → **Chrome → Apps & extensions**, add by extension ID.

### 8. Ship an update

Bump `version` in `extension/manifest.json` → `npm run package` → upload the new zip → submit. Installed copies auto-update after approval.

### Alternative: self-hosted (enterprise-managed Chrome only)

Only if the Web Store isn't an option. Chrome installs off-store extensions **only** through enterprise policy.

1. `chrome://extensions` → **Pack extension** → choose `extension/`. Keep the generated `.pem` private key safe — every future version must be signed with the same key or the ID changes.
2. Load the `.crx` once to read its extension ID.
3. Add `"update_url": "https://tools.example.com/pawse/update.xml"` to `manifest.json` and pack again.
4. Fill in `scripts/update.xml` with the ID, the `.crx` URL and the version; host both over HTTPS.
5. Push `ExtensionInstallForcelist` (`EXTENSION_ID;https://tools.example.com/pawse/update.xml`), or `ExtensionSettings` with `installation_mode: force_installed`.

---

## Part 2 — Host the website on Cloudflare Pages

The site in `site/` is plain static HTML/CSS — no build step. Cloudflare Pages has a free tier and gives you HTTPS and a custom domain.

### 1. Prep the site before deploying

1. **Set your domain.** The pages ship with the placeholder `https://pawse.example.com` in canonical/Open-Graph URLs, `sitemap.xml` and `robots.txt`. Edit the `SITE` constant at the top of `scripts/gen-site.py` and regenerate:
   ```bash
   python3 scripts/gen-site.py
   ```
   (Or find-and-replace `pawse.example.com` across `site/` if you'd rather not run the generator.)
2. **Fill in the privacy contact** and date in `site/privacy.html`.
3. **Point the install links** (`docs.html#install`) at your Web Store listing URL once you have it.

### 2. Deploy — pick one

**Option A — Connect your Git repo (auto-deploys on push).**

1. Push this repo to GitHub/GitLab.
2. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → pick the repo.
3. Build settings:
   - **Framework preset:** None.
   - **Build command:** leave empty.
   - **Build output directory:** `pawse/site` (the repo root is the folder that contains `pawse/`; the site lives at `pawse/site`). If you deploy a repo whose root *is* the site, use `site` or `/`.
4. **Save and Deploy.** You get a `*.pages.dev` URL. Every push redeploys.

**Option B — Direct upload (no Git).**

- Dashboard: **Workers & Pages** → **Create** → **Pages** → **Upload assets** → drag in the **contents of `site/`** (so `index.html` is at the top level). Name the project and deploy.
- Or with [Wrangler](https://developers.cloudflare.com/workers/wrangler/):
  ```bash
  npm i -g wrangler
  wrangler pages deploy site --project-name pawse
  ```

### 3. Add your custom domain

Pages project → **Custom domains** → **Set up a domain** → enter `pawse.<yourdomain>` (or the apex). If the domain's DNS is already on Cloudflare, it wires the CNAME for you; otherwise add the CNAME it shows. HTTPS is automatic.

### 4. Check it

- `https://<your-domain>/` loads the home page.
- `https://<your-domain>/sitemap.xml` and `/robots.txt` resolve (needed for SEO).
- `https://<your-domain>/privacy.html` loads — **this is the URL you paste into the Web Store privacy practices** (Part 1, step 5).

### Other hosts

Same files work anywhere static: GitHub Pages (set it to serve `pawse/site`), Netlify (publish directory `pawse/site`, no build command), S3 + CloudFront, or any web server — just serve `site/` at the domain root so `/sitemap.xml` resolves.

---

## Quick reference

| Task | Command / location |
| --- | --- |
| Build the extension zip | `npm run package` → `dist/pawse-<version>.zip` |
| Listing copy & justifications | `store/STORE_LISTING.md` |
| Regenerate the site | `python3 scripts/gen-site.py` |
| Site source | `site/` (entry `site/index.html`) |
| Privacy policy page | `site/privacy.html` → host it, link from the Web Store |
| Bump version | `extension/manifest.json` → `"version"` |
