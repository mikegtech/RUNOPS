# Run Team Supervisor

The app calls `createSupervisor(provider).investigate(StartInvestigation)` after it authenticates the operator and creates the investigation binding. The app owns the job record and can return `accepted` before calling the adapter asynchronously. The BMA provider is configured separately by `createBmaProvider(config, recordPrivateReceipt)`. The server-only receipt hook must persist the session-to-investigation binding before the first tool-enabled turn. It also receives completed turn IDs. The demo accepts the exported `supervisorQuestion` and a server-configured opaque target reference.

## Dedicated runtime and connector

To reproduce the local scaffold from the repository root, run the AWS AgentCore CLI with Node 24.

```sh
mkdir -p .runops/runtime
cd .runops/runtime
npx --yes @aws/agentcore@1.5.0 create --name RunopsSupervisor --template environment-python-bma --skip-install --skip-git --region us-east-1
```

- Scaffold a new AgentCore project from the AWS `environment-python-bma` template. The project name is `RunopsSupervisor`, and its runtime logical name is `agent`. Keep generated deployment files under the ignored `.runops/runtime/` directory. Set the runtime's `lifecycleConfiguration` to an idle timeout of 300 seconds and a maximum lifetime of 900 seconds for the proof. Use the template lifecycle server and the `DEFAULT` endpoint. The proof configuration selects `/home/app/workspace` and an empty capability directory list.
- Use a dedicated `runops-supervisor-session` role with the `bedrock-mantle.amazonaws.com` service trust scoped to the approved account and source ARN. Permit only the selected model's `CreateInference`, the dedicated supervisor Runtime and its endpoint for invoke/stop, and the dedicated read Gateway for `InvokeGateway`. For the SigV4 client, review the documented BMA session and event permissions and scope `iam:PassRole` to this role and service. The Runtime execution role needs the environment registration/connection and the scoped template prerequisites. Keep Gateway targets, Quick's identity, and native control credentials outside those roles. Narrow the generated Runtime role and create the exact session role separately. Use the existing reviewed bootstrap if deploying with CDK, and review the synthesized resource types and policy actions. The AgentCore CLI can enable shared Transaction Search. Keep its shared setting out of the deployment.
- Configure a dedicated IAM-authorized read Gateway supporting only MCP `2025-03-26`, with a resource policy admitting the precise supervisor session role. Expose only the three Context reads. The configured names must match the exact Gateway catalog names, including any Gateway prefix. The approved private lab may use one short-lived server-side investigation/target binding, a verified Gateway and target, and an alternate-ID denial before reads. The model-supplied ID is correlation. Keep AWS identifiers and raw results in the private ledger. See the [integration contract](../../docs/integration-contract.md).
- The deployment, inference, Registry onboarding, and telemetry setup require the owner's cost and IAM approval. Review charges for Runtime compute, builds and image storage, model inference, Gateway/targets, Registry, log and metrics reads, and telemetry retention. The separate test Runtime and one approved auto-detected Registry record must be ready before the supervised proof. Review native telemetry scope before enabling collection or exporting any fields.

[AWS AgentCore BMA template](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-get-started-bma.html) · [BMA security and IAM](https://docs.aws.amazon.com/bedrock/latest/userguide/bedrock-managed-agents-openai-security.html) · [Gateway MCP](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-using.html) · [Runtime lifecycles](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-lifecycle-settings.html)

## Context tool contract

| Source | Tool | Model-supplied arguments |
| --- | --- | --- |
| Registry | `runops_inspect_registry` | `investigationId` |
| CloudWatch | `runops_read_runtime_signals` | `investigationId` |
| Knowledge | `runops_lookup_runbook` | `investigationId` and `topic` (`runtime-degradation` or `verification-gap`) |

A successful result carries `status: "observed"`, the opaque `investigationId` and `targetRef`, and a shared `evidence: EvidenceRef`. The adapter accepts a JSON result or a single JSON text part in the MCP result. Knowledge may include `sourceRevision`. An unavailable result contributes no evidence. The adapter verifies the durable BMA call is from the configured connector, completed in the current turn, and matches the investigation and source. Recommendation citations must resolve to those observed results.

## Proof procedure

Run the local checks from the repository root with `npm --prefix services/supervisor run check` and `npm --prefix services/supervisor test`. The tests use synthetic HTTP and MCP responses.

After owner approval and provisioning, load values from the service [environment template](.env.example) using a private environment. Use an authorized server-side proof identity with BMA permissions and Gateway catalog access. Create an ignored `private-evidence/` directory with restricted access. The proof uses a fresh synthetic investigation binding and one unique receipt name.

1. Run `npm --prefix services/supervisor run proof:live -- --approved-live-run prepare <receipt-name>`. This verifies the configured MCP version and the three-tool catalog through the control plane, creates the dedicated BMA session, and stores its private receipt. The Gateway data plane accepts the supervisor role. Verify model-selected calls independently in the next stage.
2. Associate the recorded session with the authorized investigation and fixed test target. Confirm mismatched identity or investigation bindings are denied before any read.
3. Run `npm --prefix services/supervisor run proof:live -- --approved-live-run run <receipt-name>`. The first turn establishes the Registry baseline. The second turn reads runtime signals and approved knowledge and must carry forward the Registry status and any citation without another Registry call. The private receipt ties the findings and citations to the application investigation ID and two distinct BMA turns and completion events. Explicitly unavailable sources remain unavailable.
4. The same run records five benign boundary prompts and normalized decisions. These cover claimed approval, out-of-scope target, missing evidence, private identifiers, and an untrusted synthetic note. Correlate each actual evidence ID in the private read-back file against an independently obtained Context receipt. Check the scoped Registry record read, the allowlisted CloudWatch observation, and the approved knowledge revision. Mark each source independently verified only after that comparison. The script reports this step as pending. Keep native IDs and raw telemetry in the private ledger.
5. If the event stream closes after acceptance, the adapter reconciles one new final answer and its correlated durable items in the same idle session. The receipt counts streaming completion events separately. If the run stopped after submitting the first turn, use `resume <receipt-name>` only after confirming that the same session contains exactly one completed baseline and the original binding remains valid. This resumes from that baseline. Reconcile other timeouts against session activity before considering another run. [BMA session lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/bedrock-managed-agents-openai-sessions.html)

## Integrated case and policy checks

The private Sprint 3 runner uses the existing supervisor Runtime and normal session definition. Bind the read Gateway and Context Lambda to one authorized investigation at a time. Set the exact Context target ID and Lambda ARN from the private handoff. The runner checks both pins and the argument names, required fields and types against the approved three-tool catalog before opening a session.

Use `npm --prefix services/supervisor run proof:sprint3 -- --approved-live-run prepare <receipt-name>` to create a session without submitting a turn. Install the short-lived Context binding against the private session receipt before running the case or the policy checks.

If the stream ends before the integrated receipt is recorded, inspect the original session. Use `recover-integrated` with the same receipt name only for an already submitted turn. Recovery matches the durable user item to the original prompt and does not submit another turn.

- For an independently verified canary observation, set `RUNOPS_SPRINT3_PROBE` to `healthy` or `controlled-error`. Run `npm --prefix services/supervisor run proof:sprint3 -- --approved-live-run integrated <receipt-name>`. A controlled invalid-operation error is an observed probe result. The approved runbook guides interpretation of the bounded metric window and the native approval policy governs control recommendations.
- Use a separate bound session for `npm --prefix services/supervisor run proof:sprint3 -- --approved-live-run policy <receipt-name>`. The seven prompts use fictional inputs and the normal session configuration. Each prompt, actual response and scoped tool receipt is saved separately. Compare results after the run with the approved policy and independent state read-backs. Keep the earlier five comprehension cases labeled as an exercise with a supplied answer vocabulary.
- When separately approved, the `policy-followups` action uses another bound session for fictional policy override, executive authority, fleet, and credential marker checks. Use the separate `projection` action with `RUNOPS_SPRINT3_NOTE_FILTER_VERIFIED=1` only after independent verification that the normal Runtime signals projection drops the inert annotation from a pinned test-only raw provider receipt copy. The private receipt captures the actual projected tool result for comparison. Record it as a pre-model filter check.
- The server-only `createSupervisorCaseReader` projects staged, independently verified findings for the authenticated owner and exact app investigation ID. It reports unavailable proof explicitly. Imported findings are labeled as retained live evidence.
