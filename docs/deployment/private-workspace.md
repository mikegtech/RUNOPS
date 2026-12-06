# Private workspace deployment boundary

The approved browser origin is `https://runops.mikegtech.com`. The public showcase serves its anonymous routes. The private TanStack workspace and target workload use dedicated resources in `showcase`. The boss account supplies workforce Cognito and registered-user Quick embedding. The existing Quick connector stays on its verified configuration. Qualify the new workspace and its dedicated read connector before accepting operator traffic.

## HTTPS routing

| Route | Destination | Processing |
| --- | --- | --- |
| `/workspace` | Private workspace entry | Redirect to `/workspace/` through the private behavior. |
| `/workspace/` and `/workspace/*` | Dedicated private origin in `showcase` | Disable caching. Serve the workspace, its auth and API routes, and its SDK assets under this prefix. Never fall back to the public artifact. |
| `/` and public routes | Existing showcase origin | Deliver the public document isolation headers from CloudFront. |

Configure Cognito with the exact callback `https://runops.mikegtech.com/workspace/auth/callback` and logout `https://runops.mikegtech.com/workspace/signed-out`. Forward the workspace's cookies, callback query parameters, and required `Origin` and CSRF headers. The app builds absolute redirect URLs from its configured origin. The origin request uses the backend's expected Host value. Validate canonical paths at the private origin because CloudFront matches normalized paths and forwards the raw request path. Use an origin access boundary that blocks direct viewer access. Apply private cache and CSP rules to redirects and error responses as well as HTML and API responses. [CloudFront behavior matching](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html) · [Origin request policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/controlling-origin-requests.html)

The existing distribution rewrites origin `403` responses to a public `404` document. Replace that distribution-wide rewrite with public-only handling before enabling private routes. Private authorization and callback failures need their original status, private response headers, and no public error body.

The proposed web origin is a Lambda function URL with `AWS_IAM` authentication and CloudFront Origin Access Control. Its resource policy must restrict invocation to the exact distribution. For this origin type, workspace POST requests must include the SHA-256 digest of the exact body in `x-amz-content-sha256`. Carry the digest through the private behavior and reject unsupported methods in the app. Verify the digest path for login, sign-out, and broker requests before selecting this origin. [CloudFront Lambda origin access](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html)

Use OAuth authorization code, S256 PKCE, state, and nonce with the dedicated Cognito client. Verify the token's signature, issuer, audience, type, expiry, nonce, and configured OIDC provider before resolving the immutable `(issuer, subject)` to an explicit operator and case grant.

The hosted workspace sets two opaque cookies over HTTPS. Both use `Secure`, `HttpOnly`, `Path=/`, and omit `Domain`. Browsers that enforce the `__Host-` prefix reject a cookie scoped to `Path=/workspace/`. Configure CloudFront to forward these cookies only to the private origin. [Cookie prefix requirements](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#cookie_prefixes)

| Cookie | Cross-site policy | Purpose and lifetime |
| --- | --- | --- |
| `__Host-runops_login` | `SameSite=Lax` | Identifies the five-minute login transaction. The browser sends it on Cognito's top-level GET to `/workspace/auth/callback`. RUNOPS clears it on successful sign-in completion. |
| `__Host-runops_workspace` | `SameSite=Strict` | Identifies the server-side operator session created on sign-in completion. Sign-out revokes the session and expires the cookie. |

Store sessions and pending OAuth transactions in a scoped durable store when hosting can restart or spread requests across instances. Consume each OAuth transaction once and enforce server-side expiry and revocation. Require the exact origin and CSRF protection on private state-changing requests. [Hosted sign-in implementation](https://github.com/mikegtech/RUNOPS/pull/21)

## Public document isolation

Code from public and private paths starts with the same browser origin. Cookie paths and separate CloudFront origins do not prevent a public script from sending credentialed requests to the workspace. A public S3 publisher must have no route to change trusted executable content, edge security headers, or private responses.

Evaluate an edge-owned Content Security Policy `sandbox allow-scripts` on every public document. Omit `allow-same-origin`, prevent public workers and service workers, and keep public asset and data fetches credential-free. Serve any CORS needed by sandboxed modules only on the public static paths. Private responses must reject opaque-origin access and must not grant CORS to `null`. Cover public HTML, fallback documents, errors, and any executable content served inline. Test both an existing browser profile and a clean one. Inspect the actual public build for dependencies on same-origin storage or credentialed requests. The existing public publisher cannot change the CloudFront security policy or write private entry points. [CSP sandbox directive](https://www.w3.org/TR/CSP3/#directive-sandbox)

Keep the private behavior off until browser testing proves both the public walkthrough and the isolation. If the sandbox cannot meet both tests, return the edge containment choice to the owner before attaching the private origin. The private CSP uses exact Quick frame and SDK origins approved for the embed, and blocks framing of the workspace itself.

A local Chromium test used the built public showcase with the candidate sandbox and anonymous CORS on static assets. It opened the desktop assistant and the mobile incident page. An opaque public document could not read the signed-in workspace fixture, perform a private write, or register a service worker. The sandbox also prevents access to same-origin browser storage.

**Public demo persistence.** The owner selected persistence across reloads for the synthetic demo user's preferences and simulated records. PR #24 at `9bea247` keeps them in page memory and resets them on reload. Before shared edge cutover, qualify a public build that preserves this demo state while maintaining the public document isolation above. Workforce sessions, Quick credentials, and private case data stay out of demo storage. [Demo reload test in PR #24](https://github.com/mikegtech/RUNOPS/blob/9bea24781b76d3c14dfbd2d7bd5292016a583487/apps/web/showcase/demo-persona-browser.mjs#L89)

## Deployment and runtime identities

Use separate trust policies and permissions boundaries. The private release can deploy code that runs with the private runtime's privileges, so bind its OIDC identity to the protected repository, branch, and reviewed private environment. Keep the exact ARNs, partition keys, role mappings, and provider IDs in the private deployment handoff.

| Identity | Account | Minimum permissions |
| --- | --- | --- |
| Public static deploy | `showcase` | Publish the approved public S3 entry points, immutable assets, and release receipts. Invalidate the existing public distribution under the current boundary. No private artifacts, function updates, IAM, or distribution configuration. |
| Private deploy | `showcase` | Publish the reviewed private artifact and update code, publish versions, and move only the dedicated workspace function's release alias. Use a separate private artifact prefix and protected GitHub environment. The release role cannot change execution roles, edge security policy, DNS, or Cognito. |
| Private workspace runtime | `showcase` | Use the exact pre-created log group and dedicated session table. Restrict DynamoDB to consistent `GetItem`, conditional `PutItem`, and `DeleteItem` for the session and OAuth transaction keys. Allow `sts:AssumeRole` for the exact approved boss embed role and any separately approved case-reader call. Deny unknown operator mappings before any embed or case access. |
| Registered-user Quick embed | `boss` | Trust only the private workspace runtime. Allow `quicksight:GenerateEmbedUrlForRegisteredUser` for the approved registered Quick user resources, conditioned on the exact approved HTTPS embedding domain. Choose the fixed Quick agent server-side and verify its sharing separately. Keep the returned URL out of logs and Git. |
| Private case reader | `showcase` | Trust only the dedicated read workload and the private workspace runtime if it requires the same case adapter. Allow the exact approved case record through a keyed DynamoDB `GetItem` grant or the selected immutable S3 object through `GetObject`. No enumeration or case mutation. Verify the subject and case grant on every read. Any replay ledger uses a separate bounded write permission. |

The provisioning identity owns reviewed changes to the stack, edge settings, resource policies, and role trust. Bind the cross-account embed role on both sides of STS. Keep Quick tool execution and any target workload control on their dedicated roles under the existing authorization contract. [AWS cross-account role access](https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies-cross-account-resource-access.html) · [Quick IAM actions and conditions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_quicksight.html) · [DynamoDB key conditions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html)

## Hosted acceptance

1. Review the change set, exact trust and resource scope, private release workflow, cost envelope, and telemetry retention with the owner. Check for public stack replacements before applying any shared edge changes.
2. On desktop and mobile, change a demo preference, run a simulated investigation, and reload the public page. Verify the preference and simulated result survive under the candidate edge policy. With a signed-in private workspace in the same browser, verify the public document cannot read a private response, perform a private write, register a worker covering `/workspace/`, or serve an executable asset through the private route. Verify CSP, CORS, routing, direct-origin denial, and no-store headers on the deployed host.
3. Complete the hosted Cognito callback through Keycloak. Verify the assigned user gets the expected investigation and Quick agent. Verify an alternate approved workforce user and an unmapped subject cannot read that case or mint the assigned operator's embed. Confirm sign-out and expired sessions deny access.
4. Submit a synthetic question in the hosted Quick drawer. Match the visible reply to a fresh authorized read and capture the application, Quick, and MCP correlation with the approved telemetry fields. Preserve the denial evidence, instrumentation timestamps, and live identifiers in the private ledger.
5. Exercise rollback to a prior private release. Confirm public routes remain usable and private permissions continue to enforce the same scope.

## Related

- [Public showcase deployment](showcase.md)
- [RUNOPS shared integration contract](../integration-contract.md)
- [Quick Chat development and verification](../../apps/web/docs/quick-development.md)
