# Replay validation

Written 2026-09-02. Read-only triage: no code, configuration, branch, or
installed package was changed. Paths are written relative to `~`.

Two things are taken as given and were not re-opened: the extension is live
(`diagnose` reports mode inject, enabled for model yes, profile
`qwen3.8-balanced-live-control`, thinking updates 63106/63106, control route
available, current request armed yes, no warnings, no error), and the loaded
config has not regressed. The corrected break is **2026-08-30T19:14:00.219Z**,
not the 2026-08-28 19:46 config edit.

## What was replayed

**Ground truth turned out to be richer than `events.jsonl`.** Every telemetry
entry is also written into the pi session file as a `custom` record, carrying its
full metric block and a timestamp:

```
{"type": "custom", "customType": "reasoning-intervention", "data": {"schemaVersion": 1,
 "ts": "2026-08-30T19:14:00.219Z", "mode": "inject", "arm": "generic-template",
 "disposition": "injected", "profile": "qwen3.8-balanced-live-control",
 "primary": "EVIDENCE_STARVED_DELIBERATION", "metrics": {"totalTokens": 1175,
 "unitsSeen": 54, ... "lastObservationCharacter": -1, "tailStartCharacter": 7916 ...}}}
```

So each recorded detection can be compared against a prediction not only in
count and class but in `unitsSeen`, `totalTokens` and `tailStartCharacter`. That
is what makes the validation sharp.

**The replay was rebuilt to match the extension's actual buffering.** My previous
attempt (in `HANDOFF-intervention-regression.md`) accumulated reasoning across a
whole user turn. That was wrong. `resetRun` is an alias of `resetRequest`
(`extensions/reasoning-intervention/index.ts:147`) and `before_provider_request`
calls it (`index.ts:365-366`), so the buffer is cleared on **every provider
request**. The analysis unit is one assistant message, and
`lastObservationCharacter` is back to `-1` by the time analysis runs. The record
confirms it: all 132 entries written under the current profile carry
`"lastObservationCharacter": -1`.

The corrected replay therefore, per assistant message:

- extracts reasoning with the shipped `inspectAssistantMessage`, not an ad-hoc
  walker;
- calls the shipped `analyzeReasoning` on prefixes at `checkEveryChars` (300)
  intervals, stopping at the first hit, mirroring `handledThisRun`;
- if no prefix fires, runs one final check at full length, which is the
  `message_end` boundary check and would be recorded as `suppressed-boundary`;
- uses the config loaded from `~/.pi/agent/reasoning-intervention/config.json`
  and the model ID `qwen3.8-27b-b580-96k-q4`.

Sessions replayed: all of `--home-joscha-projects-gobot--`,
`--home-joscha-projects--` and `--home-joscha-projects-session-herding--`, from
2026-08-28T17:46Z (the first entry written under the current profile) to the
present. Entries before that date ran under the profiles
`qwen3.8-early-evaluation`, `qwen3.8-earlier-evaluation` and
`qwen3.8-earlier-live-control`, whose thresholds are not in the current config,
so 25–27 August is not replayable and was excluded.

Recorded entries were aligned to assistant messages by time: a detection fires
mid-stream, and the matched pairs sit 0–40 seconds before the message's recorded
completion timestamp. `parentId` was tried first and is useless here — it points
at the run's user message, not the assistant message.

## Does the replay reproduce history

Yes, closely, in the period where the extension was working.

```
[2026-08-28T17:46:00Z .. 2026-08-30T19:20:00Z]
  msgs=376 recorded=127 predicted=125 matched=122
  predicted-not-recorded=3  recorded-not-predicted=1
  class agrees 117/122  disposition agrees 104/122  recall=0.976
```

- **Count:** 125 predicted against 127 recorded, over 376 assistant messages that
  carried reasoning. The replay is within 2%.
- **Position:** 122 of 125 predictions land on a message that actually produced
  an entry.
- **Class:** the meta class agrees on 117 of 122 matched pairs (96%).
- **Metrics:** the matched pairs agree closely on where in the reasoning the gate
  fired. Interleaving the record with the replay across 2026-08-30 evening:

```
2026-08-30T18:34:23.013Z  ENTRY  injected/EVIDENCE_STARVED_DELIBERATION units=92 tok=2012 tailStart=12714
2026-08-30T18:34:35.545Z  MSG    chars= 13500 PRED EVIDENCE_STARVED_DELIBERATION units=91 tok=1989 tailStart=12584
2026-08-30T19:04:19.927Z  ENTRY  injected/COMPLETION_THRASHING units=22 tok=485 tailStart=2341
2026-08-30T19:04:23.740Z  MSG    chars=  3167 PRED COMPLETION_THRASHING units=22 tok=483 tailStart=2341
2026-08-30T19:05:33.726Z  ENTRY  suppressed-boundary/EVIDENCE_STARVED_DELIBERATION units=10 tok=222 tailStart=694
2026-08-30T19:05:33.727Z  MSG    chars=  1415 PRED EVIDENCE_STARVED_DELIBERATION units=10 tok=222 tailStart=694
2026-08-30T19:14:00.219Z  ENTRY  injected/EVIDENCE_STARVED_DELIBERATION units=54 tok=1175 tailStart=7916
2026-08-30T19:14:04.287Z  MSG    chars=  8627 PRED EVIDENCE_STARVED_DELIBERATION units=53 tok=1160 tailStart=7788
```

The residual one- or two-unit offsets come from stepping in exact 300-character
increments where the real extension checked at whatever length the next stream
chunk happened to produce.

**Where the replay is weaker.** Disposition agrees on only 104 of 122 (85%). The
replay calls a detection `injected` if it fires on a prefix and
`suppressed-boundary` if it only fires at full length, but the real extension
also suppresses when the answer text or a tool call has already begun streaming
(`unsafeBoundary` in `index.ts:255`), which a saved transcript does not record.
So disposition predictions should not be relied on; counts, positions and classes
should.

**One structural caveat, stated rather than argued away.** Sessions from the
working period contain the injected sentences inside their reasoning, and the
currently loaded code strips more marker text before comparison than the code
that was running then (`interventionMarkers` now covers all templates and
variants, not only `runtimeControlMarkers`). One visible consequence is in the
record: at 18:59:34 the extension fired at `units=73, tok=1596, tailStart=10806`
while the replay fires earlier and with a different class. That is 1 of 122
pairs, and it is the kind of divergence this caveat predicts.

**Verdict: the replay is trustworthy enough to use.** A 97.6% recall and a 96%
class match against 127 real entries is a working instrument, and its September
numbers can be taken seriously — with the correction below, because the numbers
in my earlier handoff came from the wrong buffering model and are superseded.

## The decline, day by day

Predicted (replay) against recorded, from the first entry under the current
profile. `msgs` counts assistant messages that carried reasoning.

```
day         msgs  medianChars  predicted  rate   recorded
2026-08-28   165         1026         56  0.34         57
2026-08-29   161         1480         52  0.32         53
2026-08-30    81         2544         22  0.27         17
2026-08-31   225          749          2  0.01          1
2026-09-01   108         1203          0  0.00          0
2026-09-02    36         3230          0  0.00          0
```

Split at the break rather than by day:

```
[2026-08-28T17:46Z .. 2026-08-30T19:20Z]  msgs=376  predicted=125  recorded=127  recall=0.976
[2026-08-30T19:20Z .. 2026-08-31T00:00Z]  msgs= 31  predicted=  5  recorded=  0
[2026-08-31T00:00Z .. 2026-09-01T00:00Z]  msgs=225  predicted=  2  recorded=  1
[2026-09-01T00:00Z ..            now   ]  msgs=144  predicted=  0  recorded=  0
```

Hour by hour across 2026-08-30, which is where the cliff is:

```
hour            msgs  medChars  pred  recorded
2026-08-30T17Z       3      8370     1         1
2026-08-30T18Z       5      5029     3         3
2026-08-30T19Z       7      3199     5         4
2026-08-30T20Z      13       928     4         0
2026-08-30T21Z       4       178     0         0
2026-08-30T22Z       8       105     0         0
2026-08-30T23Z       3       923     0         0
```

The five unrecorded predictions after the break, each a message where the gate
would have fired and no entry exists:

```
2026-08-30T19:26:06.788Z ACTION_REPROPOSED_NOT_EXECUTED chars=14963
2026-08-30T20:37:05.392Z EVIDENCE_STARVED_DELIBERATION  chars= 7313
2026-08-30T20:41:20.953Z ACTION_REPROPOSED_NOT_EXECUTED chars= 2190
2026-08-30T20:49:58.618Z ACTION_REPROPOSED_NOT_EXECUTED chars=11874
2026-08-30T20:55:52.145Z EVIDENCE_STARVED_DELIBERATION  chars= 8874
```

And the last event ever recorded, which the replay reproduces exactly, six
minutes after a miss in the same pi process:

```
2026-08-31T22:48:49.803Z  MSG    chars=  9949 PRED ACTION_REPROPOSED_NOT_EXECUTED units=60 tok=1322   <- no entry
2026-08-31T22:54:24.538Z  ENTRY  injected/ACTION_REPROPOSED_NOT_EXECUTED units=13 tok=291
2026-08-31T22:54:38.869Z  MSG    chars=  1966 PRED ACTION_REPROPOSED_NOT_EXECUTED units=13 tok=289
```

**The decline is not a length effect.** That was my first guess and the data
refutes it:

```
bucket                 msgs  median  mean   >=3000ch  share
2026-08-28              206    1158   1178         9  0.04
2026-08-30 (to 19:20)    50    5321   5247        33  0.66
2026-08-30 (from 19:20)  31     706   2859         7  0.23
2026-08-31              225     749   1575        26  0.12
2026-09-02               36    3230   4718        18  0.50
```

2026-08-28 fired on 34% of messages with a median of 1,158 reasoning characters
and only 4% of messages over 3,000. 2026-09-02 fires on none with a median of
3,230 and half its messages over 3,000. Whatever changed is in the recurrence
structure of the reasoning, not its volume.

## What this rules in and out

**Ruled in: the September silence is what the gate predicts.** Over 144 assistant
messages on 1–2 September the replay predicts zero detections, and zero were
recorded. Those two days therefore carry **no information at all** about whether
the extension is working. This supersedes the estimate in
`HANDOFF-intervention-regression.md`, which put the September rate at 0.11 per
run and called zero recorded "about 35% likely". That figure came from the wrong
buffering model and should not be used.

**Ruled in: there is a real, unexplained gap on the evening of 2026-08-30.**
Between 19:20 and midnight the replay predicts five detections and the record
holds none, against a demonstrated recall of 0.976 in the preceding 46 hours. If
the extension had gone on behaving as it did before the break, the probability of
recording none of five is roughly 0.024^5, about 8e-9. Three of the five misses
have 7,000–15,000 characters of reasoning, well clear of any threshold effect.
Something stopped the extension recording on that evening, and it is not the
input.

**Ruled out: the extension being permanently dead from the break onward.** It
recorded a detection at 2026-08-31T22:54:24.538Z whose metrics the replay
reproduces to within two tokens. It was alive and writing 27 hours after the
break — and it had missed a qualifying message six minutes earlier in the same pi
process.

**Ruled out: a threshold or length effect explaining September.** See the table
above; the September reasoning is longer, not shorter, and still produces nothing.

**Ruled out: the 2026-08-28 19:46 config edit as the boundary.** Detections
continue at 0.34, 0.32 and 0.27 per message across 28, 29 and 30 August, both
sides of that edit.

**Not established either way: the coincidence with this Claude session.** The
break window is bounded by the last recorded detection at 2026-08-30T19:14:00Z
and the first missed one at 19:26:06Z. Session `1ab15766` began at
2026-08-30T19:15:59.731Z, inside that window, and its transcript shows it editing
`extensions/reasoning-intervention/core.ts` and `index.ts` in
`~/projects/pi-reasoning-intervention` continuously from 19:24:35 to 19:27:09.
The missed detection at 19:26:06 would have been evaluated around 19:25:47, given
that matched pairs sit 4–40 seconds before the message timestamp. That is inside
the edit burst. Against that: every command in that session's transcript targets
`~/projects/pi-reasoning-intervention`, `~/llm-rig` or `/mnt/c/ai`, and none
writes under `~/.pi`; `find ~/.pi ... -newermt "2026-08-30 18:30" ! -newermt
"2026-08-30 21:00"` returns nothing; and the running pi process was pinned to the
package at `~/.pi/agent/git/github.com/xiom/pi-reasoning-intervention`, not to
the project directory. Whether pi ever reads the project path at runtime is not
established here. The timing fits; the mechanism does not, yet.

**Still open: what changed the reasoning's recurrence structure.** The rate falls
from 0.27 on 30 August to 0.01 on 31 August within the same project, but across a
pi session boundary — the long-running session started 2026-08-20 ended that
evening and a fresh one started 2026-08-31T08:34. September moves to a different
project entirely. Session age, compaction history, and task are all confounded
here and none was separated.

## INFERRED

Marked as inference, with the confidence I actually hold.

- **The replay is a usable instrument.** High confidence. 122 of 125 predictions
  matched a real entry, 96% class agreement, metric agreement to within one or
  two units. Its weak axis is disposition (85%), and it cannot see mid-stream
  answer or tool-call starts.

- **September tells us nothing about the extension's health.** High confidence,
  and it is close to a measurement: 0 predicted, 0 recorded, over 144 messages.
  The corollary is that Joscha's 2026-09-02 observation — an agent circling for
  hours with no intervention — is not evidence of a broken extension by itself,
  because the gate would not have fired on that reasoning either. Whether the
  gate *should* have fired on it is a separate question about the gate, not about
  the regression.

- **Something did break on the evening of 2026-08-30.** Moderate-to-high
  confidence, resting on five missed predictions against a 0.976 recall baseline.
  The sample is five events, which is small in absolute terms, but the baseline
  behind it is 125 events.

- **The break is not a clean on/off failure.** Moderate confidence. One detection
  was recorded at 2026-08-31T22:54 and one missed at 22:48 in the same process.
  Whatever the fault is, it is intermittent or state-dependent rather than a
  module that stopped loading.

- **I could not determine the cause.** Two mechanisms are consistent with an
  intermittent silent failure and neither was tested: an exception thrown inside
  the `message_update` or `message_end` handler, which is caught and written only
  to `diagnostics.lastError` (`index.ts:426`, `index.ts:445`) and produces no
  entry; and `handledThisRun` failing to reset, which returns before any
  detection at `index.ts:250` and is likewise silent. Both would look exactly
  like what is observed. Distinguishing them needs the extension to record that
  it ran and did not fire — the same missing liveness signal named in the
  handoff.

- **The session-coincidence lead is neither confirmed nor dismissed.** Low
  confidence in either direction. The timing is a good fit and the mechanism is
  not demonstrated. The cheap next observation is whether the running pi process
  reads extension source from `~/projects/pi-reasoning-intervention` at any point
  after startup; if it does not, the coincidence is just a coincidence.
