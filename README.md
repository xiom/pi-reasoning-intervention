# Pi Reasoning Intervention

A local-first Pi extension that detects prolonged, low-novelty deliberation and
ends the active llama.cpp reasoning block in place. llama.cpp inserts one fixed
first-person thought plus the model's real reasoning-end tag, then the same
completion continues directly into its answer or tool call.

Detection is provider- and model-neutral. It operates on reasoning blocks already
exposed by Pi, so observe mode works with local or remote providers. Injection
requires an OpenAI-completions llama.cpp server with the live reasoning-control
API. A llama-swap route is supported without knowing the model's temporary child
port.

## Safety defaults

- The default mode is `observe`; installation never enables injection.
- Every model ID is eligible by default, but nothing happens when the provider
  does not expose a reasoning stream.
- There is no per-prompt or per-agent-run intervention limit. Every provider
  request is rearmed and must pass a fresh gate.
- A new tool result closes the gate until another complete recurrent tail forms.
- Injection is suppressed after a tool call or answer has begun.
- Runtime-imposed reasoning termination is not injected into by default.
- Every intervention ends the deliberation only, and names the work that
  continues. Injection backs off on its own if turns keep ending early.
- The intervention is sampled into the active assistant reasoning stream by
  llama.cpp, never appended by Pi and never sent as a user message.
- Pi does not abort the completion. The answer or tool call continues on the
  original request and KV cache, with no second prefill.
- Only the fixed meta-level intervention enters model context.

## Install

From a local checkout:

```bash
pi install /path/to/pi-reasoning-intervention
```

From a Git release:

```bash
pi install git:github.com/xiom/pi-reasoning-intervention@v0.1.0
```

Restart Pi or run `/reload`, then inspect compatibility:

```text
/reasoning-intervention diagnose
```

No configuration file is required. The extension uses conservative built-in
defaults until one is created explicitly:

```text
/reasoning-intervention init
```

## Commands

```text
/reasoning-intervention
/reasoning-intervention diagnose
/reasoning-intervention init
/reasoning-intervention reload
/reasoning-intervention off
/reasoning-intervention observe
/reasoning-intervention inject
```

Mode changes are session-only. To persist a mode, edit the configuration file.
Keep `observe` enabled for an initial calibration period before opting into
`inject`.

## Compatibility

The diagnostic reports whether Pi has exposed thinking updates and whether the
current request was armed with a live llama.cpp control route. Common normalized
shapes are supported for detection:

```text
block.thinking
block.reasoning
block.reasoning_content
thinking.text / thinking.content
reasoning.text / reasoning.content
message.thinking
message.reasoning_content
```

If a provider places hidden reasoning into ordinary answer text or disables it
entirely, this extension deliberately does not analyze that text.

Injection currently recognizes `llamaswap` and llama.cpp-style provider IDs using
the `openai-completions` API. Direct llama.cpp providers use
`/v1/chat/completions/control`; llama-swap providers use
`/upstream/<model>/v1/chat/completions/control`, which routes the action to the
already-running child. Other providers remain usable in `observe` mode, but
injection fails closed instead of aborting or forging reasoning.

The llama.cpp completion request must support these fields:

```json
{
  "reasoning_control": true,
  "reasoning_budget_tokens": 2147483647,
  "reasoning_budget_message": " I am repeating the same reasoning. I will continue the task now with the next concrete step."
}
```

The extension adds them before the original request is sent. When the gate fires,
it posts `{"id":"<live completion>","action":"reasoning_end","model":"<model>"}`
to the control route. A successful action forces the configured message and the
chat template's actual reasoning-end tag through the active sampler. The large
request-scoped token budget prevents a separate server-wide budget message from
winning the race; Pi's semantic gate remains the only intervention trigger.

A server must read `reasoning_budget_message` from the request body for the
message to vary at all. Some llama.cpp forks overwrite it with the server-wide
`--reasoning-budget-message` value instead, and on those every intervention
carries the same sentence no matter what this extension sends. `diagnose`
reports what was armed, not what the sampler forced, so confirm this against
your server if the wording never changes.

## Varying the intervention message

Two mechanisms supply the text, because the stall class is not known until the
reasoning is already streaming:

- **Per request, before generation.** Each provider request is armed with the
  next phrasing from `genericVariants`, rotating by request index. This needs no
  server support beyond reading `reasoning_budget_message`, and it is what stops
  a stalling run from receiving one identical sentence over and over.
- **Per intervention, mid-stream.** When `arm` is `classified-template`, the
  control call also carries `"message": "<classified template>"`. The stall class
  is only known at that point, so this is the only route by which a
  class-specific message can reach the sampler. A server that ignores the field
  falls back to the phrasing armed with the request; a server that rejects the
  body outright is retried once without the field, so enabling the classified arm
  never costs an intervention. Upstream llama.cpp reads only `id` and `action` on
  the control route, so this half is inert until a server chooses to honor it.

## Configuration

The default path is:

```text
$PI_CODING_AGENT_DIR/reasoning-intervention/config.json
```

When `PI_CODING_AGENT_DIR` is unset, Pi's conventional user agent directory is
used. Set `PI_REASONING_INTERVENTION_CONFIG` to use an explicit file instead.

See [`config.example.json`](config.example.json) for a small override. Missing
properties retain built-in defaults. Invalid numbers are clamped or replaced,
and configuration warnings appear in `diagnose`.

Model policy uses case-insensitive glob patterns. The first matching profile can
override gate thresholds for a model family or reasoning-budget variant:

```json
{
  "modelPolicy": {
    "include": ["*"],
    "exclude": ["*no-reasoning*"]
  },
  "profiles": [
    {
      "name": "compact-budget",
      "match": ["*compact*"],
      "exclude": [],
      "gate": {
        "minUnits": 10,
        "tailUnits": 6
      }
    }
  ]
}
```

The default cue lexicon is English. The five cue arrays can be replaced for
another language or reasoning style:

```json
{
  "cues": {
    "deliberation": ["maybe", "reconsider"],
    "information": ["inspect", "test", "evidence"],
    "action": ["let me inspect", "need to test"],
    "completion": ["finish", "conclude"],
    "perspective": ["reframe", "assumption"]
  }
}
```

Every phrasing the extension can force — `templates`, `genericVariants`, and any
configured `runtimeControlMarkers` — is removed before semantic comparison and
reported only as a control-boundary count. A second stall is therefore judged on
the model's own text rather than on an intervention already in the trace.

## Keeping the intervention from ending the turn

A forced thought that reads as a conclusion invites the model to write a short
answer and hand the turn back, even when the task is unfinished. Two things
guard against that, because wording alone is not evidence:

- Every template names the work that continues rather than offering a choice
  between acting and answering. The earlier defaults ended with "or give the best
  supported answer", which is exactly the escape a stalled model will take.
- After each intervention the extension records how the turn ended: a turn with
  no tool call and fewer than `intervention.earlyStopAnswerChars` characters of
  answer is recorded as `post-injection-early-stop`. Only the answer length is
  stored. Once `intervention.suppressAfterEarlyStops` such turns occur in a row,
  injection stops for the rest of the session with disposition
  `suppressed-early-stop`, so the extension cannot be the cause of any further
  early handover. A single healthy turn clears the streak. Set
  `suppressAfterEarlyStops` to `0` to disable the backoff and keep only the
  measurement.

`diagnose` reports the injection count, the early-stop count, and how close the
session is to the backoff limit. Running in `observe` mode records nothing about
turn shape, since nothing was injected to attribute it to.

## Privacy

The extension performs lexical TF-IDF and recurrence analysis in the Pi process.
In inject mode its only extra request goes back to the selected llama.cpp endpoint
and contains the completion ID, model ID, and `reasoning_end` action. It never
stores:

- prompts;
- reasoning text;
- final answers;
- tool arguments or results;
- file contents;
- working-directory paths.

Observe-mode session entries contain only the selected meta class, numeric gate
metrics, model profile, disposition, timestamp, and optionally the model ID.
Early-stop entries add the answer length as a number and the running counts.
These entries do not enter model context.

JSONL telemetry is disabled by default. If enabled, it contains the same bounded
metadata and stops appending when `telemetry.maxBytes` is reached.

## How detection works

Reasoning is split into fixed lexical-token units. Word unigrams and bigrams are
weighted with per-window TF-IDF, and cosine recurrence is measured against prior
nonlocal units. The gate requires all of the following:

1. novelty in the recent tail is low;
2. novelty has fallen relative to the earlier window;
3. most tail units revisit earlier states;
4. configurable deliberation and information-seeking cues are present;
5. no tool observation has crossed the inferred frontier.

Input scanning is capped by `analysis.maxCharacters`, and the pairwise matrix is
capped by `analysis.maxUnits`. Both text processing and similarity work
therefore remain bounded when a model has a very long context.

The closed meta classes are:

```text
EVIDENCE_STARVED_DELIBERATION
ACTION_REPROPOSED_NOT_EXECUTED
PERSPECTIVE_LOCK
DECISION_OSCILLATION
COMPLETION_THRASHING
RUNTIME_CENSORED
```

Classifications and graphs are never injected. In injection mode, the original
request was already armed with the fixed generic thought. Pi identifies its live
completion ID and signals `reasoning_end`; llama.cpp emits that thought, emits the
real end tag, and keeps sampling the answer or tool call from the same slot. There
is no user-role message, synthetic tool boundary, stream abort, replacement
assistant message, automatic continuation request, or KV-cache re-prefill.

## Development

The runtime has no third-party dependencies. Tests use Bun:

```bash
bun test
```

To load exactly this extension during development:

```bash
pi --no-extensions --extension ./extensions/reasoning-intervention/index.ts
```
