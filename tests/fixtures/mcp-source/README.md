# MCP browser fixtures

These directories hold the inputs to the two test-only acceptance archives,
including their manifests. From the Product root after running `npm ci`:

```sh
node tests/fixtures/mcp-source/rebuild.mjs
```

This repacks the inputs with Product's deterministic archive writer and checks
byte equality against the committed archives. Pass `--write` to write the
archives from these inputs.

## `github-all-readonly` (owner-run, real service)

`github-all-readonly-1.0.0/` is the TEST ONLY package for the owner-run
acceptance against GitHub's official all-toolset read-only MCP endpoint
(`https://api.githubcopilot.com/mcp/x/all/readonly`). No automated test
imports it: the server is real, and its bearer token is entered by the owner
in the page — it is never stored in this repository. It is packed with
`packLocus` (the project validation, the closed manifest and the `LOCUS.md`
are generated, not hand-written):

```sh
node tests/fixtures/mcp-source/build-github-all-readonly.mjs          # verify
node tests/fixtures/mcp-source/build-github-all-readonly.mjs --write  # rebuild
```

The archive is `tests/fixtures/github-all-readonly.locus`. The credential
binding is `pathPrefix: "/mcp/x/all/"`, not the full path: the package core
requires a prefix that starts and ends with `/`, and `/mcp/x/all/readonly/`
does not cover the endpoint above (its path has no trailing slash), so
`/mcp/x/all/` is the narrowest prefix that does.

