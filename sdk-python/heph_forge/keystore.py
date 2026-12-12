"""Keystore abstraction for HEPH machines."""

import os
from abc import ABC, abstractmethod
from typing import Any, Callable, Dict
from eth_account import Account
from eth_account.messages import SignableMessage, encode_defunct, encode_typed_data
from eth_utils import keccak, to_checksum_address


def is_production() -> bool:
    """True when NODE_ENV or HEPH_ENV is "production" (aligned with the DevKeyStore guard in the TypeScript SDK)."""
    return "production" in (
        os.environ.get("NODE_ENV", "").strip().lower(),
        os.environ.get("HEPH_ENV", "").strip().lower(),
    )


class KeyStore(ABC):
    """Abstract keystore interface for machine private keys."""

    @property
    @abstractmethod
    def address(self) -> str:
        """Returns the checksum Ethereum address of the signer."""
        pass

    @abstractmethod
    def sign_message(self, message: bytes) -> str:
        """Signs an arbitrary message using EIP-191 personal sign."""
        pass

    @abstractmethod
    def sign_typed_data(self, full_message: Dict[str, Any]) -> str:
        """Signs an EIP-712 structured typed data payload."""
        pass


class DevKeyStore(KeyStore):
    """
    In-memory developer keystore.
    WARNING: For local development and testing only. Do not use in production hardware!
    """

    def __init__(self, private_key: str) -> None:
        if is_production():
            raise RuntimeError(
                "CRITICAL: DevKeyStore (in-memory key) is forbidden in production (NODE_ENV/HEPH_ENV=production). "
                "Use a hardware keystore (TPM/Secure Element); the Python SDK does not provide one yet."
            )
        if private_key.startswith("0x"):
            self._account = Account.from_key(private_key)
        else:
            self._account = Account.from_key(f"0x{private_key}")

    @property
    def address(self) -> str:
        return self._account.address

    def sign_message(self, message: bytes) -> str:
        encoded = encode_defunct(message)
        signed = self._account.sign_message(encoded)
        sig = signed.signature.hex()
        return f"0x{sig}" if not sig.startswith("0x") else sig

    def sign_typed_data(self, full_message: Dict[str, Any]) -> str:
        encoded = encode_typed_data(full_message=full_message)
        signed = self._account.sign_message(encoded)
        sig = signed.signature.hex()
        return f"0x{sig}" if not sig.startswith("0x") else sig


_SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141


class KeystoreError(RuntimeError):
    """The external signer failed or produced an invalid signature."""


class CallbackKeyStore(KeyStore):
    """Keystore that delegates signing to an external signer whose key can NOT be exported.

    For KMS/HSM/secure elements that support secp256k1 (e.g. AWS KMS ECC_SECG_P256K1, YubiHSM 2).
    The SDK never sees the private key: it computes the digest (EIP-191 / EIP-712) and asks
    ``sign_hash`` signs it.

    ``sign_hash(digest: bytes) -> bytes`` must return 65 bytes ``r || s || v`` (v = 0/1 or 27/28).
    The SDK normalizes ``s`` to low form (``s <= n/2``, required for ECDSA in OpenZeppelin contracts) and
    verifies that the signature recovers ``address``. A wrong configuration fails here,
    not as an on-chain revert.

    NOTE: standard TPM 2.0 does not provide the secp256k1 curve (only NIST P-256, etc.), so a TPM
    cannot be used directly as an EVM signer without a P-256-based account design.
    """

    def __init__(self, address: str, sign_hash: Callable[[bytes], bytes]) -> None:
        if not callable(sign_hash):
            raise TypeError("sign_hash must be callable")
        self._address = to_checksum_address(address)
        self._sign_hash = sign_hash

    @property
    def address(self) -> str:
        return self._address

    def _sign_signable(self, signable: SignableMessage) -> str:
        digest = keccak(b"\x19" + signable.version + signable.header + signable.body)
        try:
            raw = self._sign_hash(bytes(digest))
        except Exception as exc:  # noqa: BLE001
            raise KeystoreError(f"External signer failed: {exc}") from exc

        if not isinstance(raw, (bytes, bytearray)) or len(raw) != 65:
            raise KeystoreError("The external signer must return 65 bytes (r || s || v)")

        r = int.from_bytes(raw[:32], "big")
        s = int.from_bytes(raw[32:64], "big")
        v = raw[64]
        if v in (0, 1):
            v += 27
        if v not in (27, 28):
            raise KeystoreError(f"Invalid v value: {raw[64]}")
        if not (0 < r < _SECP256K1_N and 0 < s < _SECP256K1_N):
            raise KeystoreError("r/s value is outside the secp256k1 range")
        if s > _SECP256K1_N // 2:
            s = _SECP256K1_N - s
            v = 55 - v  # 27 <-> 28

        signature = r.to_bytes(32, "big") + s.to_bytes(32, "big") + bytes([v])
        recovered = Account.recover_message(signable, signature=signature)
        if recovered.lower() != self._address.lower():
            raise KeystoreError(
                f"The signature recovered to {recovered}, not {self._address}: "
                "the external signer uses a different key than the configured address."
            )
        return "0x" + signature.hex()

    def sign_message(self, message: bytes) -> str:
        return self._sign_signable(encode_defunct(message))

    def sign_typed_data(self, full_message: Dict[str, Any]) -> str:
        return self._sign_signable(encode_typed_data(full_message=full_message))
