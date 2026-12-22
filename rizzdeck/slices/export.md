`export-diagnostics --anonymized` answers with the numbers of a machine and with nothing else:

```bash
tracehound export-diagnostics --anonymized --since 7d --json
```

The payload holds the counts, the timings, the totals of the tokens and of the bytes, the cache,
the cuts, the names of the programs, and the SHA-256 of the ids of the sessions and of the
traces. `--since` keeps only lines at or after the window start. It holds no code, no path, no
prompt, no hostname and no secret - the fields of a line are read one key at a time, and every key
that is not on the list stays where it is. The payload goes through the redactor of the family
(`@cmoniq/cmoniq-redactor`) as the second gate, and zero network calls are ever made.

If `@cmoniq/cmoniq-redactor` fails, no export is written, the failure is reported on `stderr`, and
the command exits with a nonzero exit code.

The flag `--anonymized` is what the command asks for: without it the command is refused, because
there is no other export.
