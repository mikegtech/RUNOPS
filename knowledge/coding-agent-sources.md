# Local coding-agent sources

RUNOPS can enroll a local Codex or Claude Code session as an explicit source of approved telemetry. Record the provider, source class, instrumentation state, and owner approval in the private ledger. The public source class is `local-coding-agent` and its enrollment method is `manual`. A local session can produce CloudWatch Coding Agent Insights evidence when the owner authorizes the exact OpenTelemetry fields, scoped credentials, destination, and retention.

An optional private Registry entry for a local client requires a separate approved manual registration. The entry should describe the client and provenance without claiming that AWS auto-detected an AgentCore Runtime. Its governance eligibility is ineligible. The Registry inspection tool continues to read only the bound dedicated test Runtime.

The first verification uses a fresh synthetic session and confirms delivery for the approved series independently of enrollment. Keep telemetry payloads, user attributes, session identifiers, and credentials in the approved private path. An enrollment record or configured exporter alone proves no delivery.

[Coding Agent Insights](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-insights.html) · [Codex instrumentation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-codex.html) · [Claude Code instrumentation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-claude-code.html) · [Auto-detected Registry resource types](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-auto-detection-resource-types.html)
