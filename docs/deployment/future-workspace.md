# Future authenticated workspace and Release Agent

## Authenticated operational workspace

The [private workspace deployment plan](private-workspace.md) records the approved `/workspace/` entry and the separate deployment and runtime identities. The plan includes the browser containment and hosted proof required for the shared hostname.

Federate the workforce identity provider through Cognito or an approved OIDC broker. Authorize on the server for each investigation, evidence read, Quick registered-user session and control operation. Store investigation and approval records durably with conditional writes for approval consumption. Bind identity to the server-generated investigation ID and scope the Quick session, BMA agent and evidence roles independently. Keep signed Quick embed URLs and raw evidence in protected server-side flows. Scope cookies, CSP, CSRF defenses, authentication logs and retention for the operational hostname. Keep operator approval and execution behind the existing independent authorization contract. The local access-code mechanism is excluded from the internet deployment.

## Release Agent contract

Install a dedicated GitHub App on explicitly authorized repositories. Receive pull request webhooks over HTTPS. Validate the HMAC-SHA256 signature against the exact request bytes before parsing. Verify the installation and repository identities and the pull request head SHA, then deduplicate by delivery ID and assignment key. Store a reproducible assignment for the exact commit. Agent Control Platform can run a managed release reviewer with scoped access to the changed files, deterministic CI evidence and security reports. Validate its output schema and include the reviewed SHA, evidence references, findings and recommendation in a GitHub Check. Discard superseded output before publication.

Grant repository metadata and contents read, pull request read, Actions read for validation evidence, and Checks write for publishing. Grant pull request write only if a later design requires posting a review. The app holds no AWS deploy credentials or merge grant. Branch protection and human review remain the approval controls. GitHub Actions remains the deployment executor.

## Related

- [Public showcase deployment](showcase.md)
- [Private workspace hosting and role boundary](private-workspace.md)
- [RUNOPS shared integration contract](../integration-contract.md)
