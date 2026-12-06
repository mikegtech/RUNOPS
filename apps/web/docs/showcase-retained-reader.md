# Private showcase-account retained investigation reader

The private `/workspace/` app can show one explicitly assigned historical investigation after hosted authentication. The anonymous showcase uses its separate synthetic persona and fixture cases. The existing boss connector retains its own client, key pair, Gateway and approval scope.

## Build and deployment inputs

Run `pnpm --dir apps/web build:operator` for the workspace and `pnpm --dir apps/web build:showcase-reader <private-output-directory>` for the two Node 24 Lambda handlers. The reader build produces `interceptor.mjs`, `target.mjs`, shared chunks, and `target-schema.json`. Package each handler with the shared chunks it imports. The artifact contains code and tool schema. Keep the assignment, signing material and retained receipt in the private deployment handoff.

| Input | Scope |
| --- | --- |
| `RUNOPS_SHOWCASE_READ_ENABLED` | Separate off-by-default switch. Set to `1` only in the private workspace, new interceptor, and new target after qualification. |
| `RUNOPS_SHOWCASE_READ_ASSIGNMENT` | Identical private JSON assignment on all three. Supply `grantId`, `approvedAt`, `expiresAt`, `operator: {issuer, subject, owner, quickUserArn}`, `webClientId`, `connector: {issuer, subject, clientId, audience, scope, redirectUri}`, `fixedAgentId`, `gatewayId`, `caseKey`, `investigationId`, `targetRef`, `retainedOwnerSubject`, and `receiptSha256`. Use the exact control-plane Gateway ID and the original historical receipt owner. An assignment explicitly permits a verified workforce identity to read that retained result. The approval window is at most 24 hours. |
| `RUNOPS_SHOWCASE_CASE_TABLE`, `RUNOPS_SHOWCASE_CASE_PARTITION`, `RUNOPS_SHOWCASE_CASE_READER_ROLE_ARN` | Workspace and target only. Separate encrypted case table with string partition key `caseKey`, one approved partition value, and the dedicated exact-partition reader role. A private evidence custodian seeds `receiptJson` with the exact independently reviewed UTF-8 receipt bytes. The workspace and target assume the reader role and use consistent `GetItem`. The application checks the raw SHA-256 digest, original owner, case, investigation, target, original timestamps, and sanitized evidence. |
| `RUNOPS_SHOWCASE_READ_SIGNING_KEY` | Interceptor only. A dedicated Ed25519 PKCS#8 DER private key, base64-encoded. |
| `RUNOPS_SHOWCASE_READ_VERIFICATION_KEY` | Target only. The matching SPKI DER public key, base64-encoded. |
| `RUNOPS_HOSTED_STATE_TABLE`, `RUNOPS_HOSTED_STATE_REGION` | The scoped state table and Region for the workspace and target. String partition key `stateKey`, numeric `expiresAt` in Unix seconds, encryption and TTL. |
| `RUNOPS_QUICK_ACCOUNT_ID`, `AWS_REGION` | Validate the registered Quick identity against the independently approved Quick account and Region on all three components. |

Configure a separate AgentCore Gateway target named `runops-read`. Supply the generated Lambda schema for `runops_get_investigation`, which requires `investigationId` and `readTicket`. Run the REQUEST interceptor with `passRequestHeaders` enabled. Allow only `x-runops-read-proof` in target header propagation. The Gateway role can invoke only the exact interceptor and target. Keep both functions without public URLs. The interceptor verifies the bearer and passes only its short-lived signed proof. [Lambda tool schema](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-add-target-lambda.html) · [Interceptor configuration](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-interceptors-configuration.html) · [Header propagation](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-headers.html)

The new connector needs its exact wizard redirect and Gateway resource plus a distinct per-user app client and `runops-investigations/invoke` scope. Its access token must carry the exact resource as `aud`. The web session and connector must resolve to the same approved Cognito `(iss, sub)`. The connector and web clients are separate. Keep the release disabled if the wizard cannot request resource binding or the live token omits `aud`. [Cognito resource binding](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-define-resource-servers.html)

## Read and audit boundary

The workspace matches the signed-in principal against the assigned case and the separate web client. Only an exact fixed agent gets a staged read. The submit action creates one opaque ticket with a validity of at most 90 seconds. The existing Quick readiness and current-session checks precede SDK dispatch. The ticket goes to the authorized Quick session with the assigned investigation reference. It is absent from the workspace projection, returned evidence and telemetry.

The workspace runtime can conditionally create `showcase-read#*` items. The target runtime can use consistent `GetItem` and conditional `DeleteItem` for this prefix. The target cannot access `login#*`, `session#*`, or other case state. The interceptor needs no state table access. The proof binds the ticket to the exact Gateway resource, OAuth subject, tool and investigation. Before consuming the ticket, the target checks the invoking Gateway ID in the AWS Lambda context against the assignment. The separately scoped reader role then reads one approved case partition. A verified blocked receipt can have zero evidence when it already carries a normalized `ask_for_evidence` recommendation. The private release role and interceptor cannot read the receipt. A lost result or interrupted read needs a new deliberate click. The read never starts a managed session or runs an operational control.

Verify the assigned and alternate workforce identities, real wizard callback and resource, the fixed Quick agent, browser readiness, and a visible successful answer. Match the answer's opaque read receipt to exactly one `quick_read_returned` event in the dedicated showcase reader. Historical evidence timestamps remain unchanged and are separate from the new read. Keep raw tokens, tickets, private identifiers, original receipts and exact resource values out of public work. Roll back by disabling the new assignment and connector and removing access to the dedicated Gateway target. The finite assignment and ticket expire independently.

## Related

- [Hosted operator runtime](hosted-operator.md)
- [Existing Quick operator development](quick-development.md)
