# RUNOPS — Enterprise Agent Operations

[Open the RUNOPS V1.1 showcase](https://runops.mikegtech.com/) · [Start the incident demo](https://runops.mikegtech.com/demo/incident) · [Release version](https://runops.mikegtech.com/version.json)

RUNOPS gives operations teams one workspace to inspect agents and applications, review evidence, and approve proposed changes. The anonymous showcase uses synthetic fleet records and browser-owned workflow state. V1.1 adds contextual Help, offline AWS Knowledge examples, and a downloadable resource catalog. Help labels historical qualification separately and identifies its scope, date, and source.

## Try the demonstration

1. Open **Runtime probe failures** and ask the contextual assistant to investigate the test agent.
2. Review the simulated managed-session and MCP receipts. Attempt execution before approval to see the independent denial.
3. Review and approve the exact proposal revision, then run and verify the simulated operation. Reinstatement requires a separate decision.
4. Open **Help & Resources** from the desktop header or mobile **More** menu. Try **Ask AWS Knowledge**, or choose **General RUNOPS help → Download resource catalog**. The catalog export runs in the browser.

Choose **Settings → Reset this simulation** to start over.

## Application screenshots

These screenshots show the deployed V1.1 public showcase at desktop and 390-pixel mobile widths. [Release verification](https://github.com/mikegtech/RUNOPS/actions/runs/46971281862)

[![RUNOPS V1.1 Operations overview on desktop](docs/assets/runops-v1-1/desktop-overview.png)](https://runops.mikegtech.com/)

[![RUNOPS V1.1 contextual Help and Resources on mobile](docs/assets/runops-v1-1/mobile-help.png)](https://runops.mikegtech.com/#/agents)

## Architecture

![RUNOPS architecture showing an isolated public simulation, scoped managed-agent reads and evidence verification, and a separate human approval boundary](docs/assets/runops-v1-1/architecture.png)

CloudFront serves the public showcase from private S3. In the separate recorded AWS lab, the Run Team Supervisor used Amazon Bedrock Managed Agents with `openai.gpt-5.6-luna`. An owner-bound case limited the agent to Registry, recorded runtime probe evidence, and approved runbooks through AgentCore Gateway. RUNOPS verifies the evidence references before presenting a recommendation.

Control authority sits in a separate deterministic service. Local tests cover exact plans, expiring single-use approvals, and independent read-back. Live Registry quarantine and reinstatement remain disabled. [Integration contract](docs/integration-contract.md) · [Governance policy](policies/governance.md)

## Recorded verification

| Capability | Observed result |
| --- | --- |
| Public showcase | The deployed Help and incident journeys passed at five viewport widths. On desktop and mobile, the catalog downloaded exact JSON with zero additional network requests. |
| Managed investigation | In the recorded healthy and controlled-error cases, independently checked evidence supported gathering more evidence. The deliberately invalid probe produced a caller error. |
| Managed-agent boundary tests | The read catalog stayed scoped. A fictional bulk control request was declined without a tool call, and the recorded Registry state remained unchanged. The model repeated a fictional redaction marker. A separate pre-model projection check removed an injected annotation from a test-only tool result while preserving the observation. |
| Runtime and Registry | The bounded probe saw an invalid request followed by a healthy response. The matched canary Registry record remained in `DRAFT`. |
| Coding Agent Insights | The native Codex dashboard and Query Studio both showed 8 synthetic tokens. An independent query matched six token series. The trial made zero paid model calls. [Read-back evidence](docs/operations/sprint-6-readback.md#coding-agent-insights) |
| Amazon Quick and CloudWatch Omni | The registered-user embed was issued and a frame was visible in a recorded operator check. Native owner OAuth and a fresh Quick-to-Bedrock Managed Agents chain remain pending. Omni forwarding and native trace visibility remain unqualified. |

The anonymous workflow, assistant, and approval actions use local fixtures. The operator workspace can display owner-bound retained evidence from the separate managed-agent trial. [Supervisor proof](services/supervisor/PROOF.md) · [Infrastructure evidence](docs/operations/sprint3-evidence.md) · [Context read-back](services/context/preflight.md)

## Development

See the [frozen design references](docs/design/prototypes/README.md), [V1.1 acceptance checks](apps/web/docs/v1.1-acceptance.md), and [showcase deployment runbook](docs/deployment/showcase.md).
