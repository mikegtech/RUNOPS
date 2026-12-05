# Private workspace deployment boundary

The approved browser origin is `https://runops.mikegtech.com`. The public showcase serves its anonymous routes. The private TanStack workspace and target workload use dedicated resources in `showcase`. The boss account supplies workforce Cognito and registered-user Quick embedding. The existing Quick connector stays on its verified configuration. Qualify the new workspace and its dedicated read connector before accepting operator traffic.

## HTTPS routing

| Route | Destination | Processing |
| --- | --- | --- |
| `/workspace` | Private workspace entry | Redirect to `/workspace/` through the private behavior. |
| `/workspace/` and `/workspace/*` | Dedicated private origin in `showcase` | Disable caching. Serve the workspace, its auth and API routes, and its SDK assets under this prefix. Never fall back to the public artifact. |
| `/` and public routes | Existing showcase origin | Deliver the public document isolation headers from CloudFront. |

Configure Cognito with the exact callback `https://runops.mikegtech.com/workspace/auth/callback` and logout `https://runops.mikegtech.com/workspace/signed-out`. Forward the workspace's cookies, callback query parameters, browser `Origin`, request content type, and body digest. The app builds absolute redirect URLs from its configured origin. The origin request uses the backend's expected Host value. Validate canonical paths at the private origin because CloudFront matches normalized paths and forwards the raw request path. Use an origin access boundary that blocks direct viewer access. Apply private cache and CSP rules to redirects and error responses as well as HTML and API responses. [CloudFront behavior matching](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html) · [Origin request policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/controlling-origin-requests.html)

The existing distribution rewrites origin `403` responses to a public `404` document. Replace that distribution-wide rewrite with public-only handling before enabling private routes. Private authorization and callback failures need their original status, private response headers, and no public error body.

The proposed web origin is a Lambda function URL with `AWS_IAM` authentication and CloudFront Origin Access Control. Its resource policy must restrict invocation to the exact distribution. For this origin type, workspace POST requests must include the SHA-256 digest of the exact body in `x-amz-content-sha256`. Carry the digest through the private behavior and reject unsupported methods in the app. Verify the digest path for login, sign-out, and broker requests before selecting this origin. [CloudFront Lambda origin access](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html)

Use OAuth authorization code, S256 PKCE, state, and nonce with the dedicated Cognito client. Verify the token's signature, issuer, audience, type, expiry, nonce, and configured OIDC provider before resolving the immutable `(issuer, subject)` to an explicit operator and case grant. The app's `__Host-` cookies use `Path=/`, Secure, HttpOnly, and SameSite=Lax. CloudFront forwards only the two configured cookie names on private paths and forwards no cookies to the public origin. Store sessions and pending OAuth transactions in a scoped durable store when hosting can restart or spread requests across instances. Consume each OAuth transaction once and enforce server-side expiry and revocation. Require the exact origin and CSRF protection on private state-changing requests.

## Public document isolation

Code from public and private paths starts with the same browser origin. Cookie paths and separate CloudFront origins do not prevent a public script from sending credentialed requests to the workspace. A public S3 publisher must have no route to change trusted executable content, edge security headers, or private responses.

Evaluate an edge-owned Content Security Policy `sandbox allow-scripts` on every public document. Omit `allow-same-origin`, prevent public workers and service workers, and keep public asset and data fetches credential-free. Serve any CORS needed by sandboxed modules only on the public static paths. Private responses must reject opaque-origin access and must not grant CORS to `null`. Cover public HTML, fallback documents, errors, and any executable content served inline. Test both an existing browser profile and a clean one. Inspect the actual public build for dependencies on same-origin storage or credentialed requests. The existing public publisher cannot change the CloudFront security policy or write private entry points. [CSP sandbox directive](https://www.w3.org/TR/CSP3/#directive-sandbox)

Keep the private behavior off until browser testing proves both the public walkthrough and the isolation. If the sandbox cannot meet both tests, return the edge containment choice to the owner before attaching the private origin. The private CSP uses exact Quick frame and SDK origins approved for the embed, and blocks framing of the workspace itself.

A local Chromium test used the built public showcase with the candidate sandbox and anonymous CORS on static assets. It opened the desktop assistant and the mobile incident page. An opaque public document could not read the signed-in workspace fixture, perform a private write, or register a service worker. The sandbox also prevents origin storage, so public preferences and simulated records need an owner decision about persistence before production acceptance. The live CloudFront behavior still needs qualification.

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

## Prepare an edge change set

1. Review the private role templates and identify the pre-created Lambda alias, alias-qualified `AWS_IAM` Function URL, state table, and protected deploy environment. Record their values privately. Keep case reads disabled for the first hosted sign-in proof.
2. Copy the [edge parameter example](../../infra/deployment/private-workspace/edge-change-set.example.json) to `private-evidence/`. Keep the two existing stack parameters. Fill the Function URL hostname, matching function and alias, and the cookie names from the app build. Set `PublicSandboxAccepted=true` only after the owner approves the public behavior change. An empty private origin preserves the public-only configuration.
3. Use the prepared [hosting template](../../infra/deployment/showcase/hosting.yml) for an `UPDATE` change set in `showcase`. Inspect the plan for the exact origin, existing distribution, owner-reviewed public sandbox policy, and two alias URL grants. The private behaviors use managed `CachingDisabled` and preserve the app's per-response nonce CSP. The plan removes the distribution-wide 403 rewrite, so the public missing-asset browser and HTTP checks need to be reviewed before application. An S3 missing object can return 403 when the caller lacks `ListBucket`. [CloudFront managed cache policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html) · [S3 GetObject errors](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)
4. Stop at the reviewed change set. Applying it requires approval of the shared edge change and provisioning of the exact role, function, and data dependencies. Verify the before-and-after public route behavior and private authorization listed below.

Run the offline boundary tests with Python, PyYAML and Node available.

```sh
python3 -m unittest discover -s infra/deployment/scripts -p test_private_workspace.py
```

## Hosted acceptance

1. Review the change set, exact trust and resource scope, private release workflow, cost envelope, and telemetry retention with the owner. Check for public stack replacements before applying any shared edge changes.
2. Load the public artifact on desktop and mobile. Show that a public document can run the showcase and cannot read a signed-in workspace response, perform a private write, register a worker covering `/workspace/`, or serve an executable asset through the private route. Verify CSP, CORS, routing, direct-origin denial, and no-store headers on the deployed host.
3. Complete the hosted Cognito callback through Keycloak. Verify the assigned user gets the expected investigation and Quick agent. Verify an alternate approved workforce user and an unmapped subject cannot read that case or mint the assigned operator's embed. Confirm sign-out and expired sessions deny access.
4. Submit a synthetic question in the hosted Quick drawer. Match the visible reply to a fresh authorized read and capture the application, Quick, and MCP correlation with the approved telemetry fields. Preserve the denial evidence, instrumentation timestamps, and live identifiers in the private ledger.
5. Exercise rollback to a prior private release. Confirm public routes remain usable and private permissions continue to enforce the same scope.

## Related

- [Public showcase deployment](showcase.md)
- [RUNOPS shared integration contract](../integration-contract.md)
- [Quick Chat development and verification](../../apps/web/docs/quick-development.md)
