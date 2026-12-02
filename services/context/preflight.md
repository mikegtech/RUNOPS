# Registry and Fleet View preflight

| Capability | State | Sanitized evidence |
| --- | --- | --- |
| Regional Registry control plane | Invoked | In `us-east-1`, the scoped local profile authenticated. At 11:14 UTC on 2026-12-02, `agent-registry-control:ListRegistries` returned HTTP 200 with zero visible registries across two pages. The final page had no continuation token. |
| Authorized record provenance and discovery | Blocked | This worktree has no owner-approved Registry, record, and Runtime binding. No record was inspected. Both current service models are present in the temporary local SDK. |
| Fleet View inventory and governance | Documented | AWS lists Fleet View as generally available in Agent Registry Regions. No authorized Registry was available to check the console view, inventory, visibility, or state. |
| Fleet cost and usage | Documented preview | The Registry Observability tab requires an organization-scoped Registry with active auto-detection and CloudWatch Logs centralization. Opening it runs billable Logs Insights queries. The scoped preflight did not open the tab or configure centralization. |

The installed AWS CLI did not recognize the current Registry namespaces. The read used Botocore 1.44.17 in an ignored local virtual environment. AWS publishes the Agent Toolkit knowledge and observability skills, which were reviewed for current service boundaries. This session had no configured AWS MCP connection. The Toolkit's general API tools and the native Registry's catalog MCP endpoint serve different purposes. The RUNOPS Gateway should expose the three scoped tools in the [Gateway contract](gateway-contract.md).

[Agent Toolkit](https://docs.aws.amazon.com/agent-toolkit/latest/userguide/what-is-agent-toolkit.html) · [AWS observability skill](https://github.com/aws/agent-toolkit-for-aws/blob/main/skills/core-skills/aws-observability/SKILL.md) · [Fleet View launch](https://aws.amazon.com/about-aws/whats-new/2026/12/aws-agent-registry-fleet-view-governance/) · [Fleet cost and usage prerequisites](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-cost-observability-setup.html)

## Evidence after the account gate

1. Use an owner-approved, account-scoped Registry in `us-east-1`. Account auto-detection covers supported resources across the owning account and Region, including resources outside RUNOPS. Confirm that exposure with the owner before enabling it. Use only the privately bound RUNOPS record and dedicated test Runtime for record reads. Keep the supervisor Runtime separate. [Auto-detection scopes](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-auto-detection.html)
2. Read the exact Registry and record with `GetRegistry` and `GetRegistryRecord` under `agent-registry-control`. Compare private IDs and the provenance source ARN inside the local process. Publish only the sanitized result. Check the source is an auto-detected AgentCore Runtime of record type `AGENT` while account auto-detection is enabled and active. A manually created record lacks the service-managed lineage AWS requires for quarantine. [Quarantine requirements](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html)
3. Use the authorized discovery identity for one exact-record `BatchGetDiscoverableRegistryRecord` under `agent-registry`. A successful response establishes discoverability only if the exact record was returned. Keep authorization of the operator's control-plane read distinct from authorization of the supervisor's discovery view. Avoid catalog-wide searches and keep errors and raw responses out of transcripts. [Discovery authorization](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-supported-auth-types.html)
4. With the authorized operator, verify that the bound record appears in the Registry console fleet inventory and check its auto-detection and quarantine indicators. Capture the observed state and timestamps in the private ledger. Fleet cost and usage requires a separate scope decision.

## Sprint 2 provisioning gate

On 2026-12-02 in `us-east-1`, STS authenticated the scoped profile. Exact IAM reads found both the Registry and AWS Config service-linked roles absent. AWS requires first-time Registry creation to create the Registry service-linked role and a managed AgentCore workload identity, including a Registry with auto-detection disabled. The Registry creation is blocked on explicit owner approval of these additional effects. [Registry lifecycle permissions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-iam-permissions.html) · [Service-linked role setup](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/using-service-linked-role-agent-registry.html)

The exact AWS-managed Registry role policy read returned default version `v3`. The role trusts the Registry service. It cannot be customized before use. Its documented grants are below. The grants reflect what the service can do. The IAM read did not establish which Config resources the service would create for this configuration or the recorder's billing scope. [AWS-managed role policy](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AWSAgentRegistryServiceRolePolicy.html) · [AWS Config recorder costs](https://docs.aws.amazon.com/config/latest/developerguide/stop-start-recorder.html)

| Capability | IAM actions |
| --- | --- |
| Organizations metadata | `organizations:DescribeAccount`, `organizations:DescribeOrganization`, `organizations:ListAccounts`, `organizations:ListDelegatedAdministrators` |
| AWS Config | `iam:CreateServiceLinkedRole` for Config, `config:PutServiceLinkedConfigurationRecorder`, `config:DeleteServiceLinkedConfigurationRecorder`, `config:DescribeConfigurationRecorders`, `config:DescribeConfigurationRecorderStatus` for the service's recorder |
| Same-account Registry records | `agent-registry:CreateRegistryRecord`, `agent-registry:DeleteRegistryRecord`, `agent-registry:GetRegistryRecord`, `agent-registry:ListRegistryRecords`, `agent-registry:UpdateRegistryRecord` |
| EKS and Gateway metadata | `eks:ListClusters`, `eks:ListPodIdentityAssociations`, `eks:DescribePodIdentityAssociation`, `bedrock-agentcore:GetGateway` |
| Same-account Runtime quarantine | `bedrock-agentcore:GetAgentRuntime`, `bedrock-agentcore:QuarantineAgentRuntime`, `bedrock-agentcore:UnquarantineAgentRuntime` |
| Metrics | `cloudwatch:PutMetricData` in `AWS/AgentRegistry` or `AWS/Usage` |

For the proposed `runops-registry`, use `AWS_IAM`, AWS-owned encryption and manual private record approval. Leave both private and public auto-approval off. Keep public publisher associations, RAM sharing, and organization auto-detection outside the Lab configuration. Scope discovery grants to the exact test Runtime record and keep Registry governance actions outside the Context role. Quarantine of any record requires its caller's explicit Registry permission and a separate RUNOPS operator approval. [Registry visibility and approval](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-create-manage.html) · [Quarantine authorization](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html)

The trial allocation is up to $4 for Registry and Context together. AWS lists a monthly free tier of 5,000 records, 1 million search calls and 2 million combined get/list calls. Above those amounts the published rates are $0.40, $0.020 and $0.004 per 1,000 respectively. Gateway calls, Lambda, CloudWatch and the evidence store have separate pricing. Keep those components within the same trial allocation. The preflight used exact IAM reads and had no Region-wide or organization-wide inventory probe. [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/)

## Dedicated Context staging

The dedicated IAM read Gateway and exact Context Lambda target reached `READY`. The Gateway resource policy and the three attached application tool schemas were independently read back. The dedicated Lambda reached `Active` with a role limited to writing its exact CloudWatch evidence stream. Its log group has one-day retention. A live invocation while the binding was absent returned `ACCESS_DENIED`.

The private trial package contained the two reviewed runbook revisions at their approved source commit and SHA-256 pins. The public catalog keeps its draft status during review. BMA returned an observed `verification-gap-r1` read through the exact dedicated Gateway and cited it in the investigation. An independent read of the exact CloudWatch evidence stream matched one finding and zero mismatches across evidence ID, revision, time and scope. Registry and signal calls returned unavailable and produced no evidence IDs.

The exact dedicated Runtime and endpoint read back as ready and in the verified account. The private Infra probe receipt matched the bound target version. The scoped Runtime log streams lacked a usable positive probe event, so the signal tool retained its unavailable result. The Lambda role's sole source-related write remained scoped to the exact private evidence stream.

After the proof, the short-lived investigation binding was removed. A live read-back and invocation confirmed the Lambda again denied unbound calls.

## Sprint 3 private Registry

The owner approved the Registry service-linked role, managed workload identity, and Config recorder. The private Registry read back as `READY` with `ACCOUNT` auto-detection `ACTIVE`. It uses AWS IAM authorization and manual approval. Exact RAM read-back found zero active shares. The dedicated Config recorder is recording with `INTERNAL` scope and includes AgentCore Runtimes. AWS documents that discovery of preexisting resources can take up to 20 minutes on first setup. [Auto-detection troubleshooting](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-troubleshooting.html) · [AWS Config recording scope](https://docs.aws.amazon.com/config/latest/developerguide/stop-start-recorder.html)

Infra verified healthy HTTP 200 and a controlled invalid-operation HTTP 424 against the same disposable Runtime version. An independent operator metric read covered their shared aggregate window. Context wrote two approved bounded probe copies into separate private streams and read back both exact pins. IAM simulation allowed the two exact reads and denied reading the neighboring evidence stream. The AWS Lambda code read back successfully and denied invocation while unbound.
