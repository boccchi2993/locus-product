# MCP browser fixtures

These directories hold the inputs to the two test-only acceptance archives,
including their manifests. From the Product root after running `npm ci`:

```sh
node tests/fixtures/mcp-source/rebuild.mjs
```

This repacks the inputs with Product's deterministic archive writer and checks
byte equality against the committed archives. Pass `--write` to write the
archives from these inputs.

## `github-readonly` (owner-run, real service)

`github-readonly-1.0.0/` is the TEST ONLY package for the acceptance against
GitHub's official read-only MCP server (`https://api.githubcopilot.com/mcp/readonly`).
No automated test imports it: the server is real, and its bearer token is
entered by the owner in the page — it is never stored in this repository.

```sh
node tests/fixtures/mcp-source/build-github-readonly.mjs          # verify
node tests/fixtures/mcp-source/build-github-readonly.mjs --write  # rebuild
```

This one is packed with `packLocus` (the project validation, closed manifest
and `LOCUS.md` are generated, not hand-written); the archive is
`tests/fixtures/github-readonly.locus`.

The credential binding is `pathPrefix: "/mcp/"`, not `/mcp/readonly`: the
package core requires a prefix that starts and ends with `/`, and
`/mcp/readonly/` does not cover the endpoint above (its path has no trailing
slash), so `/mcp/` is the narrowest prefix that does.
