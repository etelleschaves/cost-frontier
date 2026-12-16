# analyzeCarrierDisruption

Accept the original carrier notice as plain text and a scenario clock for the evaluation. Use the current Cost Frontier OperationalState in normal use.

1. Extract the vessel name with its exact voyage suffix, every capacity statement, and any spot expiration statement. Copy the evidence verbatim from the notice. Retain competing capacity statements and flag a missing voyage suffix.
2. Call `validateCarrierDisruption` with the original notice, the state, and the scenario clock. The tool reads the matching ScheduledService and the commercial notes of Customers whose Orders are assigned to the affected sailing. Ground each commercial risk in the exact quote returned from the customer record.
3. Use the tool's service, capacity, expired offer, urgent feasibility, and policy results. If validation rejects a proposed change, return the evidence and validation flags without requesting a write.
4. Return the validator JSON with its exact quote strings. In the primary case, explain that a missed seasonal DC slot puts Midwest Apparel's $4.2M annual RFP renewal at risk. Forwarder contribution and cash outlay come directly from the solver. Keep the renewal exposure in the evidence and commercial rationale.

Enable Staged Writes in Logic. Analyzing a notice uses read-only steps. The separately authorized `stageRecoveryDecision` Action persists a reviewed analysis.
