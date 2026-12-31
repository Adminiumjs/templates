# Adminiumjs/templates

This is the catalog's site templates for Adminium. A template is a site to start from: a site
app as data, which a remix copies into a new app of someone's own. Each folder in
`templates/<slug>/` is published, once it is merged, as the add-on `template-<slug>`. To send
one, read CONTRIBUTING.md.

## How it works

| File | Does |
|---|---|
| `.github/workflows/review.yml` | Runs on `pull_request` with a read-only token and no secret. It runs the path guard (`scripts/guard.mjs`), then reviews the folder offline on the pinned engine (`scripts/review.mjs`) |
| `.github/workflows/review-trusted.yml` | Runs on `workflow_run` after Review, and when the `author-confirmed` label changes. It uses this repository's code from main and reads the pull request only through the API. It reviews the folder again, puts the shots under `review-shots/`, posts one comment with every author string fenced, and sets the status **`templates/review`** (`scripts/trusted-review.mjs`) |
| `.github/workflows/publish.yml` | Runs on a push to main that changes a template folder. Each changed folder is staged with a generated `manifest.json`, its pictures re-encoded, checked with `adminium template check --catalog`, packed, uploaded to `downloads.adminium.dev/add-ons/<key>/` and read back. It then makes the listing's shots from that package and commits `RELEASES.json` (`scripts/publish.mjs`) |
| `.github/workflows/test.yml` | Runs this repository's own tests |
| `templates.lock.json` | Pins the engine by version, commit and sha512. A template needs no app package, so nothing else is pinned. `scripts/update-lock.mjs` refreshes it: a person reads the diff and commits it |
| `scripts/offline.sh` | Runs a step in its own network namespace with loopback only (Linux runners) |

### What a review runs

On one folder, staged as the package it would be (manifest made, version `0.0.0`):

1. **The shape check** the website's upload runs (`scripts/lib/template-package.mjs`): only the
   files a template package holds, pictures by their bytes, the caps.
2. **The upstream fonts** (`scripts/lib/upstream.mjs`): each `site/fonts/*.woff2` against the
   upstream file its `site/fonts/SOURCES.txt` line names. This is the only step with the network.
   A font whose maker publishes no static woff2 has no upstream file to equal: a maintainer compares
   it with its upstream source by hand and lists its exact bytes in `fonts-cleared.json`.
3. Offline, in a network namespace with loopback only:
   - **the pictures re-encoded** (`scripts/reencode.mjs`, `scripts/lib/reencode.mjs`): decoded
     and encoded again with sharp, the same format, no metadata, at most 8192 pixels on a side
     and 5 MiB; a sample row's hash of a picture follows it;
   - **`adminium template check --catalog --json`**;
   - **the shots and axe** (`scripts/shoot.mjs`): `adminium template preview` started in the
     same namespace, then every page of the site in Chromium at 1280×800, 834×1112 and 390×844,
     light and dark, and once in Arabic when the site has it; axe on each page in every frame.
     A serious or critical violation must be fixed.

The steps run with an environment that holds no token. The report is `out/report.json`
(`adminium-templates-review/1`, at most 64 KB) with the shots in `out/shots/`.

Engine 0.3.95's `template preview` starts its server without the dashboard build, so its site
pages answer "Not built". Until the engine serves them, `scripts/lib/site-front.mjs` serves the
site's page from the pinned engine's own bundle on the loopback, as the engine's `sites/serve.ts`
does, and passes every other request to the preview. It is used only when the preview answers 503.

### Vendored files

- `scripts/lib/package-reader.mjs` and `scripts/lib/template-package.mjs` are copied, byte for
  byte, from adminium-website's `server/lib/` at commit `72e6209` (the commit that added the
  template shape check). The website's upload, the private check, this review and the publish
  all read and pack a template with them. `test/vendored.test.mjs` pins their sha256.
- `scripts/lib/reencode.mjs` is the same file in `Adminiumjs/templates-check`; the same test pins
  it.
- `scripts/lib/r2.mjs` and `scripts/lib/ledger-row.mjs` are vendored from `Adminiumjs/add-ons`
  (AGPL-3.0-only, as their headers say).

Everything else here is MIT.

## Owner setup (once)

1. **Create the public repository** `Adminiumjs/templates` from this folder.
2. **Actions settings:**
   - allow GitHub's own actions only;
   - give the default workflow token read access;
   - require approval for workflows from first-time contributors.
3. **Labels:** add `author-confirmed`.
4. **Branch rules on main:**
   - require a pull request and the status `templates/review`;
   - let deploy keys past it: the publish job pushes its `RELEASES.json` commit with the write
     deploy key in the secret `TEMPLATES_LEDGER_DEPLOY_KEY`;
   - no force pushes.
5. **Variables and secrets** (organization or repository):
   - Downloads, as granted to `Adminiumjs/add-ons`: variables `R2_ACCOUNT_ID` and `R2_BUCKET`;
     secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (write-once Object Read & Write).
   - Review shots: variables `REVIEW_SHOTS_BUCKET` and `REVIEW_SHOTS_BASE_URL`; secrets
     `REVIEW_SHOTS_ACCESS_KEY_ID` and `REVIEW_SHOTS_SECRET_ACCESS_KEY`. The token may write
     `review-shots/` only. The domain sends `X-Robots-Tag: noindex`, and a lifecycle rule expires
     the objects. Until these are set, the shots are only in the run's artifact.
   - Listing shots: variables `LISTING_SHOTS_BUCKET` and `LISTING_SHOTS_BASE_URL`; secrets
     `LISTING_SHOTS_ACCESS_KEY_ID` and `LISTING_SHOTS_SECRET_ACCESS_KEY`. Their addresses go into
     each `RELEASES.json` row as `shots`, and as `listing` the pictures the template's page on
     adminium.dev shows: 1920×1200 and 640×400, WebP (`scripts/listing.mjs`). A run by hand makes the
     ones that are missing.
   - The deploy key: secret `TEMPLATES_LEDGER_DEPLOY_KEY`.
6. **adminium.dev:** add a row for this repository to `mkt.release_sources` with kind `add-on`.
   The site's release sync then reads `RELEASES.json` within 15 minutes.

## Moving to a new engine

```sh
npm install --prefix engine --save-exact --ignore-scripts @adminiumjs/adminium@<version>
node scripts/update-lock.mjs --engine-commit <the release tag's commit>
npm test
```

## Trying a review on a Mac

There is no network namespace on a Mac. With the engine installed (`npm ci --prefix engine`) and
its browser (`engine/node_modules/.bin/playwright install chromium`):

```sh
TEMPLATES_LOCAL_RUN=1 node scripts/review.mjs test/fixtures/corner-cafe
```

`TEMPLATES_LOCAL_RUN=1` runs the steps with the network. It is refused wherever `CI` or
`GITHUB_ACTIONS` is set, so a runner never takes it.

## Tests

```bash
npm ci --prefix engine --ignore-scripts
npm test
```
