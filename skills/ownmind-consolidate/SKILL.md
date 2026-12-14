---
name: ownmind-consolidate
description: Check the user's OwnMind memories for contradictions and duplicates, and settle the real ones through OwnMind's conflict rules. Use when the user asks to consolidate, clean up, deduplicate or check their OwnMind memories for conflicts, or types /ownmind-consolidate.
---

# Consolidate OwnMind memories

OwnMind can find memories that share a topic, but it can't tell whether they disagree. You judge each pair, and OwnMind's conflict rules decide what happens to the ones you flag. Use only the `ownmind` command and OwnMind's MCP tools; don't edit files, repositories or settings.

## Steps

1. Run `ownmind consolidate --json`.
   - If the command is missing, tell the user to install the CLI (`npm install -g github:aNasiusA/ownmind`) and run `ownmind login`, then stop.
   - If it fails for another reason, or OwnMind's MCP tools aren't connected, report the error and stop. Don't work around it.
   - If `pairs` is empty, reply "Nothing to consolidate." and stop.
   - Note `checked_until` and `complete`.
2. For each pair (an `older` and a `newer` memory, with full content), decide:
   - **Contradiction**: both can't be true now, e.g. a changed address, a reversed preference, or a superseded plan or status. Call OwnMind's `update_memory` on the memory that is true now (usually the newer one) with `replaces: [the other id]` and no other fields.
   - **Duplicate**: one says everything the other says. Do the same, keeping the more complete one.
   - **Anything else**: related but compatible, different topics, or you're unsure. Leave both alone.

   Never change a memory's content, provenance, importance, category or tags, and never call `forget` or `remember`. When in doubt, leave both: a wrong merge loses a fact, while a missed one only waits for the next run.
3. If `checked_until` isn't null, run `ownmind consolidate --done <checked_until>` with the value from step 1. If `complete` was false, say that more pairs are left for the next run.
4. Reply briefly: how many pairs you checked, then one line per change with both ids and titles, your decision, and the first line of OwnMind's reply. If nothing changed, say so.

## How the conflict rules decide

You don't need to apply these yourself; they explain OwnMind's replies.

- Same provenance: the newer memory wins and the other is archived.
- A stated memory replacing an inferred one: the stated one wins.
- An inferred memory replacing a stated one: kept out at importance 1–3, or sent to the user's review at 4–5 and for `user` and `preference` memories. If OwnMind says "Not kept" or "Sent to the user's review", tell the user; don't retry.
- Nothing is deleted: losers are archived and can be restored in the web UI (`ownmind ui`).
