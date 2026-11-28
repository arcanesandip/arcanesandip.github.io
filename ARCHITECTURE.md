# ARCHITECTURE

## 1. UNIFIED EXECUTION LAYOUT

```text
builder/scanner.py
  ├─ fetch GitHub repo list (unauthenticated REST v3)
  │     GET https://api.github.com/users/arcanesandip/repos
  │
  ├─ for each pinned repo
  │     ├─ fetch README content from raw.githubusercontent.com
  │     ├─ parse markdown/img tags for first image URL
  │     ├─ download image + convert/resize to WebP
  │     └─ collect metadata fields
  │
  ├─ fetch up to two Medium posts from the profile RSS feed
  ├─ count configured languages across public repositories
  ├─ assemble payload {
  │       profile_img,
  │       projects: [ { name, description, url, stars, language, tags, images }, ... ],
  │       languages: [ { name, count }, ... ],
  │       articles: [ { title, url, published_at, summary }, ... ],
  │       updated_at
  │     }
  │
  ├─ write JSON atomically:
  │     temp = NamedTemporaryFile(dir=repo_root, suffix='.tmp')
  │     json.dump(output, temp)
  │     fsync(temp)
  │     os.replace(temp, projects.json)
  │
  └─ result: projects.json (Medium articles retained from prior data if RSS is unavailable)

public/js/app.js
  ├─ initialize the ambient starfield and zero-G element drift
  │     skip decorative motion when prefers-reduced-motion is enabled
  ├─ read cached payload safely (localStorage or in-memory fallback)
  ├─ parse and normalize the payload
  │     validate required arrays and fields
  │     allow HTTPS GitHub / Medium URLs and local asset paths only
  ├─ render valid cached profile, languages, projects, articles, and sync date
  │
  ├─ fetch fresh ./projects.json
  │     if ok -> parse + normalize -> compare against cached payload
  │     if changed -> cache when possible + rerender all content
  │     if fail and no valid cache -> render section-specific offline errors
  │
  └─ renderLanguages(), renderProjects(), renderArticles()
         escape dynamic text and attributes before template insertion
         keep links and image paths within their permitted origins
```

## 2. FAIL (Defensive Isolation & Robustness Boundaries)

### Automation error boundaries
- **Primary origin:** `scanner.py` GitHub repo fetch.
- **Failure modes:** network timeout, DNS failure, API 403, malformed JSON, missing repo schema.
- **Current defensive behavior:** `try/except RequestException` catches transport failures. Non-OK HTTP responses print a message and return before JSON processing.
- **Gap identified:** the implementation currently does not call `sys.exit(1)` on fatal pipeline failures. Without explicit process abort, the workflow may continue with stale assets or leave `public/assets` updated while `projects.json` remains stale.
- **Operational model:** `v2.0.0` embraces a resilient partial-success model for asset processing: non-critical image fetch/resizing failures are tolerated and logged, while the main data payload remains available.
- **Recommended hard boundary:** on any fatal branch-level failure after image processing begins, call `sys.exit(1)` before asset mutation to prevent out-of-sync state.

### LocalStorage sandboxing
- **Isolation:** both `getItem` and `setItem` are guarded because private browsing and restrictive environments can throw.
- **Fallback:** an in-memory cache preserves the latest payload when local storage is unavailable or full. A valid cached payload remains visible if the network sync fails.

### XSS neutralization
- **Text and attributes:** `escapeHTML()` normalizes `&`, `<`, `>`, `"`, and `'` before dynamic values are inserted into templates.
- **URL boundaries:** project links are restricted to HTTPS GitHub URLs, article links to HTTPS Medium URLs, and images to local assets or approved GitHub image hosts.
- **Schema handling:** malformed entries are skipped with a warning; invalid top-level payloads are rejected before rendering.

### Runtime recovery
- **Cache fallback:** a valid cached payload stays visible when `projects.json` cannot be fetched or validated.
- **Offline state:** without a valid cache, the project, language, and article sections each display an offline message.
- **Storage failure:** rendering continues with the in-memory fallback if browser storage cannot be read or written.

## 3. SCALE (Structural Bounds & Computational Metrics)

### Ingestion Calls
| Component | Current Bound | Limit | Notes |
|---|---|---|---|
| GitHub repo list | single unauthenticated call | 60 requests/hour | unauthenticated REST v3 limit; if GH_TOKEN is added, limit becomes 5,000 requests/hour per token |
| README fetch loop | up to 2 requests per pinned repo | depends on `PINNED_REPOS` size | with 10 repos, up to 20 README fetches; at 100 repos, 200 README fetches; unauthenticated limit is the bottleneck |
| image downloads | 0-2 downloads per pinned repo | network+CPU bound | full image decode/resize for every run; this scales poorly with repo count |

### Array Rendering
- **Current cost profile:** each renderer maps its array into a single template string and assigns it once to its container.
- **DOM overhead:** work and resulting DOM scale linearly with project/article count. The current payload is deliberately limited to three projects and two articles.

### Data Footprint constraints
| Payload | Current Size | Growth risk | Recommendation |
|---|---|---|---|
| `projects.json` | few KB for 3 repos | can exceed MB if descriptions or tag arrays grow | limit repo descriptions to 512 chars; avoid embedding large image payloads directly |
| Cached JSON | browser localStorage | browser quota varies by origin | guarded read/write; degrade to memory-only fallback if unavailable |
| Image assets | WebP thumbnails | CPU-heavy resize for each pipeline run | cache generated thumbnails and skip reprocessing if source unchanged |

## 4. AGE (Long-Term Structural Durability & Code Decay)

### REST API v3 fragility
- **Critical keys:** `name`, `html_url`, `stargazers_count`, `language`, `topics`, `description`.
- **Durable assumption:** GitHub v3 currently returns these keys for public repos.
- **Fragility vector:** changes to default branch names, repo default branch detection, or deprecation of raw.githubusercontent.com paths.
- **Hard requirement:** if GitHub shifts API versions, verify endpoint contracts and update fetch logic to use explicit `application/vnd.github.v3+json` headers or migrate to GraphQL/
  newer REST versions.

### Zero-dependency frontend durability
- **Confirmed:** `public/js` uses only native ES modules plus browser DOM APIs.
- **Language assumptions:** `fetch`, `localStorage`, `URL`, `Intl.DateTimeFormat`, DOM APIs, and native ES modules.
- **Zero-dependency risk:** browser privacy modes may break `localStorage`; this is a compatibility risk, not a library risk.
- **Future check:** if browser engines remove inline module support or private browsing semantics change, validate that only these native APIs are used.

### Operational durability
- `requirements.txt` pins runtime versions but does not pin file hashes.
- `update_data.yml` uses tagged actions (`@v4`, `@v5`) which is stable, but action behavior can still shift.
- `index.html` still contains `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`, which adds long-term maintenance debt for CSP hardening.

## Summary
This document defines the current architecture as a simple producer/consumer pipeline with an automated ingestion engine, an atomic JSON drop target, and a validated vanilla browser hydration layer. The most material weaknesses are:
- incomplete hard process aborts in `builder/scanner.py`
- guest-rendering scale risks when repo arrays grow beyond tens of entries
- future API decay risk in hard-coded GitHub REST schema keys
