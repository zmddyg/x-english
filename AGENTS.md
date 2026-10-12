# Working on X English

This is a personal iPhone Safari userscript for learning English on X, with
opt-in IEEE Spectrum and English Wikipedia article pilots. The source and
installation artifact is `x-english.user.js`; keep it self-contained, without
requiring a backend or build step just to install it.

## Start here

- Read `docs/dots-handoff.md` and `docs/architecture.md`.
- `npm ci`, then `npm run dev` opens a mock-only frontend playground on port 4173.
- The playground loads the real script. Its toolbar and GM mock never ship in
  the installed userscript. Do not use real API keys there.

## Preserve product behavior

- Keep original page text intact. Use Range offsets and native highlights; do not
  copy the paragraph into another word-picking panel.
- Keep word cards on the document scrolling plane, preserving placement. Never
  animate `top`, `left`, `bottom`, or marker coordinates to follow scrolling.
- The word card has no pointer triangle. Keep its source highlight and spacing.
- Springs belong to floating surfaces. Repeated word queries use a small content
  transition; disclosure heights do not overshoot. Respect reduced motion.
- Article picking survives paragraphs, scrolling and temporarily hidden cards
  until explicitly closed or the article changes.
- Keep each article pilot separately opt-in. Wikipedia is limited to English
  article reading pages plus the curated Main Page prose on `en.wikipedia.org`
  and `en.m.wikipedia.org`. Main Page sources are manual-only; exclude
  citations, references, infoboxes, navigation, editing and hidden sections.
  Only intercept eligible inline prose links during active word picking; keep
  normal navigation and section controls working. After enabling Wikipedia, enter
  original-text picking directly. An offscreen but identified article source
  may start a Wikipedia reading session; no source must show a waiting/unsupported state,
  not silently open reading control. Do not auto-expand or fetch
  hidden/full articles, or widen site matching to arbitrary websites.
- UI-only actions do not call AI. Preserve contextual caching, in-flight request
  sharing, budgets and manual retries. Automatic free-model failover is an
  explicitly requested product feature from 0.20.0, enabled by default through
  `autoFallback` and controlled in settings. From 0.21.0, use saved official
  GLM/Groq/OpenRouter profiles, explicitly confirmed Mistral free-mode profiles,
  and the separately opt-in Kilo anonymous pool. A custom endpoint or non-allowlisted
  primary uses the original single-service path. Freeze each job's routing policy
  and use each route's own endpoint and key. Preserve provider/model cache identity,
  serial transport, account-wide quota/auth cooldowns and actual-attempt metering.
  Only an explicit, structured model-specific rate limit may cool one model;
  ambiguous rate limits and account/organisation limits must cool the account.
  No background probes, keepalive, paid-model discovery or request prefetching.
  Kilo models must be verified free, zero-priced, general text models from its
  public catalog, cached for 24 hours. Refresh metadata only when needed or from
  the settings button; a failed refresh waits at least five minutes. Catalog GETs
  are not AI calls and must not increment inference usage. All Kilo models share
  the IP quota, including when a Key is present; Mistral limits may be shared by
  an organisation. Do not treat models or additional keys as independent accounts.
  Prefer a route from another provider before extra models from the same provider;
  normal failover is bounded to eight actual attempts per task. Preserve the
  separately enabled GLM retry tail. No account creation, desktop OAuth or server
  is required by the installed userscript; paid DeepSeek is not in the free pool.
- GLM fast mode is opt-in from reading control only. Try ready fallback routes
  before same-service retries; preserve optional retry windows (30/60/120 seconds,
  default 60) or explicit continuous retries. A retry waits 0.3–0.5 seconds after
  eligible failure, longer when required by the provider. Stale/hidden consumers,
  disabling the mode, non-retryable errors and daily automatic limits still stop
  retries; never duplicate an active request. Keep routing controls out of word cards.
- Render model output as text, not HTML. Never commit real credentials, personal
  reading data, full test traces or local configuration.
- Manual favorites are explicitly requested from 0.22.0. Save the selected
  occurrence, original paragraph, source link/title and already available result
  in `xenglish.saved.v1`, separately from the seven-day query cache. No automatic
  query history, automatic saving, expiry or eviction. Dedupe only exact
  context/term/offset identities; keep different contexts separate without AI
  semantic merging. Saving, searching, notes, manual mastered status, recall,
  export and import must make no AI or catalog requests. Preserve uncertainty
  labels; manual mastered status is not a model assessment of vocabulary level.
- Keep the favorite control quiet and at least 44 px, available once a definition
  is ready. Collection access belongs in the launcher and reading control. Recall
  begins with the original context and reveals the saved meaning on demand; no
  streaks, daily assignments or spaced-repetition scheduling in this version.
- Collection storage/export contains no credentials, config, cache or usage.
  Validate complete imports before writing; merge additions without overwriting
  existing notes/status, cap at 2,000 entries and 4 MiB, and fail without dropping
  records. Never report a failed write as a durable save. Reread before serialized
  per-tab mutations, but do not claim cross-tab atomicity. Keep JSON backup usable
  on iPhone and describe it as an explicit local backup, not cloud sync.
- Check 320 px, light/dark, shortened Safari viewports and accessibility modes.
- IPA must come from independently checked dictionary data, never AI output,
  old query caches or imported favorite fields. Ignore those phonetic values and
  do not ask models to generate them. Explicit single-word lookup with phonetics
  enabled may fetch only that exact form from Cambridge (primary) or Free
  Dictionary API (fallback), without passage text or credentials. Render meaning
  without waiting. Do not infer lemmas or inflections; leave ambiguous / missing
  readings blank, including unresolved heteronyms. Dialect labels require source
  evidence; keep source URL / title / aria metadata. AI POS remains labelled as AI.
- Cache dictionary data separately in `xenglish.pronunciation.v1`: at most 1,000
  forms, successful data 180 days, confirmed missing forms 24 hours, temporary
  failures five minutes. Favorite browsing reads this cache only, without a fresh
  dictionary request. Export no dictionary cache and write an empty phonetic field
  in portable favorite records; restored favorites regain IPA only from existing
  local dictionary data or a later explicit word lookup. Preserve the exact
  Cambridge-checked forms for spoof and peripheral, not guessed derivatives.

## Validation and delivery

Install engines once: `npx playwright install --with-deps webkit chromium`.

- Run `npm run check` for syntax, versions and documentation links.
- For frontend edits, run `npm run test:ui`; add relevant touch/article/quota/cache
  specs when behavior changes. Run the full suite for broad changes.
- For collection changes, run `npm run test:saved` and the relevant UI tests.
  Cover persistence failures, malformed imports, merge preservation, exact-context
  dedupe and zero-request offline reading; do not use personal reading data.
- Reproduce bugs with meaningful regression tests, not assertions that merely
  repeat arbitrary CSS values.
- Generate review examples with `npm run preview` or `npm run preview:glass`.
  Keep outputs in ignored `artifacts/`; curate selected examples into docs/assets.
- State actual test limits: desktop WebKit and mocks do not establish iPhone
  frame rate, native selection behavior or real model quality.
- Keep userscript metadata/runtime, package/lock and test GM versions aligned.
  UI changes should not bump cache/schema revisions or clear stored results.

Avoid unrelated mass formatting and framework rewrites. Update handoff and
architecture docs when entry points or development commands change.
