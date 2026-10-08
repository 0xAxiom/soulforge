# local-tool-manifest-coverage

Deterministic scorer for `tools/local-tool-manifest` outputs. It proves a generated local tool manifest is safe to place in model context: stable manifest fields, matching tool counts, context-safe entries, schemas, dry-run defaults for side-effecting tools, economic network scopes, and manifest-level issue echoing.

## Run

```bash
npx tsx eval/examples/local-tool-manifest-coverage.ts
npm run test -- eval/score/local-tool-manifest-coverage.test.ts
```

## Failure behavior

The scorer fails closed with typed issue codes for missing manifests, invalid stable fields, expected tools that were not discovered, side-effecting tools without dry-run defaults, economic tools without network scope, missing schemas, unsafe context entries, and entry issues that are not echoed at the manifest level.
