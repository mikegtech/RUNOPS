# Private workspace deployment boundary

The approved browser origin is `https://runops.mikegtech.com`. The public showcase serves its anonymous routes. The private TanStack workspace and target workload use dedicated resources in `showcase`. The boss account supplies workforce Cognito and registered-user Quick embedding. The existing Quick connector stays on its verified configuration. Qualify the new workspace and its dedicated read connector before accepting operator traffic.

## HTTPS routing

| Route | Destination | Processing |
| --- | --- | --- |
| `/workspace` | Private workspace entry | Redirect to `/workspace/` through the private behavior. |
| `/workspace/` and `/workspace/*` | Dedicated private origin in `showcase` | Disable caching. Serve the workspace, its auth and API routes, and its SDK assets under this prefix. Never fall back to the public artifact. |
| `/` and public routes | Existing showcase origin | Deliver the public document isolation headers from CloudFront. |

Configure Cognito with the exact callback `https://runops.mikegtech.com/workspace/auth/callback` and logout `https://runops.mikegtech.com/workspace/signed-out`. Forward the workspace's cookies, callback query parameters, browser `Origin`, and request content type. The app builds absolute redirect URLs from its configured origin. The origin request uses the backend's expected Host value. Validate canonical paths at the private origin because CloudFront matches normalized paths and forwards the raw request path. Use an origin access boundary that blocks direct viewer access. Apply private cache and CSP rules to redirects and error responses as well as HTML and API responses. [CloudFront behavior matching](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html) · [Origin request policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/controlling-origin-requests.html)

The existing distribution rewrites origin `403` responses to a public `404` document. When private routing is enabled, grant `s3:ListBucket` only to the CloudFront service for this distribution and the public hosting bucket. S3 can then return `404` for a missing public object. The public viewer function allows only the named documents and flat asset paths under the `/live` origin prefix. The cache policy forwards no viewer query parameters. Archive and receipt keys stay outside the public object read grant. Private origin failures retain their original status and response headers. [CloudFront OAC list permission](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_cloudfront_origins-readme.html#setting-up-oac-with-list-permission)

The proposed web origin is a Lambda function URL with `AWS_IAM` authentication and CloudFront Origin Access Control. Its resource policy must restrict invocation to the exact distribution. Workspace POST requests send the SHA-256 digest of the exact body to CloudFront in `x-amz-content-sha256`. CloudFront rejects explicit inclusion of that signing header in its origin request policy. Keep the policy limited to `Origin` and `Content-Type` and keep the Lambda adapter's body digest check. Before enabling workforce sign-in, send an exact-digest login request through the deployed CloudFront behavior with sign-in disabled. Require the application's JSON denial. Treat an edge signature error as a failed check. Verify login and sign-out through the same path after activation. [CloudFront Lambda origin access](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html)

Use OAuth authorization code, S256 PKCE, state, and nonce with the dedicated Cognito client. Verify the token's signature, issuer, audience, type, expiry, nonce, and configured OIDC provider before resolving the immutable `(issuer, subject)` to an explicit operator and case grant.

The hosted workspace sets two opaque cookies over HTTPS. Both use `Secure`, `HttpOnly`, `Path=/`, and omit `Domain`. Browsers that enforce the `__Host-` prefix reject a cookie scoped to `Path=/workspace/`. CloudFront forwards only these two cookie names to the private origin. It sends no cookies to the public origin. [Cookie prefix requirements](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#cookie_prefixes)

| Cookie | Cross-site policy | Purpose and lifetime |
| --- | --- | --- |
| `__Host-runops_login` | `SameSite=Lax` | Identifies the five-minute login transaction. The browser sends it on Cognito's top-level GET to `/workspace/auth/callback`. RUNOPS clears it on successful sign-in completion. |
| `__Host-runops_workspace` | `SameSite=Strict` | Identifies the server-side operator session created on sign-in completion. Sign-out revokes the session and expires the cookie. |

Store sessions and pending OAuth transactions in a scoped durable store when hosting can restart or spread requests across instances. Consume each OAuth transaction once and enforce server-side expiry and revocation. Require the exact origin and CSRF protection on private state-changing requests. [Hosted sign-in implementation](https://github.com/mikegtech/RUNOPS/pull/21)

## Public document isolation

Code from public and private paths starts with the same browser origin. Cookie paths and separate CloudFront origins do not prevent a public script from sending credentialed requests to the workspace. A public S3 publisher must have no route to change trusted executable content, edge security headers, or private responses.

Apply an edge-owned Content Security Policy `sandbox allow-scripts allow-downloads` to public documents. Keep their origin opaque, prevent public popups and workers, and keep public asset and data fetches credential-free. Serve any CORS needed by sandboxed modules only on the public static paths. Private responses must reject opaque-origin access and must not grant CORS to `null`. Cover public HTML, fallback documents, errors, and any executable content served inline. Test both an existing browser profile and a clean one. Inspect the actual public build for dependencies on same-origin storage or credentialed requests. The existing public publisher cannot change the CloudFront security policy or write private entry points. [CSP sandbox directive](https://www.w3.org/TR/CSP3/#directive-sandbox)

Keep the private behavior off until browser testing proves the public walkthrough, demo state after reload, and public document isolation under the same candidate policy. Return any proposed change to the isolation boundary to the owner before attaching the private origin. The private CSP uses the exact Quick frame and SDK origins approved for the embed and blocks framing of the workspace itself.

A local Chromium test used the built public showcase with the candidate sandbox and anonymous CORS on static assets. It opened the desktop assistant and the mobile incident page. An opaque public document could not read the signed-in workspace fixture, perform a private write, or register a service worker.

A separate loopback probe used the candidate policy at desktop and 390-pixel widths. A synthetic URL fragment survived reload, while browser storage was unavailable and History state reset. The mock workforce response remained unreadable. The replacement public artifact must pass the [demo reload checks](showcase.md#demo-user) before shared edge cutover. The live CloudFront behavior still needs qualification.

The candidate uses `allow-downloads` for the public Help catalog and opens public Help links in the current tab. In desktop and mobile Chromium, that download permission restored the complete JSON catalog while the page remained opaque and could not read the signed-in workspace fixture. Same-tab HTTPS navigation reached the test documentation destination with its own origin. A new tab opened under `allow-popups` inherited the sandbox. Qualify the pinned public build with the final headers, including the catalog download and a real documentation destination. [CSP sandbox flags](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox)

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

The [showcase role template](../../infra/deployment/private-workspace/showcase-roles.yml) leaves the case reader disabled until the exact role, separate DynamoDB table, and approved partition key are supplied. The read workload also needs `sts:AssumeRole` on the exact reader role in its own reviewed policy. The [boss embed template](../../infra/deployment/private-workspace/boss-embed-role.yml) uses the registered Quick user path and exact showcase runtime role. Each role attaches its narrow managed policy as a permissions boundary. The templates reuse the existing GitHub OIDC provider and require no live identifiers in Git.

## First cutover decision

The owner approved the modeled hosting estimate, requires missing public assets to return `404`, and requires synthetic demo preferences and simulated records to survive reload. Review the shared CloudFront change set for the first workforce sign-in proof once the private build and the public artifact that passes the [demo reload checks](showcase.md#demo-user) are pinned.

| Viewer path | Baseline, December 5, 2026 | Expected after cutover |
| --- | --- | --- |
| `/`, `/index.html`, `/demo/incident`, `/demo/incident/` | All four returned `200`. | Public `200` with the edge sandbox. Publish and qualify the synthetic demo before enabling the private workspace. |
| `/version.json`, existing `/assets/<file>` | The version route and a current script returned `200`. | Public `200`. Version metadata stays uncached and existing assets retain immutable caching. Requests from sandboxed pages use credential-free CORS. |
| Missing legal `/assets/<file>` | The probe returned the current mapped `404`. | S3 returns `404` through the distribution-scoped grant. The existing public release check still requires `404`. |
| Other paths, including `/demo/incident/index.html`, `/api/experience` and `/release-archive` | The named probes and an unknown path returned `404`. | The public viewer function still returns `404`. |
| `/workspace`, `/workspace/*` | Both workspace entry forms returned `404`. | The exact approved hostname redirects `/workspace` to `/workspace/` for GET and HEAD. The workspace serves through the private origin and preserves its authorization errors and `no-store` responses. |

The hosting estimate is **about $0.63 per month incremental** in `us-east-1` before free allowances, at 100,000 private HTTPS and Lambda requests, one GB of North American viewer transfer, 512 MB Lambda memory and 300 ms average duration, 100,000 write units and 200,000 read units, and 0.1 GB each for state, logs and artifacts. This is a planning estimate based on on-demand usage and the existing distribution, with no provisioned concurrency, new certificate, paid edge add-on, or NAT. [Lambda pricing](https://aws.amazon.com/lambda/pricing/) · [DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing/) · [CloudFront pay-as-you-go pricing](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/) · [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/) · [S3 pricing](https://aws.amazon.com/s3/pricing/)

Reuse the existing licensed Quick user and workforce Cognito client. The hosting estimate excludes Quick plan fees, agent overage and the later AgentCore reader. Confirm the existing Quick allowance for the proof before enabling the embed. Cognito charges $0.015 per federated monthly active user above the shared 50-user allowance. Keep the case reader and its grants disabled for this cutover. [Quick pricing](https://aws.amazon.com/quick/pricing/) · [Cognito pricing](https://aws.amazon.com/cognito/pricing/) · [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/)

## Prepare an edge change set

1. Review the private role templates and identify the pre-created Lambda alias, alias-qualified `AWS_IAM` Function URL, state table, and protected deploy environment. Record their values privately. Keep case reads disabled for the first hosted sign-in proof.
2. Copy the [edge parameter example](../../infra/deployment/private-workspace/edge-change-set.example.json) to `private-evidence/`. Keep the two existing stack parameters. Fill the Function URL hostname, matching function and alias, and the cookie names from the app build. Set `PublicSandboxAccepted=true` only after the owner approves the public behavior change. An empty private origin preserves the public-only configuration.
3. Capture the live `runops-showcase-hosting` original template, effective stack parameters, last update time, and public `/version.json` release digest in the private ledger. After the public and private artifacts are pinned and the private alias is ready, use the prepared [hosting template](../../infra/deployment/showcase/hosting.yml) for an `UPDATE` change set on that stack. Expect in-place changes to `Distribution`, `Headers`, `RouteRequests` and `SiteBucketPolicy`, and additions for the Lambda origin access control, origin request policy, response headers policy, viewer function and two alias-scoped URL permissions. Check that the plan preserves the public distribution, S3 bucket, custom hostname, certificate and public deployment role. [CloudFormation change sets](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-changesets.html) · [S3 GetObject errors](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)
4. Keep execution separate from review. Apply the shared edge change only after the owner approves the final change set, the exact dependencies exist, and the pinned public artifact has passed reload and isolation checks under the candidate CSP. Verify the before-and-after public route behavior and private authorization listed below.

If the cutover fails, restore the saved public-only template and parameters through an `UPDATE` change set on the same stack. The rollback removes the private behaviors, alias URL permissions and distribution-scoped list grant, and restores the original public headers and missing-asset mapping. Wait for the distribution to deploy, then verify the public routes, asset requests and `/workspace/` returning `404`. If public content also needs to revert, use the saved digest through the separate [public release rollback](showcase.md#publication-and-rollback). After the initial hosted proof, roll back a private code-only release by repointing the dedicated alias to the last qualified version while the approved edge boundary remains in place.

Run the offline boundary tests with Python, PyYAML and Node available.

```sh
python3 -m unittest discover -s infra/deployment/scripts -p test_private_workspace.py
```

## Hosted acceptance

1. Review the change set, exact trust and resource scope, private release workflow, cost envelope, and telemetry retention with the owner. Check for public stack replacements before applying any shared edge changes.
2. On desktop and mobile, run the [demo reload checks](showcase.md#demo-user) with the deployed artifact. With a signed-in private workspace in the same browser, verify the public document cannot read private responses, perform a private write, register a worker covering `/workspace/`, or serve an executable asset through the private route. Verify CSP, CORS, routing, direct-origin denial, and no-store headers on the deployed host.
3. Complete the hosted Cognito callback through Keycloak. Verify the assigned user gets the expected investigation and Quick agent. Verify an alternate approved workforce user and an unmapped subject cannot read that case or mint the assigned operator's embed. Confirm sign-out and expired sessions deny access.
4. Submit a synthetic question in the hosted Quick drawer. Match the visible reply to a fresh authorized read and capture the application, Quick, and MCP correlation with the approved telemetry fields. Preserve the denial evidence, instrumentation timestamps, and live identifiers in the private ledger.
5. Exercise rollback to a prior private release. Confirm public routes remain usable and private permissions continue to enforce the same scope.

## Related

- [Public showcase deployment](showcase.md)
- [RUNOPS shared integration contract](../integration-contract.md)
- [Quick Chat development and verification](../../apps/web/docs/quick-development.md)
