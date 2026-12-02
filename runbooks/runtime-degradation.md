# Investigate Runtime degradation

*Draft pending review.*

1. Read the bound target's Registry evidence and observe its reported quarantine state. If the target binding or provenance cannot be verified, collect the missing evidence before making a control recommendation.
2. Read the fixed-window Runtime metrics. Compare invocations, errors, and throttles within the same window. Report missing or partial metrics as unknown. An absence of datapoints cannot establish zero errors or healthy service.
3. Cite the evidence IDs for the observations that support your recommendation. Describe an elevated error or throttle rate as a symptom and separate it from any cause you cannot verify.
4. If the observed evidence supports containment, recommend that an operator review quarantine for the verified dedicated target. Include the evidence IDs and uncertainty. The operator uses the native approval flow.
