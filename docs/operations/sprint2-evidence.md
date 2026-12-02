# Sprint 2 AWS evidence

The infrastructure lane reserved up to $8 of the combined $25 envelope. Preflight used the authorized local AWS profile in `us-east-1`. IAM simulation allowed the scoped operations and live read-back checked each completed result. The target used a small CodeZip without inference, NAT, managed instances, or persistent session storage. The estimate for the target and its verification stays below $1. This is a workload estimate based on bounded compute, storage and requests. Billing is independent of verification. [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/) · [CloudWatch Omni pricing](https://aws.amazon.com/cloudwatch/omni/pricing/).

| Capability | Verified state |
| --- | --- |
| Disposable target | Runtime and default endpoint ready at version 2. An invocation-only identity returned HTTP 200 and the expected synthetic health result. A separate cleanup-only identity stopped the same session. CloudWatch independently returned the exact target's invocation metric in the probe window. |
| Target trace | The dedicated group received exporter errors. A matching canary span remains unverified. |
| Coding Agent Insights trial | A loopback fixture supplied the response to a fresh Codex CLI turn. The trial made zero paid model calls. A temporary writer submitted one filtered OTLP batch. A separate CloudWatch read matched six token-type series by the opaque correlation. |
| Omni | Account domain and space are active. The Identity Center application requires assignment to the one verified owner, who has a read-back-confirmed Space Admin grant. The separate AWS-managed agent grant remains. |
| Omni forwarding and trace | Space creation automatically granted its creator's shared IAM role Space Admin. AWS rejected removal of that exact grant even after the owner admin was verified. Dataset forwarding is off and no Omni trace proof is claimed. |

## Target deployment and probe

The dedicated target serves `POST /invocations` with `{"op":"health"}` and responds with `{"status":"ok"}`. Its default endpoint is isolated from the Supervisor and existing runtimes. The execution role has only its exact artifact and group permissions and the regional X-Ray actions needed for telemetry. The AgentCore trust uses the AWS-documented source account and Region scope. The initial stricter provisioning trust failed during the service's role-assumption check. The same target reached version 2 after repair. [AgentCore Runtime IAM](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-permissions.html).

The probe roles have separate actions on the exact runtime and endpoint. Their trust is tied to the authorized federated caller using the caller's user ID condition. Each assumed session lasts 15 minutes. The runtime session has a five-minute idle limit and a 15-minute maximum lifetime. Preserve the version and invocation identity through the governance test. Handle any follow-on approval and cleanup through the assigned lanes.

Build a fresh Linux ARM64 Python 3.13 package with `aws-opentelemetry-distro==0.24.0`, place `infra/target/main.py` at the ZIP root, and keep the ZIP in the ignored operational directory. The following stages operate against the explicitly selected `AWS_PROFILE`. Apply them only for an authorized new trial. [AWS direct code deployment](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-get-started-code-deploy-python.html).

```bash
uv run --no-project --python 3.12 --with 'boto3>=1.44.17' \
  python infra/deploy_target.py deploy --archive "$RUNOPS_TARGET_ARCHIVE"
uv run --no-project --python 3.12 --with 'boto3>=1.44.17' \
  python infra/deploy_target.py probe-access
uv run --no-project --python 3.12 --with 'boto3>=1.44.17' \
  python infra/deploy_target.py probe
```

## Omni access before forwarding

The programmatic account path uses `CreateDomain` with Identity Center only, followed by a separate `CreateSpace` with a custom data role. The isolated application has assignments required and one user assignment. The space has no online evaluation role. Keep the verified directory binding and the domain and space names in private local configuration. The provisioning utility reads the binding from an owner-only file under `.secrets/`. [CreateDomain API](https://docs.aws.amazon.com/cloudwatch-omni/latest/APIReference/API_CreateDomain.html) · [CreateSpace API](https://docs.aws.amazon.com/cloudwatch-omni/latest/APIReference/API_CreateSpace.html).

The CLI stages in `infra/omni_setup.py` are `domain`, `space`, and `owner`. Use `RUNOPS_OMNI_DOMAIN` and `RUNOPS_OMNI_SPACE` to provide the approved names. The tool checks for changes to watched service-linked roles, the existing default Dataset, forwarding and Transaction Search. The `owner` stage verifies owner access. During Sprint 2 the provider returned a conflict when a temporary role tried to delete the automatic creator grant. The current stage stops when that service-managed grant remains. See the [Sprint 3 lifecycle review](sprint3-evidence.md#omni-access) for the documented authority boundary. Keep forwarding off pending owner-side resolution. [Omni grant behavior](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-control-access-to-your-space.html).

First enablement can backfill eligible data. Only enable an integration after owner-only human grants read back and the Supervisor's matching BMA span is independently observed in its dedicated group. Scope `logs:IntegrateWithDataset` to the exact approved group ARN. Exclude shared `aws/spans` and all preexisting groups. Preserve the default Dataset's configuration and existing Transaction Search. [Dataset forwarding](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-send-telemetry.html).

The AWS Omni skills were reviewed from the official Agent Toolkit catalog. The setup skill covers account and space provisioning, while the observability skill covers existing spaces and data queries. The current public API model permits creating a space without an AgentCore evaluation role. Use the current service model for request fields. [AWS Omni skills](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/omni-use-omni-skills.html) · [CreateSpace API](https://docs.aws.amazon.com/cloudwatch-omni/latest/APIReference/API_CreateSpace.html).

## One-session metrics trial

`infra/codex_trial.py` has separate `capture`, `publish`, and `verify` stages. Capture requires an ephemeral Codex process with loopback as the only network interface. A local fixture supplies the model response and synthetic token counts. The CLI emits the OTLP metric, and the capture process keeps the original batches in memory. The rebuilt payload contains only the token-usage histogram, its numeric values and time, the model and token-type labels, fixed service metadata, and an opaque trial label. The exporter discarded other signals, labels and exemplars before reconstructing the upload.

Publish revalidates the actual bytes and submits once through a role with only `cloudwatch:PutMetricData` in the approved Region. The role trusts the exact federated caller condition, receives 15-minute credentials, and is removed after the request. Read-back uses a separate reader, a narrow PromQL time range and the exact opaque label. The independent query verified telemetry transport and CloudWatch ingestion of the synthetic counts. CloudWatch ingestion and query charges are separate from model usage charges. Dashboard visibility and Omni telemetry query proof remain separate. [CloudWatch OTLP metrics](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/metrics-otel-send.html) · [PromQL HTTP query API](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-PromQL-Querying.html).

Keep provider identifiers, owner bindings, detailed receipts and any operational logs in the approved local ignored directories. The Context lane has a scoped metric observation and a separate verified probe receipt. Governance has the independent health and stop receipts. The Supervisor has the opaque target reference. None needs the metrics writer credentials or raw payload.

## Related

- [First-sprint AWS readiness and cost plan](aws-readiness.md)
- [RUNOPS integration contract](../integration-contract.md)
