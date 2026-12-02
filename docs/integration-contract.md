# First-sprint integration contract

## Workspace and service boundary

The TanStack server owns operator identity, investigation IDs, native work records, and authorization. The browser loads authorized Quick Chat sessions using the registered-user embedding API and SDK. Quick owns its conversation history. Send only the synthetic question and opaque investigation reference to Quick through `sendPrompt`. A Quick embed URL is a short-lived credential. Keep it out of logs and evidence.

Quick invokes `runops_start_investigation` and `runops_get_investigation` through an authenticated MCP connector. These proposed names identify RUNOPS tools. Return the accepted investigation ID quickly and let the native panel poll status if the managed-agent turn takes longer. Verify identity and investigation binding at ingress. A caller-supplied ID or natural-language claim never confers access. Use a Quick user OAuth identity or an explicitly limited service identity bound to the allowed demo scenario.

The investigation service uses a provider-neutral entry point that accepts `StartInvestigation` and produces an `InvestigationView`. Underneath, BMA runs the new supervisor. Its AgentCore session tools read scoped Registry records, allowlisted CloudWatch evidence and approved knowledge over AgentCore Gateway. It returns a recommendation with references to observed evidence. Make missing or unavailable evidence explicit. Use MCP `2025-03-26` and live tool result verification for the BMA lane. Keep the BMA session role, Runtime execution role, Quick-facing connector identity, and control service role separate.

| Supervisor tool | Arguments |
| --- | --- |
| `runops_inspect_registry` | `investigationId` |
| `runops_read_runtime_signals` | `investigationId` |
| `runops_lookup_runbook` | `investigationId`, `topic` |

Bind the caller, investigation and target on the server. The supervisor uses the full discovered tool name, including any Gateway target prefix. An observed result returns `status`, `investigationId`, `targetRef`, `evidence` and a sanitized `observation`. An unavailable result returns the same scope and a reason code. The backend assigns an evidence ID after an authorized source read and records it in the private ledger. Verify cited IDs against that ledger before displaying them as observed facts.

## The control boundary

Native approval and execution take place in a deterministic service. After mapping an opaque target reference to the exact account, Region, registry, auto-detected record, and dedicated target Runtime, the server builds a canonical plan. Bind the operator's expiring, single-use approval to the exact operation, verified target, reason, applicable precondition and policy revision. The server atomically claims the approval before dispatch. It rechecks ownership, runtime eligibility and expiry for that operation. An expired, replayed or materially changed action must stop before an AWS mutation.

The supervisor and target run on separate dedicated runtimes. The target must be an auto-detected AgentCore Runtime record in an authorized Registry with auto-detection active. Fix one target server-side. Neither Quick Chat nor BMA receives a quarantine tool or AWS operator credentials. Quarantine and reinstatement require separate human approvals and narrowly scoped IAM permissions. A requested operation is pending until Registry read-back confirms the state and a separate permitted invocation probe confirms the effect. Preserve uncertainty after timeouts. Query Registry state before any further attempt.

The user-facing views show the application investigation ID, sanitized evidence references and last verified state. The server stores the Quick request correlation, BMA session and turn, MCP call result, applicable telemetry link, and approval/audit references where the services expose them. Actual identifiers and provider receipts live in the private ledger. The app links out to native AWS views using documented URLs under the operator's own identity.

## Owner gates

- Keep dedicated runtimes, OAuth identities and test resources separate from PROMPTLOCK. Review narrow roles and service costs before provisioning. Confirm connector sharing with its owner.
- Confirm the Registry scope before enabling auto-detection. Account scope discovers supported resources across that account and Region. Organization scope and shared Registry modifications require a separate decision.
- Confirm the Omni domain/space scope, IAM roles, default Dataset forwarding, source groups and telemetry retention before setup. Evaluate Coding Agent Insights with one fresh session and telemetry-only credentials after the owner accepts the exported fields.
- Record an explicit operator approval for each eligible quarantine and its reinstatement. Give the coordinator the evidence and validation result before any release or competition entry.

## Evidence

Record the capability, tested configuration, time, scope, state and the observed result. Use distinct states for proposed, configured, connected, invoked and independently verified capabilities. A successful create, HTTP acceptance, or tool catalog is an intermediate result. Preserve the linked denial and positive read-back evidence.

[Boundary types](../packages/contracts/src/index.ts) · [Repository ownership](../AGENTS.md)
