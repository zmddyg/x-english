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

## Word-card layout from 0.30.0

Keep the primary toolbar to the translation icon, example action, phrase picking
and an ellipsis named `更多学习操作`. After generation, the example action toggles
`收起例句` / `查看例句` locally; do not regenerate on disclosure. Expand secondary
learning actions inline beneath the toolbar: `读原句`, plain recommendation reason
and inline `标记偏好` choices. Avoid stacked default action rows. Keep `词典义`
independent and Chinese disclosures scoped to their own content. Preserve more-panel
and example visibility on settings/sentence returns without new requests. Retain
the header, document-plane anchor and 0.29.0 radial launcher.

## Saved headwords from 0.30.1

Use the shared forward-inflection validation for `qu` consonant counting,
`quiz / quizzes` doubled z in plurals/third-person forms, and British doubled l.
Main-card and gloss saves must confirm durable storage before optional dictionary
recovery of missing or surface-equal lemmas. Reuse already checked cached evidence
in save snapshots; bounded unique dictionary recovery remains available with IPA
disabled and never adds AI calls. Old surface-equal lemmas remain eligible for the
explicit library enrichment in its lower disclosure. Browsing, search and import
must not start enrichment. Preserve ambiguous forms, lexical adjectives, phrases,
original term/context/offset/identity, notes/mastery and independently checked IPA.
Explicit main-card dictionary disclosure may use a validated contextual lemma or
checked cached evidence. If unavailable, resolve bounded unique headword evidence
through lookupSavedLemma before requesting that exact reference headword. Keep
phrases, ambiguous forms and lexical adjectives intact. Show the resolved headword
in the existing source row only; add no buttons or explanatory rows. Capture the
resolved headword across settings/sentence returns and restore from cache only.
Header IPA remains tied to the exact selected surface form.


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
  normal navigation and section controls working. After enabling either pilot,
  enter original-text picking directly when a source is identified. An offscreen article source
  may start a Spectrum or Wikipedia reading session; no source must show a waiting/unsupported state,
  not silently open reading control. Do not auto-expand or fetch
  hidden/full articles, or widen site matching to arbitrary websites.
- From beta.3, inline Wikipedia formula nodes are explicit `[formula]` gaps
  with barriers, not reasons to discard surrounding English. Do not read hidden
  TeX, cross the gaps in phrase/sentence selection, or automatically screen these
  incomplete contexts. Block math stays excluded; preserve actual DOM offsets.
  Article viewport clipping must respect measured known fixed/sticky edge chrome,
  leave native buttons clickable and restore reading after dismissal. Avoid
  scanning all page nodes or per-token hit-testing to discover occlusion.
  Keep markers/cards on the document plane and retain X's existing edge rules.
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
- Keep the default filename `x-english.user.js`, stable update/download URLs
  and storage keys. Userscripts scopes GM data by filename, not release version.
  Preserve an already-renamed installation's existing filename during updates;
  changing back to the default needs an explicit backup and restore.
  Persist config through `persistConfig`: never overwrite after a failed read,
  reject a stale baseline and verify the durable write before reporting success.
  Settings backups explicitly contain credentials and replace the entire config;
  keep them separate from credential-free favorite backups. Never copy either
  real backup into source, previews, logs or webpage localStorage.
  When adding future preferences, keep existing version 1 settings backups
  importable with explicit defaults or a migration; never require retyping keys.
- Manual favorites are explicitly requested from 0.22.0. Save the selected
  occurrence, original paragraph, source link/title and already available result
  in `xenglish.saved.v1`, separately from the seven-day query cache. No automatic
  query history, automatic saving, expiry or eviction. Dedupe only exact
  context/term/offset identities; keep different contexts separate without AI
  semantic merging. Saving, searching, notes, manual mastered status, recall,
  export and import must make no AI or catalog requests. Preserve uncertainty
  labels; manual mastered status is not a model assessment of vocabulary level.
- From 0.24.0-beta.1, show already available English glosses first, with Chinese
  on demand; keep Chinese-only legacy results usable without a new request.
  Collection browsing also leads with English, folding the meaning/example
  translations separately. Continuous manual recall follows a snapshot of all
  matching IDs and criteria, skipping removed or newly nonmatching records.
  Reset answers per entry; never infer mastery or add scheduling. Dirty notes
  require an explicitly labelled save-and-continue action, and a failed write
  must keep the current entry and input. These local paths start no requests.
- From beta.2, gloss may propose a complete continuous fixed expression containing
  the clicked occurrence. Validate exact surrounding text, word boundaries and
  length; use its full range for title, highlighting and favorites. Invalid
  proposals become unknown rather than attaching phrase meaning to a word.
  Keep single-word legacy caches; never invent phrase IPA or a single-word lemma.
  Sentence mode is separately explicit: tap one word to analyse its complete
  source sentence, without first requesting define. Keep the word floating shell,
  document-plane anchor and original-text highlights; no full-article modal.
  Validate ordered exact source fragments, bounded modifiers, sentence size and
  prose barriers. Unverifiable structure is a cached unknown, not a reason to
  retry providers. Transport failures retain normal routing. Preserve cancellation,
  sentence-specific cache identity, actual usage and settings/word return state.
- From 0.23.0, a word looked up inside an AI definition or example can also be
  bookmarked directly from the one-line gloss. Save its exact selected sentence
  and offsets, original page provenance, generated source kind and parent term.
  Label generated context clearly; never present it as quoted page text. Keep a
  single gloss, without nested cards. Saving uses the existing result only: a
  Chinese-only cached gloss remains usable and savable without an extra AI call
  or an invented English definition. A deliberate save with a validated different
  headword may fetch that exact headword's independent IPA, honoring the phonetic
  toggle, cache and in-flight sharing; it must not reuse an inflected form's IPA
  for a different displayed headword. Library browsing still starts no requests.
- The user also requested dictionary headwords in favorites: keep an optional
  validated `lemma` separately from the original selected `term` and offsets.
  A same-call define/gloss lemma proposal needs contextual POS and a valid
  inflection relationship; preserve lexical adjectives, names, phrases and
  ambiguous forms. Never change the original sentence, selected span or identity
  to force a headword. Display the headword with the original form available.
  Existing entries may be enriched only through an explicit user action using
  dictionary evidence, not an automatic AI batch or unverified stemming.
- From 0.27.0, dirty favorite returns (including recall completion) save durably before leaving; failures retain inputs and explicit saves lock editing/repeated operations. Search Enter applies and blurs except during IME composition. Long presses >=600 ms suppress compatibility clicks without swallowing native selection or real keyboard actions. Missing-Key define/gloss/sentence may read only the exact current-primary cache identity after cacheReady, with no GET; misses still guard. Preserve seven-day identity and independent IPA for normally configured explicit queries. Restore card-body scroll after finishing its height disclosures, never move source-page scroll or request AI for view restoration.
- From 0.26.0, saved encounters match only exact saved forms or validated usable lemmas in existing visible reading sources. Exclude an original occurrence only when context text and offsets both match; never infer same sense. Skip ordinary links and let range/sentence selection win. Local recall, navigation and settings return make no AI/dictionary requests or history writes; only explicit current-context lookup queries. Preserve the default-on independent toggle and version 1 config migration.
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
  without waiting. Do not infer an IPA from a lemma or inflection; leave ambiguous / missing
  readings blank, including unresolved heteronyms. Dialect labels require source
  evidence; keep source URL / title / aria metadata. AI POS remains labelled as AI.
- Cache dictionary data separately in `xenglish.pronunciation.v1`: at most 1,000
  forms, successful data 180 days, confirmed missing forms 24 hours, temporary
  failures five minutes. Favorite browsing reads this cache only, without a fresh
  dictionary request. Explicit user-triggered collection enrichment is the
  exception: verify supported headword candidates with dictionary evidence, look
  up exact single-word headwords serially, dedupe and honor cache/backoff, allow stopping,
  and stop starting new forms when the view changes or closes. Never start a batch
  on opening the library, on search, on import or in the background. No AI or
  catalog calls are needed. Show stored contextual POS, or a uniquely supported
  dictionary POS with its distinct source label; never guess missing labels.
  Export no dictionary cache and write an empty phonetic field
  in portable favorite records; restored favorites regain IPA only from existing
  local dictionary data or a later explicit word lookup. Preserve the exact
  Cambridge-checked forms for spoof and peripheral, not guessed derivatives.

## Validation and delivery

From 0.29.0, the four launcher options are 48 px icon-only circles orbiting the
54 px Aa control. Keep names in ARIA/title and visually hidden labels; do not
restore wide visible pills. The default quarter arc adapts to known viewport
edges on opening, with full-sized compact targets when space is shallow.
Animate only X/Y transform and opacity on the reversible shared clock; retire
the open layout on resize. Keep the transparent gaps noninteractive, preserve
hold-release suppression and expose no additional AI/network activity.

From 0.28.1, capture viewport/root/body offsets before the first modal scroll
lock, retain that snapshot through nested modal views and restore on leaving
modal mode. Keep original overflow axes/priorities. A body/full-URL change,
reopening or user input retires delayed restoration; never impose an old
article position on a new destination. Focus wrapping may scroll only the
modal's own body, without moving the source page.

Cambridge's `.pr.dsense` is ordinary dictionary content, not a phrase barrier;
retain exact headword and explicit phrase/idiom/runon exclusions. Missing IPA
must not block lexical meanings. Empty lexical cache must join live requests;
ignore only unmarked legacy empty records, preserving positive records and
all AI/config cache identities. Failure-only manual retry may bypass an empty
lexical record, never a positive cache or active shared request. No auto-retry.

From 0.28.0, keep the launcher a stable 54 px circle. Tap enters picking;
hold opens its icon-and-label menu, and the same circle becomes × to dismiss.
Keep keyboard/context-menu access and hold-release click suppression. Translation
icons retain independent disclosure state, accessible names and 44 px targets;
do not restore long visible Chinese-toggle labels or narrow the gloss text with
side-by-side controls. The main word card's explicit `词典义` disclosure shows
sourced general English senses/POS separately from contextual AI meanings.
Opening may request the exact word, or from 0.30.1 a validated headword as
described above, through the existing shared dictionary layer; initial cache hits and settings/sentence returns read local data only.
No AI dictionary text, invented Chinese/etymology, phrase-to-word substitution or
new cache identity. A lexical fallback must retain verified Cambridge IPA.

From 0.25.0, dictionary senses may ground new explicit define/gloss requests in
the same completion. Preserve exact headwords, bounded preparation, shared GETs
and live-consumer fallback; lexical reference never verifies contextual meaning
or supplies AI IPA. Personal feedback belongs to displayed result.sense, not the
unverified selection hint; do not suppress every meaning of a known word or
invalidate raw caches to recalibrate. Related uses remain hidden with recall
answers. Study exports use current filtering, exact occurrence highlights and
trusted cached IPA only, with CSV formula protection and escaped Anki HTML.
JSON restoration backups retain their existing behavior; feedback backup is
separate, credential-free and additive.

Re-encounter primary actions stay in the sheet's `floatingActions`, outside its
scrolling body, with no additional backdrop. `cancelRequest` must clear this
area when leaving the local card. Keep source/navigation visible above the old
context, and clip snippets at whitespace without altering the selected range.

The user explicitly requests only necessary validation. Run `npm run check`,
`git diff --check` and the smallest meaningful scenarios for the changed paths.
For the 0.24.0 article work, focus on inline formula boundaries/offsets and manual-only behavior,
section source lifecycle, actual native edge-button taps and reading recovery,
and date-abbreviation sentence extraction. Earlier collection/free-pool work need not be
rerun without a new reason. Do not run blanket UI/full suites or capture matrices
by default, or add artificial tests to increase counts. Broaden only when an
unresolved issue warrants it. This scope takes precedence over general command
examples below. Describe observed behavior and actual iPhone limits instead of
using test counts as evidence of quality.

Install engines once: `npx playwright install --with-deps webkit chromium`.

- Run `npm run check` for syntax, versions and documentation links.
- For frontend edits, run `npm run test:ui`; add relevant touch/article/quota/cache
  specs when behavior changes. Run the full suite for broad changes.
- For collection changes, run `npm run test:saved` and the relevant UI tests.
  Cover persistence failures, malformed imports, merge preservation, exact-context
  dedupe and zero-request offline reading; do not use personal reading data.
- For headword or dictionary changes, run `npm run test:lemma`,
  `npm run test:pronunciation` and relevant browser specs. Preserve evidence,
  ambiguous forms, original spans, old backups and zero automatic enrichment.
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
