"""ERC-4337 v0.7 UserOperation: packing, hashing, and bundler JSON-RPC format."""

from dataclasses import dataclass
from typing import Any, Dict, Tuple

from eth_abi import encode
from web3 import Web3

# Canonical EntryPoint v0.7 address (same on all EVM chains that support it, including Robinhood Chain).
ENTRYPOINT_V07 = "0x0000000071727De22E5E9d8BAf0edAc6f37da032"

_UINT128_MAX = (1 << 128) - 1


def _pack_u128_pair(high: int, low: int) -> bytes:
    if not (0 <= high <= _UINT128_MAX and 0 <= low <= _UINT128_MAX):
        raise ValueError("gas value must fit in uint128")
    return high.to_bytes(16, "big") + low.to_bytes(16, "big")


def _hex(value: int) -> str:
    return hex(value)


@dataclass
class UserOperation:
    """UserOperation v0.7 in unpacked form."""

    sender: str
    nonce: int
    call_data: bytes
    call_gas_limit: int
    verification_gas_limit: int
    pre_verification_gas: int
    max_fee_per_gas: int
    max_priority_fee_per_gas: int
    init_code: bytes = b""
    paymaster_and_data: bytes = b""
    signature: bytes = b""

    @property
    def account_gas_limits(self) -> bytes:
        """bytes32: verificationGasLimit (upper 128 bits) | callGasLimit (lower 128 bits)."""
        return _pack_u128_pair(self.verification_gas_limit, self.call_gas_limit)

    @property
    def gas_fees(self) -> bytes:
        """bytes32: maxPriorityFeePerGas (upper 128 bits) | maxFeePerGas (lower 128 bits)."""
        return _pack_u128_pair(self.max_priority_fee_per_gas, self.max_fee_per_gas)

    @property
    def required_prefund(self) -> int:
        """Maximum gas funds that must be available (without a paymaster): total gas limit x maxFeePerGas."""
        total_gas = self.verification_gas_limit + self.call_gas_limit + self.pre_verification_gas
        return total_gas * self.max_fee_per_gas

    def packed_tuple(self) -> Tuple[Any, ...]:
        """PackedUserOperation tuple for calling the EntryPoint contract."""
        return (
            Web3.to_checksum_address(self.sender),
            self.nonce,
            self.init_code,
            self.call_data,
            self.account_gas_limits,
            self.pre_verification_gas,
            self.gas_fees,
            self.paymaster_and_data,
            self.signature,
        )

    def hash(self, entry_point: str, chain_id: int) -> bytes:
        """userOpHash per EntryPoint v0.7 (computed locally; verified against `getUserOpHash`)."""
        inner = Web3.keccak(
            encode(
                ["address", "uint256", "bytes32", "bytes32", "bytes32", "uint256", "bytes32", "bytes32"],
                [
                    Web3.to_checksum_address(self.sender),
                    self.nonce,
                    Web3.keccak(self.init_code),
                    Web3.keccak(self.call_data),
                    self.account_gas_limits,
                    self.pre_verification_gas,
                    self.gas_fees,
                    Web3.keccak(self.paymaster_and_data),
                ],
            )
        )
        return bytes(
            Web3.keccak(
                encode(
                    ["bytes32", "address", "uint256"],
                    [inner, Web3.to_checksum_address(entry_point), chain_id],
                )
            )
        )

    def to_rpc(self) -> Dict[str, str]:
        """Standard bundler JSON-RPC format for EntryPoint v0.7 (unpacked fields).

        Only supports a UserOperation without initCode and without a paymaster; anything else is rejected
        so a wrong format is not sent silently.
        """
        if self.init_code:
            raise NotImplementedError("initCode (account creation via UserOperation) is not supported by the Python SDK yet")
        if self.paymaster_and_data:
            raise NotImplementedError("paymaster is not supported by the Python SDK yet (gas is paid from the machine account)")
        return {
            "sender": Web3.to_checksum_address(self.sender),
            "nonce": _hex(self.nonce),
            "callData": "0x" + self.call_data.hex(),
            "callGasLimit": _hex(self.call_gas_limit),
            "verificationGasLimit": _hex(self.verification_gas_limit),
            "preVerificationGas": _hex(self.pre_verification_gas),
            "maxFeePerGas": _hex(self.max_fee_per_gas),
            "maxPriorityFeePerGas": _hex(self.max_priority_fee_per_gas),
            "signature": "0x" + self.signature.hex(),
        }
