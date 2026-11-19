# SARIF 2.1.0 JSON schema

- File: `sarif-2.1.0.json` (unchanged copy)
- URL: https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json
- Version: SARIF 2.1.0 (OASIS errata 01 schema, JSON Schema draft-04)
- Retrieved: 2026-11-19

## Compiling it with ajv 8

The schema declares draft-04 (`"$schema"` and a top-level `"id"`), which ajv 8 does not load. Tests load the file, delete the top-level `$schema` and `id` keys in memory, and compile with `new Ajv({ strict: false, allErrors: true })` plus `ajv-formats`. Checked: a minimal valid log passes, `version: "2.0.0"` fails.
