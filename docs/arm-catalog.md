# ARM operations: checked against the Azure REST specs

The Act card calls ARM operations (`restart`, `start`, `stop`, …). A wrong path,
a wrong api-version or a missing request body fails only in a real tenant.
To find these errors before a release, `test/arm-spec.test.ts` checks each
operation in `src/palette/surfaces/act/catalog.ts` against the official
[Azure REST API specs](https://github.com/Azure/azure-rest-api-specs).

The extension does not ship the specs. It ships only the operations that it
uses. The specs are test data.

## What the test checks

For each row of `CATALOG`:

1. The operation exists in the specs: the same resource type and the same action name.
2. The api-version is the newest stable version of that type (the `API` table).
3. If the spec says that the request body is required, the row sends a body.
4. The permission is `<type>/<action>/action`.

The test also checks the `API` table, and that `src/shared/version.ts` has the version in the manifest.

The test found one real bug: the MySQL flexible server `restart` needs a JSON body
(`ServerRestartParameter`). The old row sent no body. All its fields are optional, so the row now sends `{}`.

## The fixture

`test/fixtures/arm-spec.json` has one line for each resource type:

```json
"microsoft.dbformysql/flexibleservers": {"v": "2024-12-30", "a": ["start", "stop", "failover"], "b": ["restart"]}
```

- `v`: the newest stable api-version.
- `a`: POST actions on one resource that need no body.
- `b`: POST actions on one resource that need a body.

Actions that read secrets (`listKeys`, `regenerateKey`, tokens, SAS, credentials) are not in the fixture.

## Refresh the fixture

1. Clone the specs with a sparse checkout of the stable `resource-manager` folders:

   ```sh
   git clone --depth 1 --filter=blob:none --sparse https://github.com/Azure/azure-rest-api-specs specs
   cd specs
   git sparse-checkout set --no-cone '/specification/*/resource-manager/**/stable/**/*.json'
   ```

   The generator uses only the newest stable version of each folder. To make the
   clone smaller, list only those folders in the sparse checkout (one
   `/specification/<service>/resource-manager/<RP>/<group>/stable/<version>/*.json`
   line for each folder). That clone has about 62 MB of JSON files.

2. Run the generator:

   ```sh
   node scripts/gen-arm-catalog.mts path/to/specs
   ```

3. Run `npm test`. If an api-version changed, update the `API` table in `catalog.ts`, then test the action in a real tenant.

`--props <file>` also writes the GET properties of each type (about 3 MB). It is for research only. The Facts card does not use it: it reads live values with Resource Graph.

## Facts: no catalog

The Facts card (`src/palette/surfaces/facts.ts`) reads properties with Resource
Graph, so it needs no api-version for each type, and it works for each type that
Resource Graph has. `src/palette/surfaces/facts/match.ts` matches the words of the
user with the property names, with a short synonym list ("url" → fqdn, hostName,
uri, endpoint). Names like password, key, secret, token, connectionString and
SAS are never shown.

Metrics use Azure Monitor (`metricDefinitions` and `metrics`, api-version
`2023-10-01`, checked in the specs). Free IPs use a Resource Graph query on the
subnets of the virtual networks.
