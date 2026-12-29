// One price job is one `docker run --rm` of the tools image over this repo. The work itself lives
// in local/script/job.sh; this file only builds the command and reports.
//
// The repo mounts at its host path, so git paths and log lines read the same inside and out. Run
// it on the rootless daemon (DOCKER_HOST): there container root is the host user, so files the job
// writes stay owned by that user.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { EnvSpec } from "doppelganger/plugin";
import type { JobContext } from "doppelganger/ports/context";

export const PRICES_STATIC_DIR_ENV: EnvSpec = {
  key: "PRICES_STATIC_DIR",
  required: true,
  why: "host folder holding one <provider>.json static price feed per provider; mounted read-only",
};
export const PRICES_IMAGE_ENV: EnvSpec = {
  key: "PRICES_IMAGE",
  default: "models-dev-router-tools:bun1.3.0",
  why: "the tools image (pinned Bun, git, gh) built from local/docker/Dockerfile",
};
export const PRICES_DIRECT_ENV: EnvSpec = {
  key: "PRICES_DIRECT",
  default: "0",
  why: "1 = run the job script in the supervisor's own container, with no docker; for a pod, which has no Docker daemon. That container must hold bun, git, gh and flock",
};
export const PRICES_GIT_NAME_ENV: EnvSpec = {
  key: "PRICES_GIT_NAME",
  default: "price-router",
  why: "author and committer name on the price jobs' commits",
};
export const PRICES_GIT_EMAIL_ENV: EnvSpec = {
  key: "PRICES_GIT_EMAIL",
  default: "price-router@localhost",
  why: "author and committer email on the price jobs' commits",
};
export const PRICES_GH_ENV: EnvSpec = {
  key: "PRICES_GH",
  default: "",
  why: "the .doppelganger/creds/gh/<name> login the price jobs push with; empty = no login, so a push can only fail",
};
export const PRICES_SSH_ENV: EnvSpec = {
  key: "PRICES_SSH",
  default: "",
  why: "the .doppelganger/creds/ssh/<name> deploy key (id_ed25519, known_hosts) the price jobs push with; set, it wins over gh",
};
export const PRICES_PUSH_ENV: EnvSpec = {
  key: "PRICES_PUSH",
  default: "0",
  why: "1 = push the router branch to origin after a job moves it; 0 keeps every commit local",
};
export const PRICES_DRY_RUN_ENV: EnvSpec = {
  key: "PRICES_DRY_RUN",
  default: "0",
  why: "1 = print what the feed would write and what the upstream rebase would pick; write, commit and push nothing",
};

export const PRICES_FETCH_MINUTES_ENV: EnvSpec = {
  key: "PRICES_FETCH_MINUTES",
  default: "10",
  why: "minutes between pulls of a published price list (a feed with [fetch], such as kenari); 0 = every run",
};

export const PRICES_SITE_ENV: EnvSpec = {
  key: "PRICES_SITE",
  default: "1",
  why: "0 = do not build local/.site after a change, for a host that serves no site; the check for models with no canonical id is part of that build, so it stops too",
};

export const PRICES_DASHSCOPE_API_KEY_ENV: EnvSpec = {
  key: "PRICES_DASHSCOPE_API_KEY",
  default: "",
  secret: true,
  why: "Alibaba Model Studio API key for the alibaba price list; set it in doppelganger.secret.toml",
};
export const PRICES_DASHSCOPE_CN_API_KEY_ENV: EnvSpec = {
  key: "PRICES_DASHSCOPE_CN_API_KEY",
  default: "",
  secret: true,
  why: "Alibaba Model Studio China-region API key for the alibaba-cn price list; empty skips that feed",
};
export const PRICES_ALIBABA_TOKEN_PLAN_API_KEY_ENV: EnvSpec = {
  key: "PRICES_ALIBABA_TOKEN_PLAN_API_KEY",
  default: "",
  secret: true,
  why: "Alibaba Token Plan API key for the alibaba-token-plan model list; empty skips that feed",
};
export const PRICES_ALIBABA_TOKEN_PLAN_CN_API_KEY_ENV: EnvSpec = {
  key: "PRICES_ALIBABA_TOKEN_PLAN_CN_API_KEY",
  default: "",
  secret: true,
  why: "Alibaba Token Plan China-region API key for the alibaba-token-plan-cn model list; empty skips that feed",
};
export const PRICES_OPENCODE_API_KEY_ENV: EnvSpec = {
  key: "PRICES_OPENCODE_API_KEY",
  default: "",
  secret: true,
  why: "OpenCode Zen API key; the opencode feeds read the public lists, so it is unused for now",
};

export const PRICES_SUMOPOD_API_KEY_ENV: EnvSpec = {
  key: "PRICES_SUMOPOD_API_KEY",
  default: "",
  secret: true,
  why: "Sumopod API key for its model list (GET /v1/models); a static price whose model it no longer lists is dropped. Empty skips that feed",
};

export const PRICES_SEKAI_API_KEY_ENV: EnvSpec = {
  key: "PRICES_SEKAI_API_KEY",
  default: "",
  secret: true,
  why: "SEKAI Gateway API key for its model lists (GET /v1/models, /v2/models), shared by the sekai, sekai-coding-plan and sekai-speedrun feeds. Empty skips those feeds",
};

export const PRICES_NINEINFERENCE_API_KEY_ENV: EnvSpec = {
  key: "PRICES_NINEINFERENCE_API_KEY",
  default: "",
  secret: true,
  why: "9inference token package API key; no feed reads its model list yet, so it is unused for now",
};

/** Each feed's key: the env var the feed's key_env names, and the setting that holds it. */
export const KEY_ENVS: Readonly<Record<string, EnvSpec>> = {
  DASHSCOPE_API_KEY: PRICES_DASHSCOPE_API_KEY_ENV,
  DASHSCOPE_CN_API_KEY: PRICES_DASHSCOPE_CN_API_KEY_ENV,
  ALIBABA_TOKEN_PLAN_API_KEY: PRICES_ALIBABA_TOKEN_PLAN_API_KEY_ENV,
  ALIBABA_TOKEN_PLAN_CN_API_KEY: PRICES_ALIBABA_TOKEN_PLAN_CN_API_KEY_ENV,
  OPENCODE_API_KEY: PRICES_OPENCODE_API_KEY_ENV,
  SUMOPOD_API_KEY: PRICES_SUMOPOD_API_KEY_ENV,
  SEKAI_API_KEY: PRICES_SEKAI_API_KEY_ENV,
  NINEINFERENCE_API_KEY: PRICES_NINEINFERENCE_API_KEY_ENV,
};

export const PRICES_ENV: readonly EnvSpec[] = [
  PRICES_STATIC_DIR_ENV,
  PRICES_IMAGE_ENV,
  PRICES_DIRECT_ENV,
  PRICES_GIT_NAME_ENV,
  PRICES_GIT_EMAIL_ENV,
  PRICES_GH_ENV,
  PRICES_SSH_ENV,
  PRICES_PUSH_ENV,
  PRICES_DRY_RUN_ENV,
  PRICES_FETCH_MINUTES_ENV,
  PRICES_SITE_ENV,
  ...Object.values(KEY_ENVS),
];

export type Task = "static" | "sync";

export interface PriceRun {
  readonly task: Task;
  readonly repo: string;
  readonly staticDir: string;
  readonly image: string;
  /** True: the job script runs in this process's own container, with no docker. */
  readonly direct: boolean;
  readonly gitName: string;
  readonly gitEmail: string;
  /** Host path of a gh login, or null for none. */
  readonly ghDir: string | null;
  /** Host path of an ssh deploy key folder, or null for none. */
  readonly sshDir: string | null;
  /**
   * A GitHub App installation token to push with, or null for none. Set, it wins over the ssh key
   * and the gh login: a key or a login added through gh's OAuth app cannot push workflow files, and
   * a revoke of that login deletes the key too.
   */
  readonly appToken: string | null;
  readonly push: boolean;
  readonly dryRun: boolean;
  readonly fetchMinutes: number;
  /** False: build no site after a change. */
  readonly site: boolean;
  /** API keys for the price lists, by the env var the feed names. */
  readonly keys: Readonly<Record<string, string>>;
}

/** In-container path of the gh login. Read-only: the job uses the token, never writes the login. */
export const GH_IN_CONTAINER = "/gh";
/** In-container path of the ssh deploy key folder. Read-only. */
export const SSH_IN_CONTAINER = "/ssh";
/** The env var that carries the app token into the container. Passed by name: docker reads the value from its own env. */
export const APP_TOKEN_IN_CONTAINER = "PRICE_GH_TOKEN";

export function dockerArgs(p: PriceRun): string[] {
  // HOME points at a throwaway folder: Bun keeps its install cache there.
  const args = ["run", "--rm", "-v", `${p.repo}:${p.repo}`, "-w", p.repo, "-e", "HOME=/tmp"];
  args.push("-v", `${p.staticDir}:${p.staticDir}:ro`, "-e", `PRICE_STATIC_DIR=${p.staticDir}`);
  for (const k of ["AUTHOR", "COMMITTER"]) {
    args.push("-e", `GIT_${k}_NAME=${p.gitName}`, "-e", `GIT_${k}_EMAIL=${p.gitEmail}`);
  }
  if (p.dryRun) args.push("-e", "PRICE_DRY_RUN=1");
  args.push("-e", `PRICE_FETCH_MINUTES=${p.fetchMinutes}`);
  if (!p.site) args.push("-e", "PRICE_NO_SITE=1");
  // By name only: docker reads the value from its own env, so a key never shows in `ps`.
  for (const k of Object.keys(p.keys).sort()) args.push("-e", k);
  // A dry run never pushes, whatever PRICES_PUSH says.
  if (p.push && !p.dryRun) args.push("-e", "PRICE_PUSH=1");
  if (p.appToken !== null) args.push("-e", APP_TOKEN_IN_CONTAINER);
  else {
    if (p.ghDir !== null) args.push("-v", `${p.ghDir}:${GH_IN_CONTAINER}:ro`, "-e", `GH_CONFIG_DIR=${GH_IN_CONTAINER}`);
    if (p.sshDir !== null) args.push("-v", `${p.sshDir}:${SSH_IN_CONTAINER}:ro`, "-e", `PRICE_SSH_DIR=${SSH_IN_CONTAINER}`);
  }
  args.push(p.image, "bash", "local/script/job.sh", p.task);
  return args;
}

/**
 * The same run with no docker: the script and the env it reads. Nothing is mounted, so a login or
 * a key is named by its own path. The keys and the app token are not here: the caller passes their
 * values, as it does for docker.
 */
export function directRun(p: PriceRun): { args: string[]; env: Record<string, string> } {
  const env: Record<string, string> = { PRICE_STATIC_DIR: p.staticDir, PRICE_FETCH_MINUTES: String(p.fetchMinutes) };
  for (const k of ["AUTHOR", "COMMITTER"]) {
    env[`GIT_${k}_NAME`] = p.gitName;
    env[`GIT_${k}_EMAIL`] = p.gitEmail;
  }
  if (p.dryRun) env.PRICE_DRY_RUN = "1";
  if (!p.site) env.PRICE_NO_SITE = "1";
  // A dry run never pushes, whatever PRICES_PUSH says.
  if (p.push && !p.dryRun) env.PRICE_PUSH = "1";
  if (p.appToken === null) {
    if (p.ghDir !== null) env.GH_CONFIG_DIR = p.ghDir;
    if (p.sshDir !== null) env.PRICE_SSH_DIR = p.sshDir;
  }
  return { args: ["local/script/job.sh", p.task], env };
}

/** A whole number of minutes, 0 or more. Anything else is a typo, so it stops the job. */
export function fetchMinutes(v: string): number {
  if (!/^\d+$/.test(v.trim())) throw new Error(`PRICES_FETCH_MINUTES must be a whole number of minutes, got "${v}"`);
  return Number(v.trim());
}

/** The keys that are set. An empty one is left out, so the feed says plainly that it has none. */
export const keys = (all: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(all).filter(([, v]) => v !== ""));

export function priceRun(ctx: JobContext, task: Task, appToken: string | null = null): PriceRun {
  const gh = ctx.env.str(PRICES_GH_ENV).trim();
  const ssh = ctx.env.str(PRICES_SSH_ENV).trim();
  return {
    task,
    repo: ctx.root,
    staticDir: ctx.env.str(PRICES_STATIC_DIR_ENV).trim(),
    image: ctx.env.str(PRICES_IMAGE_ENV),
    direct: ctx.env.str(PRICES_DIRECT_ENV) === "1",
    gitName: ctx.env.str(PRICES_GIT_NAME_ENV),
    gitEmail: ctx.env.str(PRICES_GIT_EMAIL_ENV),
    ghDir: gh === "" ? null : ctx.path(".doppelganger", "creds", "gh", gh),
    sshDir: ssh === "" ? null : ctx.path(".doppelganger", "creds", "ssh", ssh),
    appToken,
    push: ctx.env.str(PRICES_PUSH_ENV) === "1",
    dryRun: ctx.env.str(PRICES_DRY_RUN_ENV) === "1",
    fetchMinutes: fetchMinutes(ctx.env.str(PRICES_FETCH_MINUTES_ENV)),
    site: ctx.env.str(PRICES_SITE_ENV) !== "0",
    keys: keys(Object.fromEntries(Object.entries(KEY_ENVS).map(([k, spec]) => [k, ctx.env.str(spec).trim()]))),
  };
}

/** The scripts' own logfmt lines, which carry the result. Bun's and git's noise is left out. */
export const eventLines = (out: string): string[] => out.split("\n").filter((l) => l.startsWith("event="));

/** One logfmt event line: `event=static.applied provider="x" write="4"`. */
export function parseEvent(line: string): { name: string; f: Record<string, string> } {
  const name = line.match(/^event=(\S+)/)?.[1] ?? "";
  const f: Record<string, string> = {};
  for (const m of line.matchAll(/(\w+)=("(?:[^"\\]|\\.)*"|\S+)/g)) {
    if (m[1] !== "event") f[m[1]!] = m[2]!.startsWith('"') ? JSON.parse(m[2]!) : m[2]!;
  }
  return { name, f };
}

/** Open problems by key ("fetch:kenari"), so a failure is reported once, and again when it clears. */
export type Alerts = Record<string, string>;

const short = (names: string, n = 8): string => {
  const all = names.split(",").map((x) => x.replace(/\.toml$/, ""));
  return all.length <= n ? all.join(", ") : `${all.slice(0, n).join(", ")} +${all.length - n} more`;
};

/**
 * The ntfy report for one run, and the open problems after it. A change (a price, a new or
 * removed model) is reported with its diff; a plain upstream merge is not reported, a failed one is; a failure only when it is new or its message
 * changed, and once more when it clears. A run with neither sends nothing.
 */
export function report(task: Task, lines: readonly string[], failed: string | null, open: Alerts): { body: string | null; open: Alerts; changes: Change[] } {
  const ev = lines.map(parseEvent);
  const next: Alerts = { ...open };
  const out: string[] = [];
  const fail = (key: string, what: string) => {
    if (next[key] !== what) out.push(`❌ ${what}`);
    next[key] = what;
  };
  const clear = (key: string, what: string) => {
    if (next[key] === undefined) return;
    delete next[key];
    out.push(`✅ ${what} works again`);
  };
  // What changed per provider, one line per model: a price diff, a new model, a removed one.
  // These do not go out now: they wait in the digest (see sendDigest).
  const changes: Change[] = [];
  for (const e of ev) {
    if (e.name !== "static.change") continue;
    const what = e.f.kind === "price" ? e.f.diff! : e.f.kind === "new" ? "new" : "removed";
    changes.push({ provider: e.f.provider!, model: e.f.model!, what });
  }
  for (const e of ev) {
    const p = e.f.provider ?? "";
    if (e.name === "fetch.error") fail(`fetch:${p}`, `${p} fetch: ${e.f.error}`);
    else if (e.name === "fetch.done") clear(`fetch:${p}`, `${p} fetch`);
    else if (e.name === "static.error") fail(`static:${p}`, `${p} apply: ${(e.f.error ?? "").split("\n")[0]}`);
    else if (e.name === "static.unchanged") clear(`static:${p}`, `${p} apply`);
    else if (e.name === "static.applied") clear(`static:${p}`, `${p} apply`);
    else if (e.name === "sync.took_upstream") out.push(`↩️ upstream's files kept on a conflict: ${short(e.f.files ?? "")}`);
    else if (e.name === "sync.conflict" || e.name === "sync.check_failed") fail("sync", `upstream merge: ${e.name === "sync.conflict" ? `conflict in ${short(e.f.files ?? "")}` : `check failed at ${e.f.step}`}`);
    else if (e.name === "sync.unchanged") clear("sync", "upstream merge");
    else if (e.name === "site.canonical") {
      if (e.f.missing) fail("canonical", `no canonical id: ${short(e.f.missing)}`);
      else clear("canonical", "canonical id check");
    }
  }
  // A failure a run already named (a fetch, an apply, the merge) is not reported twice. Else a
  // fetch failure, which fails only the minutes that fetch, would flap the job alert on and off.
  const named = ev.some((e) => ["fetch.error", "static.error", "sync.conflict", "sync.check_failed"].includes(e.name));
  if (failed !== null && !named) fail(`job:${task}`, `price ${task} job failed: ${failed}`);
  else clear(`job:${task}`, `price ${task} job`);
  if (task === "sync" && failed === null && !ev.some((e) => e.name === "sync.conflict" || e.name === "sync.check_failed")) clear("sync", "upstream merge");
  return { body: out.length > 0 ? out.join("\n") : null, open: next, changes };
}

/** One model's change, as a feed run reports it: "input 2→2.5, output 8→10", "new" or "removed". */
export type Change = { provider: string; model: string; what: string };

/** Price changes wait here and go out as one message at each digest time, so a price that moves
 * every ten minutes (OpenRouter) is one line, first old price to last new price. */
export type Digest = { pending: Change[]; last: string | null };

/** Digest times, hours in UTC: 06:00, 12:00, 18:00 and 00:00 at UTC+7. */
export const DIGEST_HOURS_UTC = [23, 5, 11, 17] as const;

const parseWhat = (w: string): Map<string, [string, string]> | null => {
  if (w === "new" || w === "removed") return null;
  const m = new Map<string, [string, string]>();
  for (const part of w.split(", ")) {
    const x = part.match(/^(\S+) (.+)→(.+)$/);
    if (x) m.set(x[1]!, [x[2]!, x[3]!]);
  }
  return m;
};

/** Two changes of one model as one: first old value to last new value; null when nothing is left. */
export function mergeWhat(a: string, b: string): string | null {
  const pa = parseWhat(a);
  const pb = parseWhat(b);
  if (pb === null) return b === "removed" && a === "new" ? null : b;
  if (pa === null) return a === "new" ? "new" : b;
  const f = new Map(pa);
  for (const [k, [from, to]] of pb) f.set(k, [f.get(k)?.[0] ?? from, to]);
  const parts = [...f].filter(([, [x, y]]) => x !== y).map(([k, [x, y]]) => `${k} ${x}→${y}`);
  return parts.length > 0 ? parts.join(", ") : null;
}

export function addChanges(pending: readonly Change[], add: readonly Change[]): Change[] {
  const map = new Map(pending.map((c) => [`${c.provider}/${c.model}`, c]));
  for (const c of add) {
    const key = `${c.provider}/${c.model}`;
    const old = map.get(key);
    const what = old === undefined ? c.what : mergeWhat(old.what, c.what);
    if (what === null) map.delete(key);
    else map.set(key, { ...c, what });
  }
  return [...map.values()];
}

/** The latest digest time at or before now. */
export function lastSlot(now: Date): Date {
  const t = now.getTime();
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const slots = [-1, 0].flatMap((d) => DIGEST_HOURS_UTC.map((h) => day + d * 86_400_000 + h * 3_600_000));
  return new Date(Math.max(...slots.filter((x) => x <= t)));
}

/** Add this run's changes; return the message when a digest time has passed since the last one. */
export function digestStep(d: Digest, add: readonly Change[], now: Date): { digest: Digest; body: string | null } {
  const pending = addChanges(d.pending, add);
  if (d.last !== null && new Date(d.last) >= lastSlot(now)) return { digest: { pending, last: d.last }, body: null };
  if (pending.length === 0) return { digest: { pending, last: now.toISOString() }, body: null };
  const by = new Map<string, string[]>();
  for (const c of pending) by.set(c.provider, [...(by.get(c.provider) ?? []), `${c.model}: ${c.what}`]);
  const body = [...by].map(([p, c]) => `💲 ${p}\n${c.slice(0, 15).join("\n")}${c.length > 15 ? `\n+${c.length - 15} more` : ""}`).join("\n");
  return { digest: { pending: [], last: now.toISOString() }, body };
}

const digestPath = (root: string) => path.join(root, "local/.feeds/digest.json");

function readDigest(root: string): Digest {
  try {
    return existsSync(digestPath(root)) ? (JSON.parse(readFileSync(digestPath(root), "utf8")) as Digest) : { pending: [], last: null };
  } catch {
    return { pending: [], last: null };
  }
}

function writeDigest(root: string, d: Digest): void {
  const p = digestPath(root);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(`${p}.new`, JSON.stringify(d, null, 1) + "\n");
  renameSync(`${p}.new`, p);
}

const alertsPath = (root: string) => path.join(root, "local/.feeds/alerts.json");

function readAlerts(root: string): Alerts {
  try {
    return existsSync(alertsPath(root)) ? (JSON.parse(readFileSync(alertsPath(root), "utf8")) as Alerts) : {};
  } catch {
    return {};
  }
}

function writeAlerts(root: string, a: Alerts): void {
  const p = alertsPath(root);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(`${p}.new`, JSON.stringify(a, null, 1) + "\n");
  renameSync(`${p}.new`, p);
}

const FAIL_EVENT = /^event=[a-z_]+\.(error|[a-z_]*failed|conflict|locked|usage)\b/;

/** The line that says why a job failed: the last failure event, not just the last event (a
 * failed fetch is logged first and the apply still runs after it). No event line means the
 * container never reached the script: a missing image, a bad mount. */
export function failTail(events: readonly string[], out: string): string {
  const fail = events.findLast((e) => FAIL_EVENT.test(e));
  if (fail !== undefined) return fail;
  return events.length > 0 ? events.at(-1)! : out.trim().split("\n").slice(-3).join(" | ");
}

/**
 * How long one run may take before it is killed. Without it, runIn uses the engine's 5-minute
 * default: from 2026-12-23 a sync (70 picked commits, validate, tests, the site build, the push)
 * took 4:45 to 5:00, so it was killed at 5:00 and failed with its last event as the reason.
 */
export const RUN_TIMEOUT_MS: Record<Task, number> = { static: 15 * 60_000, sync: 30 * 60_000 };

/**
 * `appToken` mints a push token of the app the instance acts as, or answers null when no app is
 * set. The plugin passes it, so this file needs no engine code and its tests run under bun.
 */
export async function runPriceTask(ctx: JobContext, task: Task, appToken: () => Promise<string | null> = async () => null): Promise<void> {
  const pushes = ctx.env.str(PRICES_PUSH_ENV) === "1" && ctx.env.str(PRICES_DRY_RUN_ENV) !== "1";
  const run = priceRun(ctx, task, pushes ? await appToken() : null);
  ctx.log.info("start", { task, dryRun: run.dryRun, push: run.appToken !== null ? "app" : run.sshDir !== null ? "ssh" : run.ghDir !== null ? "gh" : "none" });
  const env: Record<string, string> = { ...run.keys };
  if (run.appToken !== null) env[APP_TOKEN_IN_CONTAINER] = run.appToken;
  const direct = run.direct ? directRun(run) : null;
  const r = direct !== null
    ? ctx.runIn(ctx.root, "bash", direct.args, { ...direct.env, ...env }, RUN_TIMEOUT_MS[task])
    : ctx.runIn(ctx.root, "docker", dockerArgs(run), env, RUN_TIMEOUT_MS[task]);
  const events = eventLines(r.out);
  for (const line of events) ctx.log.raw(line);
  const tail = r.ok ? null : r.timedOut ? `event=job.timeout minutes=${RUN_TIMEOUT_MS[task] / 60_000}` : failTail(events, r.out);
  if (!run.dryRun) {
    const { body, open, changes } = report(task, events, tail, readAlerts(ctx.root));
    // Saved before the send: a failed send must not repeat the same report every minute.
    writeAlerts(ctx.root, open);
    if (body !== null) {
      const sent = await ctx.notify(`models.dev router\n${body}`);
      if (!sent.ok) ctx.log.warn("notify-failed", { task });
    }
    const step = digestStep(readDigest(ctx.root), changes, new Date());
    writeDigest(ctx.root, step.digest);
    if (step.body !== null) {
      const sent = await ctx.notify(`models.dev router, price digest\n${step.body}`);
      if (!sent.ok) ctx.log.warn("notify-failed", { task, what: "digest" });
    }
  }
  if (tail !== null) {
    ctx.log.error("job-failed", { task, msg: tail });
    throw new Error(`price ${task} failed: ${tail}`);
  }
  ctx.log.info("done", { task, dryRun: run.dryRun });
}
