# Shared contract fixtures

## food_suggestions.v1.json

`food_suggestions.v1.json` is the contract between Blood Buddy (iOS, `BloodBuddyKit`) and Mike for the
`food_suggestions` table. It holds PostgREST-shaped rows, rows Mike must ignore, the upsert payload Blood Buddy sends,
and the domain objects Mike must produce from the rows. All data is synthetic. No serving, gram, portion, quantity,
blood-type or health field exists anywhere in it.

## Equality rule

- This file must be byte-for-byte identical in the Blood Buddy repo and the Mike repo.
- Its sidecar `food_suggestions.v1.json.sha256` must be identical in both repos too.
- Any change to the fixture, the sidecar or this README must be mirrored in the other repo in the same round.

## Recompute the hash

From the repo root:

```sh
shasum -a 256 docs/contracts/food_suggestions.v1.json
```

Write the output into `food_suggestions.v1.json.sha256`. The format is `<hex>  food_suggestions.v1.json`. A file cannot
contain its own hash, so the sidecar is never part of the hashed bytes.

## Tests that read this fixture

- Blood Buddy: `BloodBuddyKit/Tests/BBSyncTests/ContractFixtureTests.swift`
  (`swift test --filter ContractFixtureTests` inside `BloodBuddyKit`).
- Mike: `tests/shadow-foods-contract.test.ts` (`npx vitest run tests/shadow-foods-contract.test.ts`).
