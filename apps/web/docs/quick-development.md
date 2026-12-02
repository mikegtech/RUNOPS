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

## Dedicated MCP connector test

The administrator needs an approved dedicated Quick chat agent to share with the test operator, a reachable RUNOPS MCP endpoint, and the agreed OAuth issuer, audience, scope, and Quick client registration. Use per-user OAuth or the explicitly approved scenario-bound service identity. Supply OAuth client credentials only through approved secret handling. Confirm the resource and authorization endpoints can be reached from the selected Quick connection. [AWS Quick MCP integration](https://docs.aws.amazon.com/quick/latest/userguide/mcp-integration.html)

1. After authorization to configure the connector, attach it to the dedicated agent and verify discovery of `runops_start_investigation` and `runops_get_investigation`. Inspect the tool catalog for excess capabilities. Record discovery independently of invocation.
2. Sign in as the mapped operator, open Quick Chat with the dedicated agent fixed, and send one synthetic prompt from the RUNOPS composer. Record the browser acknowledgement and verify the start tool received the same opaque investigation reference under the expected OAuth identity.
3. Query that reference under the same identity and verify that the native investigation panel reports the independently observed service state once the service integration is available.
4. Check that a second authorized test operator cannot start or read the first operator's investigation. Record the denial and confirm the first record remains accessible to its owner. Keep provider and connector receipts in the private evidence ledger.

## Related

- [RUNOPS integration contract](../../../docs/integration-contract.md)
