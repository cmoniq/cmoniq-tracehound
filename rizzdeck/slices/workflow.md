1. **Start with the summary.** It names the programs, the runs, the problem categories (`failure`, `refusal`, `chatter`), and build freshness (`current`, `superseded`, `unknown`) in one call:
   ```bash
   tracehound summary --since 24h --hide-old-builds --json
   ```
2. **Find the active failure.** Filter out expected guard refusals, operational chatter, and superseded older builds:
   ```bash
   tracehound problems --since 24h --category failure --hide-old-builds --json
   ```
3. **Read the story of one run.** The trace id of a problem line is the way into the run:
   ```bash
   tracehound trace 01JABCDEF --json
   ```
4. **Read the story of one session.** Give the whole id without its host: tools log one session under different hosts, and a part of an id is refused:
   ```bash
   tracehound session ses_123 --json
   ```

Every result that reads the archives carries the same fields: `command`, `dir`, `since`,
`program`, `count` (the entries in the result) and `total` (the entries that were found). A
result that was cut by `--limit` says so: `count` is smaller than `total`. The export has a
payload of its own.

The `build_id` of a run is the identity of the build that the run recorded in its end line, and
the `build_ids` of a session, a trace and of the problems name the builds whose archives wrote
the lines of the result. A run that recorded no identity is `unknown`: the identity is read as
it was recorded and never guessed from the checkout of the machine.

The runs are ordered by the moment they happened. The `time` of a run is that moment in
milliseconds since the epoch, so a reader can sort and compare the runs itself.
