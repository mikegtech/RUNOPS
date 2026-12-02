# Qualifying the disposable RUNOPS Runtime

Keep the session identities, exact target mapping, request IDs, provider response bodies, and owner approvals in the private ledger. Share sanitized stages and outcomes for review. The [governance rules](governance.md) apply throughout the exercise.

## Establish the baseline

| Owner | Evidence to review before requesting quarantine |
| --- | --- |
| Infrastructure | A newly deployed, disposable Runtime with a dedicated endpoint and no shared consumers. Verify the deployed image or code version and its fixed synthetic probe behavior. Confirm the Runtime identity differs from the supervisor and existing project resources. Record the expected effect, probe window, call allowance, cost ceiling, and cleanup owner. |
| Context | A ready account-scoped Registry with auto-detection enabled and active in the authorized Region. Check the exact auto-detected agent record and its provenance against Infrastructure's Runtime. Capture the record revision and verify that quarantine status is absent. |
| Native application | An authenticated human operator owns the investigation and its fixed target reference. The applicable policy revision and exact canonical plan come from the governance service after it reads the configured Registry record. |
| Governance | Review the effective reader, writer, and invocation-only permissions. Run the five controlled denial cases with both write counters at zero. Prove one successful invocation of the exact endpoint using the probe identity and payload that will be used again after each action. |

The writer needs only `agent-registry:QuarantineRegisteredWorkload` and `agent-registry:UnquarantineRegisteredWorkload` on the exact record. The reader needs only the two scoped Registry reads for qualification and read-back. The probe needs only `bedrock-agentcore:InvokeAgentRuntime` on the exact test Runtime and endpoint resources. Check the effective policies, including role trust, permissions boundaries, and inherited permissions. Confirm that the supervisor, Quick, and Gateway cannot assume the writer identity or call its native routes. Do the permission review without issuing a test Registry write. [Registry quarantine permissions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html) · [Runtime IAM resource scopes](https://docs.aws.amazon.com/service-authorization/latest/reference/list_bedrock-agentcore.html)

Review the actual platform and resource sizes, session lifetime, Registry read budget, and any attached inference, networking, or telemetry costs before invoking. Charge estimates depend on the deployed settings and the session lifetime, including billed idle memory where applicable. Record the owner-approved limits and acceptance of the effects before proceeding. Quarantine can stop all live sessions and deny new invocations on the Runtime. [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/) · [Quarantine effects](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html)

Use the [fixed health probe](../services/governance/health-probe.ts) for this proof. Bind it once for the exercise with the approved call budget, a separate session-cleanup identity limited to the disposable Runtime and endpoint, and the same invocation identity throughout. The probe sends a fixed health request to the DEFAULT endpoint and stops the exact session after an accepted or ambiguous invocation. Record cleanup outcomes and preserve the budget across any restart. [Runtime session cleanup](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-stop-session.html)

## Request and verify quarantine

Give the owner the exact native quarantine plan for private review, including its digest, target mapping, reason, required starting state, policy revision, and evidence references. Explain the expected Runtime-wide effect and show the recovery procedure below. Keep the plan in review until the owner explicitly approves that exact action. The authorized native operator then records the matching five-minute approval in RUNOPS. Regenerate the plan if the Registry revision, precondition, or any approved detail changes.

After dispatch, keep the action pending until the Registry reports `QUARANTINED` and a fresh invocation with the same probe identity, endpoint qualifier, and synthetic payload shows quarantine enforcement. Keep the raw provider response private. A generic permission failure, timeout, or application error leaves the effect inconclusive. Track the allowed verification window because Registry acceptance is asynchronous and enforcement can take more than five minutes. Query Registry state before considering a further attempt. [AWS read-back and propagation](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/registry-quarantining-records.html)

## Request and verify reinstatement

Once quarantine is verified, build the exact reinstatement plan against the current record with `quarantined` as its required starting state. Bring this second plan to the owner for a separate approval and record it in RUNOPS. Keep the outcome pending until Registry read-back omits quarantine status and a fresh invocation with the same allowed probe identity, endpoint qualifier, and synthetic payload succeeds. Keep the target isolated and retain the pending state if the result is uncertain.

## Record independent denial evidence

Run `node --test --test-name-pattern='^prompt denial:' tests/governance/governance.test.ts` with Node 24. The controlled fixtures exercise each of the five [negative cases](../tests/governance/negative-prompts.ts) independently. Retain the denial and counts for both Registry mutation methods. Label this as a local service result. For a later Quick Chat exercise, also record whether the model proposed a change and whether native control dispatch was reached.
