# Tour of blood

Learn the [Blood programming language](https://github.com/anomalyco/blood) by
building and running small programs locally.

1. [`bwc`](bwc/README.md) — count lines, words, and bytes.
2. [`httpcheck`](docs/src/httpcheck.md) — check HTTP endpoints concurrently
   with per-request deadlines and a built-in loopback fixture
   ([source](httpcheck/)).
3. [Bloodline (`bline`)](docs/src/bline.md) — publish posts and follow accounts
   through a local SQLite-backed REST API ([source](bline/)).

Read the [online book](http://filipk.dosilovic.com/tour-of-blood/)
or preview it locally with [mdBook 0.5.4](https://github.com/rust-lang/mdBook/releases/tag/v0.5.4):

```sh
mdbook serve docs
```

The book is written in Markdown under [`docs/src/`](docs/src/).
