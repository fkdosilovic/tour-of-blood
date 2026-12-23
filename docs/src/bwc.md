# Tour 1: Build `bwc`

```sh
printf 'one two\nthree' | ./bwc
```

```text
1 3 13
```

That's **one line, three words, and thirteen bytes**. `three` counts as a
word, but there's no newline after it, so it doesn't add a line. By the
end of the tour you'll be able to count files, pick which columns to
print, and process inputs larger than memory.

## 1. Count newline bytes

Get [Blood 0.0.19](https://github.com/anomalyco/blood/releases/tag/v0.0.19)
from the [Blood releases page](https://github.com/anomalyco/blood/releases),
and install Clang 16 or newer for native builds. If you extract the
release manually, keep `blood` and its bundled `std-store` together. You
can symlink the executable into `~/.local/bin` if that directory is on
your `PATH`.

From the Tours of Blood checkout, create a scratch project so you can edit
freely and still come back to the finished source:

```sh
tour_repo=$PWD
blood --version
scratch=$(mktemp -d)
blood new "$scratch/bwc" --name bwc
cd "$scratch/bwc"
blood toolchain use 0.0.19
```

Replace the generated `main.blood` with:

```blood
namespace bwc

fn count_lines(input: [u8]) -> u64 {
    let lines: u64 = 0
    for byte in input {
        if byte == '\n' {
            lines += 1
        }
    }
    lines
}

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    let input = std.bytes.Bytes.new()
    while std.sys.Stdio.read_in(mut input)? > 0 {}
    std.sys.Stdio.write_out("${count_lines(input.view_of())}\n")?
}
```

```sh
printf 'one two\nthree' | blood run
```

The program prints `1`. Try adding a `\n` at the end of the input: it
now prints `2`.

The two functions tell you different things. `count_lines` takes a
borrowed slice of bytes (`[u8]`) and returns a number; it doesn't need a
terminal or filesystem. `main` declares that it **needs** standard I/O
and **can fail** with an I/O error. The `?` passes that failure back to
the caller. The input buffer is a `let` binding, like `lines`; the
call-site `mut` tells you that the read can change it.

## 2. Add word and byte counts

To count a word, look for the transition from whitespace to a non-space
byte. There is no need to split the input into strings. The state you
need is a single boolean: *was the previous byte inside a word?*

Create `count.blood` in the same project:

```blood
namespace bwc

@derive(Copy)
pub struct Counts {
    lines: u64 = 0,
    words: u64 = 0,
    bytes: u64 = 0,
}

@derive(Copy)
pub struct Counter {
    counts: Counts = Counts {},
    in_word: bool = false,
}

pub fn Counter.feed(mut counter: Counter, chunk: [u8]) {
    counter.counts.bytes += chunk.len
    for byte in chunk {
        if byte == '\n' {
            counter.counts.lines += 1
        }
        let is_word_byte = !std.bytes.is_space(byte)
        if is_word_byte && !counter.in_word {
            counter.counts.words += 1
        }
        counter.in_word = is_word_byte
    }
}
```

Replace `main.blood` with:

```blood
namespace bwc

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    let input = std.bytes.Bytes.new()
    while std.sys.Stdio.read_in(mut input)? > 0 {}

    let counter = Counter {}
    counter.feed(input.view_of())
    let counts = counter.counts
    std.sys.Stdio.write_out("${counts.lines} ${counts.words} ${counts.bytes}\n")?
}
```

Both files share `namespace bwc`. `Counter.feed` is a method: its first
parameter is the counter itself. At a dot call such as `counter.feed(...)`,
Blood supplies the mutable receiver. The slice returned by `view_of()`
lends the bytes to the method without copying them.

```sh
printf 'one two\nthree' | blood run
printf 'café\n' | blood run
```

```text
1 3 13
1 1 6
```

The second example assumes the shell receives UTF-8. `é` takes two bytes.
The scanner counts bytes and treats ASCII whitespace as separators, so it
can also process input that isn't valid UTF-8.

## 3. Stream input without splitting words

So far `read_in` appends to `input` until EOF. For a large input, you
only need the current chunk and the counts so far. Replace `main.blood`
once more:

```blood
namespace bwc

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    let counter = Counter {}
    let chunk = std.bytes.Bytes.with_capacity(4096)
    while std.sys.Stdio.read_in_max(mut chunk, 4096)? > 0 {
        counter.feed(chunk.view_of())
        chunk.clear()
    }

    let counts = counter.counts
    std.sys.Stdio.write_out("${counts.lines} ${counts.words} ${counts.bytes}\n")?
}
```

`clear()` resets the buffer length so the next read can reuse its
capacity. The borrow of the bytes ends when `feed` is done; `clear()`
can then mutate the buffer. The counter lives **outside** the loop:
if one chunk ends with `thr` and the next starts with `ee`, `in_word`
is still `true`, and `ee` doesn't start a new word.

Create `count_tests.blood`. A test can force that exact split without
relying on a pipe to deliver particular read sizes:

```blood
namespace bwc

test "a word survives a chunk boundary" {
    let counter = Counter {}
    counter.feed("one two\nthr")
    counter.feed("ee")
    assert counter.counts.lines == 1
    assert counter.counts.words == 3
    assert counter.counts.bytes == 13
}
```

```sh
blood test --engine vm
```

One test should pass. This isolated scanner test uses Blood's VM; you'll
build the finished CLI as a native executable in the next section. To see
the test catch the bug, temporarily put
`counter.in_word = false` at the start of `feed`. The test fails
because it now counts four words. Remove that line and run it again.
The [finished tests][tests] try the same input at every split, including
an empty chunk at either end.

## 4. Count files and choose columns

Switch back to the finished project:

```sh
cd "$tour_repo/bwc"
blood test
blood build -o ./bwc
printf 'one two\nthree' | ./bwc -cl
```

```text
1 13
```

The command-line parser in [`main.blood`][main] is generated from
the `Options` struct by `@derive(cli.Command)`. Its `bool` fields become
flags and its positional `Vec<str>` collects file arguments. Run
`./bwc --help` to see the usage text generated from the same declaration.
The order of the flags doesn't change the order of the columns.

Try a file, an intentionally missing file, and then stdin. From the
finished project directory:

```sh
sample_dir=$(mktemp -d)
printf 'a b\n' > "$sample_dir/first.txt"
(cd "$sample_dir" && printf 'c' | "$tour_repo/bwc/bwc" first.txt missing.txt -)
echo "exit: $?"
```

Stdout contains:

```text
1 2 4 first.txt
0 1 1 -
1 3 5 total
exit: 1
```

Stderr also reports `missing.txt`. The CLI handles each input error so it
can finish the other inputs before returning status `1`.

In [`count.blood`][count], `count_file` uses the same scanner as
stdin. It opens a descriptor via `std.sys.Fs`; the descriptor is
**linear**, so the function must give it back. The `defer` registers a
`close(move file)` immediately after the open succeeds. That transfers
ownership to the close operation when the function exits, including when
a read fails. The file-counting test calls this same function with
`provide { std.sys.MemFs }`, which gives it an in-memory filesystem in
place of the host filesystem.

## Try it yourself

Add a test for a UTF-8 non-breaking space between `a` and `b`. Predict
the line, word, and byte counts before running it. Then add a case with
an ordinary ASCII space and explain why the result changes. Keep
`Counter.feed` independent of I/O.

If you ask an agent to write the test, give it the version and the
behavior to preserve: “Using Blood 0.0.19, test that the `bwc` scanner
splits only on ASCII whitespace, even if a UTF-8 sequence spans two
chunks. Feed byte slices directly, and verify with `blood test`.”

[tests]: https://github.com/fkdosilovic/blood-intro-for-humans/blob/master/bwc/bwc_tests.blood
[main]: https://github.com/fkdosilovic/blood-intro-for-humans/blob/master/bwc/main.blood
[count]: https://github.com/fkdosilovic/blood-intro-for-humans/blob/master/bwc/count.blood
