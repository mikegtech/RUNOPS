# Quick Chat development and verification

The TanStack Start shell keeps native investigation reservations beside the embedded Quick Chat. Quick owns the conversation history. The composer sends a predefined synthetic question and a server-issued investigation reference. A reservation stays in the browser's RUNOPS records while it awaits the connector. The shell currently holds sessions and reservations in server memory and needs a service integration before it can display investigation progress or evidence.

## Local preview

Run in the RUNOPS worktree with Node 24 and pnpm.

```sh
pnpm --dir apps/web install --lockfile=false
RUNOPS_LOCAL_PREVIEW=1 pnpm --dir apps/web dev
```

Open `http://localhost:3000` and choose **Open local preview**. Reserve a synthetic investigation and refresh to confirm it stays with the browser session. A fresh browser session starts with empty records. Quick Chat is disabled in this preview.

Use `pnpm --dir apps/web build` and `pnpm --dir apps/web check` for the build and type checks. The build generates the typed route tree when routes change.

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

1. With authorization for the dedicated asset, open **Connectors → Create for your team → Model Context Protocol (MCP)**. Enter the privately supplied endpoint and select the approved connections for resource and authorization traffic. Choose **User authentication (OAuth)** with the approved client configuration. Review discovery of `runops_start_investigation` and `runops_get_investigation` before sharing the connector with the designated test operators. Discovery verifies the catalog. The authenticated calls below verify runtime access. [Quick MCP setup](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html)
2. Open **Customize → Agents**. Attach the connector to the dedicated RUNOPS agent, publish that agent within Quick, and share it with the authorized operator. Share the connector separately. The operator installs the shared agent from **Customize → Agents → Browse all** if required. [Configure agents](https://docs.aws.amazon.com/quick/latest/userguide/custom-agents.html) · [Share agents](https://docs.aws.amazon.com/quick/latest/userguide/share-manage-agents.html) · [Use a shared agent](https://docs.aws.amazon.com/quick/latest/userguide/use-agents.html)
3. In native Quick Chat, select the dedicated agent and submit the agreed synthetic prompt with the server-issued reference prepared for that operator. Verify Quick-originated server evidence for the start call, the authenticated identity binding, and the accepted investigation. Verify get under the same identity, then confirm that a second authorized test operator is denied for the same reference. Record only sanitized outcomes. The RUNOPS service must establish the allowed target and operator binding.
4. After native MCP verification, set the privately supplied `RUNOPS_QUICK_FIXED_AGENT_ID` and retry the embed. Confirm the selected agent and disabled selector, then verify a Quick-originated MCP call from the application composer and confirm the matching RUNOPS service state.

## Related

- [RUNOPS integration contract](../../../docs/integration-contract.md)
