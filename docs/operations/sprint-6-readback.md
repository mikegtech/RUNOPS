# Sprint 6 AWS qualification read-back

Observed December 2, 2026 in US East (N. Virginia) using the dedicated RUNOPS lab. These are scoped AWS observations. The public demonstration uses synthetic records and runs in the browser.

## Amazon Quick and OAuth Gateway

Quick's directory confirmed an active, registered administrator in the Enterprise account. The signed-in native Chat page showed the composer and Recents. The native smoke-test answer and connector callback were still pending at the time of the check. A separate earlier embed issued a registered-user URL and displayed a frame. Content readiness, a completed embedded response, SDK prompt completion, and embedded tool execution remain unverified. [Quick verification guide](../../apps/web/docs/quick-development.md).

The dedicated OAuth Gateway was ready. An unauthenticated MCP request returned HTTP 401 and pointed to protected-resource metadata. Independent read-back confirmed the expected resource URL and Cognito issuer in that metadata. The Gateway had zero targets and the pool had no app client or resource server. The configured audience differed from the protected-resource URL and no invoke scope was advertised. Owner OAuth, the connector's tool catalog, and fresh Quick-to-BMA execution remain unavailable. [Amazon Quick MCP authentication](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html).

## Supervisor, Context, and Runtime

The original Supervisor Runtime and its default endpoint were ready. The separate IAM Gateway matched the expected Context target and the three approved read tools for Registry, runtime evidence, and knowledge. The model catalog returned the configured GPT-5.6 Luna model. The exact disposable canary's default endpoint was ready on live version 2. These checks covered configuration and catalog read-back.

The earlier direct managed-agent runs remain the execution evidence. The controlled invalid-operation run and the separate healthy comparison each had all three citations matched to the private Context ledger. Runtime evidence came from bounded, recorded probes with independent metric corroboration. No fresh Quick-originated managed turn or exclusive Context lease was observed in this check. [Supervisor proof](../../services/supervisor/PROOF.md) · [Runtime probe evidence](sprint3-evidence.md#disposable-target).

## Agent Registry

Independent control-plane reads confirmed active ACCOUNT-scoped discovery and one exact auto-detected `AGENT` record for the approved disposable canary. Its sole `DETECTED_FROM` source matched the canary Runtime. The record was `DRAFT`, and the exact consumer lookup did not return it. AWS reported no quarantine status. AWS native Fleet View remains unverified. RUNOPS displayed the one approved observation in the owner-only Agent Fleet. Application-associated engineering sessions are separate from AWS discovery. [Registry and Context qualification](../../services/context/preflight.md).

## CloudWatch Omni

The Omni domain and lab space were active. The owner opened the signed-in Omni home, where the provider reported that the dedicated space role lacked `cloudwatch:GetSpaceDataAccess`. A separate AWS policy check corroborated the denial. The owner and a service-managed shared creator still had Space Admin grants. The service agent grant was present, and the owner was the only Identity Center application assignee. Dataset forwarding was off, the default Dataset was present, and Transaction Search continued to use CloudWatch Logs. The owner-only data boundary and native trace visibility remain unverified. [Omni access and Space Admins](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-control-access-to-your-space.html).

## Coding Agent Insights

The prior independent CloudWatch query matched six token series from the single filtered Codex trial. On December 2, the owner’s signed-in native Codex dashboard and CloudWatch Query Studio both displayed 8 total tokens. The dashboard’s token-type chart showed 5 input and 3 output tokens, matching the independently reviewed export. The export contained token histograms labeled only with model, token type, service name, and an opaque trial label. The trial used synthetic counts and made zero paid model calls. The owner’s view showed no values for API Requests, Active Users, and Conversation Turns. A real opted-in session remains pending. [Recorded telemetry trial](sprint3-evidence.md#codex-metrics-verification-and-rollout) · [AWS Coding Agent Insights guide](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-insights.html).

## IAM and native controls

Independent simulations returned a denial for exact Registry and Runtime quarantine and reinstatement operations across eight scoped identities. The Supervisor's IAM Gateway exposes only the three approved read tools. Native quarantine and reinstatement remain disabled. The disposable canary's recorded invalid request and successful health check did not establish service degradation. [Target qualification policy](../../policies/target-qualification.md).

## Related

- [RUNOPS integration contract](../integration-contract.md)
- [Public verification and operator setup](../../apps/web/docs/v1.1-acceptance.md)
