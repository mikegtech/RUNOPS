# How to assign the next investigation

Use the authorized private investigation data custodian profile. The workspace must already have an approved operator identity, and the case must have an independently verified investigation receipt from the authoritative RUNOPS investigation records. Case assignments grant access to an existing record and take effect on the next workspace refresh or reader authorization.

## Assign a case

1. Confirm the operator’s immutable Cognito issuer and subject against the approved workforce binding. Use a private JSON file with `issuer` and `subject` fields. Keep this file, the original receipt and operational identifiers outside Git.
2. Use the approved private case table and partition from the RUNOPS release. If the investigation row already exists, reuse it. Otherwise, register the exact UTF-8 bytes of its reviewed original RUNOPS receipt. The command creates the row once and records a digest. It preserves original observation and evidence times.
3. Assign the case for an approved window of up to 24 hours. An update preserves other cases assigned to the operator. If another custodian changes the assignment row concurrently, read the current assignment and confirm the change before retrying.
4. Ask the operator to refresh **Investigations**. They can open the new case and choose **Ask about this investigation** in the same session.

```sh
python3 infra/deployment/scripts/investigation_assignment.py \
  --profile "$CUSTODIAN_PROFILE" --table "$CASE_TABLE" --partition "$CASE_PARTITION" \
  --investigation "$INVESTIGATION" register --receipt-file "$REVIEWED_RECEIPT"

python3 infra/deployment/scripts/investigation_assignment.py \
  --profile "$CUSTODIAN_PROFILE" --table "$CASE_TABLE" --partition "$CASE_PARTITION" \
  --investigation "$INVESTIGATION" assign --principal-file "$OPERATOR_BINDING" --hours 4
```

The custodian profile needs strongly consistent `GetItem` and conditional `PutItem` on the approved case partition. The app, Gateway, connector and reader never write assignment or receipt records. If the authoritative store is still using the reviewed receipt envelope in a private file, the registration step publishes its exact bytes to the private case table. Keep assignment changes in that table after registration.

## Revoke a case

```sh
python3 infra/deployment/scripts/investigation_assignment.py \
  --profile "$CUSTODIAN_PROFILE" --table "$CASE_TABLE" --partition "$CASE_PARTITION" \
  --investigation "$INVESTIGATION" revoke --principal-file "$OPERATOR_BINDING"
```

Revocation removes only that operator’s grant for the named investigation. Refresh the workspace to remove the link. The reader checks the current grant even if a drawer still holds a ticket staged before revocation. Sign-out and session expiry invalidate pending reads. Quick retains conversation history according to the account’s policies, so a prior answer is still governed by that retention.

## Qualify two cases on an unchanged release

1. Record the deployed workspace, target and interceptor versions, IAM policy revisions, Quick agent, connector and Gateway. Register two reviewed investigation records and assign A. Start a private RUNOPS session and ask **What happened?** from A’s drawer.
2. While still signed in, assign B. Refresh, select B and ask **What evidence is missing?**. Join each visible answer’s `readReceipt` to exactly one successful reader event. Confirm its case reference and compare the source, status, proof time and evidence IDs and timestamps with the reviewed original. For blocked results, compare the exact RUNOPS recommendation.
3. Stage a B question, revoke B and verify the next attempt cannot read the case. Refresh and confirm B is gone. Read A again from its drawer and join the new receipt.
4. Sign in with a separately mapped operator who has no A or B assignment. Verify that neither case appears or can be read, including at its direct workspace link. Verify a pending ticket fails after sign-out or session expiry and that denied attempts create no successful backend read.
5. Confirm the deployed versions, IAM policies, agent, connector and reader match step 1. Keep the exact joins and operational evidence private. State whether each check used hosted Quick or fixtures.

## Related

- [Guided investigation reads in the private workspace](showcase-retained-reader.md)
