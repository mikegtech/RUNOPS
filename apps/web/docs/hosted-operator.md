# Hosted RUNOPS operator workspace

## Build and routing

Run `pnpm --dir apps/web install --frozen-lockfile`, then `pnpm --dir apps/web build:operator` with the repository's pinned Node and pnpm. The private runtime entry is the default export's `fetch(Request)` in `apps/web/dist/server/server.js`. Package `dist/server` and its external runtime dependencies together. Serve `dist/client/assets/` exclusively at `/workspace/assets/` through the private distribution behavior. Keep the default `build` for the root loopback lab. Use the existing `build:showcase` for the public static site.

Route `/workspace/` and its descendants to the dedicated private backend. Preserve the path, query, `Origin`, cookies and `x-amz-content-sha256` request header, plus every returned `Set-Cookie` as a separate cookie. Preserve uncached errors and redirects. The app hashes the exact JSON transmitted by each private POST as required by CloudFront OAC on an AWS IAM Lambda function URL. The runtime uses the configured browser origin for callback, logout and validation. For an OAC-backed function URL, it also accepts only the exact configured upstream function URL origin. The app disregards forwarded Host headers when constructing redirects. [Lambda function URL origin access](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html)

The browser-facing callback is `https://runops.mikegtech.com/workspace/auth/callback` and the return after Cognito sign-out is `https://runops.mikegtech.com/workspace/signed-out`. `/workspace/auth/complete` finalizes the opaque app session by same-origin POST under the browser's operator lock. Require a backend where the CloudFront OAC is the sole invoker. The root showcase needs separately verified edge-enforced isolation before activation. A path prefix alone does not establish an origin boundary.

RUNOPS stores the requested workspace path in the server-side login transaction. Completion restores a recognized workspace page. An investigation detail link opens only when its ID matches the investigation in the operator's authorized workspace view. Otherwise the operator lands on the investigations list. A verified workforce identity without an assignment gets instructions to contact the workspace owner. Canceled or failed authentication offers a new sign-in attempt.

The private production runtime sets `no-store`, denies framing and workers, and uses a per-response CSP nonce for TanStack bootstrap and associated scripts. The private `frame-src` permits only the independently verified Quick embed origin when Quick is enabled. The actual embed URL and its query are credentials. Capture only its host privately for CSP qualification. The AWS SDK is server-only, and the browser's Quick SDK chunk ships on the private path. [Quick embedding prerequisites](https://docs.aws.amazon.com/quicksight/latest/developerguide/embedded-analytics-getting-started-prereqs.html)

## Runtime configuration

| Inputs | Purpose |
| --- | --- |
| `RUNOPS_HOSTED_OPERATOR`, `RUNOPS_QUICK_ALLOWED_ORIGIN` | Explicit hosted enablement and exact approved HTTPS origin. |
| `RUNOPS_HOSTED_UPSTREAM_ORIGIN` | Exact OAC-only Lambda function URL origin, if the runtime builds requests from the upstream host. |
| `RUNOPS_COGNITO_DOMAIN`, `RUNOPS_COGNITO_ISSUER`, `RUNOPS_COGNITO_CLIENT_ID`, `RUNOPS_COGNITO_PROVIDER` | Separate approved public Cognito app client, its managed domain and issuer, and the exact federated OIDC provider. Only `openid` is requested. |
| `RUNOPS_HOSTED_OPERATORS` | JSON array of server-owned `{iss, sub, operatorRef, quickUserArn, displayName}` entries. Approve the one-to-one identity binding independently. Set `displayName` to the human-readable account menu label. Existing entries without a label display “Operator”. The label has no role in authorization. |
| `RUNOPS_HOSTED_STATE_TABLE`, `RUNOPS_HOSTED_STATE_REGION` | Dedicated DynamoDB table with string partition key `stateKey`, numeric TTL `expiresAt` in Unix seconds and encrypted storage. |
| `RUNOPS_HOSTED_QUICK_EMBED`, `RUNOPS_QUICK_EMBED_ROLE_ARN`, `RUNOPS_QUICK_ACCOUNT_ID`, `RUNOPS_QUICK_FIXED_AGENT_ID`, `RUNOPS_QUICK_FRAME_ORIGIN`, `AWS_REGION` | Independent embed switch and exact role, Quick account, fixed agent, embed frame origin and Region. Hosted Quick assumes the configured role using the runtime's execution credentials. Named AWS profiles are for the separate loopback path. |

Grant the runtime table-scoped `dynamodb:GetItem`, `dynamodb:PutItem` and `dynamodb:DeleteItem` for `login#*` and `session#*`. Use consistent reads, exact-revision writes and deletes, and server-enforced expiry. Do not grant query or scan. Grant `sts:AssumeRole` for only the configured embed role. Grant that role only the approved registered-user embedding operation. Put private configuration outside the repository. Keep tokens, callback query strings, cookies and raw SDK payloads out of logs and receipts.

RUNOPS revokes its durable session before requesting Cognito managed logout. Repeated hosted sign-out expires both host cookies and returns the same Cognito logout handoff even after the session has expired or been revoked. If the browser loses the response, the operator can select **Finish signing out**. Sibling tabs receive a credential-free invalidation signal. Every Quick handoff rechecks the durable session. Cognito's logout does not end the upstream Keycloak browser session. Upstream global logout is a separate identity integration. [Cognito sign-out](https://docs.aws.amazon.com/cognito/latest/developerguide/logout-endpoint.html)

## Qualification

Verify assigned and alternate workforce accounts, exact callbacks, cross-tab logout, and expiry before enabling hosted Quick. Qualify fixed-agent rendering, SDK `CONTENT_LOADED`, a visible owner-approved answer, and exactly one matching scoped backend and telemetry receipt as separate observations. For the guided drawer, qualify the separate same-owner connector and [the two-case release checks](how-to-assign-the-next-investigation.md#qualify-two-cases-on-an-unchanged-release). The workspace does not expose an app MCP route. The native boss connector and its historical receipts qualify only that existing path.

## Related

- [Guided investigation reads](showcase-retained-reader.md)
- [Quick development and verification](quick-development.md)
- [Integration contract](../../../docs/integration-contract.md)
