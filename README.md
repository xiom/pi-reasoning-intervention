# Pi Reasoning Intervention

A local-first Pi extension that detects prolonged, low-novelty deliberation and
can supply one bounded meta-level intervention. It does not ask another model to
interpret the trace and does not infer task-specific advice.

The extension is provider- and model-neutral. It operates on reasoning blocks
already exposed by Pi, so the model may run locally, on a remote GPU host, or
behind any compatible provider. It does not use the GPU or contact a network
service itself.

## Safety defaults

- The default mode is `observe`; installation never enables injection.
- Every model ID is eligible by default, but nothing happens when the provider
  does not expose a reasoning stream.
- At most one intervention can be injected per real user prompt.
- A new tool result closes the gate until another complete recurrent tail forms.
- Injection is suppressed after a tool call or answer has begun.
- Runtime-imposed reasoning termination is not injected into by default.
- Only a fixed meta-level intervention enters model context.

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

The diagnostic reports whether Pi has exposed thinking updates, answer updates,
tool results, and an interruptible streaming context. Common normalized shapes
are supported:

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

Configured `runtimeControlMarkers` are removed before semantic comparison and
reported only as a control-boundary count.

## Privacy

The extension performs lexical TF-IDF and recurrence analysis in the Pi process.
It has no network calls and never stores:

- prompts;
- reasoning text;
- final answers;
- tool arguments or results;
- file contents;
- working-directory paths.

Observe-mode session entries contain only the selected meta class, numeric gate
metrics, model profile, disposition, timestamp, and optionally the model ID.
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

Classifications and graphs are never injected. In injection mode, the model sees
only the configured final template.

## Development

The runtime has no third-party dependencies. Tests use Bun:

```bash
bun test
```

To load exactly this extension during development:

```bash
pi --no-extensions --extension ./extensions/reasoning-intervention/index.ts
```
