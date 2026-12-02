# RUNOPS — Enterprise Agent Operations

[Open the RUNOPS V1.0 showcase](https://runops.mikegtech.com/) · [Release version](https://runops.mikegtech.com/version.json)

RUNOPS gives an operations team one workspace to inspect applications and agents, review evidence, and track independent operator decisions. The public showcase runs the full demonstration with synthetic fleet records and browser-owned workflow state.

## Try the demonstration

1. From **Operations overview**, select **Runtime probe failures** to open the RUNOPS Test Agent. Choose **Investigate agent** and request an investigation from the contextual assistant.
2. Open the investigation, review the simulated managed-session and MCP receipts, and attempt execution without authorization. The simulation records the independent denial.
3. Review the exact approval proposal, authorize the revision, apply the simulated operation, and verify the result. Reinstatement requires its own decision.

Choose **Settings → Reset this simulation** to start over. On mobile, **More** opens the workspace menu.

## Application screenshots

These captures show version 1.0.0 on the public site. The fleet and assistant views contain synthetic data.

[![RUNOPS V1.0 Operations overview on desktop](docs/assets/runops-v1/desktop-overview.png)](https://runops.mikegtech.com/)

[![RUNOPS V1.0 contextual assistant on mobile](docs/assets/runops-v1/mobile-assistant.png)](https://runops.mikegtech.com/)

## Architecture

```mermaid
flowchart LR
  subgraph Showcase["Public showcase"]
    Visitor["Anonymous browser"] --> CDN["CloudFront and static assets"]
    Visitor --> Simulation["Browser-owned simulation"]
  end
  subgraph Operations["Private operator workspace"]
    Operator["Authenticated operator"] --> Workspace["TanStack Start and scoped APIs"]
    Workspace --> Quick["Registered-user Quick Chat"]
    Quick -. Native OAuth qualification pending .-> Broker["Owner-bound investigation broker"]
    Broker --> Supervisor["Bedrock Managed Agents Supervisor"]
    Supervisor --> Gateway["AgentCore Gateway read tools"]
    Gateway --> Evidence["Registry, CloudWatch and approved knowledge"]
    Workspace --> Ledger["Scoped evidence and investigation ledger"]
  end
```

## Simulation and AWS verification

| Capability | Recorded state |
| --- | --- |
| Public fleet, assistant, approvals, operations and verification | Synthetic demonstrations. Workflow state lives in the browser. |
| Managed investigations | The dedicated Bedrock Managed Agents Supervisor used `openai.gpt-5.6-luna`. Independently checked evidence supported asking for more evidence in the recorded healthy and controlled-error cases. |
| Runtime and Registry | A scoped probe observed a deliberately invalid invocation followed by a healthy response. The matched canary Registry record remained in `DRAFT`. |
| Coding Agent Insights | An independent CloudWatch query verified six scoped token series from a trial with synthetic counts. Dashboard visibility remains unverified. |
| Quick and CloudWatch Omni | The private app implements registered-user Quick embedding and readiness gating. Native Quick OAuth, the end-to-end Quick-to-BMA journey, and Omni forwarding and trace visibility remain pending. |

The operator workspace can display owner-bound evidence. Live quarantine and reinstatement require separately qualified controls and independent authorization. [Investigation evidence](services/supervisor/PROOF.md) · [Infrastructure evidence](docs/operations/sprint3-evidence.md) · [Integration contract](docs/integration-contract.md)

## Development

See the [frozen V1.0 design](docs/design/prototypes/README.md), [feature matrix and acceptance checks](apps/web/docs/v1-acceptance.md), and [public showcase deployment](docs/deployment/showcase.md).
