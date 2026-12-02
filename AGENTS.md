# RUNOPS engineering guidance

RUNOPS is a public Apache-2.0 reference application. Keep credentials, role and account identifiers, live telemetry, customer information, actual embed URLs, and private evidence outside Git. Store operational evidence under the ignored `private-evidence/` directory or an approved evidence store. Publish only reviewed synthetic examples or sanitized receipts. Use `.env.example` for field names and empty values.

Read the [shared contract](docs/integration-contract.md) before implementation. Use the assigned worktree. The coordinator owns shared types, the lockfile, root configuration and integration. Ask the coordinator before changing a boundary.

| Lane | Owns |
| --- | --- |
| Experience | `apps/web/**` |
| BMA | `services/supervisor/**` |
| Context and fleet | `services/context/**`, `knowledge/**`, `runbooks/**` |
| Governance | `services/governance/**`, `policies/**`, `tests/governance/**` |
| AWS infrastructure | `infra/**`, `docs/operations/**` |
| Coordination | Root files, `packages/contracts/**`, `docs/integration-contract.md` |

Use authorized local AWS access for read-only preflight. A managed agent receives only its narrow session and runtime roles. The supervisor and the test target use separate dedicated runtimes. Preserve PROMPTLOCK and its resources. Account-level setup, telemetry export and consequential AWS actions follow the owner gates in the shared contract. Keep package work local until the coordinator reviews the diff and the owner authorizes public agent release.
