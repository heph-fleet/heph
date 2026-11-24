"""EIP-712 typing, hashing, and encoding utilities for HEPH."""

from typing import Any, Dict
from eth_abi import encode
from web3 import Web3


SWAP_INTENT_TYPES = {
    "EIP712Domain": [
        {"name": "name", "type": "string"},
        {"name": "version", "type": "string"},
        {"name": "chainId", "type": "uint256"},
        {"name": "verifyingContract", "type": "address"},
    ],
    "SwapIntent": [
        {"name": "machineId", "type": "bytes32"},
        {"name": "poolId", "type": "bytes32"},
        {"name": "tokenIn", "type": "address"},
        {"name": "tokenOut", "type": "address"},
        {"name": "amountIn", "type": "uint256"},
        {"name": "minAmountOut", "type": "uint256"},
        {"name": "nonce", "type": "uint256"},
        # Must be uint64: SWAP_INTENT_TYPEHASH in HephHook uses `uint64 deadline`. If it differs,
        # the type hash changes and the hook rejects the signature (InvalidSignature).
        {"name": "deadline", "type": "uint64"},
        {"name": "chainId", "type": "uint256"},
    ],
}

PAYMENT_402_TYPES = {
    "EIP712Domain": [
        {"name": "name", "type": "string"},
        {"name": "version", "type": "string"},
        {"name": "chainId", "type": "uint256"},
        {"name": "verifyingContract", "type": "address"},
    ],
    "Payment402Intent": [
        {"name": "machineId", "type": "bytes32"},
        {"name": "resource", "type": "string"},
        {"name": "amountUsdg", "type": "uint256"},
        {"name": "nonce", "type": "uint256"},
        {"name": "deadline", "type": "uint64"},
    ],
}


# The HEPH pool uses the Uniswap v4 dynamic fee flag and tickSpacing 60 (see DeployMainnetPool.s.sol).
DYNAMIC_FEE_FLAG = 0x800000
POOL_TICK_SPACING = 60

# Canonical Chain ID (SSOT: shared/chains). Mainnet Robinhood = 4663.
# "anvil" (31337) is only for local development/testing and is not a public chain.
CHAIN_IDS = {"robinhoodTestnet": 46630, "robinhood": 4663, "anvil": 31337}


def resolve_chain_id(chain: str) -> int:
    """Returns the canonical chain ID; fail-closed for unknown chain names."""
    try:
        return CHAIN_IDS[chain]
    except KeyError:
        raise ValueError(
            f'Unsupported chain: "{chain}". Options: {", ".join(CHAIN_IDS)}.'
        ) from None


def get_heph_domain(verifying_contract: str, chain_id: int) -> Dict[str, Any]:
    """Returns canonical HEPH Hook EIP-712 domain."""
    return {
        "name": "HEPH",
        "version": "1",
        "chainId": chain_id,
        "verifyingContract": Web3.to_checksum_address(verifying_contract),
    }


def get_heph_facilitator_domain(verifying_contract: str, chain_id: int) -> Dict[str, Any]:
    """Returns canonical HEPH Facilitator x402 EIP-712 domain."""
    return {
        "name": "HEPHFacilitator",
        "version": "1",
        "chainId": chain_id,
        "verifyingContract": Web3.to_checksum_address(verifying_contract),
    }


def compute_machine_id(operator: str, account: str) -> str:
    """Computes deterministic machineId: keccak256(abi.encode(operator, account))."""
    encoded = encode(
        ["address", "address"],
        [Web3.to_checksum_address(operator), Web3.to_checksum_address(account)],
    )
    return f"0x{Web3.keccak(encoded).hex()}"


def compute_pool_id(
    currency0: str,
    currency1: str,
    fee: int,
    tick_spacing: int,
    hooks: str,
) -> str:
    """Computes canonical Uniswap v4 PoolId: keccak256(abi.encode(PoolKey))."""
    c0 = Web3.to_checksum_address(currency0)
    c1 = Web3.to_checksum_address(currency1)

    # Uniswap v4 invariant: currency0 < currency1
    if int(c0, 16) > int(c1, 16):
        c0, c1 = c1, c0

    encoded = encode(
        ["address", "address", "uint24", "int24", "address"],
        [c0, c1, fee, tick_spacing, Web3.to_checksum_address(hooks)],
    )
    return f"0x{Web3.keccak(encoded).hex()}"


def encode_hook_data(intent: Dict[str, Any], signature: str) -> str:
    """
    Encodes hookData tuple matching contract schema:
    abi.encode(SwapIntent intent, bytes signature)
    """
    sig_bytes = bytes.fromhex(signature[2:] if signature.startswith("0x") else signature)

    intent_tuple = (
        bytes.fromhex(intent["machineId"][2:] if intent["machineId"].startswith("0x") else intent["machineId"]),
        bytes.fromhex(intent["poolId"][2:] if intent["poolId"].startswith("0x") else intent["poolId"]),
        Web3.to_checksum_address(intent["tokenIn"]),
        Web3.to_checksum_address(intent["tokenOut"]),
        intent["amountIn"],
        intent["minAmountOut"],
        intent["nonce"],
        intent["deadline"],
        intent["chainId"],
    )

    encoded = encode(
        [
            "(bytes32,bytes32,address,address,uint256,uint256,uint256,uint256,uint256)",
            "bytes",
        ],
        [intent_tuple, sig_bytes],
    )

    return f"0x{encoded.hex()}"
