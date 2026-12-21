The folder of the archives holds one folder per program, and every archive is a `.log` or a
`.jsonl` file. The summary file of a program (`<program>_csummary.log`) holds the same lines as
the archives of that program and is never read as an archive of its own.

The lines are parsed by the library of cmon-logging itself (`parseLogLine`), so a text archive
and a JSONL archive are read the same way the family writes them. The `fields` of a line are an
object in a JSONL archive and the text of the fields in a text archive.
