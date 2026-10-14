# Local frontend playground

Run `npm run dev` (or `node dev/server.js`) and open <http://127.0.0.1:4173>.
For a cloud preview use `npm run dev -- --host 0.0.0.0 --port 4173`; `HOST` and
`PORT` environment variables are also supported. There are no additional runtime
dependencies. Stop with Ctrl+C.
The development preview allows embedding inside a cloud workbench's iframe;
outbound connections remain restricted to the preview's own origin.

The preview loads **the actual `x-english.user.js`**, backed by the tweet and
article fixtures in `tests/`. Edit that script and save: the preview reloads when
its modification time changes. Disable auto-refresh to inspect an in-progress
animation. The separate dev toolbar never ships inside the userscript.

Available states: word/phrase cards, automatic recommendations, the reversible
reading menu (`scene=launcher`), article
selection, article word card, home/settings, saved uses (`scene=saved`), loading, HTTP 429, and an unknown
meaning. Switch between 320/390/430 px, light/dark/system, and simulated reduced
motion. “Complete waiting” resolves the loading state's held mock responses;
otherwise the production request timeout still applies. Open a standalone
preview for browser responsive tools. Query parameters make states shareable,
for example `/preview?scene=article-word&theme=light&motion=reduce`.

The saved scene starts with three original local records, including a personal
note, one familiar use and one already requested example. Browse, search, recall,
edit notes and exercise backup controls without a model request. Word scenes also
support deliberate bookmarking. The mock rewrites only fixture post permalinks
to their X addresses before the script starts, so production source validation
stays strict. Fixture links still never navigate externally. Saved records, like
all preview storage, reset on reload; they are not your phone's collection.

`npm run preview:collection` captures the production collection list, detail,
recall and related control surfaces with fixture data, plus a normal-speed
navigation recording. Set `XENGLISH_CAPTURE_ENGINE=chromium` to select Chromium.
Outputs and source hashes are saved in ignored `artifacts/library-design-review/`;
curate only the images needed for documentation, with their provenance.

All model requests end in `dev/mock.js`. It contains a small, deliberate
vocabulary; other selected words return “meaning unknown” instead of a made-up
definition. The public Kilo model-directory GET is also mocked with three free
text-model fixtures, so settings and anonymous-pool routing can be exercised.
Metadata resolves independently of the held loading scene and is counted separately
in `window.__xenglishPreview.catalogRequests`; the toolbar's simulated-request count
continues to count inference only. Other GET addresses return a fixed local error.
Values are stored in memory only. Reloading resets settings, cache, and both request
counts. Do not enter a real API Key. The mock has no real-network
fallback, and the development server's CSP blocks external connections. No X
login or API quota is required. Only an explicit public-file allowlist is served;
project secrets and arbitrary filesystem paths are not exposed.

Forced theme and reduced motion use **dev-only** matchMedia/CSSOM overrides.
This previews the production states but is not a substitute for OS accessibility
testing. Desktop browser blur, touch emulation, native selection, viewport size,
and FPS do not prove iPhone Safari behavior. Finish interaction and performance
QA on the actual phone. Existing Playwright tests remain the regression suite.
