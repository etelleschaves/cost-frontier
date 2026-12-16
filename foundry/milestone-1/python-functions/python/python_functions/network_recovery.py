"""Stateless China–US recovery economics and unsplit capacity allocation."""

from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from functools import lru_cache
from time import perf_counter_ns

import numpy as np
from scipy import __version__ as scipy_version
from scipy.optimize import Bounds, LinearConstraint, milp

GATEWAYS = {"USLAX": ("Lax", 750), "USSAV": ("Sav", 550), "USNYC": ("Nyc", 650)}


def cents(value):
    return int((Decimal(str(value)) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def usd(value):
    return value / 100


def instant(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.utcoffset() is None:
        raise ValueError("Timestamps must include a UTC offset.")
    return parsed


def elapsed_ms(start):
    return (perf_counter_ns() - start) / 1e6


def is_available(service, as_of_day, as_of_time):
    if service["status"] not in {"OPEN", "DISRUPTED"} or as_of_day > service["bookingCutoffDay"]:
        return False
    if service["serviceType"] == "SPOT_OFFER":
        expires = service.get("expiresAtIso")
        return expires is not None and instant(expires) > as_of_time
    return service["serviceType"] == "CONTRACT"


def quote(order, service):
    suffix, drayage = GATEWAYS[service["gatewayPort"]]
    miles = Decimal(str(order["inlandMiles" + suffix]))
    arrival = Decimal(str(service["cargoAvailableDay"])) + Decimal(str(order["inlandDays" + suffix]))
    late = arrival > Decimal(str(order["deadlineDay"]))
    feu = order["feuCount"]
    revenue = cents(order["contractedRevenueUsd"])
    ocean = cents(service["oceanBuyRatePerFeu"]) * feu
    inland = cents((Decimal(drayage) + Decimal("2.10") * miles) * feu)
    servicing = cents(order["directServicingCostUsd"])
    credit = cents(order["contractLateCreditUsd"]) if late else 0
    return {
        "arrivalDay": float(arrival), "late": late, "revenue": revenue, "oceanBuy": ocean,
        "inlandBuy": inland, "directServicing": servicing, "writtenLateCredits": credit,
        "cashOutlay": ocean + inland + servicing,
        "contribution": revenue - ocean - inland - servicing - credit,
    }


def plan(orders, services, quotes, picks, status, gap, solve_ms):
    if picks is None:
        return {"solverStatus": status, "mipGap": gap, "solveMs": solve_ms}
    lines = []
    allocation = dict.fromkeys((s["serviceId"] for s in services), 0)
    totals = dict.fromkeys((
        "revenue", "oceanBuy", "inlandBuy", "directServicing", "writtenLateCredits", "cashOutlay", "contribution",
    ), 0)
    risks = []
    for index, (order, service_index) in enumerate(zip(orders, picks, strict=True)):
        service_id = services[service_index]["serviceId"]
        allocation[service_id] += order["feuCount"]
        price = quotes[index][service_index]
        for key in totals:
            totals[key] += price[key]
        lines.append({
            "orderId": order["orderId"], "fromServiceId": order["assignedServiceId"],
            "toServiceId": service_id, "feuCount": order["feuCount"], "arrivalDay": price["arrivalDay"],
            "late": price["late"], **{f"{key}Usd": usd(price[key]) for key in totals},
        })
        if price["late"] and order["strategicProtectFlag"]:
            risks.append(order["orderId"])
    return {
        "solverStatus": status, "mipGap": gap, "solveMs": solve_ms,
        "orderAssignments": lines,
        "reassignments": [line for line in lines if line["fromServiceId"] != line["toServiceId"]],
        "allocatedFeu": allocation,
        "pnl": {f"{key}Usd": usd(value) for key, value in totals.items()},
        "lateStrategicOrderIds": risks,
    }


def sequential(orders, choices, capacities, quotes):
    """Select for the earliest deadline first, keeping unsplit completion feasible."""
    ordered = sorted(range(len(orders)), key=lambda i: (orders[i]["deadlineDay"], orders[i]["orderId"]))
    ranked = [
        sorted(choices[i], key=lambda j: (quotes[i][j]["late"], -quotes[i][j]["contribution"], j))
        for i in ordered
    ]

    @lru_cache(maxsize=None)
    def assign(position, available):
        if position == len(ordered):
            return ()
        feu = orders[ordered[position]]["feuCount"]
        for service_index in ranked[position]:
            if available[service_index] < feu:
                continue
            remaining = list(available)
            remaining[service_index] -= feu
            suffix = assign(position + 1, tuple(remaining))
            if suffix is not None:
                return (service_index, *suffix)
        return None

    result = assign(0, tuple(capacities))
    if result is None:
        return None
    picks = [0] * len(orders)
    for index, service_index in zip(ordered, result, strict=True):
        picks[index] = service_index
    return picks


def maximize(orders, choices, capacities, quotes, protect, urgent_ids, reference_picks):
    start = perf_counter_ns()
    variables = [
        (i, j)
        for i, allowed in enumerate(choices)
        for j in allowed
        if not ((protect and orders[i]["strategicProtectFlag"]) or orders[i]["orderId"] in urgent_ids)
        or not quotes[i][j]["late"]
    ]
    if not variables or len({i for i, _ in variables}) != len(orders):
        return None, "INFEASIBLE", None, elapsed_ms(start)
    n_orders = len(orders)
    matrix = np.zeros((n_orders + len(capacities), len(variables)))
    c = np.empty(len(variables))
    for v, (i, j) in enumerate(variables):
        matrix[i, v] = 1
        matrix[n_orders + j, v] = orders[i]["feuCount"]
        stay_bonus = 1e-3 if j == reference_picks[i] else 0.0
        c[v] = -quotes[i][j]["contribution"] - stay_bonus
    constraints = LinearConstraint(
        matrix, [1] * n_orders + [0] * len(capacities), [1] * n_orders + capacities,
    )
    result = milp(
        c, integrality=np.ones(len(variables), dtype=np.uint8),
        bounds=Bounds(0, 1), constraints=constraints, options={"mip_rel_gap": 0.0},
    )
    if result.status == 2:
        return None, "INFEASIBLE", None, elapsed_ms(start)
    if result.status != 0 or result.x is None:
        return None, f"HIGHS_STATUS_{result.status}", None, elapsed_ms(start)
    picked = dict(variables[v] for v, take in enumerate(result.x) if take > 0.5)
    if len(picked) != n_orders:
        raise RuntimeError("HiGHS did not produce one assignment per order.")
    return [picked[i] for i in range(n_orders)], "OPTIMAL", float(result.mip_gap), elapsed_ms(start)


def nonnegative_int(value, label):
    if type(value) is not int or value < 0:
        raise ValueError(f"{label} must be a non-negative integer.")
    return value


def policy_metrics(reference, proposed, commercial_risk):
    if "pnl" not in proposed:
        return None
    deterioration = max(0, cents(reference["pnl"]["contributionUsd"]) - cents(proposed["pnl"]["contributionUsd"]))
    spend = max(0, cents(proposed["pnl"]["cashOutlayUsd"]) - cents(reference["pnl"]["cashOutlayUsd"]))
    return {
        "contributionDeterioration": usd(deterioration),
        "incrementalCashSpend": usd(spend),
        "unmodeledCommercialRiskDetected": commercial_risk,
    }


def solve_network_recovery(request):
    start = perf_counter_ns()
    orders = sorted(request["orders"], key=lambda order: order["orderId"])
    services = sorted(request["services"], key=lambda service: service["serviceId"])
    policy = request["policy"]
    disruption = request["disruption"]
    as_of_day, as_of_time = request["asOfDay"], instant(request["asOfIso"])
    if any(cents(policy[key]) < 0 for key in ("maxAutoLossUsd", "maxAutoSpendUsd", "cumulativeSpendUsd")):
        raise ValueError("Policy thresholds and cumulative spend cannot be negative.")
    service_index = {service["serviceId"]: i for i, service in enumerate(services)}
    if not orders or len(orders) != len({o["orderId"] for o in orders}) or len(service_index) != len(services):
        raise ValueError("Orders and services must have unique IDs and at least one order is required.")
    as_of_day = nonnegative_int(as_of_day, "asOfDay")
    pre_capacity = [nonnegative_int(service["totalCapacityFeu"], service["serviceId"]) for service in services]
    for order in orders:
        if not nonnegative_int(order["feuCount"], order["orderId"]):
            raise ValueError("An order must contain at least one FEU.")
    capacity = pre_capacity.copy()
    applied_disruption = None
    if disruption is not None:
        disrupted_service_id = disruption["serviceId"]
        target = service_index[disrupted_service_id]
        delta = disruption["capacityDeltaFeu"]
        if type(delta) is not int or delta >= 0:
            raise ValueError("A disruption must reduce capacity by a whole number of FEU.")
        capacity[target] = nonnegative_int(capacity[target] + delta, "Disrupted capacity")
        applied_disruption = {"serviceId": disrupted_service_id, "capacityDeltaFeu": delta, "newCapacityFeu": capacity[target]}
    quotes = [[quote(order, service) for service in services] for order in orders]
    feasible_service = [is_available(s, as_of_day, as_of_time) for s in services]
    choices = [
        [j for j, service in enumerate(services) if feasible_service[j] and service["originPort"] == order["originPort"]]
        for order in orders
    ]
    reference_picks = [service_index[o["assignedServiceId"]] for o in orders]
    reference = plan(orders, services, quotes, reference_picks, "REFERENCE", None, 0)
    if any(reference["allocatedFeu"][service["serviceId"]] > pre_capacity[j] or
           reference["allocatedFeu"][service["serviceId"]] != service["allocatedFeu"]
           for j, service in enumerate(services)):
        raise ValueError("Reference allocations exceed capacity or disagree with the loaded service totals.")
    if any(j not in choices[i] for i, j in enumerate(reference_picks)) and disruption is None:
        raise ValueError("The undisturbed assignment uses an unavailable service.")
    commercial_risk = disruption is not None and any(
        order["assignedServiceId"] == disruption["serviceId"] and order["strategicProtectFlag"] for order in orders
    )
    sequential_start = perf_counter_ns()
    baseline_picks = sequential(orders, choices, capacity, quotes)
    baseline = plan(orders, services, quotes, baseline_picks,
                    "FEASIBLE" if baseline_picks is not None else "INFEASIBLE", None, elapsed_ms(sequential_start))
    strategy_a = plan(orders, services, quotes, *maximize(orders, choices, capacity, quotes, False, set(), reference_picks))
    strategy_b = plan(orders, services, quotes, *maximize(orders, choices, capacity, quotes, True, set(), reference_picks))
    urgent_ids = {
        order["orderId"] for i, order in enumerate(orders)
        if order["deadlineDay"] <= 21 and not quotes[i][reference_picks[i]]["late"]
    }
    urgent = maximize(orders, choices, capacity, quotes, True, urgent_ids, reference_picks)
    for proposed in (baseline, strategy_a, strategy_b):
        proposed["policyMetrics"] = policy_metrics(reference, proposed, commercial_risk or bool(proposed.get("lateStrategicOrderIds")))
    protection_cost = None
    if "pnl" in strategy_a and "pnl" in strategy_b:
        protection_cost = usd(cents(strategy_a["pnl"]["contributionUsd"]) - cents(strategy_b["pnl"]["contributionUsd"]))
    return {
        "scipyVersion": scipy_version, "totalFnMs": elapsed_ms(start),
        "reference": reference, "baseline": baseline, "strategyA": strategy_a, "strategyB": strategy_b,
        "marginSacrificedForProtectionUsd": protection_cost, "urgentOnTimeFeasibility": urgent[1],
        "disruption": applied_disruption,
    }


if __name__ == "__main__":
    import json
    import sys

    print(json.dumps(solve_network_recovery(json.load(sys.stdin)), separators=(",", ":"), allow_nan=False))
