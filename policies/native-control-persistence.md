# Native owner identity and durable control records

The local shell and SQLite qualification remain available. Hosted approval and execution require the native session and record checks below. Treat preview, access-code, Quick, and service sessions as ineligible for control. Preview may use ephemeral synthetic state and stays outside hosted record and control writers.

## Bind the native owner

- Use the approved IAM Identity Center customer-managed application or approved identity bridge. For a direct SAML application, configure exact service-provider metadata and the expected directory attribute. Verify the assertion signature, issuer, recipient, audience, freshness, and request correlation using the server's federation integration. Reject assertion reuse. Prove the immutable directory-user mapping with an owner and a second authenticated user. Match the authenticated subject to a reviewed `(identityStoreId, userId)` binding. AWS directory lookup establishes the mapping only after federation authenticates the caller. [IAM Identity Center SAML setup](https://docs.aws.amazon.com/singlesignon/latest/userguide/customermanagedapps-set-up-your-own-app-saml2.html) · [Identity Center application assignments](https://docs.aws.amazon.com/singlesignon/latest/userguide/assignuserstoapp.html) · [Identity Store GetUserId](https://docs.aws.amazon.com/singlesignon/latest/IdentityStoreAPIReference/API_GetUserId.html)
- Use a short-lived, server-issued opaque session with an HTTPS-only, HTTP-only, host-only cookie. Keep the verified owner, auth source, expiry, and revocation state server-side. Check the approved browser origin on state-changing native requests. Recheck the session, current owner assignment, and investigation target before issuing an approval and dispatching an action. The expected owner and target come from native records.
- Treat the Quick OAuth client as a separate read client. Verify issuer, signature, recipient, client, scope, token type, and exact approved subject mapping for every connector call. Resolve the investigation server-side. The service passes a correlated read-only request to the supervisor. Keep Quick and service authentication outside the native approval routes and table permissions.

## Persist the minimum records

| Record | Required fields |
| --- | --- |
| Native session and owner binding | Opaque session lookup, verified directory key or server pseudonym, auth source, expiry, and current owner binding or revision |
| Investigation | Opaque investigation ID, owner key, fixed target reference, lifecycle and binding revision, and opaque evidence references |
| Exact approval and action | Approval ID, operator and investigation binding, scope and plan digests, operation, expected state, applicable policy revision, expiry, claim time, action state, and linked provider acceptance where available |
| Runtime reservation | Stable private target key, monotonic generation, and the ID of the pending action, if any |
| Probe exercise and attempt | Fixed exercise and target binding, approved call cap, atomic reservation, action purpose, result, and private cleanup receipt |
| Evidence receipt | Opaque evidence ID, action or investigation association, source, time, verified state and result, and private provider correlation where required |

Start with one Region and direct reads by known keys. Use strongly consistent reads for authorization and control state. Issue approvals conditionally and keep their exact bindings immutable. Use one transaction to verify current native ownership or binding revision, verify the unused approval and expiry, compare the Runtime generation, reserve the Runtime, and consume the approval. Put a condition on each updated item inside its update. Recheck the native session and expiry just before the Registry request. [DynamoDB read consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html) · [DynamoDB transaction API](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html)

Use a distinct transaction token for each claim attempt and reuse it only for retries of that exact transaction. A retry with a new token must satisfy the same unused approval and generation checks. Treat an ambiguous claim or dispatch as unresolved and preserve the claimed approval and Runtime reservation. An apparently successful transaction on a read-back does not authorize a second Registry dispatch. Reconcile actual provider state and audit evidence before releasing a pending target. Keep application expiry separate from any eventual TTL deletion. [DynamoDB transaction idempotency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html) · [DynamoDB TTL](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_UpdateTimeToLive.html)

Limit data-plane permissions to underlying item operations and key ranges for the owning service. The native control service alone may issue, claim, or record an action or reserve the Runtime. The connector, model, Gateway, and preview identities get no access to those items. Keep raw provider receipts private. [DynamoDB IAM transactions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html)

## Verify the boundary

- Demonstrate positive native owner binding and negative alternate owner, preview, expired/revoked session, and cross-origin requests. Repeat after restarting the app. Verify preview and gateway callers made zero durable control writes.
- Run contention, replay, expiry, binding-change, and ambiguous-dispatch fixtures before enabling a deployed adapter. Check both Registry mutation counters and the resulting persistent state independently.
- Review live role grants and trust before any approved operation. Check direct Registry and Runtime state-changing permissions, role assumption or passing, editable policies or resource grants, and routes that invoke a privileged delegate. Correlate the read-only MCP catalog and execution roles. SDK catalog results and model replies show what was exposed or invoked. The IAM and route review establishes which other paths are available.
- Bring the exact plan to the owner only after the [target qualification checks](target-qualification.md) are satisfied. Keep evidence of an actual provider transition pending until the Registry and the separate invocation probe confirm its effect.
