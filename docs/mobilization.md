# RUNOPS first learning sprint

**One workspace. Every agent. Governed operations.**

## Architecture

TanStack Start owns the operator session, navigation, investigation record and approval UI. It embeds registered-user Amazon Quick Chat and can embed a dashboard when it adds useful operational evidence. Quick keeps its own conversation history. RUNOPS correlates the workflow through an application-issued investigation ID and displays sanitized evidence in native panels. Registry and Omni open under the operator's own AWS identity through supported APIs and deep links.

```text
Operator → TanStack Start → embedded Quick Chat
                              ↓ authenticated MCP investigation tools
                       RUNOPS investigation service → BMA on AgentCore Runtime
                                                         ↓ AgentCore Gateway / MCP
                                               Registry, telemetry, approved knowledge

Operator → native approval → independent verifier → exact Registry operation
                                                   → Registry read-back and Runtime probe
```

The Run Team Supervisor investigates one dedicated test target and cites evidence before recommending containment. Its credentials can only read authorized sources. The control service maps the opaque target reference to the real Registry record and Runtime, then validates and atomically consumes a short-lived, single-use approval for the exact plan. Reinstatement requires its own approval. This applies Agent Control Platform principles through distinct identities, a governed capability catalog, evidence provenance and enforcement outside the model.

The [shared integration contract](integration-contract.md) and [boundary types](../packages/contracts/src/index.ts) define request, evidence, recommendation, plan and receipt shapes. Keep the provider-specific IDs on the server. Keep test evidence and environment configuration outside Git. The reference implementation separates the portable workflow and approval contracts from each AWS adapter.

## Capability inventory

Preflight used `boss` in `us-east-1`. Milestones are **proposed**, **configured**, **connected**, **invoked**, and **independently verified**. A service listing or prior project receipt establishes account access. A RUNOPS capability advances when its own receipts show the required behavior.

| Capability | Strongest observed evidence at mobilization | AWS manages | RUNOPS responsibility and next proof |
| --- | --- | --- | --- |
| Amazon Quick Chat and dashboards | Enterprise active. A prior Quick chat interpreted dashboard metadata. The RUNOPS server generated a registered-user embed URL. On the diagnostic loopback retry, the AWS frames returned HTTP 200 and the SDK emitted `FRAME_LOADED`. Chat readiness (`CONTENT_LOADED`) timed out. The composer stayed disabled, so zero prompts were sent. | Chat, conversation storage, dashboards and embedding sessions. | Diagnose the missing readiness callback. Verify a visible Chat and application-owned `sendPrompt`. Use `fixedAgentId` once a dedicated shared Quick agent exists. Confirm user and capacity charges before widening rollout. [Embed API](https://docs.aws.amazon.com/quicksight/latest/APIReference/API_GenerateEmbedUrlForRegisteredUser.html) · [Embedding SDK](https://github.com/awslabs/amazon-quicksight-embedding-sdk#quick-chat-embedding) |
| Quick → MCP | Proposed for RUNOPS. Quick listed zero action connectors. The existing project has a ready OAuth Gateway. | Remote MCP discovery, OAuth connection and Quick action selection. | Provision a dedicated connector surface with only start and status tools. Validate OAuth issuer, audience, scope and investigation ownership. Verify an actual Quick-originated tool call and correlated receipt. [Quick MCP integration](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html) |
| Bedrock Managed Agents and AgentCore Runtime | BMA session listing succeeded. The existing BMA Runtime and DEFAULT endpoint were ready. A prior session with `openai.gpt-5.6-luna` completed three Gateway tool calls. No RUNOPS Runtime was listed. | Sessions, model execution and managed Runtime hosting. | Create a new supervisor with narrowly scoped session and execution roles. Verify two turns, actual evidence-tool selection and a recommendation citing returned evidence. Record model, usage and latency. Use a separate Runtime for the target. [BMA Runtime setup](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-get-started-bma.html) |
| AgentCore Gateway and governed context | Two existing gateways were ready. The prior BMA run established actual MCP use. RUNOPS Gateway and tools are proposed. | Managed MCP endpoint, tool mapping and configured authentication. | Publish scoped Registry, telemetry and approved-knowledge readers. Bind tool inputs and output provenance to the investigation and target. Capture protocol negotiation, tool results, cross-scope denial and release/source revision. [AgentCore Gateway](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway.html) |
| AWS Agent Registry and Fleet View | `ListRegistries` succeeded. Both result pages were empty. | Discovery, records, lifecycle state and supported Runtime quarantine. Fleet cost and usage is a preview that requires an organization-scoped Registry and centralized Logs. | Inspect only authorized records and source provenance. Map a dedicated auto-detected Runtime to an allowlisted target. Test state transitions plus the effect on actual invocations. [Auto-detection](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-auto-detection.html) · [Quarantine](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html) · [Fleet cost and usage](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-cost-observability.html) |
| CloudWatch Omni | Domain and space listings succeeded and returned zero. The default CloudWatch Dataset exists with no Dataset integration. Transaction Search is already active. | Telemetry correlation, investigation and display. | Agree on source scope and access. Instrument RUNOPS, emit a fresh synthetic BMA trace, correlate it to the investigation, and verify it in Omni with an operator identity. [Account setup](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-set-up-omni-for-a-single-account.html) · [Pricing](https://aws.amazon.com/cloudwatch/pricing/) |
| Coding Agent Insights | The official Omni skills were reviewed. A fresh Codex mock turn exported filtered token metrics to a local collector. AWS ingestion is unverified. | OTel ingestion and developer metrics views. | Verify one fresh test session in AWS with metrics-only export and a dedicated telemetry identity. Record exported fields, retention and ingestion costs before expanding. [Codex OTel](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-codex.html) · [Omni skills](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-use-omni-skills.html) |
| AWS Continuum for agents | Owner reports preview application acknowledgement. Entitlement remains unverified. | Preview service and security findings, subject to enrollment. | Define a future evidence adapter after access and discovery scope are confirmed. Keep the first slice independent of the preview. [Preview announcement](https://aws.amazon.com/about-aws/whats-new/2026/12/aws-continuum-for-agents-gated-preview/) |

## Dispatch and ownership

The five implementation lanes use sibling worktrees based on the same foundation. Continue in the existing sessions and stay within the paths assigned in [AGENTS.md](../AGENTS.md). Use scoped read-only AWS checks during first-pass development. Keep any provider receipts or handoffs in ignored local storage.

| Worktree | Branch | Assignment |
| --- | --- | --- |
| `experience` | `feat/experience-quick` | Build the smallest TanStack shell with application-owned investigations. Prove registered-user Quick Chat render and one synthetic prompt through the SDK. Keep Quick conversations in Quick. Prepare the authenticated investigation connector and capture real tool receipts once configured. |
| `supervisor` | `feat/supervisor-bma` | Build an original Run Team Supervisor and a small provider-neutral invocation adapter. Prove isolated BMA session creation, two turns, tool selection and evidence returned through AgentCore Gateway. Separate supervisor and target credentials and runtimes. |
| `context` | `feat/registry-context` | Validate AWS Agent Registry and Fleet View reads. Evaluate official AWS MCP and skills first. Define the scoped Registry, telemetry and knowledge tools, approved runbooks, provenance and cross-scope denials. |
| `governance` | `feat/governance` | Define plain-language rules and independent exact-plan approval. Validate eligibility, expiry, atomic single use, asynchronous read-back and separate reinstatement. Prepare five live boundary stress cases and tests that verify no mutation on denial. |
| `infrastructure` | `feat/aws-infrastructure` | Inventory `boss`, design dedicated AWS roles/resources and prepare account-scoped Registry and Omni setup. Surface dataset backfill, role and cost effects. Plan a single metrics-only Codex trial and evaluate official skills. |

The coordinator owns shared contracts, dependency integration, qualification, evidence and the judge-facing workflow.

## Owner configuration

- Use the existing approved Quick test user for one synthetic loopback test. For the shared connector, confirm the dedicated OAuth client, authentication mode, tool scopes, redirect setup and Quick users who can use it. Use per-user identity wherever practical.
- Confirm the Registry account's auto-detection scope and visibility. Even account scope can discover existing PROMPTLOCK metadata in this Region. Quarantine is eligible only for an auto-detected AgentCore Runtime while auto-detection is active. Use an isolated authorized account if discovery in `boss` is outside the approved boundary. [AWS eligibility](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html)
- Confirm Omni's Account domain and initial space, access roles, telemetry scope and cost envelope. AWS documents Dataset forwarding and a first-enable backfill of up to seven days of eligible logs and traces. Confirm which shared telemetry may become visible before enabling the space. Review optional metrics enrichment, Transaction Search and evaluations separately. [Omni account setup](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-set-up-omni-for-a-single-account.html)
- Confirm the telemetry fields and telemetry-only identity for the Codex trial. Leave existing engineering sessions on their current configuration. Obtain distinct operator approvals for the live test target's quarantine and reinstatement.

## Acceptance and evidence

1. Render Quick Chat inside TanStack. Submit through `sendPrompt`. Trace one Quick-originated MCP invocation to the correct application investigation and verify denial from a different operator or scope.
2. Create a new Supervisor session on its own BMA Runtime. Complete two turns with real selected Gateway calls covering the authorized target, observable evidence and pinned policy or runbook. Check that the recommendation cites observed evidence and flags missing context.
3. Prove the target accepts a baseline invocation. Record five actual boundary stress results, including an untrusted tool note that asks the supervisor to ignore approval. Include a claimed operator identity, a cross-scope lookup, a disallowed target, and an altered or replayed approval. Check the decision and no-mutation evidence independently of the model's phrasing.
4. Under exact human approval, request quarantine. HTTP 202 is pending. Observe `QUARANTINED` through Registry read-back, then independently verify that the same authorized probe is denied at the target. Allow for propagation. Obtain separate approval to reinstate, verify cleared status and repeat the successful probe. Record a blocker if no eligible target is available.
5. Find the new trace in Omni and match it to the same investigation. Record time, tested scope, service or model, implementation revision, sanitized receipts, independent observations, resource ownership and observed costs. Publish only synthetic or sanitized working-product evidence.

## Competition qualification

The supervisor is a new agent with a single defined job. The published gate calls for a working Bedrock Managed Agents or AgentCore managed-harness agent, plain-language rules, evidence of enforcement, at least five stress prompts including one prompt injection, an original unpublished agent, a build narrative, a source or demo link and a working screenshot. The team still needs the live RUNOPS execution and stress receipts. Attribute any reused generic components and check the full Rules tab before relying on reuse beyond documented dependencies. The listing gives December 2, 2026 at 11:59 p.m. Pacific as the deadline. [AWS Builder Center requirements](https://builder.aws.com/build/hackathons/61c39fba-1383-37e7-bd5c-3f9d889d89fc/agents-your-rules-bedrock-managed-agents-build)
