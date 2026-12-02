# Context Gateway tools

The BMA supervisor calls these read tools over AgentCore Gateway using the separate supervisor identity. The context service checks that the authenticated session is assigned to the investigation and that the investigation can read its server-bound target. `investigationId` is a correlation value. A caller cannot select an AWS resource, change a query, or use the ID as authorization. Deny unauthorized or invalid calls before any source read, without confirming the existence of an investigation. Deployment requires a verified identity and investigation binding across the actual MCP transport.

| Tool | Accepted arguments | Read scope |
| --- | --- | --- |
| `runops_inspect_registry` | `investigationId` | Fetch the bound Registry and record using `agent-registry-control`. Check discovery of the same record with `BatchGetDiscoverableRegistryRecord` on `agent-registry`. |
| `runops_read_runtime_signals` | `investigationId` | Read only preconfigured CloudWatch metric series for the bound Runtime and endpoint. |
| `runops_lookup_runbook` | `investigationId`, `topic` | Read the approved revision of `runtime-degradation` or `verification-gap` for this target class. |

Each tool accepts a JSON object with exactly the listed fields and string values. Register the exact discovered Gateway names with the BMA caller, including any Gateway target prefix. The BMA acceptance test should negotiate MCP `2025-03-26`, check the catalog, and invoke each tool with the authorized investigation.

## Single-investigation lab binding

The dedicated read Gateway authenticates AWS IAM and limits inbound invocation to the dedicated Supervisor session role. Its execution role can invoke the exact Context Lambda and no other target. Restrict Lambda invocation to that Gateway execution role and bind the role's trust to the dedicated Gateway. The Lambda checks the Gateway ID, target ID and exact tool name in AWS client context. The application tools are the only target catalog entries. The [Lambda handler](gateway.ts) enforces this boundary locally and expects the scope and ledger to be wired by the deployment. [IAM inbound authorization](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html) · [Lambda metadata](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-add-target-lambda.html)

For one lab run, the server verifies a prebound investigation and opaque target with a short expiry. The binding is installed for one fresh Supervisor session using trusted deployment configuration. Keep the role, Gateway, target and session references in an owner-only ignored handoff. The Native app correlates the tool's investigation parameter with the server binding. A different investigation or expired binding fails before a provider read. Gateway client metadata identifies the integration path. Outside the single-investigation lab, establish and verify a trusted per-session binding before accepting additional investigations.

Supervisor owns the dedicated read Gateway and its execution role. Context owns the Lambda handler and target tool definitions. Infra supplies the independently deployed dedicated test Runtime and confirmed metric dimensions privately. Governance verifies that the exact auto-detected record points to that Runtime. Publish only the observed provider, record type, Runtime class, owner match, provenance class, discoverability and eligibility.

For staging, exchange the following through ignored handoffs with owner-only directory and file permissions. The receiving service consumes the data from its own worktree or approved deployment store. Chat reports contain the status only.

| Lane | Private handoff |
| --- | --- |
| Supervisor | Gateway ID, exact dedicated session role, target name, target ID when attached, and approved investigation ID, opaque target reference and expiry for one run |
| Infra | Test Runtime ARN, owner and Region, endpoint, approved metric dimensions, and the scoped identity for reads |
| Governance and Context | Registry ARN and short record ID matched against the exact Infra Runtime ARN |
| Context | Exact catalog names and private evidence-ledger lookup for the authorized investigation, plus the approved knowledge source commit and revision when available |

The [preflight report](preflight.md) records which tools completed a live read. Deployment binds the approved source clients to the exact Lambda target and writes observed results to the dedicated private evidence stream.

## Evidence and correlation

The [TypeScript contract](contract.ts) defines the tool responses. A successful read returns `status: "observed"`, `investigationId`, `targetRef`, one shared `EvidenceRef`, and the sanitized, source-specific `observation`. An authorized but unavailable result returns `status: "unavailable"`, the same two scope fields, and a fixed reason code. It has no evidence ID.

The context backend assigns the opaque evidence ID after a scoped read. Before releasing it, the backend records the ID alongside the authenticated investigation and target binding, evidence source, exact operation, timestamp, sanitized observation, and private provider receipt where available. The knowledge ledger entry includes the reviewed source commit and catalog revision. Only the catalog revision goes into the knowledge `EvidenceRef.sourceRevision`. Scope ledger retrieval to the investigation and keep provider identifiers, names, descriptors, request payloads, telemetry, and exception text private. Form AWS evidence summaries from fixed application text and bounded numeric values.

For acceptance, correlate the three BMA result IDs against the backend ledger independently of the BMA narrative. Verify a denial for a different investigation with no source read, plus an authorized missing-data response with no minted ID. An MCP catalog entry, an HTTP response, or a synthetic fixture does not verify live evidence.

## Source boundaries

- **Registry.** Use a trusted binding for one Registry ARN, record ID, and dedicated test Runtime ARN. Confirm the Registry is ready and account-scoped auto-detection is enabled and active. Verify the record is an `AGENT`, `createdByAutoDetection` is true, and its single `DETECTED_FROM` provenance entry has source type `AWS::BedrockAgentCore::Runtime` and the exact bound ARN. The [local assessment](registry.ts) checks the same-account and same-Region preflight boundary and emits only fixed observation values. Require separate owner review for organization scope. [AWS provenance reference](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-auto-detection-resource-types.html)
- **Discovery.** Request one exact record in one `BatchGetDiscoverableRegistryRecord` entry using the Registry ARN and short record ID. Match the returned IDs and handle per-record errors even on HTTP 200. Grant `agent-registry:GetDiscoverableRegistryRecord` on the exact record ARN. Keep registry-wide search, list, and native MCP access outside the tool identity's permissions. An absent record or state can reflect approval, visibility policy, authentication, or quarantine. Read the reported quarantine state from the control plane. Keep enforcement unverified until the separate permitted invocation probe confirms it. [Discovery API](https://docs.aws.amazon.com/agent-registry/latest/APIReference/API_BatchGetDiscoverableRegistryRecord.html) · [Registry IAM permissions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-iam-permissions.html) · [Quarantine read-back](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html)
- **CloudWatch.** The server supplies the exact owner account, Region, and prevalidated dimension tuples from the target binding. The [scoped metric reader](signals.ts) uses fixed `GetMetricData` queries for configured `Invocations`, `Errors`, and `Throttles` series in `AWS/Bedrock-AgentCore`. It uses one-minute `Sum` periods over the last 15 completed minutes. Each aggregate covers the emitted datapoints in a complete response. Missing points cannot establish zero activity. Unconfigured, partial, empty, or invalid series are unknown. When all three are unknown, return `insufficient_evidence`. Keep dimensions, datapoints, raw telemetry, and Logs Insights queries outside this interface. The owner must approve the metrics and cost scope before any live query. [Runtime metric reference](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-runtime-metrics.html)
- **Knowledge.** Match the requested topic against the [runbook catalog](../../knowledge/runbook-catalog.json) and the target's server-side approval for the exact source commit, revision and bytes. Draft catalog entries require a separate private trial approval for that pin. The [pinned reader](runbook.ts) checks the SHA-256 digest before returning the reviewed title and steps. Missing or mismatched approvals return `runbook_unapproved`. Source filenames and source commit selection stay under server control.

No context tool can invoke the target, run arbitrary AWS operations, export telemetry, or change a Registry record. The governance service evaluates the current AWS state independently before any approved control action.
