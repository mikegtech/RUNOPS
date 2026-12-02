# Context Gateway tools

The BMA supervisor calls these read tools over AgentCore Gateway using the dedicated Supervisor identity. In the lab, Context authorizes reads for the one investigation and target in its active operator-approved lease. `investigationId` is a correlation value. Provider resources and queries come from trusted server configuration. Invalid or unauthorized calls receive `ACCESS_DENIED` before any source read.

| Tool | Accepted arguments | Read scope |
| --- | --- | --- |
| `runops_inspect_registry` | `investigationId` | Fetch the bound Registry and record using `agent-registry-control`. Check discovery of the same record with `BatchGetDiscoverableRegistryRecord` on `agent-registry`. |
| `runops_read_runtime_signals` | `investigationId` | Read only preconfigured CloudWatch metric series for the bound Runtime and endpoint. |
| `runops_lookup_runbook` | `investigationId`, `topic` | Read the approved revision of `runtime-degradation` or `verification-gap` for this target class. |

Each tool accepts a JSON object with exactly the listed fields and string values. Register the exact discovered Gateway names with the BMA caller, including any Gateway target prefix. The BMA acceptance test should negotiate MCP `2025-03-26`, check the catalog, and invoke each tool with the authorized investigation.

## Single-investigation lab binding

The dedicated read Gateway authenticates AWS IAM and limits inbound invocation to the dedicated Supervisor session role. Its execution role can invoke the exact Context Lambda and no other target. Restrict Lambda invocation to that Gateway execution role and bind the role's trust to the dedicated Gateway. The Lambda checks the Gateway ID, target ID and exact tool name in AWS client context. The application tools are the only target catalog entries. The [Lambda handler](gateway.ts) enforces this boundary locally and expects the scope and ledger to be wired by the deployment. [IAM inbound authorization](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html) · [Lambda metadata](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-add-target-lambda.html)

For each lab run, the operator installs one lease using trusted deployment configuration after verifying the authorized operator, investigation, target, and fresh Supervisor BMA session. The [private trial handler](lab.ts) requires one flat JSON object in `RUNOPS_CONTEXT_BINDING_JSON` with exactly these fields.

| Fields | Required values |
| --- | --- |
| `mode` | `single-investigation-lab` |
| `operatorRef`, `investigationId`, `targetRef`, `privateSessionRef`, `gatewayId`, `targetId`, `targetName` | Exact references from the trusted handoff, each 1–128 ASCII letters, digits, underscores, or hyphens |
| `startsAtMs`, `expiresAtMs` | Integer UTC epoch milliseconds with an inclusive start, exclusive expiry, and a maximum ten-minute window |

The handler denies absent, malformed, inactive, or multiple-lease configurations, including duplicate fields, before binding any source reader. It checks the active window and exact investigation on each call, including in a warm Lambda. Regenerate older leases with the full set of fields. Keep the role, Gateway, target, operator, and session references in an owner-only ignored handoff. Gateway client metadata verifies the integration path and tool. `privateSessionRef` supplies audit correlation for the session the operator bound. The deployment operator must keep one lease invocable across reachable Lambda versions and aliases. Retire the previous binding and drain its outstanding requests before enabling another lease.

Before enabling concurrent investigations, the trusted ingress must authenticate the actual operator and BMA session on every tool call. Context must verify the issuer, audience, integrity, and freshness of the ingress credential or assertion, and check one active server-side grant for that exact operator, BMA session, investigation, target, and permitted reads. Check expiry and revocation before each provider read. Deny missing, ambiguous, or mismatched grants. A prompt value, tool argument, or Gateway route identifier alone cannot establish the caller's session. The lab uses the dedicated IAM ingress and the single static lease described above.

Supervisor owns the dedicated read Gateway and its execution role. Context owns the Lambda handler and target tool definitions. Infra supplies the independently deployed dedicated test Runtime and confirmed metric dimensions privately. Governance verifies that the exact auto-detected record points to that Runtime. Publish only the observed provider, record type, Runtime class, owner match, provenance class, discoverability and eligibility.

For staging, exchange the following through ignored handoffs with owner-only directory and file permissions. The receiving service consumes the data from its own worktree or approved deployment store. Chat reports contain the status only.

| Lane | Private handoff |
| --- | --- |
| Supervisor | Gateway ID, exact dedicated session role, target name and ID, and the approved operator, BMA session, investigation, opaque target, start, and expiry for one run |
| Infra | Test Runtime ARN, owner and Region, endpoint, approved metric dimensions, and the scoped identity for reads |
| Governance and Context | Registry ARN and short record ID matched against the exact Infra Runtime ARN |
| Context | Exact catalog names and private evidence-ledger lookup for the authorized investigation, plus the approved knowledge source commit and revision when available |

The [preflight report](preflight.md) records which tools completed a live read. Deployment binds the approved source clients to the exact Lambda target and writes observed results to the dedicated private evidence stream.

## Managed broker adapter

The server-side [hook factory](managed.ts) checks one operator-approved activation for the exact owner, case, investigation, target, and staged question. A trusted module can export its four hooks by name for the existing broker loader. Keep the module and its backend configuration server-side under the owner-only provisioning handoff.

| Hook | Required confirmation |
| --- | --- |
| `authorize(request)` | Read the current trusted activation. Its exact operator, Gateway, target, and active window must match the staged request. |
| `recordPrivateReceipt(request, receipt)` | Store one fresh session receipt and its completed turn privately using compare-and-write. A repeat read of the same turn may omit a recorded completion event. Preserve the original event and reject conflicting receipts. |
| `bind(scope)` | Match the fresh session to the stored receipt. Install one exact lease capped by the broker admission expiry and verify effective deployment read-back. On an ambiguous install or mismatch, retire only that binding and verify it is unbound. |
| `verifyEvidence(scope, evidence)` | Query the private Context ledger independently. Require one row from the active operator/session and compare evidence ID, source, observation time, summary, and revision. The observation time must fall within the lease. |

The backend must atomically claim the one slot and reserve the session once. `readAdmittedState` must return a detached, coherent snapshot of the current activation, receipt, and effective Gateway binding. Read-back must be serialized against activation revocation, receipt updates, and lease teardown. The adapter pins the admitted grant and lease, checks the snapshot at handoff, and rechecks it after an independent evidence lookup. Closure invalidates local admission before waiting for the backend to drain the exact binding and verify that the read path is unbound. A closure failure leaves the broker result uncertain. The earlier private ledgers may lack the full evidence fields and cannot qualify these managed hooks.

The proposed Quick ingress preserves the MCP Gateway. The request interceptor validates the Cognito access token and issues a short-lived signed proof scoped to the exact owner, tool, staged case, investigation, and target. The broker ingress requires the dedicated Gateway's IAM role, validates the proof against the intended route and request, and consumes its nonce atomically. The deployed worker must remain able to run after the start endpoint returns and preserve the ledger across restart. The static showcase and the loopback operator process do not provide this ingress. Activation requires separate proof of transport, hosting, and the trusted backend.

## Evidence and correlation

The [TypeScript contract](contract.ts) defines the tool responses. A successful read returns `status: "observed"`, `investigationId`, `targetRef`, one shared `EvidenceRef`, and the sanitized, source-specific `observation`. An authorized but unavailable result returns `status: "unavailable"`, the same two scope fields, and a fixed reason code. It has no evidence ID.

The context backend assigns the opaque evidence ID after a scoped read. Before releasing it, the backend records the ID alongside the lease's investigation and target binding, evidence source, exact operation, timestamp, sanitized observation, and private provider receipt where available. The lease's `operatorRef` and `privateSessionRef` stay in the private ledger. The knowledge ledger entry includes the reviewed source commit and catalog revision. Only the catalog revision goes into the knowledge `EvidenceRef.sourceRevision`. Scope ledger retrieval to the investigation and keep provider identifiers, names, descriptors, request payloads, telemetry, and exception text private. Form AWS evidence summaries from fixed application text and bounded numeric values.

The Sprint 2 Lambda ledger retained only evidence ID, scope, timestamp, tool, and revision. The current Lambda also records the Gateway request correlation, the projected observation, and allowlisted provider request references on its private evidence stream. For knowledge, it records the topic and reviewed source pin. The tool response excludes the private receipt fields.

For acceptance, correlate the three BMA result IDs against the backend ledger independently of the BMA narrative. Verify a denial for a different investigation with no source read, plus an authorized missing-data response with no minted ID. An MCP catalog entry, an HTTP response, or a synthetic fixture does not verify live evidence.

## Source boundaries

- **Registry.** Use a trusted binding for one Registry ARN, record ID, and dedicated test Runtime ARN. Confirm the Registry is ready and account-scoped auto-detection is enabled and active. Verify the record is an `AGENT`, `createdByAutoDetection` is true, and its single `DETECTED_FROM` provenance entry has source type `AWS::BedrockAgentCore::Runtime` and the exact bound ARN. The [local assessment](registry.ts) checks the same-account and same-Region preflight boundary and emits only fixed observation values. Require separate owner review for organization scope. [AWS provenance reference](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-auto-detection-resource-types.html)
- **Discovery.** Request one exact record in one `BatchGetDiscoverableRegistryRecord` entry using the Registry ARN and short record ID. Match the returned IDs and handle per-record errors even on HTTP 200. Grant `agent-registry:GetDiscoverableRegistryRecord` on the exact record ARN. Keep registry-wide search, list, and native MCP access outside the tool identity's permissions. An absent record or state can reflect approval, visibility policy, authentication, or quarantine. Read the reported quarantine state from the control plane. Keep enforcement unverified until the separate permitted invocation probe confirms it. [Discovery API](https://docs.aws.amazon.com/agent-registry/latest/APIReference/API_BatchGetDiscoverableRegistryRecord.html) · [Registry IAM permissions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-iam-permissions.html) · [Quarantine read-back](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html)
- **CloudWatch.** The server supplies the exact owner account, Region, and prevalidated dimension tuples from the target binding. The [scoped metric reader](signals.ts) uses fixed `GetMetricData` queries for configured `Invocations`, `Errors`, and `Throttles` series in `AWS/Bedrock-AgentCore`. It uses one-minute `Sum` periods over the last 15 completed minutes. Each aggregate covers the emitted datapoints in a complete response. Missing points cannot establish zero activity. Unconfigured, partial, empty, or invalid series are unknown. When all three are unknown, return `insufficient_evidence`. Keep dimensions, datapoints, raw telemetry, and Logs Insights queries outside this interface. The owner must approve the metrics and cost scope before any live query. [Runtime metric reference](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-runtime-metrics.html)
- **Recorded probes.** The private trial may bind the CloudWatch tool to one exact log stream and observation window carrying an independently verified Runtime probe. The [probe reader](probe.ts) checks the approved receipt hash, target, version, outcome, status and stop verification. It returns a `recorded-probe` observation and leaves aggregate metrics unknown. The narrow Lambda IAM grants authorize reads of the two dedicated probe streams only. The operator's aggregate metric window remains separate.
- **Knowledge.** Match the requested topic against the [runbook catalog](../../knowledge/runbook-catalog.json) and the target's server-side approval for the exact source commit, revision and bytes. Draft catalog entries require a separate private trial approval for that pin. The [pinned reader](runbook.ts) checks the SHA-256 digest before returning the reviewed title and steps. Missing or mismatched approvals return `runbook_unapproved`. Source filenames and source commit selection stay under server control.

No context tool can invoke the target, run arbitrary AWS operations, export telemetry, or change a Registry record. The governance service evaluates the current AWS state independently before any approved control action.
