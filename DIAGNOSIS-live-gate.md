# Diagnosis: the live gate

## Read this first

A plain-language summary. Everything below it assumes you have read the code; this
part does not.

**What the extension is.** When the model thinks before answering, it writes a
block of private text first — call it the reasoning. This extension watches that
text as it streams, decides whether the model is going round in circles, and if it
is, cuts the reasoning short and makes the model get on with the job.

**How it decides.** It cuts the reasoning into chunks of about 22 words. For each
chunk it asks: does this chunk look like one that came earlier? "Look like" means
the two chunks share enough distinctive words and word-pairs. The decision is then
made on the last five chunks only — roughly the last 700 characters. Two numbers
come out of that. One is how much of the last five chunks repeats something
earlier; it runs from 0 (nothing repeats) to 1 (all five repeat), and the extension
needs at least 0.6. The other is how fresh those last five chunks look, on a scale
where 1 means completely new; the extension needs 0.64 or less. In this document I
call the first one the repeat share and the second one the freshness of the recent
text. A "run" or "turn" means everything the agent does between one instruction
from Joscha and the next — often dozens of messages.

**What was found, in order.**

1. The extension works. I ran a throwaway session, made the model repeat itself on
   purpose, and it caught it and cut the reasoning short. The whole chain works
   today.
2. It stayed silent through 1–2 September because that reasoning barely repeated
   itself by this measure, and the agent was not repeating its actions either — it
   ran 115 commands, 110 of them different.
3. But my first version of that answer was too strong, and Joscha was right to
   push back. The measure only looks at the last five chunks. In one September
   message the model restated its plan word for word 33 chunks earlier, and the
   measure scores that pair as a match — it just never looks there. Also, counting
   word-*pairs* as well as single words means the model has to repeat itself almost
   verbatim to register; counting single words alone would have caught seventeen
   times more of the September text.
4. Scoring the reasoning against the instruction Joscha gave — the idea that a
   long detailed brief lets the model wander without repeating — was tested and
   does not work. It flags most of the ordinary August work too.
5. The newest finding, in the section below: to take control of when reasoning
   ends, the extension switches off the server's own limit on how long a reasoning
   block may be. From 28 August that limit stopped applying, and from 30 August the
   extension stopped intervening, so for about a day and a half nothing limited the
   reasoning at all. That is a real regression and worth fixing on its own. It is
   not, however, what produced the two very long turns Joscha watched, because the
   server's limit applies to each message separately and those turns were long by
   having many ordinary-sized messages.

**What I would do.** Two separate changes. Send the server a large but finite
limit instead of "no limit", which is a few lines and restores a safety net the
extension removed. And, separately, add a limit on the whole turn rather than on
each message, because that is the thing that was actually missing. Details and
numbers in the last section.


Written 2026-09-02. No code, configuration, branch or pin was changed. Paths are
written relative to `~`.

What this cost, stated up front: two throwaway `pi -p` runs on
`qwen3.8-27b-b580-96k-q4` with tools disabled, both exited, sessions written to a
scratch directory outside `~/.pi/agent/sessions`. No panes were created. The
second run caused one real intervention, so `events.jsonl` grew from 214 to 215
lines. That entry is the result, not a side effect.

## The positive control

**Design.** Run a throwaway pi session on the same model and provider the real
sessions use, with tools disabled so nothing can close the gate, capture the
session, and then ask two questions of the same run: did the replay score the
reasoning as qualifying, and did an entry appear in `events.jsonl`. Both together
give a 2×2 rather than a bare yes/no.

**First run — naturalistic circling.** The prompt asked the model to weigh "3 vs
5" for a retry limit on latency, server load and user experience, then to do it a
second time and a third time on the same three grounds. The answer it produced
does exactly that, under the headings "First weighing", "Second weighing",
"Third weighing". A person watching would call it circling.

It produced 9,173 characters of reasoning. Nothing was recorded. The replay
agrees, and not narrowly:

```
thinking chars=9173 units=72
LIVE CONFIG: does not fire at any prefix
prefix   units  tailNov(<=0.64)  drop(>=0.05)  reused(>=0.6)  delib  info  persp
  1200     10         0.836       0.120         0.000      0     0      0
  4500     36         0.850       0.037         0.000      0     0      0
  6300     50         0.870       0.007         0.000      2     0      0
  9173     72         0.859       0.014         0.000      0     0      0
```

`reusedStateShare` is 0.000 at every one of the 28 prefixes checked. So this is a
true negative, not a miss — but on its own it proves nothing about the firing
path.

**The extension host was confirmed live in `-p` mode independently.** A different
extension, the prefill probe, wrote a line during that same run:

```
{"ts":"2026-09-02T14:31:15.957Z","model":"qwen3.8-27b-b580-96k-q4","messages":2,
 "promptTokens":610,"prefill":610,"output":3919,"ttftMs":18436,"flags":["COLD"]}
```

So extensions load in non-interactive mode, and the silence above was the gate's
decision rather than an unloaded module.

**Second run — forced literal repetition.** The prompt instructed the model to
write one fixed sentence verbatim ten times inside its reasoning, each followed
by a short clause. That guarantees lexical recurrence, which is what the gate
actually measures.

It fired. From `~/.pi/agent/reasoning-intervention/events.jsonl`, line 215:

```json
{"schemaVersion":1,"ts":"2026-09-02T14:32:42.147Z","mode":"inject","arm":"generic-template",
 "disposition":"injected","profile":"qwen3.8-balanced-live-control",
 "primary":"EVIDENCE_STARVED_DELIBERATION","modifiers":[],
 "metrics":{"totalTokens":283,"unitsSeen":13,"unitsAnalyzed":13,"tailUnits":5,
 "prefixNovelty":0.809,"tailNovelty":0.392,"noveltyDrop":0.417,"reusedStateShare":0.8,
 "deliberationUnits":4,"informationUnits":3,"lastObservationCharacter":-1,
 "tailStartCharacter":966,"runtimeMarkers":0},"model":"qwen3.8-27b-b580-96k-q4"}
```

The same entry was also written into the session as a `custom` record, and the
forced thought is visible in the reasoning stream itself, cut into the model's
third repetition:

```
3. I still need to decide whether the retry limit 3 is correct, and I have no new
information about the retry limit 3. — in I am repeating the same reasoning. I will
continue the task now with the next concrete step.
```

The reasoning block ends there and the same turn continued into a 1,609-character
answer. It did not hand the turn back empty.

**Result.** The whole path works today: detection, the control POST to llama.cpp,
the forced sentence, the real end tag, and continuation on the same request. The
armed message was `genericVariants[0]`, so the rotation added in `5a9f13b` is
live too. Question B is therefore not a broken-extension problem.

One honest note: the intervention ended the deliberation, but the model still
produced the ten repetitions in its *answer*, because that is what the prompt
demanded. The extension only governs the reasoning block, and that is by design.

## Why the September reasoning did not qualify

**It is not close.** Over 1–2 September, 115 assistant messages carried reasoning;
63 of them reached the 10-unit minimum at some prefix; none fired. Measuring the
same metrics with all decision thresholds opened up:

```
                      SEPTEMBER 1-2                 AUGUST 28-30 (to the break)
messages / eligible   115 / 63                      376 / 209
fires under live cfg  0                             125
tailNovelty           p10 0.727  med 0.812  p90 0.878    p10 0.321  med 0.547  p90 0.741
noveltyDrop           p10 0.005  med 0.069  p90 0.140    p10 0.084  med 0.224  p90 0.474
reusedStateShare      p10 0.000  med 0.000  p90 0.200    p10 0.200  med 0.600  p90 1.000
failures (of eligible) tailNovelty 61, reused 63        tailNovelty 48, reused 70
```

Thresholds are `tailNovelty <= 0.64`, `noveltyDrop >= 0.05`,
`reusedStateShare >= 0.6`. Every one of the 63 September candidates fails
`reusedStateShare`, and it fails at 0.000 — the floor of the range, not a margin.

**It is not a scope problem.** The extension analyses one assistant message,
because `resetRun` is an alias of `resetRequest`
(`extensions/reasoning-intervention/index.ts:147`) and every provider request
clears the buffer. A person watching sees a whole turn. So the obvious suspicion
is that the circling is spread across messages and invisible to a per-message
buffer. It is not: concatenating each run's messages and re-measuring gives

```
09-01T16:12  58 messages  197,078 chars   tailNov=0.88 drop=-0.07 reused=0.00
09-02T00:00  28 messages  111,569 chars   tailNov=0.71 drop= 0.11 reused=0.20
```

and a granularity sweep over `unitTokens` finds nothing at any scale:

```
unitTokens   September: runs with reused>=0.6   August: runs with reused>=0.6
    22                    0/6                             7/16
    60                    0/5                             6/14
   120                    0/4                             6/14
   300                    0/3                             3/9
```

**It is not repeated actions either.** Across the September sessions there are
115 tool calls with 110 distinct signatures — five repeats in total, four of them
re-reading a project document. August over a comparable stretch: 334 calls, 292
distinct, 42 repeats. The September agent was not re-running anything.

**Joscha's prompt-richness hypothesis: tested, not supported by the data on
disk — and not refuted either.** The hypothesis is that richer prompts produce
more varied deliberation, so recurrence falls while a watcher still sees no
progress. Measuring prompt length, line count, bullet/numbered-line count, named
entities and vocabulary size per user turn against the median recurrence metrics
of the reasoning that followed:

```
AUGUST only (76 runs)      rho(tailNovelty)  rho(reusedStateShare)  rho(fires)
  prompt chars                  -0.05               +0.02             -0.00
  prompt lines                  +0.44               -0.23             +0.06
  prompt bullets                +0.56               -0.22             +0.19
  prompt vocab                  -0.02               -0.03             +0.02

SEPTEMBER only (8 runs)
  prompt chars                  +0.43               -0.62             -0.62
  prompt vocab                  +0.43               -0.62             -0.62
```

And bucketing August's assistant messages by the length of the prompt that
started the run:

```
prompt < 100 chars    msgs=294  fires=108 (0.37)  medTailNov=0.536  medReused=0.600
prompt 100-299        msgs= 72  fires= 11 (0.15)  medTailNov=0.707  medReused=0.200
prompt 300-999        msgs=  9  fires=  5 (0.56)  medTailNov=0.564  medReused=0.600
prompt >= 1000 chars  msgs=  1  fires=  1 (1.00)  medTailNov=0.523  medReused=0.800
```

Within August, prompt length has no relationship with recurrence or with firing,
and the relationship that does exist runs the wrong way for the hypothesis: the
richest August prompts fired most. The September correlations look supportive but
rest on 8 runs whose `reusedStateShare` is tied at 0.000, where a rank
correlation carries almost no information. The pooled correlation
(rho +0.65 for bullets against tail novelty) is manufactured by pooling: September
prompts are uniformly structured *and* September reasoning is uniformly
non-recurrent, so any between-group difference shows up as correlation. August
contains **zero** prompts with three or more bulleted or numbered lines, so the
structural half of the hypothesis cannot be tested within a period at all.

The honest state: prompt richness is completely confounded here with project,
task type, session, and date. It remains a live possibility and the evidence on
disk cannot move it either way.

**Tuning cannot recover September.** Sweeping the thresholds over both corpora:

```
tailNovMax  reusedMin  dropMin |  August fires (rate)  |  September fires (rate)
      0.64       0.60     0.05 |  125 (0.33)          |    0 (0.00)   <- live config
      0.85       0.60     0.05 |  125 (0.33)          |    0 (0.00)
      0.64       0.40     0.05 |  147 (0.39)          |    0 (0.00)
      0.64       0.20     0.05 |  149 (0.40)          |    2 (0.02)
      0.85       0.20     0.05 |  181 (0.48)          |   17 (0.15)
      0.85       0.00     0.00 |  199 (0.53)          |   51 (0.44)
```

Loosening `tailNoveltyMax` alone changes nothing, because `reusedStateShare` is
the binding constraint and it is at zero. Loosening `reusedStateShareMin` far
enough to reach September's reasoning takes August from firing on a third of
messages to firing on half. There is no setting that catches September without
intervening in the middle of productive August work.

**Verdict: a metric-design problem, with a real component of false impression.**
The gate measures textual recurrence and there was none, at any granularity, in
either the reasoning or the actions. What was actually true of those September
runs is that they were *long*: one user turn ran 194 minutes across 58 assistant
messages, another 328 minutes across 29, and the agent made a tool call on
essentially every turn (1.11 assistant messages per tool call, against 1.19 in
August). It was working the whole time, slowly, on a wide investigation. "Circling
for hours" is a fair description of the experience and an inaccurate description
of the mechanism.

## The 30 August recording gap

Nothing here changes the earlier finding: between 19:20 and midnight on 30 August
the replay predicts five detections and none were recorded, against a replay
recall of 0.976 measured over the preceding 46 hours and 125 events.

Two things were added this pass, both negative.

**The missed messages are not structurally unusual.** Comparing the five misses
with the one message that was caught the following night:

```
2026-08-30T19:26:06.788Z  respId=True  stop=toolUse/stop  thinking(14963) text(18)
2026-08-30T20:37:05.392Z  respId=True  stop=toolUse       thinking(7313) text(98) toolCall
2026-08-30T20:49:58.618Z  respId=True  stop=toolUse       thinking(11874) toolCall
2026-08-31T22:54:38.869Z  respId=True  stop=toolUse       thinking(1966) text(88) toolCall   <- caught
```

Same shape, `responseId` present in all of them. Nothing about the message
explains the difference.

**Every suppression path writes an entry, so the fault is on one of four silent
paths.** `consider` records for `observed`, `suppressed-boundary`,
`suppressed-capability`, `suppressed-policy`, `suppressed-early-stop`,
`control-failed` and `injected`. The paths that write nothing are: no detection;
`modelEnabled` false; `handledThisRun` still true (`index.ts:250`); and an
exception thrown inside the handlers, which is caught and written only to
`diagnostics.lastError` (`index.ts:426`, `index.ts:445`) where nothing persists
it.

The shape of the data — one pi process that never recorded again after 19:14, and
a different process the next day that recorded normally — fits per-process state
corruption, with `handledThisRun` never being reset the leading candidate. Against
that: on 31 August a qualifying message at 22:48 was missed and one at 22:54 was
caught, six minutes later in the same process, which a permanently stuck flag
cannot produce. That single miss is also inside the replay's own error rate
(3 predicted-not-recorded out of 125 before the break, 2.4%).

Worth noting for whoever picks this up: `agent_start` and
`before_provider_request` (`index.ts:361`, `index.ts:365`) have no try/catch,
unlike `message_update` and `message_end`. An exception in either would escape
into pi, would not appear in `lastError`, and would leave `handledThisRun` and
the request state stale — which is exactly the observed signature. That is a
hypothesis about a mechanism, not a finding; nothing here tests what pi does with
a throwing extension hook.

I could not determine the cause and did not spend further effort on it.

## What would fix it

**Not a parameter change.** The sweep above shows why: `reusedStateShare` is the
binding criterion and it sits at 0.000 for all 63 September candidates, so the
only way through is to disable it, which costs August precision immediately.

**Not "no new tool call" either.** That was the natural remedy to reach for, and
it does not separate the two periods:

```
                        assistant msgs per tool call   max reasoning chars with no tool call
AUGUST 28-30                     1.19                            7,652
SEPTEMBER 1-2                    1.11                            8,676
```

The September agent was acting more often per message than the August one. A
signal that fires on absence of tool calls would have stayed silent through
exactly the runs Joscha complained about, and would have fired in August.

**What does separate them is a per-run budget.** Accumulating reasoning volume
and active elapsed time within a single user turn:

```
                                              AUGUST (106 runs)   SEPTEMBER (9 runs)
runs with > 40,000 reasoning chars in one turn        5                   2
runs with > 60,000                                    0                   2
runs with >100,000                                    0                   2
runs with > 90 min active time (gaps capped 15 min)   3                   2
runs with >120 min active                             0                   2
largest single run                        56,903 chars / 98 min   197,021 chars / 193 min
```

The two September runs above the line are precisely the two Joscha watched: the
1 September 16:12→19:26 run (58 assistant messages, 197,021 reasoning characters)
and the 2 September 00:00→05:28 run (29 messages, 111,542 characters). On this
data a threshold of 60,000 reasoning characters, or 120 minutes of active time,
in one user turn gives 2 of 2 true positives and 0 of 106 false positives.

So the change to describe, not to make:

1. **Add run-scoped accumulators.** Today nothing survives a provider request:
   `const resetRun = resetRequest` (`index.ts:147`) and
   `before_provider_request` calls it (`index.ts:365-366`). The budget needs
   state that resets on `agent_start` only — cumulative reasoning characters, a
   turn start timestamp, and a count of assistant messages — kept separately from
   the per-request analysis buffer. All three are counters; none of them stores
   text, so the privacy contract is unaffected.
2. **Add a second gate beside the recurrence gate**, firing when the run's
   cumulative reasoning exceeds `intervention.runReasoningCharBudget` (suggest
   60,000) or its active time exceeds `intervention.runActiveMinutesBudget`
   (suggest 120), and the turn has not yet produced a final answer. Fire once per
   run.
3. **Give it its own class and its own message.** It is not
   `EVIDENCE_STARVED_DELIBERATION`; nothing is being repeated. Something like
   `RUN_BUDGET_EXCEEDED`, with a forced thought that names the budget and asks for
   the best conclusion available now rather than another observation. Reusing an
   existing template would mislabel the telemetry and make future replays
   ambiguous.
4. **Leave the recurrence thresholds exactly as they are.** The positive control
   shows they work, and the sweep shows moving them costs precision.

Say plainly what the evidence for the thresholds is worth: two positive cases and
106 negatives, drawn from one project each. The separation is clean but the
positive class has n=2. The numbers are a starting point to be re-derived once
the budget signal has run in observe mode for a week, not a tuned parameter.

**Second, smaller item, unchanged from the earlier handoff.** The extension still
writes to disk only when it detects something. That is why the 30 August gap took
a replay to find. A periodic record of "analysed N characters, gate did not open"
would have made it visible the same evening.

**What would count as fixed.** Not a diff: replay the 2 September 00:00→05:28 run
against the new budget gate and show it crosses the threshold at a specific
message; then run a fresh long research turn live and show a `RUN_BUDGET_EXCEEDED`
entry appearing in `events.jsonl` with a timestamp inside that turn, with the
forced thought visible in the reasoning and the turn continuing to a conclusion.
And, over the same period, show the recurrence gate's own count is unchanged from
its August rate, so the new signal was added rather than traded against the old
one.

## INFERRED

- **The extension works today, end to end.** This is a measurement, not an
  inference: entry 215 in `events.jsonl` at 2026-09-02T14:32:42.147Z, the forced
  sentence visible in the reasoning, the turn continuing into an answer.

- **The September reasoning genuinely was not recurrent.** High confidence.
  `reusedStateShare` is 0.000 for all 63 eligible messages, at unit sizes from 22
  to 300 tokens, whether measured per message or over whole concatenated runs, and
  the actions were 110 distinct signatures out of 115 calls.

- **This is a metric-design problem, not a tuning problem.** High confidence, from
  the sweep: no threshold setting reaches September without roughly halving
  August's precision.

- **Part of it is a false impression.** Moderate confidence. The September agent
  made a tool call on 1.11 assistant messages and its calls were nearly all
  distinct, which is not what circling looks like mechanically. What it was, was
  slow and long. That does not make the complaint wrong — a 5.5-hour turn is a
  real problem — it makes it a different problem from the one this extension was
  built to detect.

- **The prompt-richness hypothesis is unresolved.** Low confidence either way. It
  is not supported within August, where prompt length has no effect and the
  richest prompts fired most, and September has too few runs and no outcome
  variance to test it. The separating experiment is cheap and was not run: give
  the same model the same task twice, once as a long structured brief and once as
  a terse prompt, and compare the recurrence metrics of the reasoning that
  follows. Until that is done, project, task, session age and date remain equally
  good explanations for the between-period difference.

- **A per-run budget signal would have caught the complaint.** Moderate
  confidence, limited by n=2 on the positive side. The separation on this data is
  complete, but two positives from one project is thin, and the thresholds should
  be re-derived after a period in observe mode rather than trusted as tuned.

- **The 30 August gap remains undetermined.** Unchanged. The stale-state
  mechanism fits the shape of the data and the missing try/catch on
  `agent_start` and `before_provider_request` is where I would look first, but
  nothing here tests it.

## Why reusedStateShare is exactly zero

Joscha is right to reject the earlier conclusion, and the first thing to fix is
my own number.

**The claim I made was wrong as stated.** I wrote that "every one of the 63
September candidates fails `reusedStateShare`, and it fails at 0.000". The 0.000
was the *median* over the prefix I happened to select, not the value for all 63.
Taking the highest `reusedStateShare` each message reaches at any prefix the
extension would check:

```
                        0.0   0.2   0.4   0.6   0.8   1.0    max
AUGUST 28-30 (209 msgs)  15    26    29    67    49    23    1.00
SEPTEMBER 1-2 (63 msgs)  42    19     2     0     0     0    0.40
```

So 21 of 63 September messages do reach a non-zero reused-state share, and two
reach 0.4 — one step below the 0.6 threshold. The correct statement is that the
median is 0.000 and that none reaches 0.6, not that the computation returns zero.
`tailUnits` is 5, so the statistic can only take the values 0, 0.2, 0.4, 0.6, 0.8
and 1.0; a low per-unit hit rate lands on exactly 0.0 most of the time by
quantisation.

### The computation is not degenerate

Raw internals for one September message (2026-09-01T18:34:34.627Z, 27,900
characters, gate silent) and one August message that fired
(2026-08-30T18:34:35.545Z, 13,500 characters):

```
                              SEPTEMBER            AUGUST
units                         128                  93
unit token counts             min 15, max 22       min 12, max 22   (0 empty in both)
feature-map sizes             min 29, med 41, max 43   min 22, med 39, max 43
distinct unigrams / bigrams   428 / 1582           233 / 782
bigrams with df=1             1180/1582 (75%)      453/782 (58%)
most-shared unigrams          the df=96 idf=1.29   the df=90 idf=1.03
                              me  df=70 idf=1.60   checkpoint df=60 idf=1.43
                              let df=65 idf=1.67   resume df=53 idf=1.55
```

Every candidate for a degenerate computation is ruled out by those numbers:

- **Segmentation** produces 15–22 token units with none empty, in both periods.
- **`features()`** keys on unigrams plus adjacent bigrams and returns maps of 29
  to 43 entries. Nothing is empty or one-per-token.
- **Thinking format** is the same in both periods: assistant messages carry
  `{"type":"thinking","thinking":...,"thinkingSignature":...}` blocks in the
  August sessions and in the September ones, so `inspectAssistantMessage`
  produces `block.thinking` for both. There is no parser difference.
- **IDF does not zero out.** The most-shared unigrams keep weights of 1.03 to
  1.29 — flattened toward 1, as the `+1` term guarantees, but never zero. Shared
  topic words still contribute.
- **`theiler` is 1**, which excludes only the immediately preceding unit, and the
  best-previous scan runs over every `j <= i-2`. No match is excluded by it.

And the similarities are plainly non-zero. For the five tail units of that
September message:

```
unit 123: bestCos=0.264 with unit  54   (unigram-only 0.356)
unit 124: bestCos=0.235 with unit  26   (unigram-only 0.446)
unit 125: bestCos=0.148 with unit  35   (unigram-only 0.255)
unit 126: bestCos=0.342 with unit  36   (unigram-only 0.591)
unit 127: bestCos=0.215 with unit  72   (unigram-only 0.399)
```

### What is actually happening: the tail window, and near-verbatim weighting

**First, and most important: the same message contains a match that clears the
threshold, and the gate cannot see it.** The most similar non-adjacent pair in
that 27,900-character window is units 88 and 121, cosine **0.549** against a
`recurrenceSimilarity` of 0.42:

```
[ 88] go down that path let me just do the final live-fire for pi leave it verify
      w6:p2 and write the doc let
[121] let me do the final steps let me live-fire pi leave it verify w6:p2 and write
      the doc let me reconsider actually
   unigram-only cosine 0.628   bigram-only cosine 0.513
   26 shared features of 36 and 41; 12 of them bigrams
```

That is the model restating its plan 33 units later — precisely what Joscha means
by circling, and the measure scores it correctly. It contributes nothing to
`reusedStateShare`, because that statistic is computed only over the last
`tailUnits` = 5 units, about 110 tokens or 700 characters, of a buffer that may
hold up to 120,000. The verdict on a 27,900-character deliberation rests on its
final 700 characters.

**Second, the bigram half of the feature vector makes matching near-verbatim.**
Across the corpora, the bigram share of the squared vector norm is 60% in August
and 62% in September — the same. But its *effect on matching* is very different,
because August's repeats are close to literal and September's are paraphrases:

```
                                    AUGUST 28-30        SEPTEMBER 1-2
eligible messages / units           205 / 5062          63 / 2486
best-previous cosine, all units     p50 0.211 p90 0.542 p50 0.152 p90 0.278 max 0.744
best-previous cosine, tail units    p50 0.434 p90 0.763 p50 0.179 p90 0.321
units at or above 0.42, all         908/5062  (17.9%)   27/2486   (1.1%)
units at or above 0.42, tail        531/1025  (51.8%)    3/315    (1.0%)
same, unigram-only vectors, tail    671/1025  (65.5%)   53/315    (16.8%)
```

Dropping the bigrams raises September's tail hit rate seventeenfold, from 1.0% to
16.8%, and August's by a factor of 1.3. So the bigram features are doing most of
the work of turning "the same point in different words" into a non-match. That is
Joscha's argument, and the numbers support it: TF-IDF over unigrams *plus*
bigrams upweights the rarest features, and in 22-token units almost every bigram
is unique (75% have df=1 in the September message), so they inflate both vector
norms while contributing nothing to the dot product unless the phrasing repeats.

**Third — and this part of the earlier conclusion does survive — September's
reasoning really is less recurrent.** Even on unigram-only vectors, which is the
most generous reading, 16.8% of September tail units revisit an earlier state
against 65.5% in August. The gap narrows from 50× to 4×; it does not close.

### Retesting the remedies along the two new axes

The earlier sweep only moved the three decision thresholds. Widening the tail
window and dropping the bigrams are the two changes this section implies, so both
were tested. The gate logic was reimplemented for this and verified faithful — it
reproduces the shipped result exactly (125 August fires, 0 September) before any
switch is flipped.

```
                                              AUGUST (376 msgs)   SEPTEMBER (115 msgs)
shipped                                        125 (0.33)            0 (0.00)
tailUnits 10 / 20 / 40, nothing else changed    77 / 75 / 75 (0.20)   0 (0.00)
unigram-only features, nothing else changed    166 (0.44)           11 (0.10)
tailUnits 20, reusedMin 0.20, tailNovMax 0.85  165 (0.44)            2 (0.02)
  ... and unigram-only                         196 (0.52)           35 (0.30)
tailUnits 40, reusedMin 0.10, tailNovMax 0.90  183 (0.49)            9 (0.08)
  ... and unigram-only                         199 (0.53)           45 (0.39)
```

Widening the tail window **alone makes things worse**: September stays at zero
and August drops from 0.33 to 0.20, because `tailNovelty` is a mean over the
window and September's novelty is high across all of it, so a wider window cannot
rescue it while the novelty ceiling stays at 0.64.

The best recurrence-side combination found is unigram-only features with
`tailUnits` 20, `reusedStateShareMin` 0.20 and `tailNoveltyMax` 0.85: it flags
30% of September messages, and takes August from 33% to 52%.

**An honesty note on what "precision cost" means here.** I have no labels for
which August messages *should* have fired. The only baseline is what the historic
configuration did. So the August column measures a rate increase, not
demonstrated false positives; some of those 71 extra August firings might be
correct catches. Calling the trade unacceptable would be going beyond the
evidence. What can be said is that every setting that reaches September also
roughly doubles the intervention rate on ordinary work, and that has to be
evaluated against how disruptive an intervention is, which nothing here measures.

### What this changes, and what it does not

- **Withdrawn.** "The September reasoning was genuinely not recurrent, at any
  granularity." That was too strong and rested on a statistic I did not look
  inside. Recurrence is present: 27 units clear 0.42, the maximum cosine in the
  corpus is 0.744, and one 27,900-character message contains a legible
  restatement at 0.549.
- **Withdrawn.** "It is not a scope problem." It is partly a scope problem. The
  earlier concatenated-run test asked whether recurrence appears when messages
  are joined; it did not ask whether recurrence already present *inside* a
  message is being ignored because it falls outside the last five units. It is.
- **Stands.** The extension works today; the positive control is unaffected.
- **Stands.** Loosening the three decision thresholds does not recover September
  at a modest cost, and that is now tested on three axes rather than one.
- **Stands, but demoted.** The per-run budget signal still separates the two
  complaint runs cleanly (2/2 against 0/106). It is no longer the only candidate;
  the feature-set change is now the other, and they address different things — the
  budget catches long unproductive turns whatever their texture, the unigram
  change catches paraphrased repetition.
- **Changed.** The recommendation is no longer "leave the recurrence gate
  untouched". Two specific code changes are now indicated, in this order:
  1. **Compute the reuse statistic over a wider span than the decision tail.**
     Keep `tailNovelty` and `noveltyDrop` on the last `tailUnits`, but let
     `reusedStateShare` count matches anywhere in the analysed window against the
     tail, or report a second statistic — the share of *all* units in the window
     with a best-previous cosine at or above `recurrenceSimilarity` (17.9% August
     against 1.1% September, a clean separation that the current tail-only
     statistic throws away).
  2. **Make the feature set configurable and try unigram-only**, or weight
     bigrams down rather than dropping them. This is the change that turns
     paraphrased repetition from invisible into detectable, and it is the one that
     matches what the measure was designed to do.
  Both should run in observe mode before either is allowed to inject, precisely
  because the August rate roughly doubles and nothing here establishes that the
  extra firings are wrong.
- **Untested.** Whether a whole-window reuse statistic would have fired on the two
  runs Joscha actually watched. The 17.9%-against-1.1% separation says the signal
  exists at corpus level; it has not been turned into a gate and replayed against
  those two runs. That is the next measurement, and it is cheap.

## Prompt-relative novelty

Run after the zero-recurrence question was settled, since every distribution here
is built on the same segmentation and would have been unreliable otherwise.

**What was built.** For each user turn: a term set for the prompt using the same
tokenizer and the same unigram(+bigram) construction `features()` uses; then the
turn's reasoning, concatenated across its assistant messages in order and stripped
of intervention markers, segmented into 22-token units. For each unit *i*:

- **prompt-drawn share** — the fraction of the unit's distinct terms that already
  appear in the prompt;
- **new-term introduction rate** — the fraction of the unit's distinct terms that
  appear neither in the prompt nor in any earlier unit of the same run.

The raw rate decays mechanically as the seen-set grows, so it is reported two
ways that control for length: a 20-unit trailing mean read at matched unit
indices (30, 60, 100, end), and the Heaps exponent β of vocabulary growth over
the whole run, which is scale-free by construction.

Corpus: every run with at least 30 units — 36 August runs, 4 other September runs,
and the 2 September runs Joscha watched (1 September 16:12→19:26 and 2 September
00:00→05:28), labelled `SEP-WATCHED`.

**The numbers, unigram terms, 20-unit trailing window.**

```
class         start           promptCh  units   chars   trail@30 trail@60 trail@100 trail@end  Heaps β  promptShare
SEP-WATCHED   09-01T16:12:00       538   1458  197078    0.162    0.170    0.167     0.015     0.574      0.238
SEP-WATCHED   09-02T00:00:12      2999    764  111569    0.222    0.107    0.074     0.026     0.558      0.460
sep-other     09-01T16:12:33      1049     54    7528    0.305      -        -       0.257     0.738      0.386
sep-other     09-01T22:08:15      1697     50    7397    0.260      -        -       0.160     0.756      0.511
sep-other     09-02T05:31:36        66    109   16090    0.391    0.161    0.112     0.125     0.592      0.076
sep-other     09-02T05:46:52        54    260   38979    0.369    0.187    0.125     0.099     0.615      0.093
aug 08-28T17:52:44                    8    280   36396   0.196    0.008    0.109     0.008     0.489      0.007
aug 08-28T22:11:07                    6    436   56963   0.115    0.078    0.114     0.097     0.485      0.024
aug 08-29T00:00:10                   74    342   44461   0.145    0.083    0.029     0.015     0.269      0.152
aug 08-29T07:47:33                   55    212   27668   0.032    0.000    0.005     0.000     0.121      0.138
aug 08-29T18:42:38                  247    429   54594   0.194    0.229    0.120     0.041     0.681      0.237
aug 08-29T20:31:04                    8    244   31407   0.269    0.152    0.158     0.127     0.632      0.000
aug 08-29T22:01:42                  107    307   41288   0.246    0.228    0.115     0.085     0.585      0.013
aug 08-30T08:24:52                    8    403   53560   0.280    0.192    0.185     0.045     0.581      0.001
aug 08-30T15:41:28                  494    186   23777   0.200    0.147    0.080     0.035     0.554      0.036
aug 08-30T16:51:14                 1237    116   14384   0.195    0.050    0.125     0.094     0.508      0.276
                                (36 August runs in total; the range across them is
                                 trail@30 0.027-0.385, trail@100 0.005-0.221, β 0.121-0.783)
```

**Requirement 1 — does it separate the two watched runs?** Within September, yes,
and cleanly: `trail@30` is 0.162 and 0.222 for the two watched runs against 0.260,
0.305, 0.369 and 0.391 for the other four. Against August, no. Twenty-five of the
36 August runs sit at or below the watched runs' `trail@30`, and three of them —
08-30T15:59 at 0.111, 08-30T17:22 at 0.140, 08-30T13:00 at 0.161 — sit below both.
At matched depth the overlap is complete: `trail@100` is 0.167 and 0.074 for the
watched runs, inside an August range of 0.005 to 0.221.

The predicted signature does not isolate them either. "Collapses toward zero while
reasoning continues" gives final trailing rates of 0.015 and 0.026 for the watched
runs — but 08-29T07:47 ends at 0.000 and 08-28T17:52 at 0.008, both lower. The
Heaps exponent puts the watched runs at 0.574 and 0.558, squarely at the August
median, and *below* all four other September runs, which is the direction the
hypothesis predicts but with no usable margin.

Prompt-drawn share does not work either: it tracks prompt length mechanically. The
highest value in the corpus, 0.511, belongs to a September run nobody complained
about.

**Requirement 2 — does it spare the productive September runs?** Yes, at
`trail@30 < 0.25`: 2 of 2 watched flagged, 0 of 4 other September runs. This is the
one requirement the measure meets outright, and it is why it is worth writing down
rather than discarding.

**The conjunction, which is the fairest form of the idea.** The measure is only
needed where the recurrence gate is silent, so the honest test restricts to those
runs:

```
runs with >=30 units: 42; recurrence gate silent on 19 of them
  trail@30 < 0.30: SEP-WATCHED 2/2   aug 13/13   sep-other 1/4
  trail@30 < 0.25: SEP-WATCHED 2/2   aug  8/13   sep-other 0/4
  trail@30 < 0.20: SEP-WATCHED 1/2   aug  4/13   sep-other 0/4
```

At the only threshold that catches both watched runs while sparing the other
September work, it also flags 8 of the 13 gate-silent August runs. Those 8 are
ordinary interactive work that nobody complained about. I have no labels saying
they were fine — the only labels in this whole exercise are Joscha's two — so
"false positives" overstates it; what can be said is that the measure flags most
gate-silent August runs indiscriminately.

**Requirement 3 — when would it resolve?** Early, and this is the useful finding
even though the measure fails. Earliest unit at which the trailing rate first
drops below each threshold, with position in the run:

```
threshold 0.25   SEP-WATCHED 09-01T16:12:00  unit 19   2,678 chars   10 min
                 SEP-WATCHED 09-02T00:00:12  unit 27   4,329 chars    9 min
                 sep-other   09-01T22:08:15  unit 33   4,848 chars    7 min
                 sep-other   09-02T05:46:52  unit 49   7,710 chars    8 min
                 sep-other   09-01T16:12:33  never
                 36 of 36 August runs cross, mean 3,259 chars / 8 min

threshold 0.15   SEP-WATCHED 09-01T16:12:00  unit 24   3,359 chars   10 min
                 SEP-WATCHED 09-02T00:00:12  unit 53   8,363 chars   19 min
                 31 of 36 August runs cross, mean 4,749 chars / 9 min
```

So an output-side novelty signal of this family resolves within the first 3,000
to 8,000 characters and inside 10 to 20 minutes of a turn — not after 190,000
characters. Latency is not what limits it. Discrimination is. That bound applies
to the whole family: whatever an output-side term-novelty statistic can tell you,
it has told you within the first few thousand characters, and continuing to watch
it adds nothing.

With unigram+bigram terms instead the picture is worse on both counts: no
separation (`trail@100` 0.398 and 0.264 for the watched runs against 0.327 and
0.329 for two others) and the collapse arrives at 101,168 characters and 107
minutes for the first watched run, which would fail requirement 3 outright.

**Requirement 4 — honest comparison with the per-run budget.** The budget wins on
this data, and it is far simpler:

```
                                      2 watched runs   other Sep runs   August runs
per-run budget (>60,000 chars/turn)         2/2              0/7           0/106
prompt-relative novelty (trail@30<0.25)     2/2              0/4            8/13 of gate-silent
```

And the natural way to rescue the novelty measure turns out to *be* the budget.
"How long does the run continue after the new-term rate collapses" separates the
watched runs perfectly — 193,719 and 103,206 characters after collapse, the two
largest in the corpus — but ranking runs by chars-after-collapse reproduces
ranking them by total reasoning characters almost exactly: the top six are in the
same order, and 17 of 42 runs hold the identical rank. That is the budget with two
extra steps and a tunable threshold in front of it.

**What this does and does not establish.** The idea is well posed and the
measurement is clean, and it fails on this corpus. It is worth being clear about
how weak the test necessarily is: there are two labelled positives, both from one
project on one day, and the thresholds for both signals were chosen after looking
at those two. Neither the budget nor this measure is validated out of sample. What
the comparison shows is only that on the evidence available the budget separates
the cases completely and this measure does not, and that adding the prompt as a
reference point did not supply the missing signal — the watched runs draw 24% and
46% of their terms from the prompt, and the run with the highest prompt-drawn
share of all was productive.

One thing the exercise does support, indirectly: the reason a rich prompt looked
like a confounder in the earlier section is visible here. Prompt-drawn share and
prompt length move together, and both move independently of whether the run was
one Joscha complained about. That is another reason to treat the prompt-richness
hypothesis as unresolved rather than as an explanation.

## The removed reasoning cap

Written in plain terms, because this is the part that matters most.

### The claim, checked

**The server does set a limit.** The llama.cpp server that runs this model is
launched from the llama-swap configuration, and the launch line for
`qwen3.8-27b-b580-96k-q4` contains `--reasoning-budget 4096`. That means: after
4,096 tokens of reasoning, the server itself ends the reasoning block, inserts a
fixed sentence, and lets the model start answering. A token here is a piece of a
word; on this model 4,096 tokens works out at roughly 16,800 characters of text.
The comment above that line in the configuration says the limit was added on
15 August as a "runaway-thinking guard", after a case where the model burned its
whole output allowance on reasoning and returned an empty answer.

**The extension does switch it off.** On every request it sends
`reasoning_budget_tokens: 2_147_483_647`. That number is the largest value the
field accepts. In effect it says "no limit".

**Is that unconditional?** Almost. The relevant code sends the override only after
passing this guard:

```ts
if (active.mode !== "inject" || !modelEnabled(ctx?.model, active) || !controlUrl || !payload) {
    ... return;              // request goes out unchanged
}
```

So the override is sent whenever three things hold: the extension is in `inject`
mode, the model matches the configured pattern, and the provider is one whose
control route it recognises. Under the configuration that is actually loaded —
mode `inject`, pattern `*qwen3.8*`, provider llama-swap — all three hold for every
request to this model. There is no per-prompt exception and no code path anywhere
that sends a smaller number. Nothing restores a finite limit when the extension
decides not to intervene. The comment in the source says the choice was
deliberate: it keeps the server's own automatic trigger "out of reach so this
request can only be ended by the live control action".

**And the server honours it.** From the source of the build that is actually
running:

```cpp
int reasoning_budget = json_value(body, "reasoning_budget_tokens",
                       json_value(body, "thinking_budget_tokens", -1));
if (reasoning_budget == -1) {
    reasoning_budget = opt.reasoning_budget;     // the --reasoning-budget 4096 from the launch line
}
```

The value from the request wins unless it is -1. The extension never sends -1, so
the launch-line limit of 4,096 is replaced by "no limit" on every request. The
schema accepts values up to 2,147,483,647, so nothing clamps it.

### It is visible in the record, and it stopped on 28 August

When the server's own limit fires it appends a fixed sentence to the reasoning:
"Wait, I'm overthinking this. Let's answer now." That sentence is a fingerprint. I
counted messages whose reasoning ends within 80 characters of it — that is, where
the block really did stop there, rather than the model quoting the sentence back
later from earlier context.

```
day          assistant messages with reasoning    limit actually fired
2026-08-15                 175                            4
2026-08-16                 254                           30
2026-08-17                 240                           43
2026-08-18                 275                           34
2026-08-22                 355                           35
2026-08-25                 133                           25
2026-08-27                 167                           33
2026-08-28                 206                           23
2026-08-29                 161                            0
2026-08-30                  81                            3
2026-08-31                 225                            0
2026-09-01                 108                            0
2026-09-02                  36                            0
```

Hour by hour, the last firings are in the 17:00Z hour of 28 August, and there are
none after. The extension's configuration file was last written at 19:46 local
time on 28 August, which is 17:46Z. The two line up. From that moment the server's
limit never fires again.

The lengths agree. Between 16 and 28 August, across 2,395 reasoning blocks, not one
exceeded 20,000 characters — the ceiling the limit imposes. From 29 August onward
three blocks exceed it, the longest 28,313 characters.

So the claim is verified. The limit was doing real work, roughly 20 to 40 times a
day, and the extension turned it off. Note also what this means for the earlier
sections: the 28 August configuration change, which I set aside as "not at the
break", turns out to be exactly when the override became universal. It is a
different event from the 30 August moment when the extension stopped recording,
and both matter. Between 30 August and now there has been no limit of either kind.

### But it does not explain the two long turns

Here the claim needs correcting, and the correction is the important part.

The server's limit applies to **one reasoning block** — the thinking inside a
single assistant message. It says nothing about how many messages a turn may
contain. The two turns Joscha watched were long by having many ordinary-sized
messages, not by having enormous ones. Putting the 4,096-token limit back and
replaying those turns:

```
turn                    messages   reasoning     blocks over    characters      what remains
                                   characters    the limit      it would cut
1 Sept 16:12 -> 19:26         58      197,021             1          11,100        185,921
2 Sept 00:00 -> 05:28         28      111,542             0               0        111,542
```

The first turn loses 5.6% of its reasoning. The second loses nothing at all — not
one of its 28 messages came near the limit; the average was about 4,000
characters against a limit of 16,800. Restoring the cap would not have prevented
either turn, and would not have shortened the longer one in any way a person would
notice.

**So the per-turn budget I proposed earlier is not a restoration of something the
extension removed.** The thing that was removed was a per-message limit; the thing
that is missing is a per-turn limit. They act at different scales and neither
substitutes for the other. That has to be argued on its own merits, which is where
the earlier section left it: it separates the two complaint turns from everything
else on the data available, and it is fitted to two examples.

### The simpler alternative: a large but finite number

The proposal is to send, say, 8,192 instead of 2,147,483,647. The extension keeps
control in the normal case; if it stays silent the server still stops the block.

**How much code.** One constant, or one configuration field with a default. Three
lines. No new state, no new event class, no new telemetry, nothing to calibrate in
observe mode first. By a wide margin the cheapest change discussed in this
document.

**Can it cut legitimate long reasoning?** That is the real question, and it can be
answered from the record. Across the 104 August interventions where the gate fired
mid-stream, the character position at which it first fired was:

```
median 1,500 characters   (about   366 tokens)
90th   3,600              (about   878)
99th  13,200              (about 3,220)
max   14,100              (about 3,439)
```

So the extension normally makes its decision after a few hundred tokens, and in
the most extreme case it had decided by 3,439. The old limit of 4,096 sits above
that maximum, but only by 19% — close enough that on a slightly longer stall the
server would have cut in first and taken the decision away from the extension.
8,192 sits 2.4 times above the observed maximum, which leaves the extension in
charge in every case seen in five days of records while still bounding a runaway
block at about 33,000 characters. 16,384 would be safer still and would still stop
the pathological case the guard was written for.

**What it buys and what it does not.** It buys back the guarantee that a single
reasoning block terminates even when the extension has nothing to say, which is
the property the 15 August guard existed to provide and which has been absent
since 28 August. It does not buy any limit on a turn as a whole, and on the
evidence above it would not have changed either of the turns Joscha watched.

### Which I would choose

Both, in this order, because they fix different things.

**First, the finite number, now.** It is three lines, it restores a safety property
the extension silently removed, and at 8,192 the measured risk of it pre-empting
the extension is zero across every intervention in the record. There is no reason
to defer it and no calibration to do. It should be argued for as a bug fix — the
extension disabled a guard and did not replace it — rather than as a feature.

**Second, the per-turn limit, in observe mode.** It is the only signal tested here
that separates the two turns Joscha complained about from everything else, and it
is also the only one aimed at the thing he actually experienced, which was a turn
that ran for hours rather than a message that thought for too long. But its
thresholds are fitted to two examples from one project on one day, it needs
run-scoped counters that do not exist yet, and it should run without intervening
for a week before it is allowed to interrupt anything.

**And one thing I would not do:** treat the finite number as the answer to Joscha's
complaint. It is not. It closes a hole the extension opened. The complaint needs
the per-turn limit, and the per-turn limit still rests on two examples.

## The exact change to restore the cap

### 1. The edit

File: `extensions/reasoning-intervention/index.ts`, lines 395–398.

Before:

```ts
			// The server-wide budget has its own fallback message. Keep that
			// automatic trigger out of reach so this request can only be ended by
			// the live control action and its request-scoped message below.
			reasoning_budget_tokens: 2_147_483_647,
```

After:

```ts
			// A finite ceiling, well above where the gate normally decides, so a
			// reasoning block still ends on its own if the gate never fires.
			reasoning_budget_tokens: 8192,
```

Send a number rather than dropping the field. If the field is removed the server
falls back to whatever its launch line says, which here is 4,096 — a value the
extension cannot see, cannot rely on, and which is too close to where the gate
sometimes decides. Sending the number explicitly means the behaviour is the same
on any server and is visible in the code. Making it a configuration setting with
8,192 as the default would be better still, but the one-line change is enough and
is what I would apply first.

### 2. The message

The two cases cannot be given different wordings on this server build. There is
one message per request. It is turned into tokens once, when the request starts,
and the same tokens are emitted whether the server ends the block because it ran
out of length or because the extension asked it to. The control endpoint reads
only the completion id and the action; it has no way to supply a different
sentence.

So restoring the cap makes the current wording sometimes false. "I am repeating
the same reasoning" would be emitted after a block that simply got long.

What to do, cheapest first:

- **Change the wording to something true in both cases.** This is a configuration
  edit, no code. Replace the phrasings the extension arms with ones that claim
  only that thinking is over, not why — for example "I have thought about this
  enough. I will continue the task now with the next concrete step." That is
  accurate whether the extension decided or the length ran out.
- If the class-specific wording matters more than the accuracy, the alternative is
  a server change: have the control endpoint accept a message and re-tokenise it
  before forcing. That work is already half-described in the README and has not
  been done.

I would take the first. The wording is a config file; the distinction is not worth
a server rebuild.

### 3. The value

8,192 tokens, not the launch line's 4,096.

The extension has never taken longer than about 3,400 tokens of reasoning to
decide; 4,096 leaves only a fifth of that as headroom, so a slightly slower stall
would have the server cut in and take the decision away, while 8,192 leaves the
extension in charge in every case in the record and still stops a runaway block at
roughly 33,000 characters.

### 4. What breaks

Two things, one harmless and one worth knowing.

**The extension reads a server cutoff correctly.** Its default list of phrases to
ignore already contains the server's own cutoff sentence. When it sees one it
removes that text before judging whether the model is circling, marks the block as
having been ended by the runtime, and — because the relevant setting is off by
default — does not then intervene on top of it. So it does not mistake the
server's sentence for the model's own thinking, and it does not double up.

**But it can report an intervention that never happened.** The sampler refuses to
be forced unless the reasoning block is still running; if the block has already
ended it does nothing and says so. The server ignores that answer and replies
"success" regardless. So if the length cutoff lands first and the extension's
request arrives a moment later, the extension is told it worked and writes an
"injected" record. Nothing goes wrong in the conversation — no text is inserted,
the turn continues normally — but the log gains an entry for an intervention that
did not occur.

That is rare today and stays rare at 8,192, because the gate almost always decides
long before the ceiling. It is worth writing down because it is the one way the
two mechanisms can now disagree, and because the log is the only instrument there
is. If it ever needs fixing, the fix is on the server: return the sampler's answer
instead of a fixed success.
