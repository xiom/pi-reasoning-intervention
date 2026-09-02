# Handoff: pi-reasoning-intervention appears to have stopped firing

Written 2026-09-02. Triage only — no code, config, branch, or install was changed
while producing this. All paths are written relative to `~`.

## What was observed

Joscha reports that the extension has stopped intervening. He signalled this in
an earlier session and saw it again on 2026-09-02: a local pi agent deliberated
in circles for hours and nothing intervened.

The telemetry agrees that something changed. `~/.pi/agent/reasoning-intervention/events.jsonl`
holds 214 entries and its last line is timestamped `2026-08-31T22:54:24.538Z`.
Nothing has been appended since, across two days of heavy pi use. The extension
records an entry for *every* detection regardless of what it then does with it,
so this is silence at the detection stage, not injection being suppressed.

## Measured versus inferred

### Measured

**M1 — the loaded config is the one under the subdirectory.** `resolveConfigPath`
(`extensions/reasoning-intervention/index.ts:73`) reads:

```ts
return env.PI_REASONING_INTERVENTION_CONFIG
    || path.join(resolveAgentDir(env, home), "reasoning-intervention", "config.json");
```

`PI_REASONING_INTERVENTION_CONFIG` is unset, so the file read is
`~/.pi/agent/reasoning-intervention/config.json` (mtime 2026-08-28 19:46). It
sets `"mode": "inject"`, `"arm": "generic-template"`,
`"modelPolicy.include": ["*qwen3.8*"]`, `"analysis.checkEveryChars": 300`, and a
profile `qwen3.8-balanced-live-control`.

**M2 — the second file is stale and unread.** `~/.pi/agent/reasoning-intervention.json`
(mtime 2026-08-25 11:56) uses the pre-v0.1.0 schema: a flat `gate` block,
`maxInterventionsPerUserPrompt`, `includeModels`/`excludeModels`, and
`"logPath": "~/.pi/agent/logs/reasoning-interventions.jsonl"`. None of those keys
exist in the current schema. The `logPath` it names does not exist on disk;
`~/.pi/agent/logs/` contains only `llama-upstream.log`, `prefill.jsonl`, and
`spec-compaction.jsonl`. This file is inert, not a competing configuration.

**M3 — the nightly work is present in the installed package.** The lead that
v0.1.1 might predate the nightly branch is refuted:

```
$ git rev-parse v0.1.1^{}
5a9f13b12d6f675d473dd4636c01bb315dfddc01
$ cd ~/.pi/agent/git/github.com/xiom/pi-reasoning-intervention && git rev-parse HEAD
5a9f13b12d6f675d473dd4636c01bb315dfddc01
```

`diff` reports the installed `index.ts` and `core.ts` byte-identical to this
repo's `main`. `main`, `nightly`, and `origin/main` are all at `5a9f13b`; the
nightly branch was merged before the tag was cut. The installed tree contains
`genericVariants` (5 occurrences in `core.ts`).

**M4 — the repin post-dates the silence.** The repin from `@v0.1.0` to `@v0.1.1`
happened 2026-09-01 12:46 (the dirty-tree backup at
`~/.pi/agent/git/pi-reasoning-intervention-dirty-tree-backup-20260901-124658`
carries that timestamp). Silence begins 2026-08-31 22:54Z. The pre-repin working
tree was the `f964d64` content applied on top of a `v0.1.0` checkout — that is
the code that was actually running while the extension worked.

**M5 — pi itself did not change.** `pi --version` reports `0.84.3`; the installed
files under the pi package directory all have mtime 2026-08-25 00:51, six days
before the silence.

**M6 — settings did not change across the transition.** `diff` of
`~/.pi/agent/settings.json.bak-pre-pispeak-20260831-000005` (2026-08-31 00:00)
against the current `settings.json` shows exactly two differences: the package
pin `v0.1.0` → `v0.1.1`, and the addition of `../../projects/pi-speak`.
`defaultProvider`, `defaultModel` (`qwen3.8-27b-b580-96k-q4`),
`defaultThinkingLevel` (`low`) and `hideThinkingBlock` are unchanged.

**M7 — the model still matches the policy.** All three sessions active on
2026-09-01/02 report `"model":"qwen3.8-27b-b580-96k-q4"` only, which matches
`*qwen3.8*` and not `*no-reasoning*`.

**M8 — reasoning is still being produced and persisted.** Counting non-empty
`thinking` / `reasoning` / `reasoning_content` strings in one 2026-09-01 session
file: 43 fields, all non-empty, 177,381 characters total, longest 16,090. The
provider is still exposing a reasoning stream.

**M9 — the control route still resolves.** `resolveReasoningControlUrl`
(`index.ts:540`) requires `api === "openai-completions"` and a provider matching
`/llama[-_. ]?swap/`. `~/.pi/agent/models.json` has
`providers.llamaswap.api = "openai-completions"` and an `http://` `baseUrl`.
Nothing here would return `null`.

**M10 — silence means no detection, not suppression.** In `consider`
(`index.ts:241`), `if (!detection) return;` at line 253 is the only early exit
that writes nothing. Every path after it — `observed`, `suppressed-boundary`,
`suppressed-capability`, `suppressed-policy`, `suppressed-early-stop`,
`control-failed`, `injected` — calls `record`, which appends both a session entry
and a JSONL line. The historical data confirms the mechanism works: the log
already contains `suppressed-limit`, `suppressed-policy`, and
`suppressed-boundary` entries. So an empty log rules out "detected but declined".

**M11 — the recorded rate collapsed between 30 and 31 August.** Entries per day
in `events.jsonl`, against provider-request counts per day from
`~/.pi/agent/logs/prefill.jsonl` (a separate extension's log, used only as a
denominator):

```
day          events   dispositions                          prefill requests
2026-08-25       15   injected 9, suppressed-limit 6                      —
2026-08-26        5   injected 4, suppressed-policy 1                     —
2026-08-27       42   injected 39, suppressed 3                         172
2026-08-28       79   injected 69, suppressed 10                       218
2026-08-29       55   injected 53, suppressed-boundary 2               195
2026-08-30       17   injected 16, suppressed-boundary 1                92
2026-08-31        1   injected 1                                      238
2026-09-01        0   —                                               119
2026-09-02        0   —                                                40
```

Note 2026-08-31: 238 provider requests, one detection. The drop is not explained
by reduced pi usage.

**M12 — an offline replay of the shipped gate over recorded sessions.** Using
`analyzeReasoning` from this repo's `main` with the live config loaded from disk,
segmenting each session into runs at user-message boundaries and checking every
`checkEveryChars` (300) characters, stopping a run at its first hit (mirroring
`handledThisRun`):

```
session file (period it was live)          runs   gate fires   rate
2026-08-22T05-43-44 (Aug 22–28)              88           36   0.41
2026-08-20T22-26-27 (Aug 20–30)             122           64   0.52
2026-08-31T08-34-32 (Aug 31–Sep 1)           13            4   0.31
2026-09-01T16-11-34 (Sep 1)                   1            1   1.00
2026-09-01T16-11-38 (Sep 1–2)                 2            0   0.00
2026-09-01T16-11-42 (Sep 1–2)                 6            0   0.00
```

The three September sessions together: 9 runs, 1 predicted fire. `events.jsonl`
records 0 for that period. The August 31 session: 4 predicted, 1 recorded.

Replay caveats, which matter: it passes `lastObservationCharacter = -1`, so the
tool-observation frontier never closes the gate, and run segmentation is
approximated from `"role":"user"` occurrences rather than from `agent_start`.
Both make the replay an **over**-estimate of real fires. The August-31 session,
where 4 predicted became 1 recorded, gives a rough sense of that inflation.

**M13 — a log field that looked promising is not informative.** Every entry in
`prefill.jsonl` carries `"reasoning":0`, including on 2026-08-28 when 79
interventions fired. That field measures something other than reasoning tokens
and cannot be used to detect a change in reasoning volume.

### Inferred

**I1 — the repin is not the cause.** High confidence, from M4 timing alone.

**I2 — "nightly work missing from v0.1.1" is false.** High confidence; M3 is a
direct measurement, not an inference.

**I3 — the extension code, the pi runtime, the model, the model policy, the
provider route, and the settings are all the same across the transition.** High
confidence, from M3/M5/M6/M7/M9. Whatever changed on 31 August is not in that
list.

**I4 — the reasoning text reaching the gate has genuinely become less
recurrent.** Moderate confidence. The replay rate falls from 0.41–0.52 in the
working period to 0.11 across the September sessions, and that replay is a pure
function of text plus the unchanged config. But it rests on one triage-quality
replay with the caveats in M12, and on a small September sample.

**I5 — I could not determine a cause.** The two live explanations are not
separated by anything measured here:

- *(a) The gate is legitimately quieter.* Under I4's rate of 0.11 over 9
  September runs, the expected number of detections is about 1, and observing 0
  has probability around 0.35. Zero is entirely consistent with a quiet gate.
- *(b) The extension is not running, or its events are not reaching it.* Also
  consistent with everything above, because nothing measured proves the
  extension was loaded at any point after 2026-08-31.

Nothing in the evidence discriminates between them. The reason it does not is
structural and worth naming: **the extension has no liveness signal.** It writes
to `events.jsonl` only on a detection (`emit`, `index.ts:172`, reached only via
`record` after `if (!detection) return;`). There is no session-start entry, no
periodic heartbeat, no record of "I analysed N characters and the gate did not
pass". An empty log is therefore indistinguishable between "loaded and quiet"
and "never loaded". Any triage that starts from the log alone will hit this wall
again.

**I6 — a lesser observation, unrelated to the regression but worth folding in.**
The live config overrides `templates.GENERIC` with the pre-nightly wording
(`"...take the next concrete action or give the best supported answer."`). Since
v0.1.1 the armed message comes from `genericVariants`, which that config does not
set, so it falls back to the five defaults and the override is now dead. The
config also predates `intervention.earlyStopAnswerChars` and
`suppressAfterEarlyStops`, so both take their defaults (240 / 3). Neither can
explain the silence — the early-stop backoff writes `suppressed-early-stop`
entries, and there are none — but the config is out of step with the installed
code.

## Where the relevant code and config are

Repository (`~/projects/pi-reasoning-intervention`, branch `main` at `5a9f13b`,
clean):

- `extensions/reasoning-intervention/index.ts:73` — `resolveConfigPath`, which
  settles which config file is authoritative.
- `extensions/reasoning-intervention/index.ts:172` — `emit`, the only writer of
  session entries and JSONL telemetry.
- `extensions/reasoning-intervention/index.ts:241` — `consider`, the gate path;
  line 253 is the silent exit.
- `extensions/reasoning-intervention/index.ts:345,361,365,408,432` — the
  `session_start`, `agent_start`, `before_provider_request`, `message_update`,
  and `message_end` hooks. If pi stopped delivering any of these, the extension
  goes quiet with no error.
- `extensions/reasoning-intervention/index.ts:457` — the `/reasoning-intervention`
  command registration, including `diagnose`.
- `extensions/reasoning-intervention/index.ts:540` — `resolveReasoningControlUrl`.
- `extensions/reasoning-intervention/core.ts:496` — `analyzeReasoning`, the gate.
- `extensions/reasoning-intervention/core.ts:215` — `genericVariants` defaults.

Installed copy and configuration:

- `~/.pi/agent/git/github.com/xiom/pi-reasoning-intervention` — the package pi
  actually loads, at `5a9f13b`, identical to repo `main`.
- `~/.pi/agent/reasoning-intervention/config.json` — the config that is read.
- `~/.pi/agent/reasoning-intervention/events.jsonl` — the telemetry, last written
  2026-08-31T22:54Z.
- `~/.pi/agent/reasoning-intervention.json` — stale, unread, pre-v0.1.0 schema.
- `~/.pi/agent/settings.json` — the `packages` array carries the `@v0.1.1` pin.
- `~/.pi/agent/git/pi-reasoning-intervention-dirty-tree-backup-20260901-124658` —
  the working tree that was running during the period when the extension fired.

Sessions usable for replay live under `~/.pi/agent/sessions/`. The two large
`--home-joscha-projects-gobot--` files last written 2026-08-28 and 2026-08-30 are
the positive controls; the three `--home-joscha-projects-session-herding--` files
are the September sample.

## What is already known

- The regression is real in the sense that the recorded rate went from tens per
  day to zero. It is not yet established that the *extension* regressed.
- Every obvious environmental suspect has been eliminated: the code, the pin, pi
  itself, the model, the model policy, the provider route, and the settings file
  are all unchanged across the boundary (I3).
- The failure, if there is one, is silent. No error is recorded anywhere; the
  extension's `lastError` is only visible in a live `diagnose`.
- Two hypotheses remain live, and the observation that separates them is
  available and cheap:
  - Run `/reasoning-intervention diagnose` inside a live pi session that has
    already produced at least one assistant turn with reasoning. If the command
    is unknown, hypothesis (b) is confirmed and the question becomes why pi is
    not loading a package it is pinned to. If it answers with
    `thinking updates: N/M` where `N > 0` and `thinking characters observed`
    well above zero, the extension is loaded and receiving reasoning, hypothesis
    (b) is dead, and the question becomes why the gate no longer passes on this
    model's output.
  - A third, narrower possibility survives only if `diagnose` answers with
    `thinking updates: 0/0` while reasoning is visibly streaming: pi is loading
    the extension but not delivering `message_update` to it. `assistantUpdates`
    versus `updatesWithThinking` in the same output separates those two.
- If the extension proves live and the gate proves quiet, the next question is
  what changed about the *reasoning text* on 31 August — a model or sampler
  change on the llama.cpp side, a context/compaction change, or a change in how
  much reasoning a turn produces. `~/.pi/agent/logs/llama-upstream.log` only
  begins 2026-09-01 09:59Z, so it cannot be used to look back across the
  boundary; some other record of the server configuration before 31 August would
  be needed.
- Whatever the cause turns out to be, the missing liveness signal (I5) is a
  separate defect. Until the extension records that it ran and did not fire,
  "it stopped working" and "it had nothing to do" will keep being the same
  observation.

## What done looks like

Not a diff — a demonstration, in this order:

1. **The extension is proven live.** In a live pi session on a `qwen3.8` model,
   after at least one assistant turn containing reasoning,
   `/reasoning-intervention diagnose` returns output showing
   `configuration: file`, `enabled for model: yes`,
   `profile: qwen3.8-balanced-live-control`, `thinking updates` with a non-zero
   numerator, `thinking characters observed` in the thousands,
   `llama.cpp control route: available`, `current request armed: yes`,
   `configuration warnings: none`, and `last error: none`. Anyone can re-run this
   and see the same thing.

2. **Silence becomes readable.** After a session in which the gate does not fire,
   there is some durable record distinguishing "analysed and did not fire" from
   "never ran". Whether that is a session-start entry, a periodic
   `gate-quiet` telemetry line, or counters surfaced in `diagnose` is an open
   design choice; the test is that a future triage can answer the liveness
   question from a file rather than from a live session.

3. **A real stall is caught end to end.** A run that visibly circles — the
   September session at `~/.pi/agent/sessions/--home-joscha-projects-session-herding--/`
   is a reasonable source of such a run — produces a new line in `events.jsonl`
   with a timestamp after the fix, a plausible `primary` class, and
   `"disposition":"injected"`. The forced thought appears in the reasoning
   stream, and the same turn continues into a tool call or an answer rather than
   ending there.

4. **The gap between predicted and recorded closes.** Re-running the M12 replay
   over a session recorded *after* the fix yields a fire count of the same order
   as the number of entries `events.jsonl` holds for that session. Today that
   comparison reads 1 predicted against 0 recorded for September, and 4 against
   1 for 31 August; after the fix the two numbers should track each other, with
   the remaining difference attributable to the replay caveats in M12 rather
   than left unexplained.

5. **The stale artefacts are resolved.** `~/.pi/agent/reasoning-intervention.json`
   is either deleted or documented as dead, and the live config is either updated
   to the current schema or its dead `templates.GENERIC` override removed (I6),
   so that the next person reading these files is not misled about which one
   governs behaviour.

## Out of scope

- Fixing the regression. This document is triage only; no code, config, branch,
  or installed package was modified while producing it.
- Changing either config file, deleting the stale one, or repinning the package.
- The llama.cpp server-side work that would make `arm: "classified-template"`
  functional. That half of the v0.1.1 change is inert until `post_control`
  re-tokenises a per-call `message`, and it is unrelated to this regression.
- Tuning the gate thresholds. Until liveness is established, a threshold change
  would be a change made on an instrument not known to be reading.
- The wording of the intervention templates and the early-stop backoff added in
  `5a9f13b`. Neither can produce silence: the backoff writes
  `suppressed-early-stop` entries, and there are none.
- Anything in `~/llm-rig` or the llama.cpp build tree.
