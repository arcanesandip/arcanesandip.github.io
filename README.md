# arcanesandip.github.io

A small, self-updating portfolio site. A daily GitHub Action scans a fixed
list of pinned repos, builds a `projects.json` file with metadata and
thumbnails, and a dependency-free static frontend renders it.

Live at: https://arcanesandip.github.io

## How it works

```mermaid
flowchart TD
    A["GitHub Actions<br/>scheduled or manual"] --> B["Checkout dev<br/>Python 3.11"]
    B --> C["builder/scanner.py"]
    C --> D["GitHub API + README images"]
    C --> E["Medium RSS"]
    D --> F["projects.json + profile + WebP thumbnails"]
    E --> F
    F --> G["Commit generated data to dev"]
    F --> H["Upload artifact + deploy"]
    H --> I["GitHub Pages<br/>index.html + projects.json"]
    I --> J["public/js/app.js"]
    J --> K["Languages, projects, articles"]
    J -.->|read/write cache| L["localStorage"]
```

1. **`builder/scanner.py`** calls the GitHub API for the repos listed in
   `PINNED_REPOS`, pulls the first image out of each repo's README, and
   generates desktop (800×450) and mobile (400×225) WebP thumbnails. It
   also refreshes the profile picture, counts selected languages across
   public repositories, and imports the latest two Medium articles from
   the profile RSS feed. If Medium is unavailable, the last generated
   articles are retained. The complete payload is written to `projects.json`
   in one atomic write (temp file + `os.replace`).
2. **A GitHub Actions workflow** (`.github/workflows/`) runs the scanner
   daily (and on manual trigger), commits any changed `projects.json` /
   thumbnails back to the branch, and deploys the repo to GitHub Pages.
3. **`index.html` + `public/js/app.js`** is the frontend. If a valid cached
   payload exists, it validates and normalizes it, then immediately renders
   languages, project cards, articles, and the last-sync date while fetching
   a fresh `projects.json`. Without a valid cache, it renders the fresh data
   when available. It only re-renders when the payload changes. Dynamic text
   is escaped, external links are restricted to GitHub and Medium, and
   local-storage failures fall back to in-memory caching.

The contact modal and Formspree submission remain an independent ES module
under `public/js/`. The page uses native browser APIs and has no frontend
framework or build step.

## Project structure

```
index.html                  Entry point (served from repo root)
projects.json                Generated data consumed by the frontend
builder/
  scanner.py                 GitHub scan + thumbnail generation
  requirements.txt           Python deps (requests, Pillow)
public/
  css/
    main.css                 Imports the files below + core layout
    theme.css                Design tokens (colors, spacing, type scale)
    reset.css                Standard CSS reset
    animation.css            Keyframes: loader, stars, drift, reduced-motion
    contact.css               Contact modal styles
  js/
    app.js                    Validates and renders projects.json
    stars.js                  Ambient/shooting star effects (reduced-motion aware)
    physics.js                Randomized ambient drift (reduced-motion aware)
    email.js                  Contact modal open/close + Formspree submit
  assets/                     Profile pic, thumbnails, icons, favicons
.github/workflows/            Scheduled scan + deploy workflow
ARCHITECTURE.md               Deeper technical notes
CONTRIBUTORS.md               Authorship / AI-assisted workflow notes
TODO.md                       Known limitations, acknowledged as of v2.0.0
```

## Running it locally

```bash
git clone https://github.com/arcanesandip/arcanesandip.github.io.git
cd arcanesandip.github.io

python3.11 -m venv .venv
source .venv/bin/activate
pip install -r builder/requirements.txt

python3 builder/scanner.py       # regenerates projects.json + thumbnails

python3 -m http.server 8080      # serve from the repo root
# open http://localhost:8080
```

`scanner.py` works without a token, but GitHub's unauthenticated API limit
is 60 requests/hour. Set `GITHUB_TOKEN` in your environment to raise that
to 5,000/hour — the GitHub Actions workflow does this automatically using
the built-in Actions token.

> **Note:** the contact form submits silently in the background via
> `fetch`. That doesn't work when `index.html` is opened directly as a
> `file://` path (double-clicked) — you'll see a message explaining this
> in the modal. It works normally once served over `http://` or deployed.

## Configuration

Both live at the top of `builder/scanner.py`:

- `USERNAME` — the GitHub account to scan.
- `PINNED_REPOS` — list of repo names to include on the site. Only repos
  in this list are added to `projects.json`.

## Deployment

The updated workflow runs with Python 3.11 and supports manual dispatch and
a daily schedule once promoted to the default branch. It checks out `dev`,
regenerates `projects.json` and thumbnails, commits generated changes only
to `dev`, and publishes the site to GitHub Pages. The Pages source is
configured to use `dev`; no build step is required because the site is
static HTML/CSS/JS.

The scheduled workflow definition on the unchanged `main` branch still has
its previous behavior and writes to `main`. Do not dispatch that version;
the safe `dev`-targeting workflow must be intentionally promoted to `main`
before the scheduled run is migrated.

## Known limitations

See `TODO.md` for the full list. The notable ones:

- Thumbnails are regenerated on every scanner run, even if the source
  README image hasn't changed.
- If an individual repo's image fetch/processing fails, that repo is
  still included (just without a thumbnail) — this is an intentional
  partial-success tradeoff, not a bug.
- The contact modal animation has a known jitter on Firefox.
- `index.html`'s CSP allows `'unsafe-inline'` for scripts/styles; tightening
  this is a future hardening candidate.

## Credits

Built through an AI-assisted workflow — see `CONTRIBUTORS.md` for details
on authorship and how each collaborator (human and AI) contributed.
