# Public showcase deployment

RUNOPS publishes an anonymous, read-only showcase at [runops.mikegtech.com](https://runops.mikegtech.com). The public GitHub deployment identity in `showcase` is restricted to static hosting. Public stack operations use the `showcase` profile in `us-east-1`. The authenticated workspace has its own stack and release identity in the same account. The shared hostname requires the [private workspace browser boundary](private-workspace.md#public-document-isolation) before private routes can serve operator traffic.

## Hosting and DNS

The [certificate stack](../../infra/deployment/showcase/certificate.yml) requests a DNS-validated ACM certificate. The [hosting stack](../../infra/deployment/showcase/hosting.yml) creates a private, versioned, SSE-S3 bucket and a CloudFront distribution using the S3 REST origin and signed Origin Access Control requests. S3 Block Public Access and Bucket Owner Enforced are enabled. Only the exact CloudFront distribution is granted read access to `live/*`. The provisioning identity administers the stacks.

CloudFront redirects to HTTPS, uses the `TLSv1.2_2025` policy for the custom domain, and accepts GET and HEAD. It serves `/` and `/demo/incident`, including a trailing slash. Unknown paths and missing assets return 404. Documents and public version metadata bypass caching. Versioned asset names can be cached for one year. Response headers enforce same-origin executable assets and connections, HSTS, frame denial, MIME sniffing protection, and no referrer.

Inspect a CloudFormation change set for unintended replacements and compare costs before execution. Create the certificate change set and the hosting change set separately. The hosting stack can deploy without an alias while ACM awaits DNS validation. Once ACM shows `ISSUED`, pass the issued certificate to the hosting stack's `CertificateArn` parameter through a reviewed stack update. Keep the original `GitHubOidcSubject` parameter for that update.

Cloudflare is authoritative for `mikegtech.com`. Add the ACM `ResourceRecord.Name` and `ResourceRecord.Value` as a DNS-only CNAME and retain it for renewal. After CloudFront has attached the custom alias, add a DNS-only `runops` CNAME to the stack output `DistributionDomain`. Use Auto TTL. Obtain current record values from ACM and CloudFormation when reprovisioning. Existing apex, mail and site records are outside the deployment scope.

For initial qualification, the GitHub repository variable `SHOWCASE_URL` may point to the stack's HTTPS CloudFront domain. Delete that variable once the custom alias and DNS are verified so the workflow uses `https://runops.mikegtech.com`. Dispatch a protected-main run to capture release evidence and new browser screenshots at the final URL.

A conference-scale planning estimate is **under $1 per month** at 100 GB delivered, 1 million CloudFront requests, 1 GB of retained S3 objects and versions, 20,000 S3 writes, 100,000 S3 reads and fewer than 1,000 invalidation paths. This assumes the AWS pay-as-you-go CloudFront allowances are available and leaves room for metered edge request processing. ACM adds no charge for this integrated certificate. There is no new Route 53 zone or continuously running compute. Versioned storage and traffic beyond these assumptions increase cost. [CloudFront pricing and allowances](https://aws.amazon.com/cloudfront/faqs/) · [S3 pricing](https://aws.amazon.com/s3/pricing/) · [ACM pricing](https://aws.amazon.com/certificate-manager/pricing/)

## GitHub deployment identity

The [deployment workflow](../../.github/workflows/deploy-showcase.yml) runs after relevant changes land on protected main or on a manual main dispatch. The required pull-request validation workflow remains independent and credential-free. Add `SHOWCASE_DEPLOY_ROLE`, `SHOWCASE_BUCKET` and `SHOWCASE_DISTRIBUTION` as secrets on the main-only `showcase` environment using the private stack outputs. The role is distinct from the SSO infrastructure provisioning identity.

RUNOPS was created after the GitHub immutable subject cutoff and uses default subject configuration. Derive the exact subject with the repository and owner IDs from GitHub. Before requesting AWS credentials, the deployment job validates its actual issued OIDC claims, including repository, branch, environment and workflow reference. AWS itself matches the exact immutable subject and requires audience `sts.amazonaws.com`. GitHub's environment has an explicit `main` branch policy. The second environment, `showcase-rollback`, also permits only main, requires the repository owner to approve each rollback, and disallows bypass. [GitHub OIDC reference](https://docs.github.com/en/actions/reference/security/oidc)

```bash
gh api repos/mikegtech/RUNOPS --jq \
  '"repo:" + .owner.login + "@" + (.owner.id|tostring) + "/" + .name + "@" + (.id|tostring) + ":environment:showcase"'
```

The IAM permissions boundary limits the role to reading and writing the site's explicitly named entry points, assets and private release objects in the dedicated bucket, and creating or reading invalidations for the exact distribution. Immutable prefixes require an S3 conditional create. The role cannot delete objects, list the bucket, modify IAM or access the operational account.

## Build and evidence contract

The pipeline pins Node 24.23.0 and pnpm 10.17.1. Main initially builds a dependency-free synthetic fallback shell under `infra/deployment/shell/`. The full TanStack Start showcase takes over when Experience's reviewed build script lands. The operator workspace in Experience PR #5 is a separate full-stack Vite build with a server output and Quick/MCP server routes.

| Contract | Required value |
| --- | --- |
| Package tasks | `check:showcase`, `test:showcase` and `build:showcase` in `apps/web/package.json` |
| Dependencies | Committed app lockfile, or root lockfile with a pnpm workspace |
| Build output | `apps/web/dist/showcase/index.html`, `demo/incident/index.html`, and flat, versioned `assets/` within that directory |
| HTML | `<meta name="runops-showcase" content="public">`, own-origin absolute asset paths, external JavaScript and CSS files |
| Nested document | Investigation is visible after opening or refreshing `/demo/incident` |
| Evidence manifest | `apps/web/showcase/evidence.json` |
| Runtime network | GET the same-origin documents, version metadata and published assets only |

The evidence manifest is an array with `id`, `title`, `classification` and `source` for each entry. Use `simulated` with `synthetic`, or `recorded` with `sanitized-aws-receipt` and a `reviewReference` pointing to the public RUNOPS PR where the receipt was approved. Show the applicable labels in the UI. Display live features as disabled. Keep original screenshots, telemetry, internal IDs and provider receipts in the private evidence store. Anonymous bundles exclude sign-in, signed embed URLs, the Quick embedding SDK, operational API clients, managed-agent calls and mutation controls.

The browser uses stable `data-showcase-*` attributes. Provide `menu`, `incident-link`, `investigation`, `run`, `result`, `assistant-open`, `assistant`, `assistant-preset`, `assistant-reply` and `assistant-close` on the corresponding controls and panels. A credential-free Playwright run covers the same journey in desktop and 390-pixel mobile viewports. It checks nested refresh, JavaScript and CSS loads, layout overflow, and unexpected browser requests.

## Demo user

Initialize a labeled **Demo user** from synthetic fixtures in the public bundle. Preserve demo preferences and simulated records across a full reload under the [public document sandbox](private-workspace.md#public-document-isolation). Keep workforce sessions, Quick credentials and private case data outside saved demo state. The memory-only build in PR #24 at `9bea247` resets on reload and is superseded for shared edge cutover.

The demo user has no workforce session, registered Quick identity, private case grants, or connector entitlements. Public requests are credential-free and limited to the published static documents and assets. Keep the public bundle free of sign-in and embed code and apply the same boundary to every synthetic case and assistant action.

For edge qualification, run the exact public artifact at desktop and 390-pixel widths. Change a demo preference, finish a synthetic investigation, and reload. Verify the preference and simulated result are restored under the candidate policy. Repeat the isolation checks in a browser profile with an active workforce session. Verify that the public page cannot read private responses or start private actions and that `/workspace/` requires workforce authorization. Check the catalog download, Help links and missing-asset `404` as part of the same qualification.

## Publication and rollback

The build job checks the artifact paths, provenance, evidence classification and sensitive markers, tests the built site in a clean browser, and computes a SHA-256 digest over the archive. The deployment job checks the digest and commit again, archives the exact bytes privately, then uploads immutable assets before publishing the route documents. GitHub workflow concurrency serializes main runs and the publisher checks main ancestry, intervening deployment-path changes, run ordering and object preconditions. Previously published assets remain available. A failed verification restores the prior public entry points. If the first release fails, any entry points it replaced show an unavailable state until a verified release succeeds.

HTTP qualification checks the actual document and asset bytes, HTTPS redirect, response security, nested routes, missing assets, private API absence, blocked POST and direct anonymous S3 denial. Successful HTTP verification updates `/version.json` with version, commit, build time, digest, GitHub run ID, attempt, target and result. The public version omits AWS resource IDs. Actions retains the sanitized deployment receipt plus the credential-free desktop and mobile screenshots. S3 retains immutable archives and receipts privately.

To restore an earlier release, select **Run workflow** on main, choose `rollback`, and supply the full digest and a reason. The repository owner must approve the `showcase-rollback` job. The publisher requires a prior verification receipt, then restores the stored archive by digest. After a rollback drill, run the forward deployment again on current main and check that its digest and screenshots match the expected site. The phone acceptance pass opens the final URL on cellular, then exercises navigation, the assistant and the synthetic investigation.

## Related

- [RUNOPS shared integration contract](../integration-contract.md)
- [Private workspace hosting and role boundary](private-workspace.md)
- [Future workspace and Release Agent](future-workspace.md)
