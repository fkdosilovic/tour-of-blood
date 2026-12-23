# Tour of blood

Learn the [Blood programming language](https://github.com/anomalyco/blood)
by building small programs you can run in your terminal. These tours assume
you already write software. You'll run a small program, then learn the
Blood syntax and design choices that make it work.

Start with [Build `bwc`](bwc.md). You'll count lines, words, and bytes
from stdin and files, and find out why a word-counting program needs to
remember what happened in the previous read.

Then [build `httpcheck`](httpcheck.md) to check HTTP endpoints concurrently
with a deadline for each request and a local fixture to test against.

The tour uses Blood `0.0.19` and Clang 16 or newer. Installation links
and commands are in the first chapter. The
[source repository](https://github.com/fkdosilovic/tour-of-blood)
contains the finished programs and tests.
