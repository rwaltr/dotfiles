---
name: grilling
description: Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases.
---

Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the user's answers before the next round.

Format a round like so:

```
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>

---

❓ **Q2** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>
```

Word each question so "yes" accepts your recommended answer.

## Match the channel to the question

A frontier question has one of two shapes, and each wants a different channel:

- **Closed**: a real set of named alternatives (Postgres / SQLite / event log). Ask it through the `ask_user_question` tool: one question per decision, 2-4 options, your recommendation first and labelled `(Recommended)`, a one-line description on each option.
- **Open**: no honest option list ("what's the real constraint here?"). Ask it as chat text, in the round format above. Never invent options to force an open question into the picker.

A round can use both: one `ask_user_question` call carrying the round's closed questions, plus prose for the rest, then wait. The dependency rule holds either way: a question that depends on another still open in this round belongs to a later round, picker or prose. The tool's `Type something.` row is the escape hatch, not the point: author options only when they are genuinely the alternatives.

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent with a fresh context window to find it; don't ask the user for anything you could look up yourself. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now. The _decisions_ are the user's: put each to them and wait.

The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.
Adapted from https://github.com/mattpocock/skills (MIT, Copyright (c) 2026 Matt Pocock). See LICENSE.
