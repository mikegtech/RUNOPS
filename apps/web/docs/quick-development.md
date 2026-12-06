# Quick Chat development and verification

The TanStack Start workspace keeps Quick Chat beside read-only investigation and fleet evidence. Quick owns the conversation history. The live composer sends the server-staged question and investigation reference after the Quick SDK confirms readiness. The local preview uses transient synthetic reservations.

## Local preview

Run in the RUNOPS worktree with Node 24 and pnpm.

```sh
pnpm --dir apps/web install --lockfile=false
RUNOPS_LOCAL_PREVIEW=1 pnpm --dir apps/web dev
```

Open `http://localhost:3000` and choose **Open local preview**. Reserve a synthetic investigation and refresh to confirm it stays with the browser session. A fresh browser session starts with empty records. Quick Chat is disabled in this preview.

Use `pnpm --dir apps/web build`, `pnpm --dir apps/web check`, and `pnpm --dir apps/web test` to verify the app. The build generates the typed route tree when routes change. The broker tests use local JWT keys, fake Supervisor and Context modules, and a temporary ledger. They require no AWS access.

## Registered Quick Chat session

The Quick administrator or project owner provides the approved site origin, registered Quick users, and a server role permitted to call `quicksight:GenerateEmbedUrlForRegisteredUser` for those users. Confirm the appropriate Quick account, Region, and entitlement. Constrain the role to the allowed domains where applicable. The local server must bind to loopback. Use the exact authorized `http://localhost` origin with its port for the local test or the approved HTTPS origin for a hosted integration. [Registered-user embed API](https://docs.aws.amazon.com/quicksight/latest/APIReference/API_GenerateEmbedUrlForRegisteredUser.html) · [AWS embedding domains](https://docs.aws.amazon.com/quick/latest/userguide/manage-domains.html)

Supply the [server settings](../.env.example) via the process environment. Store any local env file in an ignored path and load it privately. For this sprint, provision a randomly generated 32-byte base64url access code per operator and securely deliver it to that operator. Set `RUNOPS_QUICK_OPERATORS` to a JSON object that maps each code's lowercase SHA-256 hex digest to that operator's registered Quick user ARN. The browser signs in using the code and receives a short-lived HTTP-only RUNOPS session cookie. The server chooses the Quick user and origin. Configure `RUNOPS_AWS_PROFILE` only when using a named local profile. Hosted access needs the agreed operator identity integration and durable records.

Leave `RUNOPS_QUICK_FIXED_AGENT_ID` empty for the default Quick Chat test. If the administrator provisions and shares the dedicated RUNOPS agent with the test users, set its ID privately and verify that the embed opens with that agent selected and with the selector disabled. Fixed agent selection controls the chat interface. Connector authorization must still verify the caller. [Quick Chat SDK](https://github.com/awslabs/amazon-quicksight-embedding-sdk#quick-chat-embedding)

Record separate evidence for the embed API, visible browser frame with `CONTENT_LOADED`, successful `sendPrompt` acknowledgement, and a completed UI response. The app exposes the SDK frame and content stages on the embed container for sanitized browser checks. Keep embed URLs, access codes, identifiers, conversation history, and raw browser traffic out of Git and the report.

## Qualify native Quick before the embed

1. In the authorized browser, open Quick through the AWS Console or the Quick sign-in page. Use the existing registered operator mapped to the embed. Compare the operator and account privately in the browser. A successful AWS API lookup verifies directory access only. [Quick sign-in](https://docs.aws.amazon.com/quick/latest/userguide/signing-in.html)
2. Open Chat, choose **+** for a fresh conversation, and select the system assistant. Choose **General knowledge** to isolate the smoke test from connected data and actions. Send one synthetic prompt, such as asking for the sum of two and two. Record whether the native composer accepts the prompt and the expected answer becomes visible. Record only whether Quick's own history control is available. [Quick chat controls](https://docs.aws.amazon.com/quick/latest/userguide/using-quick-chat.html)
3. If Chat, the dedicated agent, or connector controls are missing, record exactly which control is unavailable. Confirm the existing operator's role and its capabilities with the Quick owner before changing subscription or entitlements. [Quick user roles](https://docs.aws.amazon.com/quick/latest/userguide/user-types.html)

Compare that browser result with a standalone page on the exact approved origin, using the same registered user and installed SDK version. Mint one short-lived URL through the registered-user API and hand it to the page in memory. Call `createEmbeddingContext` and `embedQuickChat` with a visible container and default provider composer. Keep TLS validation, browser security, and normal cookie safeguards enabled. Record `FRAME_LOADED` and `CONTENT_LOADED` separately and capture only known SDK event names and categorized failures. In the standalone diagnostic, confirm the provider’s composer is visible and editable. Submit a synthetic prompt there and confirm a visible answer. Then test `sendPrompt` with a different synthetic prompt. Record the SDK acknowledgement and visible answer independently. The RUNOPS composer remains disabled until the SDK reports `CONTENT_LOADED`. A loaded frame can remain visible while RUNOPS waits for this callback.

## Dedicated MCP connector test

The Quick owner needs an approved billable-usage envelope, a dedicated agent and connector with access limited to the test operators, and a reachable RUNOPS MCP endpoint. Before enabling discovery, the Quick endpoint owner confirms the resource and authorization network paths, OAuth issuer, MCP resource and token audience, scopes, client registration, and redirect URI with Infra. Confirm the investigation service contract with Supervisor and the authenticated human binding with the endpoint owner. Prefer per-user OAuth for the human-owner and alternate-owner checks. Store OAuth credentials and provider receipts privately. [Quick MCP integration](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html) · [Quick pricing](https://aws.amazon.com/quick/pricing/)

### Cognito and Gateway preflight

Use the dedicated Cognito pool's configured issuer discovery document. Copy the **Authorization URL** and **Token URL** from that document. If discovery does not advertise dynamic client registration, use a dedicated app client with authorization code, PKCE S256, and the exact captured callback. Enter the app **Client ID** in Quick and use its public-client option or the confidential client secret according to the approved registration. Authorize only the dedicated read scope. [Cognito discovery](https://docs.aws.amazon.com/cognito/latest/developerguide/federation-endpoints.html) · [Cognito authorization endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html)

Require all of the following at the Gateway before allowing tool calls. Keep the exact values in the private handoff. [Gateway JWT authorizer](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/inbound-jwt-authorizer.html)

| Binding | Source |
|---|---|
| Issuer and keys | The dedicated pool's configured discovery document and JWKS |
| OAuth client | The dedicated Quick app client's `client_id` |
| Audience | The exact OAuth protected resource value and the access token's matching `aud` |
| Scope | The dedicated Cognito read scope advertised by the Gateway |
| Human and token type | The approved immutable Cognito `sub` mapped to the RUNOPS owner, and `token_use=access` |

Check the live Gateway's unauthenticated MCP response for **401** and a Bearer challenge with the protected-resource metadata reference. Verify that metadata advertises the exact resource, issuer, and read scope. After the owner signs in through Quick, prove that the approved access token can reach the authorized read tool. Verify denial for missing or mismatched client, audience, scope, subject, or token type before attaching further tools. Keep the Gateway closed until all bindings are established. [Gateway challenge and metadata](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html)

### Private workspace handoff

The signed-in Quick owner can open **Connectors → Create for your team → Model Context Protocol (MCP)**, use the dedicated Gateway endpoint from the private receipt, choose **Public network** for resource and authorization, and select **Next → User authentication (OAuth)**. Capture the exact Redirect URL privately and stop before **Create and continue**. AWS documents tool discovery after the authentication step. If the wizard blocks navigation before displaying the callback, record the failing step so the team can resolve that dependency. [Quick MCP wizard](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html)

Set `RUNOPS_WORKSPACE_FILE` to an owner-only JSON file with mode `0600`. The workspace binds one approved Quick operator to one staged case. The following values are supplied privately and remain server-side.

| Field | Purpose |
|---|---|
| `ownerQuickUserArn` | Exact registered Quick user for the native operator session |
| `ownerSubject` | Approved immutable Cognito subject for the OAuth-linked investigation view |
| `localPreviewOwnerRef` | Optional opaque application-only reference for a retained case on the exact configured HTTP localhost origin. This mode requires the approved Quick user mapping, an absent `ownerSubject` and `oauth`, and `transportVerified=false` |
| `case` | `key`, `investigationId`, `targetRef`, and ISO timestamp `startUntil`. The app supplies the approved question. |
| `caseReaderModule` | Optional absolute path to the trusted compiled Supervisor `case-adapter` module for retained display |
| `caseReceiptFile` | Optional mode-`0600` retained Supervisor envelope for that owner and case |
| `fleetFile` | Optional mode-`0600` owner-scoped receipt feed. Each receipt carries target reference, source, observed time, state, and sanitized summary |
| `ledgerDirectory` | Absolute path to the private mode-`0700` single-operation ledger on persistent local storage |
| `oauth` | Exact `issuer`, `clientId`, `audience`, `scope`, `subject`, and `redirectUri` |
| `transportVerified` | Defaults to disabled. Set true only after verifying the dedicated transport carries the approved access token and preserves the principal end to end. |
| `managed.supervisor` | Optional absolute path to the trusted Supervisor module exporting `createBmaInvestigationRunner` |
| `managed.supervisorConfig` | Absolute path to the trusted Supervisor module exporting `loadBmaConfig` for the dedicated BMA runtime and read Gateway |
| `managed.context` | Absolute path to the trusted Context module exporting `authorize`, `bind`, `verifyEvidence`, and `recordPrivateReceipt` |

The application MCP route validates the bearer signature and claims independently. The targetless, MCP-only Gateway can provide OAuth discovery and anonymous denial while bindings are pending. AWS supports JWT passthrough for HTTP and AgentCore Runtime targets. A deployed MCP aggregation target needs a separately verified identity-preserving design. The application route requires the actual access token and ignores caller-supplied identity hints. [Gateway outbound authorization](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-building-adding-targets-authorization.html)

For the existing MCP Gateway, a candidate is a REQUEST interceptor with `passRequestHeaders`. Verify the exact JWT bindings in the interceptor and return a denial before any target call on mismatch. Keep the bearer token in memory and omit it from logs and the target payload. Send only a short-lived server-authenticated proof bound to the owner, tool, and investigation to an IAM-isolated target. AWS documents that Lambda targets receive allowed headers in their invocation client context. Prove that caller-supplied identity headers, direct invocation, and mismatched or replayed proofs are denied before enabling this path. [MCP interceptor contract](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-interceptors-types.html) · [Gateway header propagation](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-headers.html)

### First read-only target

Build the Lambda entry points, the existing Supervisor case adapter and the single-tool schema with `node apps/web/scripts/build-quick-read.mjs <private-output-directory>`. Package each handler with the emitted chunks. Include the adapter and private workspace and retained-case files only in the reader package. Map the registered Quick user to the confirmed Cognito subject and the staged case before packaging. This read-only workspace permits the exact lab `runops-investigations/invoke` scope and uses the existing owner-scoped case reader. The historical result keeps its source and original observation time. The managed transport flag stays false for this milestone.

Configure the dedicated Gateway's interceptor for REQUEST and RESPONSE. Enable request headers for bearer verification. The interceptor strips caller identity headers and issues a 20-second signed proof for the exact Gateway resource, operator, prefixed read tool, and staged case. Register only the generated Lambda tool schema. The Gateway uses IAM to invoke the two pinned Lambda versions. Discovery uses the Gateway's inline schema and requires the operator token at ingress. Keep a bodyless Gateway HTTP 202 notification bodyless, whether the interceptor receives an omitted or null body.

Set the reader's `RUNOPS_QUICK_READ_GATEWAY_ID` privately from the approved Gateway control-plane record. The reader compares it with `bedrockAgentCoreGatewayId` from the AWS Lambda invocation context before it can claim a receipt. The signature still verifies the independent Gateway resource audience and exact operator, tool and case. Use distinct Lambda roles and a dedicated DynamoDB receipt table with a conditional insert and expiration. The reader's public key verifies the proof. Keep the signing key in the interceptor configuration. [AgentCore Lambda target context](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-add-target-lambda.html)

For the dedicated read-only connector, `RUNOPS_QUICK_READ_ALLOW_MISSING_AUDIENCE=true` permits the AWS Quick Cognito access-token format when the audience claim is absent. Use this setting only with the approved dedicated issuer, client, subject, and `runops-investigations/invoke` scope. Any supplied audience must exactly match the Gateway resource. The application MCP route continues to require the exact audience. [AWS Quick Cognito example](https://aws.amazon.com/blogs/migration-and-modernization/building-a-conversational-data-collection-agent-on-amazon-quick/)

In Quick, retry or sync the existing connector, verify the exact discovered tool name and enable that one permission. Limit the connector and RUNOPS agent to the approved operator. In a new native chat, request the staged case by its opaque reference. Match the status, evidence and original observation time. An independently verified blocked result can have an empty evidence array and a normalized `ask_for_evidence` recommendation. Correlate the returned `readReceipt` with the reader's sanitized log. A separate discovery log records HTTP status, tool count and whether the sole entry was the expected read tool.

To roll back, disable the Quick action, remove the dedicated Gateway target and restore the saved Gateway interceptor configuration. Revoke the exact two Lambda invoke grants added to the Gateway role. Retain the sanitized receipt until the investigation is closed.

### Fresh managed execution

Keep `managed` unset and transport disabled until the operator, OAuth transport and dedicated Context integration are verified. The `/api/quick/mcp` tools require the bearer to match the configured owner and exact staged investigation. A start also requires a valid private activation and the Supervisor module's dedicated runtime configuration. The local preview and retained Supervisor receipts have display access only. The Fleet view shows prior observations with their receipt times.

The Supervisor configuration reads `RUNOPS_BMA_RUNTIME_ARN`, `RUNOPS_TEST_RUNTIME_ARN`, `RUNOPS_BMA_SESSION_ROLE_ARN`, `RUNOPS_READ_GATEWAY_ARN`, and `RUNOPS_SUPERVISOR_TARGET_REF` from the process environment. Configure exact discovered read tool names through `RUNOPS_REGISTRY_TOOL`, `RUNOPS_CLOUDWATCH_TOOL`, and `RUNOPS_KNOWLEDGE_TOOL`. Supply the values privately after verifying the dedicated runtime, session role and Gateway.

The trusted Context `authorize(request)` supplies the exact `ownerSubject`, `caseKey`, `investigationId`, and `targetRef` along with `operatorRef`, `gatewayId`, `targetId`, `targetName`, `startsAtMs`, and `expiresAtMs`. The active window is at most ten minutes and RUNOPS caps it at `case.startUntil`. The worker checks the same authorization before opening a fresh Supervisor session. Its `bind` hook receives the fresh `sessionId` and `acceptedExpiresAtMs`. It must return the exact private session and Context identity, matching investigation and target, a short-lived `single-investigation-lab` lease, and a `close()` hook. RUNOPS checks the lease and the accepted authorization again before the Supervisor can send the turn. The Context integration verifies individual evidence against its ledger and records provider receipts privately.

Run the lab in a persistent Node process with one configured ledger directory per staged operation. Start saves acceptance before scheduling the worker and returns the accepted investigation ID. An exclusive durable claim precedes the provider call. Repeating an authenticated start can resume unclaimed work after a restart while the same authorization is active. After a claim, the app preserves an unconfirmed result as uncertain and leaves the claim in place for private reconciliation. The workspace also reports an unreadable managed ledger as uncertain and displays applicable historical evidence under its retained label. Get only reads the accepted owner's status and verified result. Keep the ledger through restart and reconciliation. The app and Quick receive sanitized evidence and RUNOPS recommendation summaries.

Offline verification covers the broker and its adapter contract. Native Quick OAuth, an owner-scoped tool call, the alternate-owner denial, and the embedded app call remain to be qualified.

### Native tool calls

1. With authorization for the dedicated asset, open **Connectors → Create for your team → Model Context Protocol (MCP)**. Enter the privately supplied endpoint and select the approved connections for resource and authorization traffic. Choose **User authentication (OAuth)** with the approved client configuration. Review discovery of `runops_start_investigation` and `runops_get_investigation` before sharing the connector with the designated test operators. Discovery verifies the catalog. The authenticated calls below verify runtime access. [Quick MCP setup](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html)
2. Open **Customize → Agents**. Attach the connector to the dedicated RUNOPS agent, publish that agent within Quick, and share it with the authorized operator. Share the connector separately. The operator installs the shared agent from **Customize → Agents → Browse all** if required. [Configure agents](https://docs.aws.amazon.com/quick/latest/userguide/custom-agents.html) · [Share agents](https://docs.aws.amazon.com/quick/latest/userguide/share-manage-agents.html) · [Use a shared agent](https://docs.aws.amazon.com/quick/latest/userguide/use-agents.html)
3. In native Quick Chat, select the dedicated agent and submit the agreed synthetic prompt with the server-issued reference prepared for that operator. Verify Quick-originated server evidence for the start call, the authenticated identity binding, and the accepted investigation. Verify get under the same identity, then confirm that a second authorized test operator is denied for the same reference. Record only sanitized outcomes. The RUNOPS service must establish the allowed target and operator binding.
4. After native MCP verification, set the privately supplied `RUNOPS_QUICK_FIXED_AGENT_ID` and retry the embed. Confirm the selected agent and disabled selector, then verify a Quick-originated MCP call from the application composer and confirm the matching RUNOPS service state.

## Related

- [RUNOPS integration contract](../../../docs/integration-contract.md)
