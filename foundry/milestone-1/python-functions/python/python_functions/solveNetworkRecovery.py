"""Foundry query entry point. The sibling solver has no Ontology dependencies."""

import json

from functions.api import function

from .network_recovery import solve_network_recovery


@function(api_name="solveNetworkRecovery")
def solve_network_recovery_query(requestJson: str) -> str:
    return json.dumps(
        solve_network_recovery(json.loads(requestJson)),
        separators=(",", ":"),
        allow_nan=False,
    )
