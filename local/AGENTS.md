# Price router: our additions to models.dev

This fork tracks `anomalyco/models.dev` (remote `upstream`, branch `dev`). Our work lives on the
`router` branch. Root `AGENTS.md` is upstream's; this file is ours.

## Hard rules

1. **Add only.** Never edit a file upstream owns. Our changes live only in `local/`,
   `providers/<p>/` for each `<p>` in `local/static.toml` or `local/hand.toml`, and the root files `CLAUDE.md`,
   `doppelganger.toml` and `doppelganger.config.ts`. `.gitignore` may only gain lines.
   `local/test/add-only.test.ts` enforces this. It keeps every upstream rebase free of conflicts.
   One exception: a `patch` provider in `local/static.toml` is upstream's folder, and the feed
   changes only the cost tables and its own `# Price feed:` comments there, deletes models
   the provider no longer lists, and adds a file for a priced model upstream has none for
   (also tested).
2. Never commit a secret. Files name the env var that holds a key, never the key.
3. Every price carries a source and the date it was checked.
4. The static feed writes only the providers in `local/static.toml`. Add a provider there only
   when the owner says so. A provider we write by hand, that upstream does not have, goes in
   `local/hand.toml` instead (also only when the owner says so). Without it, the add-only test
   fails, and the upstream sync stops on that test.

## Layout

| Path | What |
|---|---|
| `local/static.toml` | Providers the price feed may write (now: `sumopod`, `kenari`, the six `alibaba*`, `opencode`, `opencode-go`, `engy`, `openrouter`), and which are `patch` |
| `local/hand.toml` | Providers we write by hand (now: `9inference`): not upstream's, never written by the feed |
| `local/aliases.toml` | Lab model for a host entry that has no `base_model` and no lab file named like it |
| `local/house-models.toml` | Host models with no lab model, so no canonical id is expected |
| `local/feeds/<p>.toml` | Provider details the price list does not carry, and its name map |
| `local/example/<p>.json` | A cut of a real price list, the format reference |
| `local/script/fetch-feeds.ts` | Pulls a published price list (a feed with `[fetch]`) into `local/.feeds/<p>.json`, in USD |
| `local/script/apply-static.ts` | Applies a price list to `providers/<p>/`, validates, commits |
| `local/script/sync-upstream.sh` | Rebases `router` on `upstream/dev` (code commits only, prices written again), checks, keeps the old `router` on failure |
| `local/script/run.sh` | Runs a command in the Bun image (the host has no Bun) |
| `local/docker/Dockerfile` | The tools image: pinned Bun, git, gh, flock |
| `local/docker/k3s.Dockerfile` | The supervisor image for a cluster: the engine plus Bun, for `[prices] direct = 1` (the job script runs in the supervisor's own container, with no docker) |
| `local/docker/compose.yml` | The local site on `0.0.0.0:7311` |
| `local/script/serve.ts` | Runs upstream's own `worker.ts` over `local/.site` |
| `local/script/publish-site.sh` | Builds `packages/web/dist` and swaps it into `local/.site` |
| `local/script/canonical.ts` | Fills the `canonical_model_id` upstream leaves out for our providers (alias, else lab file name), in the built JSON |
| `local/doppelganger/` | doppelganger, installed from a release tarball (`vendor/`), and its `dg` wrapper |
| `local/doppelganger/tools/prices/` | The `prices` plugin: the `ops-price-static` and `ops-price-sync` jobs |
| `doppelganger.config.ts`, `doppelganger.toml` | Attach the plugin; the shared settings (no secrets) |
| `local/test/` | Our tests |

## Commands

```bash
# one time: build the image on the rootless daemon
DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock docker build -t models-dev-router-tools:bun1.3.0 local/docker
local/script/run.sh bun install --frozen-lockfile

local/script/run.sh bun validate                          # upstream's check
local/script/run.sh bun test local/test                   # our tests
local/script/run.sh bun local/script/apply-static.ts      # apply the static feed
local/script/run.sh bash local/script/sync-upstream.sh    # rebase on upstream
```

Upstream's full `bun test` already has failures we do not own. Gate on `bun validate` and
`bun test local/test`.

## The static feed

Two inputs per provider:

- `$PRICE_STATIC_DIR/<provider>.json` (default `~/.price-router/static/`): the provider's own price
  list, exported as is. A list of rows with `model_name`, `provider` (the route behind the host),
  `input_cost_per_1m_tokens`, `output_cost_per_1m_tokens`, `cache_read_cost_per_1m_tokens` and
  `context_length`. See `local/example/sumopod.json`. Sumopod's prices already include its
  discounts, so no discount is stored.
- `local/feeds/<provider>.toml`: what the list does not say. The API URL, the env var, the source,
  and `[map]` for a model name that does not match a lab file name.

How a row becomes `providers/<provider>/models/<model_name>.toml`:

- `base_model` is the one lab file named like the model, ignoring a route prefix (`gemini/`) and a
  host suffix (`:netra`), unless `[map]` names it. No match, or two, and the row is skipped and
  logged as `static.unmatched` on every run.
- `cost` comes from the row, rounded to 6 significant digits. A `null` cache price is left out.
- `limit.context` is written only when the row states one (not 0) and it differs from the lab's.
- When the base model reasons, `reasoning_options` is copied from a peer host (OpenCode Go
  first), and a file comment names the peer. No peer, and the row is skipped.
- The checked date is the date of the feed file.
- The provider folder mirrors the list exactly: a model removed from the list is deleted.
- When `bun validate` fails after a write, the script puts the folder back and exits non-zero,
  so the last good prices stay.

## Fetched feeds and patch providers (Kenari)

Kenari publishes its prices at `https://kenari.id/v1/models`, so nobody exports a file:

- `local/feeds/kenari.toml` has a `[fetch]` table. Each minute the static job runs
  `fetch-feeds.ts` first. It pulls a list at most once per `[prices] fetch_minutes` (default 10),
  counted from the last try, and keeps the last list when a pull fails.
- Kenari prices are micro-rupiah per 1M tokens. USD = micro_idr / 1,000,000 / rate. The rate is
  the ECB reference rate of the first day of the month (`api.frankfurter.dev`), one rate per
  month, so a daily rate move does not rewrite every file every day. A `:free` model costs 0.
  Only chat models: image, video and speech prices are not per token.
- Upstream already owns `providers/kenari/` (all costs 0, by their policy). So kenari is in
  `patch`: the feed rewrites only `[cost]` of upstream's files whose name is a Kenari id, and
  adds three `# Price feed:` lines (source, date, rate).
- A priced model that upstream has no file for gets a whole file of ours, built like a Sumopod
  file (`base_model`, a peer's `reasoning_options`, the cost). Its first line is
  `# Added by the price feed:`, so the next run writes it again whole instead of patching it.
  When upstream adds the same file later, the rebase takes upstream's file and the feed prices it.
  A model with no lab file is skipped (`static.unmatched`). A feed whose files need a per-model
  `[provider]` the list does not say sets `add = false` (OpenCode Zen and Go).
- `reasoning_options` are copied only from upstream's files, never from a file the feed wrote:
  two such files would copy from each other and flip on every run.
- Kenari's live list wins over upstream's catalog: an upstream file whose id is in none of
  Kenari's lists (the main one and each `?modality=`) is deleted (`static.retired`). A fetch where
  any list fails changes nothing. There is no limit on how many a good list deletes: a failed
  call (HTTP error, bad JSON, an empty or paged list) never gets that far, so the last list stays.
- A rebase conflict inside a price folder takes upstream's file (`sync.took_upstream`). The
  rebase writes the prices again right after. A conflict anywhere else aborts the rebase.

## Alibaba (DashScope, international)

Alibaba refuses pages asked for right after each other (HTTP 429), so the fetch waits a second between pages. Every feed's
fetch also tries again up to three times on a 429 or a 503 (`get` in `fetch-feeds.ts`).

`local/feeds/alibaba.toml` pulls `https://dashscope-intl.aliyuncs.com/api/v1/models` (every page)
with an API key, so it works like Kenari with three differences:

- The key lives in `doppelganger.secret.toml` as `[prices] dashscope_api_key`. The plugin passes it
  to the container as `DASHSCOPE_API_KEY`, by name only, so it never shows in `ps`. A missing key
  skips the feed (`fetch.skip`) and the last prices stay.
- Prices are USD already. A model needs `input_token` and `output_token` prices per 1M tokens;
  other models (image, video, speech) are not priced. The explicit cache price wins over the
  implicit one; a thinking output price that differs becomes `reasoning`; each later price range
  (`256k<Input<=1m`) becomes a `[[cost.tiers]]` entry.
- Off-peak: a few models (DeepSeek) are half price from 22:00 to 08:00 UTC+8. The list marks the
  prices but not the hours, so the hours sit in `fetch-feeds.ts` (`DASHSCOPE_OFFPEAK`, from
  Alibaba's pricing page). The minute job writes the off-peak price inside those hours and the peak
  price outside them, so the catalog shows the price that applies now; each switch is a commit.
- The key is a workspace key, and about half of upstream's folder is missing from its list. The
  owner chose the list.

## The other Alibaba providers

Each of upstream's Alibaba folders has its own feed in `local/feeds/`, all in `patch`:

| Provider | List | Key (`[prices]` in `doppelganger.secret.toml`) | What the feed does |
|---|---|---|---|
| `alibaba-cn` | `dashscope.aliyuncs.com/api/v1/models` | `dashscope_cn_api_key` (China region) | Prices, as `alibaba`; CNY converted at the ECB rate of the first day of the month |
| `alibaba-coding-plan` | `coding-intl.dashscope.aliyuncs.com/v1/models` | none, the list is public | Deletes models the plan dropped |
| `alibaba-coding-plan-cn` | `coding.dashscope.aliyuncs.com/v1/models` | none, the list is public | Deletes models the plan dropped |
| `alibaba-token-plan` | `token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/models` | `alibaba_token_plan_api_key` | Deletes models the plan dropped |
| `alibaba-token-plan-cn` | `token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/models` | `alibaba_token_plan_cn_api_key` | Deletes models the plan dropped |

- `alibaba-token-plan` sets `price_from = "alibaba"`: each listed model gets the international
  pay-as-you-go price (with its off-peak switch) times `price_factor`, because a cost of 0 would win
  every routing choice and Alibaba publishes no Credit rate per model. Models with no such price
  (image, audio) keep 0. A `price_from` feed is fetched even when its own folder is off.
- The plans are monthly subscriptions. Their lists (format `models`) carry ids only, so upstream's
  cost of 0 stays; the feed only removes what the plan no longer serves.
- A feed whose key is not set is skipped (`fetch.skip`), so it waits for its key without failing
  the job. A new key needs an `EnvSpec` in `KEY_ENVS` (`tools/prices/run.ts`) and its name in
  `local/script/run.sh`; a test checks both.

## OpenCode (Zen and Go)

`opencode` and `opencode-go` are `patch` feeds of format `models`:

- The model list (`opencode.ai/zen/v1/models`, `opencode.ai/zen/go/v1/models`, public, no key; a
  key shows only what one account has turned on) decides which of upstream's files stay.
- `opencode-go` (`price_list`) takes its prices from the same list: each model carries its own
  `cost` in USD per 1M tokens. An input override `when context > N` becomes a `[[cost.tiers]]` tier
  from N. A multiplier on weekday UTC hours is the peak price: the row is the peak price and the
  listed price is off-peak, with those hours as the peak windows. A multiplier from a date on is a
  sale that ends then, applied from that date. A cache write priced per lifetime takes the shortest
  one. The docs page (`console/go.mdx`) dropped its price table on 2026-11-17.
- `opencode` (`price_doc`) still reads OpenCode's docs source on GitHub
  (`services/site/src/docs/content/console/models.mdx`): the Markdown price table, matched to ids by
  the docs' "Model | Model ID" table. `(≤ 256K tokens)` / `(> 256K tokens)` rows become
  `[[cost.tiers]]`; `(Peak)` / `(Off-Peak)` rows become the off-peak switch with the hours the page
  states; `Free` is 0, and a sale (`~~$1.36~~ $0.68`) is its current price.
- A row or field either reader cannot read fails the whole fetch, so the last prices stay.

## Engy

`engy` is a `patch` feed of format `openrouter`: `https://api.engy.ai/v1/models` is public (no
key) and OpenRouter-shaped, prices in USD per token (`pricing.prompt`, `completion`,
`input_cache_read`), so the feed multiplies by 1,000,000. A `0` cache price means none. Upstream
already prices `providers/engy/` from the same list, so a run usually changes only the
`# Price feed:` lines. It works like Kenari: costs patched, a delisted id deleted, a new priced
model added with a peer's `reasoning_options` (no `[interleaved]` or probed controls) until
upstream adds its own file. An empty list fails the fetch.

## OpenRouter

`openrouter` is a `patch` feed of format `openrouter` with `add = false`. It reads
`https://openrouter.ai/api/v1/models?output_modalities=all` (public): every model, so a model
missing from it is deleted. `openrouterRows` maps prices as upstream's OpenRouter sync does
(`packages/core/src/sync/providers/openrouter.ts`): text and decision models only, a `-1` price
(a router) or an empty parameter list (a dead route) is left out, `internal_reasoning` is
`reasoning` for a reasoning model, a `min_prompt_tokens` override is a tier, the 1h cache write is
not read. Three differences from upstream:

- The live list wins: a tier the list no longer has is removed (upstream's sync keeps the old one).
- Time overrides (`utc_start`, `utc_end`, `utc_days`) become the off-peak switch: dearer windows
  are peak hours (`peak`), one cheaper window is the off-peak `hours`. Any other shape keeps the
  top-level price (`fetch.peak_unread`).
- Every price is the list price times `price_factor = 1.055`: OpenRouter's 5.5% fee on buying
  credits. A `price_factor` on any priced list works the same way.

Upstream adds new OpenRouter models through its own sync, so the feed never adds one. Some
prices (DeepSeek routes, `~` aliases) move often, and each move is a commit and an ntfy message.

## Sumopod (static prices, live list)

`sumopod` keeps its prices in the exported `$PRICE_STATIC_DIR/sumopod.json` (default for this
machine: `local/.static/`, gitignored). Its `[fetch]` has `static_prices = true`: the job pulls
`https://ai.sumopod.com/v1/models` (needs `[prices] sumopod_api_key`) and drops every static row
whose model that list does not have (`static.delisted`), so its file is deleted. A failed or empty
fetch changes nothing; a missing key skips the feed (`fetch.skip`) and all static rows stay.

## The upstream sync (rebase)

Every 15 minutes `sync-upstream.sh` rebases `router` on `upstream/dev`, so `router` is always
upstream's `dev` plus our commits on top:

- It replays only our code commits. Price commits (subject `chore(prices):`) are dropped, and the
  feed writes the prices again on the new base from its last fetched lists, as one
  `chore(prices): write the prices again on upstream <sha>` commit. The git history of each price
  change is gone after a rebase; the ntfy messages keep it.
- A commit that upstream already has comes out empty and is dropped.
- It builds the new history on a detached HEAD (no branch checked out) and moves `router` only
  after `bun validate`, our tests and a guard pass. The guard checks that our own files
  (`local/`, `CLAUDE.md`, `doppelganger.*`) did not change. Any failure leaves `router` as it was.
- A run that is killed half-way leaves HEAD detached. Both jobs then skip ("not on router") until
  someone runs `git checkout -f router`.
- So the price job never mixes into a rebase, never leave a change staged in this checkout: the
  feed's commit takes the whole index.

## Notifications

After each run, the plugin (`tools/prices/run.ts`, `report`) sends one ntfy message (the `[ntfy]`
settings) when something happened:

- Price changes are not sent at once. They wait in `local/.feeds/digest.json` and go out as one
  message 4 times a day (`DIGEST_HOURS_UTC` in `tools/prices/run.ts`: 06:00, 12:00, 18:00, 00:00 at
  UTC+7). Per model, the first old price to the last new price is one line, and a price that came
  back is dropped. The message is `💲 <provider>` and lines like `name: input 2→2.5, output 8→10`
  (or `new`, `removed`). A commit that changed no price sends nothing. `↩️` (a rebase kept
  upstream's files) is sent at once. A normal upstream rebase sends nothing; a conflict or a
  failed check sends `❌`.
- `❌` once for a new failure (a fetch, an apply, the rebase, the job, a model in our providers
  with no canonical id that `local/house-models.toml` does not list), and `✅ ... works again`
  once when it clears. Open failures live in `local/.feeds/alerts.json`, so a failure that lasts
  is not repeated every minute. A quiet run sends nothing; a dry run never sends.

## How to change a price

Drop a new export of the price list at `$PRICE_STATIC_DIR/<provider>.json`. The scheduled job
applies it within a minute. A fetched feed needs nothing: a change at the provider lands within
`fetch_minutes` (10) plus a minute. To do it by hand, run the
apply command above.

## The local site

The same site and API as models.dev, with our prices, on `http://<this machine>:7311`:
`/api.json`, `/models.json`, `/catalog.json`, `/model-schema.json` and the HTML pages.

- `local/script/serve.ts` runs upstream's own Cloudflare Worker, so every route behaves like the
  real site. It strips the user agent first: the worker would otherwise post analytics to
  upstream's PostHog for opencode and bun clients.
- After each price job, `job.sh` rebuilds the site when HEAD moved since the last build
  (`local/.site/.built-from`). The build deletes `dist/` first, so the server reads `local/.site`,
  a copy swapped in only after a build succeeds. No restart is needed.
- `[prices] site = 0` turns the build off, for a host that serves no site (k3s): a build writes about 2 GB. The check for
  models with no canonical id runs in the build, so it stops too.

```bash
DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock docker compose -f local/docker/compose.yml up -d
DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock docker compose -f local/docker/compose.yml logs -f
```

It restarts on its own (`unless-stopped`) and comes back after a reboot, because the rootless
daemon starts at boot (linger is on).

## doppelganger

doppelganger runs from its release image: the repo installs no package. `version = "rc"` in
`doppelganger.toml` follows the newest release candidate. The supervisor runs in a container, and
the hourly `dg update` (on the crontab) moves it to a new rc by itself. Run every command through
the launcher that `init` wrote (`.doppelganger/dg`, not committed):

```bash
.doppelganger/dg status
.doppelganger/dg list
.doppelganger/dg job ops-price-static   # one run by hand
.doppelganger/dg logs -f
```

The repo runs one plugin, `prices` (`plugins` in `doppelganger.toml`), attached in
`doppelganger.config.ts` from `local/doppelganger/tools/prices/`. The image answers its
`doppelganger/*` imports. Its jobs are plain code: each runs `local/script/job.sh` in the tools image.
Settings live under `[prices]` in `doppelganger.toml`. Secrets go in `doppelganger.secret.toml`
(gitignored).

On a new machine (once): `docker login ghcr.io`, then

```bash
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:$PWD" -w "$PWD" ghcr.io/hyhilman/doppelganger-supervisor:rc init
.doppelganger/dg up
.doppelganger/dg cron install    # the watchdog and the hourly update
```

## Pushing to GitHub

With `[prices] push = 1`, a job pushes `router` to `origin` when it moved, and the sync (every 15 minutes)
also fast-forwards `origin`'s `dev` to `upstream/dev`, so the fork never shows as behind. `dev`
holds none of our commits: a push that is not a fast-forward is refused and the job fails.

The sync rebases `router`, so its push is a force push with a lease (`--force-with-lease`, which
overwrites origin's `router` only if it is still the one this checkout last saw). Never base other
work on `origin/router`: its commits change on every rebase.

Pushes go over https as the GitHub App the instance acts as (`[github] app_id`,
`app_installation_id`, `app_key`). Each run mints a write token of one hour and hands it to the
container by name only. The app's installation has `workflows: write`, so it can push the
`.github/workflows/` changes that upstream's commits carry. With the app set, the ssh key and the gh
login below are not used.

A key or a login added through gh does not work: gh signs in as an OAuth app, GitHub ties a deploy
key added through it to that app, and the push of a workflow file is refused ("refusing to allow an
OAuth App to create or update workflow ... without `workflow` scope"). A revoke of that login also
deletes the key.

Without an app, `[prices] ssh = "<name>"` names a deploy key folder in
`.doppelganger/creds/ssh/<name>/` (gitignored, `id_ed25519` and GitHub's `known_hosts`, mounted
read-only). Add its public key on the GitHub website (Settings → Deploy keys, write access), not
with `gh api`. With no `ssh` either, `[prices] gh = "<name>"` names a gh login in
`.doppelganger/creds/gh/<name>/`; its token needs the `workflow` scope.

## Scheduling

The supervisor runs the price jobs, on the schedule in `local/doppelganger/tools/prices/plugin.ts`:
`ops-price-static` every minute, and `ops-price-sync` at :12, :27, :42 and :57. Each writes its log
to `.doppelganger/logs/`. `no_static = 1` or `no_sync = 1` under `[prices]` (kill switches) stops one.
A static run is killed after 15 minutes and a sync after 30 (`RUN_TIMEOUT_MS` in `tools/prices/run.ts`);
the log then says `event=job.timeout`. Without these limits the engine kills a run after 5 minutes.
