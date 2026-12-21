`session` and `trace` answer with the lines of the archives. With `--siblings` they answer with
the lanes of the sibling tools as well - the read-only command that answers with JSON of each tool
that is installed on the machine:

```bash
tracehound session host:ses_123 --siblings --json
```

Each lane says what happened to it: `ok` with the JSON of the tool, `skipped` with the reason it
was not asked, `failed` with the reason it gave no answer. A tool that is not installed is
skipped, never an empty answer.

The candidates are `rattorney`, `squirrelevant`, `reqcoon` and `quotapus`. A tool is a lane when
the registry of the machine names it (`~/.config/cmoniq/cmoniq-tools.json`, or
`$CMONIQ_TOOLS_FILE`) and its command is on the `PATH`. A lane asks the tool; it never opens the
store of another tool.
