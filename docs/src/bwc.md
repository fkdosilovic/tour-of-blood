# Tour 1: Build `bwc`

The finished program behaves like this:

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

From the Tour of blood checkout, create a scratch project so you can edit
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

The program prints `1`.

### Exercise 1: Add a final newline

Add `\n` after `three` and run the command again:

```sh
printf 'one two\nthree\n' | blood run
```

The program now prints `2`. It counts newline bytes, so an unterminated
last line doesn't add to the total.

### Where names come from

`namespace bwc` gives the declarations below it a shared name prefix.
It lasts until the next `namespace` declaration or the end of the file.
We'll add another file to `bwc` soon; it can refer to names in the same
namespace directly. A namespace organizes **names**; a package organizes
**source files and dependencies**. The generated `package.blood` has an
`entry` pointing to `bwc.main`. `pub` exports `main`; `count_lines` is an
internal helper.

Blood uses dotted names instead of import statements. `std.bytes.Bytes`
is the type `Bytes` in the standard library's `std.bytes` namespace, and
`.new()` constructs one. Common names such as `Vec` (a growable collection)
and `Option` (a value that may be absent) are available unqualified through
the prelude.

### Choose the type that matches the data

`fn count_lines(input: [u8]) -> u64` takes a byte slice and returns a count.
The `u` in `u8` and `u64` means unsigned; the number is the width in bits.
A `u8` holds one byte, from 0 to 255. A `u64` can count well beyond 255
newlines. Blood also has `u16` and `u32`, signed integers `i8`, `i16`,
`i32`, and `i64`, floating-point types such as `f32` and `f64`, and `bool`
for `true` or `false`. The comparison with `'\n'` checks for the newline
byte; it doesn't decode the input as text.

| Type | When to use it |
| --- | --- |
| `[u8]` | A borrowed view of bytes. `count_lines` can read them without owning or copying the buffer. |
| `std.bytes.Bytes` | An owned, growable byte buffer. Use it when reading arbitrary input or appending raw bytes. |
| `[u8; N]` / `Vec<u8>` | An array of `N` bytes / an owned, growable collection of byte elements. `Vec<T>` works for other element types too. |
| `str` | Owned UTF-8 text: useful for filenames and messages. A borrowed text view has type `view str`. |

`let lines: u64 = 0` declares a mutable local with an explicit type.
`let input = ...` lets Blood infer its type from the constructor. The
last expression, `lines`, supplies the return value without a `return`
keyword. `main` omits `-> ...` because it returns unit (`()`).
`"${...}\n"` builds text by interpolating the expression and appending
a newline; `write_out` can borrow the text's UTF-8 bytes.

### `needs` names services, not every dependency

`std.sys.Stdio` is a **service**: a named interface for operations like
reading stdin and writing stdout. `main` must declare it in `needs`
because it calls those operations. For an executable, Blood wires in the
default system implementation, `std.sys.SystemStdio`. A test can supply
another implementation for the same service.

`std.bytes.Bytes`, on the other hand, is a **data type**. `Bytes.new()`
constructs a value, and `view_of()` borrows bytes from it. Neither call
requires a service. `needs` tracks service requirements, including those
of functions you call; it isn't a list of types or namespaces you use.
That is why `count_lines` can omit `needs` entirely.

### Exercise 2: Remove a required service

Temporarily remove `needs { std.sys.Stdio }` from `main` and run
`blood check`. Where does the compiler object: when you create the
buffer, or when you read stdin? Look for `service_wiring` on the I/O call,
then restore the clause and check again.

### How I/O failures propagate

`fails { std.sys.IoError }` is a separate part of the signature: it tells
callers which typed failure can escape. On success, `read_in(mut input)?`
yields the number of bytes read; `0` ends the loop. On failure, `?`
propagates the error instead of yielding a count. A `Result<T, E>` is
different: it is an ordinary value you can store or match. This read
yields a `u64` on success and uses `fails` for its error path.

`mut input` at the call site grants the read operation exclusive
mutable access to the buffer so it can append bytes. The buffer still
belongs to `main`. Without `mut` or `move`, a parameter normally borrows
its argument for reading.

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

Both files declare `namespace bwc`, so `main.blood` can use `Counter`
directly. `struct` groups named fields; `Counter {}` initializes them from
their defaults. `Counts` holds the output, while `Counter` also remembers
whether the last byte was inside a word.

`@derive(Copy)` tells Blood to give these small structs value-copy
semantics. `let counts = counter.counts` takes a copy of the three
integers, leaving the counter intact. Owned buffers such as `Bytes`
aren't `Copy`: borrow them when you only need access, or use `.clone()`
when you need a separate owned value.

`Counter.feed` is a method: it's declared as `Type.name` and takes a
`Counter` as its first parameter. A dot call, `counter.feed(...)`,
supplies the mutable receiver automatically. The `chunk: [u8]` parameter
only borrows the slice returned by `view_of()`. The method changes the
counter without changing or copying the input bytes.

### Exercise 3: Count bytes in UTF-8 text

Predict the three counts for each input, then run both commands:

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
capacity. The borrow checker lets `clear()` mutate the buffer because
the view's last use was the call to `feed`. If you kept the view and used
it after `clear()`, Blood would reject the intervening mutation. You
don't have to annotate the view with a lifetime.

The counter lives **outside** the loop: if one chunk ends with `thr` and
the next starts with `ee`, `in_word` is still `true`, and `ee` doesn't
start a new word. The test below uses string literals for convenience;
the `[u8]` argument borrows their UTF-8 bytes.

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

`test "name" { ... }` registers a test without a separate harness, and
`assert` records a failed check if its condition is false. One test
should pass. This isolated scanner test uses Blood's VM; you'll build the
finished CLI as a native executable in the next section.

### Exercise 4: Break the chunk-boundary test

Temporarily put `counter.in_word = false` at the start of `feed` and run
`blood test --engine vm` again. Which assertion fails, and why? Once you
reset the word state on every read, `thr` and `ee` count as two words.
Remove the added line and rerun the test to confirm it passes again.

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

`@derive(...)` asks the compiler to generate an implementation from a
declaration. Earlier, `@derive(Copy)` gave counts copy semantics. In
[`main.blood`][main], `@derive(cli.Command)` generates the parser from
the `Options` struct. The `@cli.Command(...)` attributes describe flag
names and help text. Its `bool` fields become flags and its positional
`Vec<str>` collects file arguments. Run `./bwc --help` to see the usage
text generated from the same declaration. The order of the flags
doesn't change the order of the columns.

### Exercise 5: Keep going after a file error

Run the finished CLI with a file, an intentionally missing file, and
then stdin. Before running it, predict which inputs will appear in the
total and what exit status the shell will report.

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

Stderr also reports `missing.txt`. Look at `run` in [`main.blood`][main]:
`try`/`catch` handles the failure for each input rather than letting it
escape. The `catch` arm binds the error, prints it, and continues the
loop. `run` still declares `fails { std.sys.IoError }` because failures
such as writing to stdout can escape. The finished `main` catches those
failures and returns a `u8` process exit status.

In [`count.blood`][count], `count_file` uses the same scanner as stdin
but asks for the filesystem service, `std.sys.Fs`. `open` returns an
owned file descriptor. The read calls borrow it; `close(move file)`
takes ownership and consumes it. Unlike `mut`, `move` transfers the
value instead of lending it. A descriptor is **linear**: Blood checks
that you consume it exactly once.

`defer` schedules the close when the function leaves its scope, even if
a read fails and `?` propagates the error. The [file-counting test][tests]
uses `provide { std.sys.MemFs }` to bind the `Fs` service to an
in-memory implementation. Blood calls an implementation of a service a
**layer**. `needs` declares what `count_file` depends on; `provide`
selects the layer to use for the calls in that block. The test calls
the same file-counting code without touching the host filesystem.

## Exercise 6: Compare ASCII and Unicode whitespace

Return to your scratch project (`cd "$scratch/bwc"`) and add a test with a
UTF-8 non-breaking space between `a` and `b`. Predict the line, word, and
byte counts before running `blood test --engine vm`. Then add a case with
an ordinary ASCII space and explain why the result changes. Keep
`Counter.feed` independent of I/O.

If you ask an agent to write the test, give it the version and the
behavior to preserve: “Using Blood 0.0.19, test that the `bwc` scanner
splits only on ASCII whitespace, even if a UTF-8 sequence spans two
chunks. Feed byte slices directly, and verify with `blood test`.”

For a quick reference after the tour, try `blood guide language`,
`blood guide effects`, or `blood guide ownership`.

[tests]: https://github.com/fkdosilovic/tour-of-blood/blob/master/bwc/bwc_tests.blood
[main]: https://github.com/fkdosilovic/tour-of-blood/blob/master/bwc/main.blood
[count]: https://github.com/fkdosilovic/tour-of-blood/blob/master/bwc/count.blood
