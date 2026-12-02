# RUNOPS AWS readiness and proof plan

This plan covers one account and `us-east-1`. Use only the authorized local read-only AWS profile for preflight. Keep the existing fleet and PROMPTLOCK resources outside the deployment, forwarding, and quarantine scope. Use the owner gates in the [integration contract](../integration-contract.md).

## Read-only inventory

Set `AWS_PROFILE` to the locally authorized profile and run from the repository root. The probe emits aggregate counts, configuration booleans, and the HTTP status of a signed BMA list request. It leaves the session response body unread and never queries log events, spans, or metric datapoints. A BMA HTTP 200 verifies list access for this identity. Creation, model entitlement, and an attached Runtime turn each need their own proof.

```bash
uv run --no-project --python 3.12 --with 'boto3>=1.44.17' python infra/aws_preflight.py
```

Keep dated receipts in the ignored `private-evidence/` directory. Read results as inconclusive on any access or endpoint error. A Dataset can exist independently of an Omni space or Dataset forwarding. Confirm active Transaction Search separately from Runtime span delivery.

## Account domain and scoped Dataset forwarding

1. Request owner approval for an **Account** Omni domain and one space in this account and Region, using existing approved IAM sign-in. Leave Organizations integration and cross-account centralization outside this setup. Review installer privileges temporarily, then use a separately granted operator identity with only the required telemetry query actions. Record names, role identifiers, and URLs in the private ledger.
2. Verify the dedicated Runtime's log group before enabling forwarding. Use the separate `cloudwatchomni CreateDomain` and `CreateSpace` operations, then authorize a separate Dataset integration with the reviewed source groups. Confirm the chosen provisioning path allows the space to be created without an automatically created wildcard integration. The console setup normally creates both resources together. Stop before provisioning if the source allowlist cannot be applied before first forwarding. Leave metrics enrichment, online evaluations, integrations, and other optional features outside the trial. Keep the existing Transaction Search destination and indexing settings.
3. The space data access role is the Omni query/integration role. Review its actual permissions and trust against the intended space and account. The separate Dataset integration execution role trusts `logs.amazonaws.com` with a source-account condition and the exact `dataset-integration/default` source ARN. Its `logs:IntegrateWithDataset` allowlist names only the new Runtime endpoint log group or groups that the owner explicitly approved. Use AWS's required `cloudwatch:PutRecords` grant and limit `iam:PassRole` to the exact provisioning roles and documented service principals. The space role may be broader than the forwarder and must be reviewed separately. Use the AWS managed policy definitions as review inputs. [Omni setup roles](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-set-up-omni-for-a-single-account.html) · [Omni IAM details](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-iam-policies-to-use-cloudwatch-omni.html) · [Forwarding role and trust](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-telemetry.html).
4. Exclude the account-wide `aws/spans` group, every preexisting group, and global Runtime prefixes from forwarding. First enablement can include up to seven days of eligible existing Logs and traces, except customer-managed-KMS-encrypted data. Narrowing forwarding later stops future records from those groups and leaves prior records until retention expires. Metrics already queryable in the account and Region are outside the log-group forwarder's allowlist. [Default integration and backfill](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-set-up-omni-for-a-single-account.html) · [Source-group filtering](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-telemetry.html).
5. Review retention before the first invocation. Propose seven days for the new dedicated Runtime group and a timed cleanup for the trial. Review who can query the Dataset and group, plus the retention effect of shutting down forwarding. Restrict the Omni grant roster to the approved operators. Data scopes can filter logs and trace rows and leave metrics and some export/AI surfaces outside that filter. Keep those permissions restricted, and release only reviewed synthetic receipts. [Space data scopes and limitations](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-control-access-to-your-space.html).

## Dedicated Runtime and trace proof

- Deploy two separate new AgentCore Runtimes from AWS's `environment-python-bma` template after approval. The supervisor reads public synthetic context from the read-only Gateway. The target is a minimal disposable BMA environment with an empty workspace and a deterministic synthetic health prompt. Fix the exact runtime, version, and endpoint server-side. Keep Quick, the existing inventory, and the supervisor outside the target mapping. Pin the template, image and supported model in the private deployment manifest. Avoid optional persistent storage and always-on network resources unless separately approved. Prevent the template's automatic Transaction Search change using its documented `disableTransactionSearch` setting. [BMA Runtime template and trace behavior](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-get-started-bma.html).
- Separate the BMA client, BMA session roles, Runtime execution roles, Quick connector identity, governance control role, and telemetry reader. Limit BMA client session permissions and `iam:PassRole` to the session roles passed to `bedrock-mantle.amazonaws.com`. Limit each session role to the approved model and corresponding Runtime and endpoint. Only the supervisor session role can invoke the designated MCP Gateway. Limit the target Runtime role to its image, required lifecycle registration, and its own log/trace delivery. Grant no control permissions to BMA, the connector, or the probe. [BMA IAM roles](https://docs.aws.amazon.com/bedrock/latest/userguide/bedrock-managed-agents-openai-security.html).
- Use `UNIFIED_TRACES_DESTINATION_ENABLED=true` with ADOT 0.18.0 or later on the dedicated Runtime. Verify the required X-Ray delivery permissions and grant `logs:PutResourcePolicy` only on its own group where supported. Inspect the rendered execution policy. Use the group `/aws/bedrock-agentcore/runtimes/<agent-id>-<endpoint-name>` and its `spans` stream. Stop if the BMA template sends the proof span only to the shared group. Check payload capture and export fields in the actual template with deliberately synthetic inputs only. [AgentCore span destinations and resource attributes](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability-configure.html).
- Submit one approved synthetic BMA turn. Record a completed turn, expected result, Runtime version/endpoint, UTC interval, and private session and trace correlation. For the supervisor path, also verify actual completed Gateway tool calls for the pinned release after MCP `2025-03-26` discovery. A session create, MCP catalog, or generic runtime span alone is intermediate evidence.
- Verify the dedicated Runtime log group contains the BMA `bma.invocation` span for that turn. Use the documented GenAI Observability view or a bounded query against only that group through the reader identity. In Omni, select the exact UTC interval and prove the same trace from `traces.default`. Use only a count or a minimal existence result. The console trace list may omit unsampled trace summaries. Allow up to the template's documented ten-minute delay before classifying trace visibility. Keep actual identifiers and raw span details in the private ledger. [BMA trace verification](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-get-started-bma.html) · [Omni trace SQL](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-sql-query-reference.html).

In Omni Explore, narrow the time picker to the proof window and substitute the privately observed trace ID:

```sql
SELECT count(*) AS bma_span_count
FROM "traces.default"
WHERE traceId = '<private-trace-id>' AND name = 'bma.invocation';
```

## Registry target approval

Request separate approval for an account-scope Registry with auto-detection enabled. It discovers supported resources throughout this account and Region, including preexisting workloads. Wait for a `READY` Registry and `ACTIVE` auto-detection. Select only the record created by auto-detection whose provenance matches the exact dedicated target endpoint's Runtime. Record that binding privately. Quarantine is a Runtime-wide effect and can stop live sessions. Use the current `agent-registry-control` API. [Registry auto-detection scope](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-auto-detection.html) · [Quarantine eligibility and effects](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html).

The governance executor may receive `agent-registry:QuarantineRegisteredWorkload` and `agent-registry:UnquarantineRegisteredWorkload` on the single eligible record ARN. Obtain independent single-use, exact approvals for both operations. Exercise a successful target baseline using a separately authorized invocation probe. After quarantine acceptance, wait for the Registry record and Runtime read-back, then verify denial with the same allowed probe identity and payload. An ordinary authorization failure, timeout, or service error is inconclusive. After reinstatement acceptance, verify the record is clear and a new probe completes. Any approval mismatch stops before dispatch. Preserve pending state after ambiguous failures and read back before retrying.

## Official Omni skills

Review the first-party Agent Toolkit for AWS sources before installation. `setting-up-cloudwatch-observability` covers setup, grants, forwarding, and instrumentation. `aws-observability` covers an already-reporting space and includes queries plus write-capable operations such as alerts and evaluations. `querying-aws-cloudwatch` covers CloudWatch Logs exported to S3 Tables, which this proof does not need. Pin an audited source revision if installing later and use a separate read-only identity for the proof query. Skills use the environment's AWS privileges, so no setup skill or automation runs against a privileged profile in this pass. [AWS Omni skills guide](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-use-omni-skills.html) · [AWS Agent Toolkit](https://github.com/aws/agent-toolkit-for-aws/tree/ca14e239d6957e83ffacbd077aa74be69842b9bf/skills).

## Coding Agent Insights trial

This trial measures an operator's fresh local Codex session independently from Runtime tracing and Omni setup. Use OpenTelemetry Collector Contrib v0.166.0, the version validated against [the metrics-only collector config](../../infra/codex-metrics-collector.yaml). The collector accepts OTLP/HTTP on loopback and signs metrics to CloudWatch with short-lived credentials from a separate role. Attach the [trial policy](../../infra/codex-metrics-writer-policy.json) to that role with an owner-approved trust policy and short session lifetime. The writer has `cloudwatch:PutMetricData` in `us-east-1`, which AWS documents with `Resource: "*"`. It needs no telemetry reads, model access, log writes, trace writes, or profile writes. It is separate from the dashboard reader and the CLI's normal inference identity. [CloudWatch OTLP metrics IAM](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/metrics-otel-send.html) · [Codex collector pattern](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-codex-enterprise.html).

Approve the exact export before starting the collector. The sample forwards only `codex.turn.token_usage`, its numeric values and timing, the `model` and `token_type` dimensions, Codex service/version, and fixed synthetic identity and team aliases. It strips other resource, scope, datapoint and exemplar attributes and clears exemplar trace/span IDs. Review an equivalent loopback capture with controlled synthetic data before sending to AWS. Keep real email, team, repository, host, session identifiers, prompt, tool output and code out of AWS trial telemetry. AWS's dashboard may leave views that depend on other metrics or identity attributes empty. [Codex metrics exporter and labels](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-codex.html) · [Coding Agent Insights](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/coding-agents-insights.html).

After approval, start the collector with only the telemetry profile in its AWS credential chain. For a transport-only test, launch a fresh, ephemeral Codex session against a loopback model fixture with no AWS writer credentials. The [recorded trial](sprint2-evidence.md#one-session-metrics-trial) used this approach. A separate pilot using a live inference endpoint may incur model usage charges in addition to CloudWatch charges. Apply the following settings only to the trial process using equivalent `-c` overrides. Use fixed synthetic text and allow one or two short turns without private tools or source. Leave enough time for the metrics interval or graceful exporter shutdown, then stop the collector. With a separate reader, verify the Codex tab in **GenAI Observability → Coding Agent Insights** or query `{__name__="codex.turn.token_usage"}` with the known synthetic resource alias and time window. A client exit or HTTP acknowledgment alone is intermediate. [Codex OpenTelemetry configuration](https://developers.openai.com/codex/config-reference).

```toml
[analytics]
enabled = false

[otel]
environment = "runops-trial"
exporter = "none"
trace_exporter = "none"
log_user_prompt = false
log_agent_responses = false
log_guardian_assessments = false

[otel.metrics_exporter.otlp-http]
endpoint = "http://127.0.0.1:14318/v1/metrics"
protocol = "binary"
```

## Cost and cleanup approval

Propose one trial window with short Runtime sessions and maximum one trace-proof turn plus the baseline, denial, and reinstatement probes when separately approved. Have the owner approve a dollar ceiling and a teardown deadline before applying the plan. A budget alert reports spend and leaves enforcement to the operator and workload limits. Price the reviewed AWS template, including idle networking such as NAT if present, container image storage/builds, Bedrock inference, both Runtime roles' workloads, and optional Gateway calls. Confirm the actual Runtime platform and resource sizes. As an illustrative US East estimate, one v2 microVM vCPU and 1 GB for 15 minutes at AWS's posted consumption rates cost about $0.036 for Runtime compute. For GPT-5.6 Luna, 20,000 ordinary input tokens and 4,000 output tokens on the documented regional short-context rates add about $0.010. Confirm availability and meter the whole session, including context and tool turns. [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/) · [BMA preview charges](https://docs.aws.amazon.com/bedrock/latest/userguide/bedrock-managed-agents-openai.html) · [GPT-5.6 Luna rates](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-56-luna.html).

CloudWatch usage includes standard ingestion and retention. US East public rates list $0.50/GB for OpenTelemetry metrics and application logs and $0.35/GB for the first span tier. Omni logs and traces queries have an included allowance tied to monthly ingestion, then $0.005/GB scanned. API and alert PromQL charges are $0.01 per million samples scanned, and additional X-Ray indexing and evaluations are separately priced. Estimate retention and query bytes for the dedicated groups and do not count on trial credits. [Omni pricing](https://aws.amazon.com/cloudwatch/omni/pricing/) · [Detailed pricing](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-understand-pricing.html).

After proof, stop the collector and let its short-lived AWS session expire. Close BMA sessions. Verify the test target is reinstated before any approved Registry change or deletion. Review stop-forwarding and retention separately from space removal. Remove only resources and access created for the authorized trial. Preserve Transaction Search, shared logs and PROMPTLOCK. Keep any private receipts under the approved evidence policy.

## Related

- [RUNOPS integration contract](../integration-contract.md)
- [AgentCore observability](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability.html)
- [AWS CloudWatch Omni setup](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-set-up-omni.html)
