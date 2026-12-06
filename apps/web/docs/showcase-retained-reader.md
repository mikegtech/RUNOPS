# Guided investigation reads in the private workspace

Signed-in operators can open an assigned investigation and ask the published RUNOPS agent **What happened?**, **What evidence is missing?**, or **What should I review next?** The case drawer pins that agent and hides Quick’s native input. RUNOPS sends the selected question, the case reference and a one-use read ticket. The reader looks up the operator’s current assignment for that case. Use [How to assign the next investigation](how-to-assign-the-next-investigation.md) to change assignments while RUNOPS is running.

## Build and deployment inputs

Run `pnpm --dir apps/web build:operator` for the workspace and `pnpm --dir apps/web build:showcase-reader <private-output-directory>` for the two Node 24 Lambda handlers. The reader build emits `interceptor.mjs`, `target.mjs`, shared chunks, and `target-schema.json`. Include the imported chunks with each handler.

| Input | Scope |
| --- | --- |
| `RUNOPS_SHOWCASE_READ_ENABLED` | Off by default. Enable the reviewed private release in the workspace, interceptor and target together. |
| `RUNOPS_SHOWCASE_READ_CONFIG` | Fixed transport configuration with `webClientId`, `fixedAgentId`, `gatewayId`, and `connector: {issuer, clientId, audience, scope, redirectUri}`. Use the exact control-plane Gateway ID. Operator identity and investigation assignments come from current data. |
| `RUNOPS_SHOWCASE_CASE_TABLE`, `RUNOPS_SHOWCASE_CASE_PARTITION`, `RUNOPS_SHOWCASE_CASE_READER_ROLE_ARN` | Workspace and target. Use a separate encrypted case table with string keys `caseKey` and `recordKey`. The shared reader role allows strongly consistent `GetItem` on one approved private partition. |
| `RUNOPS_SHOWCASE_READ_SIGNING_KEY`, `RUNOPS_SHOWCASE_READ_VERIFICATION_KEY` | Interceptor and target respectively. Use a dedicated Ed25519 PKCS#8 private key and matching SPKI public key, DER and base64-encoded. |
| `RUNOPS_HOSTED_STATE_TABLE`, `RUNOPS_HOSTED_STATE_REGION` | Workspace and target. Reuse the existing encrypted session table and its TTL. |
| `RUNOPS_HOSTED_QUICK_EMBED`, `RUNOPS_QUICK_EMBED_ROLE_ARN`, `RUNOPS_QUICK_ACCOUNT_ID`, `RUNOPS_QUICK_FIXED_AGENT_ID`, `RUNOPS_QUICK_FRAME_ORIGIN` | Workspace registered-user embedding settings. Match the fixed agent to the case connector config. The embed role is scoped to approved registered Quick users and the exact private host. |

Use the [case table template](../../../infra/deployment/private-workspace/showcase-investigations.yml) if an authoritative private table with these keys is unavailable. Configure a dedicated AgentCore Gateway target named `runops-assigned-read` with the generated schema for `runops_get_investigation`. The REQUEST interceptor receives authorization headers. Forward only `x-runops-read-proof` to the Lambda target. The Gateway role invokes its exact interceptor and target, both without Function URLs. [AWS Lambda tool schema](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-add-target-lambda.html) · [AWS interceptor configuration](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-interceptors-configuration.html) · [AWS header propagation](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-headers.html)

Publish the RUNOPS agent with the **RUNOPS Assigned Investigations** connector and its `runops-assigned-read___runops_get_investigation` tool. The dedicated per-user connector has an exact wizard callback, its own app client, the Gateway resource audience and the `runops-investigations/invoke` scope. Verify the wizard requests resource binding and the access token carries the exact `aud`, client, issuer, scope and Cognito subject. The registered Quick identity comes from the hosted operator mapping. Keep the existing boss connector on its existing release. [Cognito resource binding](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-define-resource-servers.html) · [AWS registered-user embedding](https://docs.aws.amazon.com/quicksight/latest/APIReference/API_GenerateEmbedUrlForRegisteredUser.html)

## Read and audit boundary

The workspace obtains the assigned list and selected case from strongly consistent reads. To stage a guided question, it verifies the session, case assignment and fixed agent again, then creates a one-use ticket limited to 90 seconds and capped by the session and assignment expiry. The Gateway signs the verified connector subject, tool, case and ticket. The target checks the Gateway ID and signed proof, compares the ticket to the current assignment and durable session revision, and consumes the ticket once. After reading the source record, it rechecks the session and assignment before returning evidence. Revoking and reassigning a case produces a new grant ID, so earlier tickets stay invalid.

The workspace may create ticket rows. The target can read and conditionally delete tickets, and read only the revision and expiry of a session row. It cannot read the session payload. The separate case reader role can read the one approved partition. The interceptor and release roles have no case table access. A read can return historical evidence only. It cannot start investigations or execute changes. After an ambiguous response, use a fresh deliberate question.

The reader verifies the exact receipt digest, original receipt owner, case, target and proof. It keeps the original proof and evidence times. Native and embedded Quick use the same RUNOPS blocked recommendation generated from the available evidence. The returned `readReceipt` joins to one `quick_read_returned` event carrying the investigation reference, status and evidence count. Never export the raw prompt ticket, tokens, embed URL or private proof.

For release, record the completed hosted two-case checks and tested deployment pins using the runbook. Fixture results do not establish the production connector. Keep this lane disabled until the dedicated connector and live permissions are qualified. If needed, disable the guided read lane and detach the new connector, leaving the workspace sign-in release available.

## Follow-up for Activity bar → Quick Chat

Add a separate Activity bar destination for general Quick Chat. Use the signed-in user’s registered Quick identity and Quick’s native composer. Offer the chat features verified in this account and record which were exercised. Keep the investigation drawer’s pinned agent and hidden-input options inside that drawer. Access to investigation records continues to require a current assignment.

## Related

- [How to assign the next investigation](how-to-assign-the-next-investigation.md)
- [Hosted operator runtime](hosted-operator.md)
- [Existing Quick operator development](quick-development.md)
