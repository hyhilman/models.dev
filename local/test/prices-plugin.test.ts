import { expect, test } from "bun:test";
import { addChanges, APP_TOKEN_IN_CONTAINER, digestStep, dockerArgs, eventLines, failTail, fetchMinutes, GH_IN_CONTAINER, keys, lastSlot, type PriceRun, report, SSH_IN_CONTAINER } from "../doppelganger/tools/prices/run.ts";

const base: PriceRun = {
  task: "static",
  repo: "/home/u/models.dev",
  staticDir: "/home/u/.price-router/static",
  image: "tools:1",
  gitName: "n",
  gitEmail: "e@x",
  ghDir: null,
  sshDir: null,
  appToken: null,
  push: false,
  dryRun: false,
  fetchMinutes: 10,
  keys: {},
};

const envOf = (args: string[]): string[] => args.flatMap((a, i) => (args[i - 1] === "-e" ? [a] : []));

test("the repo and the feed folder mount at their host paths; the feed is read-only", () => {
  const args = dockerArgs(base);
  expect(args).toContain(`${base.repo}:${base.repo}`);
  expect(args).toContain(`${base.staticDir}:${base.staticDir}:ro`);
  expect(args.slice(-4)).toEqual(["tools:1", "bash", "local/script/job.sh", "static"]);
});

test("a dry run never pushes, even with push on", () => {
  const env = envOf(dockerArgs({ ...base, push: true, dryRun: true }));
  expect(env).toContain("PRICE_DRY_RUN=1");
  expect(env).not.toContain("PRICE_PUSH=1");
});

test("the ssh deploy key mounts read-only", () => {
  const args = dockerArgs({ ...base, push: true, sshDir: "/p/.doppelganger/creds/ssh/deploy" });
  expect(args).toContain(`/p/.doppelganger/creds/ssh/deploy:${SSH_IN_CONTAINER}:ro`);
  expect(args).toContain(`PRICE_SSH_DIR=${SSH_IN_CONTAINER}`);
});

test("push carries the flag; the gh login mounts read-only", () => {
  const args = dockerArgs({ ...base, push: true, ghDir: "/p/.doppelganger/creds/gh/me" });
  expect(envOf(args)).toContain("PRICE_PUSH=1");
  expect(args).toContain(`/p/.doppelganger/creds/gh/me:${GH_IN_CONTAINER}:ro`);
});

test("an app token reaches the container by name only, and wins over the ssh key and the gh login", () => {
  const args = dockerArgs({ ...base, push: true, appToken: "ghs_secret", sshDir: "/p/ssh/deploy", ghDir: "/p/gh/me" });
  expect(args).not.toContain("ghs_secret");
  expect(args.join(" ")).not.toContain("ghs_secret");
  expect(envOf(args)).toContain(APP_TOKEN_IN_CONTAINER);
  expect(args.join(" ")).not.toContain(SSH_IN_CONTAINER);
  expect(args.join(" ")).not.toContain(GH_IN_CONTAINER);
});

test("the fetch interval reaches the script, and a typo stops the job", () => {
  expect(envOf(dockerArgs(base))).toContain("PRICE_FETCH_MINUTES=10");
  expect(fetchMinutes(" 0 ")).toBe(0);
  expect(() => fetchMinutes("10m")).toThrow();
});

test("an API key reaches the container by name only, never by value", () => {
  const args = dockerArgs({ ...base, keys: keys({ DASHSCOPE_API_KEY: "sk-secret", OTHER: "" }) });
  expect(envOf(args)).toContain("DASHSCOPE_API_KEY");
  expect(envOf(args)).not.toContain("OTHER");
  expect(args.join(" ")).not.toContain("sk-secret");
});

test("only the scripts' event lines are kept", () => {
  expect(eventLines('bun noise\nevent=static.unchanged provider="x"\n$ git\n')).toEqual([
    'event=static.unchanged provider="x"',
  ]);
});

test("a report: changes every time, a failure once, and once more when it clears", () => {
  const applied = 'event=static.applied provider="kenari" write="2" delete="1" committed="1"';
  const change = 'event=static.change provider="kenari" model="a" kind="price" diff="input 2→2.5, output 8→10"';
  const gone = 'event=static.change provider="kenari" model="b" kind="removed"';
  const r1 = report("static", [change, gone, applied], null, {});
  // A price change is not sent now; it waits for the digest.
  expect(r1.body).toBeNull();
  expect(r1.changes).toEqual([
    { provider: "kenari", model: "a", what: "input 2→2.5, output 8→10" },
    { provider: "kenari", model: "b", what: "removed" },
  ]);
  // A write that changed no price says nothing.
  expect(report("static", [applied], null, {}).body).toBeNull();
  // A plain upstream merge says nothing; a conflict does.
  expect(report("sync", ['event=sync.merged from="a" to="b" upstream="c"'], null, {}).body).toBeNull();
  expect(report("sync", ['event=sync.rebased from="a" to="b" upstream="c" picked="3"'], null, {}).body).toBeNull();
  expect(report("sync", ['event=sync.conflict files="x.ts"'], null, {}).body).toBe("❌ upstream merge: conflict in x.ts");
  const err = 'event=fetch.error provider="alibaba" error="GET x: HTTP 500"';
  const r2 = report("static", [err], "x", r1.open);
  // The fetch alert names the failure, so the job adds none.
  expect(r2.body).toBe("❌ alibaba fetch: GET x: HTTP 500");
  // The same failure next time: nothing new to say. Nor on a minute that does not fetch.
  expect(report("static", [err], "x", r2.open).body).toBeNull();
  expect(report("static", [], null, r2.open).body).toBeNull();
  const r3 = report("static", ['event=fetch.done provider="alibaba" rows="1" listed="1"'], null, r2.open);
  expect(r3.body).toBe("✅ alibaba fetch works again");
  // A failure no event names still alerts, and clears.
  const r4 = report("static", [], "boom", {});
  expect(r4.body).toBe("❌ price static job failed: boom");
  expect(report("static", [], null, r4.open).body).toBe("✅ price static job works again");
  expect(r3.open).toEqual({});
  expect(report("static", ['event=static.unchanged provider="x" models="1" skipped="0"'], null, {}).body).toBeNull();
});

test("a model without a canonical id alerts once, again when the list changes, and clears", () => {
  const miss = (m: string) => `event=site.canonical files="7" filled="111" missing=${JSON.stringify(m)}`;
  const r1 = report("static", [miss("go/a,go/b")], null, {});
  expect(r1.body).toBe("❌ no canonical id: go/a, go/b");
  expect(report("static", [miss("go/a,go/b")], null, r1.open).body).toBeNull();
  const r2 = report("static", [miss("go/a")], null, r1.open);
  expect(r2.body).toBe("❌ no canonical id: go/a");
  expect(report("static", [miss("")], null, r2.open).body).toBe("✅ canonical id check works again");
});

test("failTail names the failure, not the last event", () => {
  const err = 'event=fetch.error provider="opencode" error="HTTP 404"';
  const last = 'event=static.unchanged provider="refuseless" models="6" skipped="0"';
  expect(failTail([err, last], "")).toBe(err);
  expect(failTail(['event=site.build_failed reason="x"', last], "")).toBe('event=site.build_failed reason="x"');
  expect(failTail([last], "")).toBe(last);
  expect(failTail([], "a\nb\nc\nd\n")).toBe("b | c | d");
});

test("the digest: one line per model, first old price to last new, 4 times a day", () => {
  const a = addChanges([], [{ provider: "o", model: "m", what: "input 1→2, output 4→5" }]);
  const b = addChanges(a, [{ provider: "o", model: "m", what: "input 2→3" }]);
  expect(b).toEqual([{ provider: "o", model: "m", what: "input 1→3, output 4→5" }]);
  // A price that came back is no change.
  expect(addChanges(b, [{ provider: "o", model: "m", what: "input 3→1, output 5→4" }])).toEqual([]);
  expect(addChanges([{ provider: "o", model: "n", what: "new" }], [{ provider: "o", model: "n", what: "removed" }])).toEqual([]);
  // 12:00 UTC+7 = 05:00 UTC
  expect(lastSlot(new Date("2026-11-15T09:30:00Z")).toISOString()).toBe("2026-11-15T05:00:00.000Z");
  expect(lastSlot(new Date("2026-11-15T01:00:00Z")).toISOString()).toBe("2026-11-14T23:00:00.000Z");
  const c = [{ provider: "o", model: "m", what: "input 1→2" }];
  // Before the next time: it waits. After it: one message, then the list is empty.
  const wait = digestStep({ pending: [], last: "2026-11-15T05:00:10Z" }, c, new Date("2026-11-15T09:30:00Z"));
  expect(wait.body).toBeNull();
  expect(wait.digest.pending).toEqual(c);
  const send = digestStep(wait.digest, [], new Date("2026-11-15T11:01:00Z"));
  expect(send.body).toBe("💲 o\nm: input 1→2");
  expect(send.digest.pending).toEqual([]);
});
