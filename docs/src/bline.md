# Tour 3: Build `bline`

In Bloodline, publishing a post and deciding who sees it are separate
operations. Publish as Bob, follow Bob as Alice, then ask for Alice's feed:

```text
POST /users/bob/posts           → 201 Created
PUT  /users/alice/following/bob  → 204 No Content
GET  /users/alice/feed           → Bob's post
```

You'll run the [finished program][source] and trace each change in the feed
back to the Blood code and SQLite query that produced it. The server binds to
loopback. Alice and Bob are seeded accounts; the name in the URL selects
an account without a login. The whole interface is HTTP.

## 1. Start with an empty feed

Use [Blood 0.0.19][release] for this chapter, Clang 16 or newer for the
native build, and `curl` and `jq` for the walkthrough. Put the 0.0.19
release on your `PATH` before any other Blood installation; keep `blood`
beside its bundled `std-store`.

In a server terminal, run this from the Tour of blood checkout. The scratch
directory holds both the code you can edit and a fresh SQLite file:

```sh
blood --version
scratch=$(mktemp -d)
cp bline/*.blood bline/package.lock bline/restart_test.py "$scratch/"
cd "$scratch"
blood build bline.main -o ./bline
./bline --db "$scratch/bloodline.sqlite"
```

The version line starts with `blood 0.0.19`, and the server prints:

```text
Bloodline listening on http://127.0.0.1:8080
```

If that port is in use, pass `--port 0` and use the printed address in the
next command. From a second terminal:

```sh
base=http://127.0.0.1:8080
curl -fsS "$base/users/alice/feed" | jq -c .
```

```text
{"posts":[],"next_cursor":null}
```

[`main.blood`][main] installs the database service before starting HTTP:

```blood
provide { sql.sqlite.Open(options.db, .{}), LiveApi, Bloodline.App } {
    init_db()?
    serve(options.port)?
}
```

`needs { sql.Db }` on `init_db` and the query functions says they require
the database service. `provide` chooses its implementation for this
block. `sql.sqlite.Open` supplies a file-backed SQLite database (`.{}`
uses the default options); later the tests supply `sql.sqlite.Memory` to
the same code. The service is available for the lifetime of the block.
`?` propagates a typed failure from initialization or serving to `main`.

## 2. Publish as Bob

```sh
curl -fsS -H 'Content-Type: application/json' \
  --data '{"body":"Hello from Bob"}' \
  --write-out '\nHTTP %{http_code}\n' "$base/users/bob/posts"
curl -fsS "$base/users/alice/feed" | jq -c .
```

```text
{"id":1,"author":"bob","body":"Hello from Bob","created_at":1798119204}
HTTP 201
{"posts":[],"next_cursor":null}
```

`created_at` is the server's Unix time in seconds, so your value will
differ. Bob's post exists even though Alice's feed is still empty.

In [`api.blood`][api], `@derive(http.Api)` on the `Bloodline` service
generates the `Bloodline.App` router and the request/response adapters. Its
publish operation declares both the wire types and the application failure:

```blood
@http.post(path: "/users/{user}/posts", status: 201)
fn publish(user: str, input: NewPost) -> Post fails { ApiError }
```

`user` comes from the path; `input` comes from the JSON body. `NewPost`
has one `str` field, `body`. `@derive(std.Json)` gives that struct a JSON
codec, so the generated adapter can reject a wrong field type before
`LiveApi.publish` runs. The handler checks that the post is nonblank and
at most 1,000 UTF-8 bytes, then uses the `std.sys.Clock` service to stamp it.
`Post` derives `std.Json` for the response and `sql.Row` to decode a
database row by column name. Its `i64` ID and timestamp fit SQLite's signed
integer representation; `author` and `body` are owned UTF-8 `str` values.

[`store.blood`][store] seeds `alice` and `bob` in `users` at startup.
The unique name resolves to a stable integer ID. `posts.author_id`
references that ID; the text and timestamp live on the post itself.
The insert returns the persisted ID along with the other response
fields:

```blood
sql"""
    INSERT INTO posts(author_id, body, created_at)
    VALUES (${author_id}, ${body}, ${created_at})
    RETURNING id, ${author} AS author, body, created_at
    """.returning_one<Post>()?
```

The `sql` prefix changes what `${...}` does: a value hole becomes a
bound SQL parameter. With an ordinary interpolated string the body
would be pasted into the SQL text. `returning_one<Post>` runs the
statement and decodes its single result row into a `Post`.

**Exercise 1**: Try `{"body":42}` in the publish command. Use `curl -sS`
instead of `curl -fsS` to see the response body and status. Predict whether
Bob gets another post. You should see HTTP 422; `GET /users/bob/feed`
still contains just `Hello from Bob`.

## 3. Follow and unfollow

```sh
follow="$base/users/alice/following/bob"
curl -fsS -X PUT --write-out '%{http_code}\n' "$follow"
curl -fsS "$base/users/alice/feed" | jq -c '[.posts[].body]'
curl -fsS -X DELETE --write-out '%{http_code}\n' "$follow"
curl -fsS "$base/users/alice/feed" | jq -c '[.posts[].body]'
```

```text
204
["Hello from Bob"]
204
[]
```

The `follows` table contains a pair of user IDs. Its composite primary
key allows one row per follower and followee. `PUT` inserts that pair
with `ON CONFLICT ... DO NOTHING`; `DELETE` removes it if it exists.
Both return 204 with no body. A follow can add older posts to the feed
immediately because it changes the next query, not the posts table.

Here is the part of `feed_rows` in [`store.blood`][store] that decides
which rows to include:

```blood
SELECT p.id, u.name AS author, p.body, p.created_at
FROM posts AS p
JOIN users AS u ON u.id = p.author_id
LEFT JOIN follows AS f ON f.followee_id = p.author_id AND f.follower_id = ${viewer}
WHERE (p.author_id = ${viewer} OR f.followee_id IS NOT NULL)
```

The first join recovers the author's name. The second looks for an edge
from the viewer to that author. A post by the viewer still qualifies when
that join finds nothing. After an unfollow, Bob's posts no longer pass
Alice's filter; Bob still sees his own posts.

**Exercise 2**: Run the `PUT` command twice and fetch Alice's feed again.
Both calls should give `204`, and the feed should list `Hello from Bob`
once. Leave Alice following Bob for the next checkpoint.

## 4. Page through the feed

Publish a second post as Bob and fetch Alice's feed a post at a time:

```sh
curl -fsS -H 'Content-Type: application/json' \
  --data '{"body":"A second post"}' "$base/users/bob/posts" >/dev/null
first=$(curl -fsS "$base/users/alice/feed?limit=1")
printf '%s\n' "$first" | jq -c '[.posts[].body]'
cursor=$(printf '%s\n' "$first" | jq -r .next_cursor)
curl -fsS --get --data-urlencode "cursor=$cursor" --data-urlencode 'limit=1' \
  "$base/users/alice/feed" | jq -c '{bodies: [.posts[].body], next_cursor}'
```

```text
["A second post"]
{"bodies":["Hello from Bob"],"next_cursor":null}
```

The `FeedPage` response carries a `Vec<Post>`, a growable collection of
posts, and an `Option<str>` cursor. `.Some(token)` encodes as a JSON
string, and `.None` encodes as `null`. The generated adapter also uses
`Option` for omitted query parameters: `limit` defaults to 20
(accepted range: 1–100), and an omitted `cursor` starts at the newest
post.

The sort and the cursor predicate use the same two fields:

```blood
AND (p.created_at < ${cursor.created_at}
     OR (p.created_at = ${cursor.created_at} AND p.id < ${cursor.id}))
```

```sql
ORDER BY p.created_at DESC, p.id DESC
```

`feed_rows` splices the predicate into the `sql"""..."""` query only when a
cursor is present. Interpolating a `sql.Query` splices its SQL and
bound parameters; interpolating a plain `str` would bind one value.
Using the ID as a tie-breaker gives each post a distinct place, even
when many are published in one second. A strict `<` excludes the previous
page's last post and still admits lower IDs at the same time.

The handler fetches `limit + 1` rows. If there is a spare row, it removes
it and encodes `created_at:id` from the last row it **returns**, so the
spare row can be the first item on the next page. Pass the cursor back
unchanged. The next request evaluates the current follows again, so paging
doesn't freeze the feed into a snapshot.

**Exercise 3**: In the scratch project, change `p.id <` to `p.id <=` in
the boundary in `store.blood`. Run:

```sh
blood test -k 'adjacent pages'
```

The test uses `std.sys.Clock.Fixed` to force a timestamp tie and
`sql.sqlite.Memory` for an isolated database. Predict which post repeats.
The first ID on page two now matches the last ID on page one, and the test
fails at the page-two ID assertion. Restore `p.id <` and run the test
again; it should pass. The server terminal can keep running the original
binary during this exercise.

## 5. Restart with the same database

In the server terminal, press Ctrl+C, then start `bline` with the same
file:

```sh
./bline --db "$scratch/bloodline.sqlite"
```

If you started on a different port, use the same `--port` option and
update `base` in the second terminal to match the new address. Fetch
Alice's feed again:

```sh
curl -fsS "$base/users/alice/feed" | jq -c '[.posts[].body]'
```

```text
["A second post","Hello from Bob"]
```

There was no new publish or follow request. Startup creates missing
tables and inserts missing users; it leaves the stored posts and
follow edges in place.

**Exercise 4**: In the server terminal, stop the server and run
`./bline --db "$scratch/empty.sqlite"`, using the same port option as
before. In the second terminal, repeat the feed request against the
printed address. Alice still exists, but the result is `[]`. Stop the
server again when you're done.

From the scratch package directory, you can rerun the in-memory API tests
and check the native executable's restart behavior with Python 3:

```sh
blood test
python3 restart_test.py
```

The first command passes three tests, including the follow/unfollow and
timestamp-tie checks. The second starts two separate `bline` processes
against one temporary SQLite file and prints
`ok: posts and follows survive a server restart`.

[release]: https://github.com/anomalyco/blood/releases/tag/v0.0.19
[source]: https://github.com/fkdosilovic/tour-of-blood/tree/master/bline
[api]: https://github.com/fkdosilovic/tour-of-blood/blob/master/bline/api.blood
[store]: https://github.com/fkdosilovic/tour-of-blood/blob/master/bline/store.blood
[main]: https://github.com/fkdosilovic/tour-of-blood/blob/master/bline/main.blood
