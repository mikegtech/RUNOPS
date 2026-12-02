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
