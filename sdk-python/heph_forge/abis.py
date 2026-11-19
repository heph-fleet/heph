"""Minimal ABIs of the HEPH contracts + EntryPoint v0.7 used by the Python SDK.

Only the functions/events used by the SDK. Compatibility with the real contracts is verified by
`tests/test_integration_anvil.py` (real contracts on Anvil), not by assumption.
"""

from typing import Any, Dict, List


def _fn(name: str, inputs: List[Dict[str, Any]], outputs: List[Dict[str, Any]], mutability: str = "view") -> Dict[str, Any]:
    return {"type": "function", "name": name, "inputs": inputs, "outputs": outputs, "stateMutability": mutability}


def _p(type_: str, name: str = "", components: List[Dict[str, Any]] | None = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {"type": type_, "name": name}
    if components is not None:
        out["components"] = components
    return out


POOL_KEY_COMPONENTS = [
    _p("address", "currency0"),
    _p("address", "currency1"),
    _p("uint24", "fee"),
    _p("int24", "tickSpacing"),
    _p("address", "hooks"),
]

SWAP_REQUEST_COMPONENTS = [
    _p("tuple", "key", POOL_KEY_COMPONENTS),
    _p("bool", "zeroForOne"),
    _p("uint128", "amountIn"),
    _p("uint128", "minAmountOut"),
    _p("bytes", "hookData"),
]

MACHINE_COMPONENTS = [
    _p("address", "account"),
    _p("address", "operator"),
    _p("address", "signer"),
    _p("bytes32", "attestationHash"),
    _p("uint64", "registeredAt"),
    _p("uint64", "lastActiveAt"),
    _p("uint64", "lastViolationAt"),
    _p("bool", "attestationValid"),
    _p("bool", "frozen"),
]

PACKED_USER_OP_COMPONENTS = [
    _p("address", "sender"),
    _p("uint256", "nonce"),
    _p("bytes", "initCode"),
    _p("bytes", "callData"),
    _p("bytes32", "accountGasLimits"),
    _p("uint256", "preVerificationGas"),
    _p("bytes32", "gasFees"),
    _p("bytes", "paymasterAndData"),
    _p("bytes", "signature"),
]

REGISTRY_ABI = [
    _fn("machineIdOf", [_p("address", "account")], [_p("bytes32")]),
    _fn("getMachine", [_p("bytes32", "machineId")], [_p("tuple", "", MACHINE_COMPONENTS)]),
    _fn("tierOf", [_p("bytes32", "machineId")], [_p("uint8")]),
    _fn("isFrozen", [_p("bytes32", "machineId")], [_p("bool")]),
    _fn("dailySpent", [_p("bytes32", "machineId"), _p("uint64", "day")], [_p("uint256")]),
]

HOOK_ABI = [
    _fn("effectiveTierOf", [_p("bytes32", "machineId")], [_p("uint8")]),
]

ROUTER_ABI = [
    _fn("swap", [_p("tuple", "req", SWAP_REQUEST_COMPONENTS)], [_p("uint256", "amountOut")], "nonpayable"),
    {
        "type": "event",
        "name": "MachineSwap",
        "anonymous": False,
        "inputs": [
            {**_p("bytes32", "machineId"), "indexed": True},
            {**_p("address", "account"), "indexed": True},
            {**_p("address", "tokenIn"), "indexed": False},
            {**_p("uint256", "amountIn"), "indexed": False},
            {**_p("uint256", "amountOut"), "indexed": False},
            {**_p("uint256", "protocolFee"), "indexed": False},
        ],
    },
]

ERC20_ABI = [
    _fn("balanceOf", [_p("address", "owner")], [_p("uint256")]),
    _fn("decimals", [], [_p("uint8")]),
    _fn("approve", [_p("address", "spender"), _p("uint256", "amount")], [_p("bool")], "nonpayable"),
]

ACCOUNT_ABI = [
    _fn("sessionKey", [], [_p("address")]),
    _fn("owner", [], [_p("address")]),
    _fn(
        "executeBatch",
        [_p("address[]", "dests"), _p("uint256[]", "values"), _p("bytes[]", "datas")],
        [],
        "nonpayable",
    ),
]

ENTRYPOINT_ABI = [
    _fn("getNonce", [_p("address", "sender"), _p("uint192", "key")], [_p("uint256")]),
    _fn("balanceOf", [_p("address", "account")], [_p("uint256")]),
    _fn("getUserOpHash", [_p("tuple", "userOp", PACKED_USER_OP_COMPONENTS)], [_p("bytes32")]),
    _fn(
        "handleOps",
        [_p("tuple[]", "ops", PACKED_USER_OP_COMPONENTS), _p("address", "beneficiary")],
        [],
        "nonpayable",
    ),
    {
        "type": "event",
        "name": "UserOperationEvent",
        "anonymous": False,
        "inputs": [
            {**_p("bytes32", "userOpHash"), "indexed": True},
            {**_p("address", "sender"), "indexed": True},
            {**_p("address", "paymaster"), "indexed": True},
            {**_p("uint256", "nonce"), "indexed": False},
            {**_p("bool", "success"), "indexed": False},
            {**_p("uint256", "actualGasCost"), "indexed": False},
            {**_p("uint256", "actualGasUsed"), "indexed": False},
        ],
    },
]
