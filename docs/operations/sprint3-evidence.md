# Sprint 3 infrastructure evidence

## Disposable target

The exact staged Runtime and its default endpoint remained ready at version 2 with quarantine clear before and after the paired probe. The existing invoke-only role initiated one unsupported-operation request and one health request. The separate cleanup role stopped both sessions. The unsuitable input returned an AgentCore `RuntimeClientError` with HTTP 424. The following health request returned HTTP 200 and the expected health body. The provider response did not establish the exact upstream application status. [AgentCore HTTP protocol](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-http-protocol-contract.html).

An independent operator read of the dedicated target's bound CloudWatch series returned two invocations, one user error, zero system errors, and zero throttles in the probe window. This is evidence of a bounded invalid-operation rejection and subsequent healthy behavior. It establishes no service degradation or reason to quarantine. Runtime, invocation, and cleanup policies simulated implicit denial for Registry and Runtime quarantine and reinstatement, as well as account metric reads. This preflight did not establish native writer reachability for an unrelated bridge identity.

The canonical version and existing approval boundary were preserved. A valid health request resulting in test HTTP 503 would need an additional target version or a different endpoint, along with a separate staging decision. The two calls used the existing $8 infrastructure allocation. Both sessions ended explicitly before the idle and lifetime limits. Escalation, containment, and reinstatement remain separately authorized operations.

Context, Supervisor, and Governance received filtered evidence through approved ignored owner-only handoffs. The Context handoff contains operator-provided read-back evidence. It requires no account-level metric permission for the model or the Context service. Exact windows, provider request identifiers, and role identities remain private.

## Omni access

Read-only inspection confirmed the exact owner and the automatically assigned creator role both still hold Space Admin. The service agent grant also remains. Dataset forwarding is off. The existing Transaction Search destination and default Dataset remain available.

The current public `DeleteAccessGrant` API rejects service-managed grants. AWS also documents that system-managed grants cannot be edited or removed in the Omni web app's ordinary member workflow. A separate CloudWatch console page manages Space Admins. AWS's access overview describes restrictions on removing the last administrator and does not confirm that the separate page can remove this specific creator grant. The verified owner can inspect that route or ask AWS Support to confirm the lifecycle. If AWS requires a replacement space, scope the destructive decision to the unused lab space and require fresh approval. Confirm that the domain and default Dataset will be preserved and establish an owner-exclusive creator identity before any replacement. Forwarding stays off until owner-only human access is independently verified. [DeleteAccessGrant SDK reference](https://docs.aws.amazon.com/boto3/latest/reference/services/cloudwatchomni/client/delete_access_grant.html) · [Manage grants](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-manage-space-members-and-permissions.html) · [Space Admin lifecycle](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-control-access-to-your-space.html).

## Codex metrics verification and rollout

A new read of the original trial window and exact opaque correlation returned six filtered token-type series from the [loopback telemetry trial](sprint2-evidence.md#one-session-metrics-trial). The series represent synthetic token counts from a run with zero paid model calls. The verifier requires actual finite, in-window samples with positive observation counts, exact correlation, and the input, output, and total series. No new instrumentation, exporter run, or writer role was needed. The temporary writer remains absent. Browser access was unavailable, so the Coding Agent Insights dashboard was not independently observed. Its identity- and fleet-based views depend on dimensions that the trial excludes. [Coding Agent Insights requirements](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-insights.html).

For a further pilot, propose one opted-in synthetic session, one upload capped at 1 MiB, and at most two queries over a five-minute window. Keep the worktree, generated text, tool results, host data, and personal identifiers outside the export. Allow only the existing token histogram, fixed service and model metadata, token type, and one opaque per-trial label. Prevalidate the actual upload bytes. Use a short-lived Region-scoped writer with only `cloudwatch:PutMetricData`, then remove it and verify through a separate reader. Require fresh approval before a wider rollout or higher cardinality. No account-wide dataset forwarding is needed for this metrics path.

At the published US East rate of $0.50 per GB, 1 MiB of ingestion costs about $0.0005. Two five-minute PromQL queries for six series at a 15-second step are roughly 252 sampled observations before any backend scan overhead. AWS lists $0.01 per million API samples scanned. The proposed $1 pilot allowance covers CloudWatch ingestion and queries inside the existing infrastructure envelope. Enforce the byte and query limits and verify AWS billing separately. Do not rely on credits or dashboard visibility to establish spend. [Omni pricing](https://aws.amazon.com/cloudwatch/omni/pricing/).

## Context cross-review

All 19 Context tests at `52ffdf8` passed. The deployed lab ledger omits the sanitized observation, Gateway request ID, and private provider receipt even though the Gateway contract calls for them. The published live Context receipt corroborates the evidence ID, revision, time, and scope. It does not attest to retention of the omitted evidence. This finding was sent to Context and the coordinator.

## Related

- [Sprint 2 AWS evidence](sprint2-evidence.md)
- [RUNOPS integration contract](../integration-contract.md)
