# `bwc`: count lines, words, and bytes

Follow the [step-by-step walkthrough](../docs/src/bwc.md) to build the counter
from scratch, or run the finished program below.

Install [Blood 0.0.22](https://github.com/anomalyco/blood/releases/tag/v0.0.22)
and put `blood` on your `PATH`. Native builds need Clang 16 or newer.
From the repository root:

```sh
cd bwc
blood test
blood build -o ./bwc
printf 'one two\nthree' | ./bwc
```

```text
1 3 13
```

By default, `bwc` prints lines, words, and bytes, in that order. Select
columns with `-l`, `-w`, and `-c`, or use `./bwc --help`:

```sh
printf 'one two\nthree' | ./bwc -w
./bwc -l count.blood main.blood
printf 'one two\nthree' | ./bwc -c - count.blood
```

With no file operands, `bwc` reads stdin. Use `-` to read stdin alongside
files and `--` before a filename that starts with `-`. Multiple operands
produce a `total` row. If a file can't be read, `bwc` reports the error on
stderr, continues with the remaining files, and exits with status 1. The
total includes only inputs that were read successfully.

A line is a newline byte (`\n`), so an unterminated last line adds no line
to the count. A word is a run of bytes separated by ASCII whitespace:
space, tab, newline, carriage return, vertical tab, or form feed. The input
doesn't have to be valid UTF-8; filename arguments use text.
