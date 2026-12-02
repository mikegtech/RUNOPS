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
- Use a dedicated `runops-supervisor-session` role with the `bedrock-mantle.amazonaws.com` service trust scoped to the approved account and source ARN. Permit only the selected model's `CreateInference`, the dedicated supervisor Runtime and its endpoint for invoke/stop, and the dedicated read Gateway for `InvokeGateway`. For the SigV4 client, review the documented BMA session and event permissions and scope `iam:PassRole` to this role and service. The Runtime execution role needs only the environment registration/connection and template prerequisites. Keep Gateway targets, Quick's identity, and native control credentials outside those roles. Review the template's role grants and telemetry configuration before any deployment.
- Configure a dedicated IAM-authorized read Gateway supporting MCP `2025-03-26`. Expose only the three Context reads. The configured names must match the exact Gateway catalog names, including any Gateway prefix. The Context backend must enforce the authenticated supervisor binding independently of model-supplied arguments and must keep AWS identifiers and raw results in its private ledger. See the [integration contract](../../docs/integration-contract.md).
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

1. Run `npm --prefix services/supervisor run proof:live -- --approved-live-run prepare <receipt-name>`. This negotiates the MCP version, checks the complete catalog, creates the dedicated BMA session, and stores its private receipt.
2. Bind that session to the authorized investigation and fixed test target in the Context service. Confirm mismatched identity or investigation bindings are denied before any read.
3. Run `npm --prefix services/supervisor run proof:live -- --approved-live-run run <receipt-name>`. The first turn supplies a random continuity token. The second requests evidence without repeating the token. The check requires two distinct completed turns on the same session, the exact recalled token, three scoped MCP call results, and a recommendation citing their evidence IDs.
4. Correlate each evidence ID in the private read-back file against an independently obtained Context receipt. Check the exact scoped Registry record read, the allowlisted CloudWatch observation, and the approved knowledge revision. Mark each source independently verified only after that comparison. The script reports this step as pending. Keep native IDs and raw telemetry in the private ledger.
5. Reconcile the private receipt against BMA session activity after a timeout before considering another run. The proof does not retry live submissions or create a replacement session. Use the approved session cleanup procedure after recording the result. [BMA session lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/bedrock-managed-agents-openai-sessions.html)
