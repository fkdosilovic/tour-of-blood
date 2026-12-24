# Tour 2: Build `httpcheck`

Give `httpcheck` a slow URL followed by a healthy one. The healthy request
can finish first, but the report keeps the order of the arguments:

```sh
./httpcheck --jobs 2 --timeout-ms 250 \
  http://127.0.0.1:8080/slow http://127.0.0.1:8080/ok
```

```text
timeout http://127.0.0.1:8080/slow
ok 200 http://127.0.0.1:8080/ok
```

You'll start with one GET, then build up to that report. Every example
uses the local fixture; only installation and the first dependency fetch
need internet access.

## 1. Make one GET

Use [Blood 0.0.22][release] and Clang 16 or newer. If you unpack Blood
manually, keep the executable beside its bundled `std-store`.
From the Tour of blood checkout, build the [finished program][source]
to get a server for the earlier checkpoints:

```sh
blood --version
cd httpcheck
blood pkg fetch
blood build -o ./httpcheck
./httpcheck --fixture 8080
```

```text
fixture http://127.0.0.1:8080
```

Leave that terminal running. The fixture binds only to `127.0.0.1`: `/ok`
returns 200, `/fail` returns 503, and `/slow` waits two seconds before
returning 200. If port 8080 is busy, pass `--fixture 0` and substitute the
printed port in the commands below.

In a second terminal, start from the Tour checkout again:

```sh
tour_repo=$PWD
base=http://127.0.0.1:8080
scratch=$(mktemp -d)
blood new "$scratch/httpcheck" --name httpcheck
cd "$scratch/httpcheck"
cp "$tour_repo/httpcheck/package.blood" "$tour_repo/httpcheck/package.lock" .
blood pkg fetch --offline
```

The copied manifest pins Blood 0.0.22 and declares `http` as a first-party
dependency (`source: .Blood`). The lockfile records the exact packages to
reuse. The manifest's `caps` and `grants` give those packages permission
to use specific host capabilities. They don't pick the implementation of
an HTTP client.

Replace the generated `main.blood`:

```blood
namespace httpcheck

fn get_status(url: str) -> u16 needs { http.Client } fails { http.ClientError } {
    let response = http.Client.get(url)?
    response.status
}

pub fn main() fails { http.ClientError, std.sys.IoError } {
    provide {
        std.sys.Host, http.DnsLookup,
        http.ClientFetch(http.ClientFetchConfig { allow_http: true, allow_private_ips: true }),
    } {
        let args = std.os.args()
        if args.is_empty() { return }
        std.sys.Stdio.write_out("${get_status(args[0])?}\n")?
    }
}
```

```sh
blood run -- "$base/ok"
```

```text
200
```

`needs { http.Client }` says that `get_status` calls a service. A
service names operations; a **layer** implements them. `provide` chooses
the layers in scope: `ClientFetch` performs a real HTTP exchange and uses
the host services from `std.sys.Host` and the resolver from `http.DnsLookup`.
The numeric loopback address resolves without a DNS query. The two
configuration flags let this client use plain HTTP and reach loopback.
`ClientFetchConfig` is a data value passed to the layer, so it doesn't
belong in `needs`. Later we'll keep the check logic and swap out the
network operation in a test.

On success, `http.Client.get(url)?` produces a buffered response. Its
status is a `u16`, an unsigned 16-bit integer wide enough for all HTTP
status codes. If the exchange fails, `?` propagates a
`http.ClientError`. The helper lists that type in `fails`; `needs` and
`fails` describe separate parts of its contract. `main` can let a failure
escape to the executable's default failure handler.

**Exercise 1**: Run the same code against the failing endpoint. Predict
whether the GET propagates a failure or prints a status.

```sh
blood run -- "$base/fail"
```

It prints `503`. The server returned a valid HTTP response. Whether
its status makes the check fail is a decision for our program.

## 2. Report one result per URL

Create `check.blood`:

```blood
namespace httpcheck

pub fn check_one(url: str) -> str needs { http.Client } {
    try {
        let status = http.Client.get(url)?.status
        if status >= 200 && status < 300 { "ok $status" } else { "http-error $status" }
    } catch {
        http.ClientError.Request {
            kind: http.RequestError.Connect { .. } | http.RequestError.Dns { .. } |
                  http.RequestError.Transport { .. } | http.RequestError.BodyRead { .. }, ..
        } => "connection-failure",
        http.ClientError.Request { .. } | http.ClientError.Response { .. } => "request-error",
    }
}
```

Delete the `get_status` declaration from `main.blood` and leave just
`fails { std.sys.IoError }` on `main`. Inside its `provide` block,
replace the body with:

```blood
        for url in std.os.args() {
            std.sys.Stdio.write_out("${check_one(url)} $url\n")?
        }
```

```sh
blood run -- "$base/ok" not-a-url "$base/fail"
```

```text
ok 200 http://127.0.0.1:8080/ok
request-error not-a-url
http-error 503 http://127.0.0.1:8080/fail
```

`try`/`catch` converts typed failures into ordinary return values. The
first pattern looks inside `ClientError.Request` and uses `|` to group
failure kinds. `..` leaves the other fields unbound. The second arm
handles the remaining client failures, including malformed URLs.
Because every `ClientError` has a handler, `check_one` has no `fails`
clause and a failed request can't skip the next URL.

**Exercise 2**: Pass `"$base/missing"` twice. Predict how many rows you'll
get and which code they report.

```sh
blood run -- "$base/missing" "$base/missing"
```

Both rows say `http-error 404`. The unit of work is an argument, so
repeating a URL performs another GET.

## 3. Run a bounded set of scoped tasks

With the sequential loop, `/slow` delays even the start of `/ok`.
Add this function to the end of `check.blood`:

```blood
pub fn check_all(urls: [str]) -> Vec<str> needs { http.Client, std.tasks.Tasks } {
    std.tasks.for_n_bounded<str>(urls.len, 2) { i =>
        check_one(urls[i])
    }
}
```

Replace `main.blood` with:

```blood
namespace httpcheck

pub fn main() fails { std.sys.IoError } {
    provide {
        std.sys.Host, std.tasks.PoolTasks, http.DnsLookup,
        http.ClientFetch(http.ClientFetchConfig { allow_http: true, allow_private_ips: true }),
    } {
        let urls = std.os.args()
        let results = check_all(urls)
        for i in 0..results.len() {
            std.sys.Stdio.write_out("${results[i]} ${urls[i]}\n")?
        }
    }
}
```

```sh
blood run -- "$base/slow" "$base/ok" "$base/fail"
```

```text
ok 200 http://127.0.0.1:8080/slow
ok 200 http://127.0.0.1:8080/ok
http-error 503 http://127.0.0.1:8080/fail
```

`[str]` borrows a slice of the argument strings. `Vec<str>` owns the
results that come back. In this call `{ i => … }` is a closure that
borrows `urls` and looks up the URL by index.

`for_n_bounded` uses scoped tasks. With the lower-level primitives,
`scope { ... }` gives child tasks a lifetime, `fork { ... }` starts a
child, and joining its task handle retrieves the result. A scope waits
for its children before leaving, so they can borrow data that stays live
until then. `for_n_bounded` manages the scope and joins for us. It starts
at most two workers here; a free worker takes another index without
waiting for the others. Each result goes into the slot for its input
index, so timing can't reorder the report. `std.tasks.Tasks` is the
scheduler service; `PoolTasks` runs the work on a pool of threads. The
HTTP client service is `shareable`, which permits these workers to use
the same layer concurrently.

**Exercise 3**: Compare two `/slow` checks with the limit set to two and
then one. Change only the `2` argument to `for_n_bounded` in
`check.blood` for the second run, then restore it:

```sh
blood build -o ./httpcheck
time ./httpcheck "$base/slow" "$base/slow"
```

Both runs print two `ok 200` rows for `/slow`. Excluding the build, expect
roughly two seconds with two workers and four seconds with one.

## 4. Give each check its own deadline

Switch from the scratch project to the finished application:

```sh
cd "$tour_repo/httpcheck"
./httpcheck --jobs 2 --timeout-ms 250 "$base/slow" "$base/ok" "$base/fail"
echo "exit: $?"
```

```text
timeout http://127.0.0.1:8080/slow
ok 200 http://127.0.0.1:8080/ok
http-error 503 http://127.0.0.1:8080/fail
exit: 1
```

In [the finished checker][checker], `check_one` wraps each request with
a deadline:

```blood
        let status = with_timeout(std.time.millis(timeout_ms.to_i64())) {
            Probe.get_status(url, timeout_ms)?
        }
```

This scope starts when a worker takes the URL, so queue time doesn't
eat into the request's budget. When the timer wins, `with_timeout`
cancels and joins its child, then fails with `std.tasks.Timeout`.
Cancellation is cooperative: for hostname URLs, a host DNS lookup
already blocked in the system resolver can delay that join.

`Probe` is a small `shareable service` that returns the GET status. Its
live layer `HttpProbe` uses the real `http.Client` and passes the same
budget as the client's total timeout for the buffered exchange. Either
the scope's timeout or the client's typed timeout produces the same
`Outcome.Timeout` value. The other categories are also enum values now,
so tests can compare them without parsing output. `main` renders one
row per URL on stdout, exits `0` if all statuses are 2xx, `1` for any
failed check, and `2` for invalid command usage. Run `./httpcheck --help`
for the options.

**Exercise 4**: Give `/slow` more than two seconds and predict both the
row and the process status:

```sh
./httpcheck --timeout-ms 3500 "$base/slow"
echo "exit: $?"
```

```text
ok 200 http://127.0.0.1:8080/slow
exit: 0
```

## 5. Test the network and the deadline separately

From the finished package directory:

```sh
blood test --engine native -k loopback
blood test --engine vm -k simulated
```

The first command passes one test. It starts a real TCP listener on an
OS-assigned loopback port and handles two GETs using the same fixture
code as the CLI. A bound TCP socket that hasn't called `listen` gives
the checker a port that refuses connections. No internet or already
running fixture is needed.

The second command passes two tests. In [the tests][tests], `provide`
selects `DelayedProbe` in place of `HttpProbe` and
`Tasks.Deterministic` in place of `PoolTasks`. `SimClock` exposes the
scheduler's virtual time through `std.sys.Clock`. The substitute's
`std.tasks.sleep` parks its task until virtual time advances or
cancellation wakes it. The tests can assert that a 60 ms operation
times out after exactly 25 ms and that another check can still finish
afterward. They also check that two workers overlap their work while
keeping the results in input order.

**Exercise 5**: Stop the fixture with Ctrl-C in the first terminal,
then repeat a check against its old address. Compare the output to the
503 row: the connection is refused before an HTTP response exists.

```sh
./httpcheck "$base/ok"
echo "exit: $?"
```

```text
connection-failure http://127.0.0.1:8080/ok
exit: 1
```

The [finished source][source] includes the [fixture][fixture] and
[CLI][main]. For the underlying Blood primitives, run
`blood guide effects` and `blood guide concurrency`.

[release]: https://github.com/anomalyco/blood/releases/tag/v0.0.22
[source]: https://github.com/fkdosilovic/tour-of-blood/tree/master/httpcheck
[checker]: https://github.com/fkdosilovic/tour-of-blood/blob/master/httpcheck/check.blood
[tests]: https://github.com/fkdosilovic/tour-of-blood/blob/master/httpcheck/httpcheck_tests.blood
[fixture]: https://github.com/fkdosilovic/tour-of-blood/blob/master/httpcheck/fixture.blood
[main]: https://github.com/fkdosilovic/tour-of-blood/blob/master/httpcheck/main.blood
