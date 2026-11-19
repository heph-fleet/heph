"""Forge and MachineClient classes for Python SDK."""

import secrets
import time
import warnings
from typing import Any, Dict, Optional

import requests
from eth_abi import decode
from web3 import Web3

from .abis import ACCOUNT_ABI, ENTRYPOINT_ABI, ERC20_ABI, HOOK_ABI, REGISTRY_ABI, ROUTER_ABI
from .bundler import BundlerClient, UserOperationReverted
from .eip712 import (
    DYNAMIC_FEE_FLAG,
    PAYMENT_402_TYPES,
    POOL_TICK_SPACING,
    SWAP_INTENT_TYPES,
    compute_machine_id,
    compute_pool_id,
    encode_hook_data,
    get_heph_domain,
    get_heph_facilitator_domain,
    resolve_chain_id,
)
from .errors import (
    ChainNotConfigured,
    InsufficientGasFunds,
    MachineFrozenError,
    RegistrationMismatch,
    RpcError,
)
from .keystore import DevKeyStore, KeyStore, is_production
from .userop import ENTRYPOINT_V07, UserOperation

# Random seed at startup (aligned with RDA-SDK-02 in the TypeScript SDK): two processes restarting within
# the same microsecond do not start from the same counter.
_nonce_counter = secrets.randbelow(1000)


def _generate_monotonic_nonce() -> int:
    """Generates microsecond-resolution monotonic nonce preventing collisions."""
    global _nonce_counter
    _nonce_counter = (_nonce_counter + 1) % 1000
    return int(time.time() * 1000000) + _nonce_counter


_TIER_NAMES = ["Bronze", "Silver", "Gold"]
_MACHINE_SWAP_TOPIC = "0x" + Web3.keccak(text="MachineSwap(bytes32,address,address,uint256,uint256,uint256)").hex()
_ZERO_BYTES32 = b"\x00" * 32

# Dev/testnet addresses. NOT used on public chains (mainnet): there all addresses must be explicit.
_DEV_DEFAULTS = {
    "registry_address": "0x0000000000000000000000000000000000000001",
    "router_address": "0x0000000000000000000000000000000000000002",
    "hook_address": "0x00000000000000000000000000000000000000c0",
    "usdg_address": "0x0000000000000000000000000000000000000004",
}


class MachineClient:
    """Public interface for a specific HEPH Machine device."""

    def __init__(
        self,
        machine_id: str,
        name: str,
        operator: str,
        account: str,
        keystore: KeyStore,
        router_address: str,
        registry_address: str,
        hook_address: str,
        usdg_address: str,
        chain_id: int,
        w3: Optional[Web3] = None,
        bundler: Optional[BundlerClient] = None,
        entry_point: str = ENTRYPOINT_V07,
    ) -> None:
        self.machine_id = machine_id
        self.name = name
        self.operator = Web3.to_checksum_address(operator)
        self.account = Web3.to_checksum_address(account)
        self.keystore = keystore
        self.router_address = Web3.to_checksum_address(router_address)
        self.registry_address = Web3.to_checksum_address(registry_address)
        self.hook_address = Web3.to_checksum_address(hook_address)
        self.usdg_address = Web3.to_checksum_address(usdg_address)
        self.chain_id = chain_id
        self._w3 = w3
        self._bundler = bundler
        self.entry_point = Web3.to_checksum_address(entry_point)

    def quote_swap(self, token_in: str, amount_in: int) -> Dict[str, Any]:
        """Calculates expected output and fee breakdown for dynamic tier fees."""
        lp_fee = (amount_in * 3000) // 1_000_000  # Bronze 0.30%
        protocol_fee = (amount_in * 500) // 1_000_000  # Protocol 0.05%
        amount_out = amount_in - lp_fee - protocol_fee

        return {
            "amountIn": amount_in,
            "amountOut": amount_out,
            "lpFee": lp_fee,
            "protocolFee": protocol_fee,
            "estimatedTier": 0,
        }

    def prepare_swap(
        self,
        token_in: str,
        amount_in: int,
        min_amount_out: int,
        deadline_seconds: int = 600,
        nonce: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Signs SwapIntent EIP-712 and prepares Uniswap v4 hookData.

        NOTE: this SDK only SIGNS the intent and builds hookData. Submitting the swap to
        HephRouter (ERC-4337 UserOperation) is not in the Python SDK yet.
        """
        if nonce is None:
            nonce = _generate_monotonic_nonce()

        # The HEPH pool uses the dynamic fee flag (0x800000); fee=0 produces a wrong poolId
        # so the hook reverts with PoolMismatch.
        pool_id = compute_pool_id(
            currency0=token_in,
            currency1=self.usdg_address,
            fee=DYNAMIC_FEE_FLAG,
            tick_spacing=POOL_TICK_SPACING,
            hooks=self.hook_address,
        )

        deadline = int(time.time()) + deadline_seconds

        intent = {
            "machineId": self.machine_id,
            "poolId": pool_id,
            "tokenIn": Web3.to_checksum_address(token_in),
            "tokenOut": self.usdg_address,
            "amountIn": amount_in,
            "minAmountOut": min_amount_out,
            "nonce": nonce,
            "deadline": deadline,
            "chainId": self.chain_id,
        }

        full_message = {
            "types": SWAP_INTENT_TYPES,
            "domain": get_heph_domain(self.hook_address, self.chain_id),
            "primaryType": "SwapIntent",
            "message": intent,
        }

        signature = self.keystore.sign_typed_data(full_message)
        hook_data = encode_hook_data(intent, signature)

        return {
            "intent": intent,
            "signature": signature,
            "hookData": hook_data,
            "routerAddress": self.router_address,
        }

    @property
    def has_chain(self) -> bool:
        """True when `rpc_url` is configured (chain reads available)."""
        return self._w3 is not None

    @property
    def has_bundler(self) -> bool:
        """True when `bundler_url` is configured (on-chain swap available)."""
        return self._bundler is not None

    # ------------------------------------------------------------------ chain access (RPC)

    def _require_chain(self) -> Web3:
        if self._w3 is None:
            raise ChainNotConfigured("rpc_url is not configured (Forge.connect(..., rpc_url=...)).")
        return self._w3

    def _contract(self, address: str, abi: list) -> Any:
        return self._require_chain().eth.contract(address=Web3.to_checksum_address(address), abi=abi)

    def _machine_id_bytes(self) -> bytes:
        return bytes.fromhex(self.machine_id[2:])

    def get_info(self) -> Dict[str, Any]:
        """Reads the machine profile from MachineRegistry. Raises RegistrationMismatch if not registered
        or registered with another identity."""
        registry = self._contract(self.registry_address, REGISTRY_ABI)
        registered = bytes(registry.functions.machineIdOf(self.account).call())
        if registered == _ZERO_BYTES32:
            raise RegistrationMismatch(f"Account {self.account} is not registered in MachineRegistry.")
        if registered != self._machine_id_bytes():
            raise RegistrationMismatch(
                "On-chain machineId differs from the SDK identity: this account is registered by another operator."
            )
        m = registry.functions.getMachine(registered).call()
        return {
            "machineId": "0x" + registered.hex(),
            "account": m[0],
            "operator": m[1],
            "signer": m[2],
            "attestationHash": "0x" + bytes(m[3]).hex(),
            "registeredAt": int(m[4]),
            "lastActiveAt": int(m[5]),
            "lastViolationAt": int(m[6]),
            "attestationValid": bool(m[7]),
            "frozen": bool(m[8]),
        }

    def verify_registration(self) -> Dict[str, Any]:
        """Checks account ownership in the registry (aligned with TypeScript SDK `verifyRegistration`).

        ``{"status": "unregistered"}``, ``{"status": "registered", ...}``, or RegistrationMismatch if
        claimed by another operator. Call before funding the account.
        """
        registry = self._contract(self.registry_address, REGISTRY_ABI)
        registered = bytes(registry.functions.machineIdOf(self.account).call())
        if registered == _ZERO_BYTES32:
            return {"status": "unregistered"}
        if registered != self._machine_id_bytes():
            actual = registry.functions.getMachine(registered).call()[1]
            raise RegistrationMismatch(
                f"Account {self.account} is already registered by operator {actual}, not {self.operator}. "
                "Do not fund this account."
            )
        return {"status": "registered", "machineId": self.machine_id, "operator": self.operator}

    def tier(self) -> str:
        """Tier according to MachineRegistry.tierOf (the effective tier for fees is in `effective_tier`)."""
        registry = self._contract(self.registry_address, REGISTRY_ABI)
        return _TIER_NAMES[int(registry.functions.tierOf(self._machine_id_bytes()).call())]

    def effective_tier(self) -> str:
        """Tier used by HephHook for fees (`effectiveTierOf`): an inactive Silver is downgraded to Bronze."""
        hook = self._contract(self.hook_address, HOOK_ABI)
        return _TIER_NAMES[int(hook.functions.effectiveTierOf(self._machine_id_bytes()).call())]

    def is_frozen(self) -> bool:
        """True when the machine or its fleet is frozen (Kill Switch)."""
        registry = self._contract(self.registry_address, REGISTRY_ABI)
        return bool(registry.functions.isFrozen(self._machine_id_bytes()).call())

    def token_balance(self, token: str) -> int:
        """ERC-20 balance of the machine account (raw units)."""
        return int(self._contract(token, ERC20_ABI).functions.balanceOf(self.account).call())

    def usdg_balance(self) -> int:
        return self.token_balance(self.usdg_address)

    def usdg_decimals(self) -> int:
        return int(self._contract(self.usdg_address, ERC20_ABI).functions.decimals().call())

    # ------------------------------------------------------------------ swap on-chain (UserOperation)

    def swap(
        self,
        token_in: str,
        amount_in: int,
        min_amount_out: int,
        deadline_seconds: int = 600,
        wait: bool = True,
        timeout: float = 60.0,
        poll_interval: float = 1.0,
        call_gas_limit: int = 1_000_000,
        verification_gas_limit: int = 300_000,
        pre_verification_gas: int = 100_000,
        max_fee_per_gas: Optional[int] = None,
        max_priority_fee_per_gas: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Swaps `token_in` to USDG through HephRouter using an ERC-4337 v0.7 UserOperation.

        Flow: on-chain pre-checks (registered, signer, session key, not frozen, gas funds) ->
        sign the SwapIntent -> `executeBatch([approve, router.swap])` -> sign the UserOperation
        with the session key -> send to the bundler -> wait for the result. Gas is paid from the machine account (ETH);
        paymaster is not supported yet.

        Fails with a clear error before sending if prerequisites are not met, and raises
        ``UserOperationReverted`` if on-chain execution fails. Never returns a false success.
        """
        w3 = self._require_chain()
        if self._bundler is None:
            raise ChainNotConfigured("bundler_url is not configured (Forge.connect(..., bundler_url=...)).")
        if amount_in <= 0:
            raise ValueError("amount_in must be > 0")
        if min_amount_out <= 0:
            raise ValueError("min_amount_out must be > 0 (the router rejects 0 as SlippageExceeded)")
        token_in = Web3.to_checksum_address(token_in)
        if token_in == self.usdg_address:
            raise ValueError("token_in must not be USDG: the router only swaps revenue tokens to USDG")

        # --- On-chain pre-checks: fail fast with a clear message, not a revert at the bundler ---
        info = self.get_info()
        if info["signer"].lower() != self.keystore.address.lower():
            raise RegistrationMismatch(
                f"The registered signer ({info['signer']}) is not the keystore key ({self.keystore.address}); "
                "the SwapIntent would be rejected by the hook (InvalidSignature)."
            )
        session_key = self._contract(self.account, ACCOUNT_ABI).functions.sessionKey().call()
        if session_key.lower() != self.keystore.address.lower():
            raise RegistrationMismatch(
                f"The account session key ({session_key}) is not the keystore key ({self.keystore.address}); "
                "the UserOperation would be rejected by the EntryPoint (AA24)."
            )
        if self.is_frozen():
            raise MachineFrozenError("The machine or its fleet is frozen (Kill Switch); the swap would certainly be rejected by the hook.")

        # --- SwapIntent + swap request ---
        prepared = self.prepare_swap(token_in, amount_in, min_amount_out, deadline_seconds)
        currency0, currency1 = sorted([token_in, self.usdg_address], key=lambda a: int(a, 16))
        swap_request = (
            (currency0, currency1, DYNAMIC_FEE_FLAG, POOL_TICK_SPACING, self.hook_address),
            token_in == currency0,
            amount_in,
            min_amount_out,
            bytes.fromhex(prepared["hookData"][2:]),
        )

        router = self._contract(self.router_address, ROUTER_ABI)
        approve_data = self._contract(token_in, ERC20_ABI).encode_abi("approve", args=[self.router_address, amount_in])
        swap_data = router.encode_abi("swap", args=[swap_request])
        call_data = self._contract(self.account, ACCOUNT_ABI).encode_abi(
            "executeBatch",
            args=[[token_in, self.router_address], [0, 0], [bytes.fromhex(approve_data[2:]), bytes.fromhex(swap_data[2:])]],
        )

        # --- UserOperation ---
        base_fee = w3.eth.gas_price
        if max_priority_fee_per_gas is None:
            try:
                max_priority_fee_per_gas = int(w3.eth.max_priority_fee)
            except Exception:  # noqa: BLE001 - node without eth_maxPriorityFeePerGas
                max_priority_fee_per_gas = 0
        if max_fee_per_gas is None:
            max_fee_per_gas = int(base_fee) * 2 + max_priority_fee_per_gas

        entry_point = self._contract(self.entry_point, ENTRYPOINT_ABI)
        op = UserOperation(
            sender=self.account,
            nonce=int(entry_point.functions.getNonce(self.account, 0).call()),
            call_data=bytes.fromhex(call_data[2:]),
            call_gas_limit=call_gas_limit,
            verification_gas_limit=verification_gas_limit,
            pre_verification_gas=pre_verification_gas,
            max_fee_per_gas=max_fee_per_gas,
            max_priority_fee_per_gas=max_priority_fee_per_gas,
        )

        available = int(w3.eth.get_balance(self.account)) + int(entry_point.functions.balanceOf(self.account).call())
        if available < op.required_prefund:
            raise InsufficientGasFunds(
                f"Gas funds of account {self.account} are insufficient: {available} wei available "
                f"(ETH balance + EntryPoint deposit), {op.required_prefund} wei required."
            )

        user_op_hash = op.hash(self.entry_point, self.chain_id)
        op.signature = bytes.fromhex(self.keystore.sign_message(user_op_hash)[2:])

        sent_hash = self._bundler.send_user_operation(op.to_rpc(), self.entry_point)
        if sent_hash.lower() != "0x" + user_op_hash.hex():
            raise UserOperationReverted(
                f"userOpHash from the bundler ({sent_hash}) differs from the local hash (0x{user_op_hash.hex()}); "
                "the bundler/EntryPoint does not match the expected v0.7."
            )

        result: Dict[str, Any] = {
            "status": "submitted",
            "userOpHash": sent_hash,
            "intent": prepared["intent"],
            "amountIn": amount_in,
        }
        if not wait:
            return result

        receipt = self._bundler.wait_for_receipt(sent_hash, timeout=timeout, poll_interval=poll_interval)
        tx_hash = (receipt.get("receipt") or {}).get("transactionHash")
        if not receipt.get("success"):
            raise UserOperationReverted(
                f"UserOperation {sent_hash} landed on-chain (tx {tx_hash}) but its execution failed: "
                f"{receipt.get('reason') or 'no reason from the bundler'}"
            )

        swap_event = self._find_machine_swap(receipt.get("logs") or [])
        result.update(
            {
                "status": "executed",
                "txHash": tx_hash,
                "actualGasCost": int(str(receipt.get("actualGasCost", "0")), 0),
                "amountOut": swap_event["amountOut"] if swap_event else None,
                "protocolFee": swap_event["protocolFee"] if swap_event else None,
            }
        )
        return result

    def _find_machine_swap(self, logs: list) -> Optional[Dict[str, int]]:
        """Decodes the router MachineSwap event from the UserOperation logs."""
        for log in logs:
            try:
                topics = [t.lower() for t in log["topics"]]
                if log["address"].lower() != self.router_address.lower() or topics[0] != _MACHINE_SWAP_TOPIC:
                    continue
                _token_in, amount_in, amount_out, protocol_fee = decode(
                    ["address", "uint256", "uint256", "uint256"], bytes.fromhex(log["data"][2:])
                )
                return {"amountIn": amount_in, "amountOut": amount_out, "protocolFee": protocol_fee}
            except (KeyError, IndexError, ValueError):
                continue
        return None

    def pay(
        self,
        url: str,
        max_amount: int,
        resource_id: Optional[str] = None,
        facilitator_url: Optional[str] = None,
        merchant_address: Optional[str] = None,
        dry_run: bool = False,
        allow_mock: bool = False,
        timeout: float = 15.0,
    ) -> Dict[str, Any]:
        """Pays a service through the HEPH Facilitator (HTTP 402 / x402).

        ``status`` is ``"settled"`` ONLY when the Facilitator answers HTTP 200 with
        ``status == "settled"``, a ``txHash`` and an ``accessToken``. Every other outcome
        (no facilitator, network error, non-200, malformed response, mock settlement) is
        ``"failed"``. ``dry_run=True`` signs the intent without contacting anyone and returns
        ``"simulated"`` (never ``"settled"``).

        The EIP-712 domain is pinned to the configured router, never to a server-supplied value.
        """
        nonce = _generate_monotonic_nonce()
        deadline = int(time.time()) + 300

        intent = {
            "machineId": self.machine_id,
            "resource": url,
            "amountUsdg": max_amount,
            "nonce": nonce,
            "deadline": deadline,
        }

        full_message = {
            "types": PAYMENT_402_TYPES,
            "domain": get_heph_facilitator_domain(self.router_address, self.chain_id),
            "primaryType": "Payment402Intent",
            "message": intent,
        }

        signature = self.keystore.sign_typed_data(full_message)
        base: Dict[str, Any] = {
            "resource": url,
            "amountUsdg": max_amount,
            "intent": intent,
            "signature": signature,
        }

        if dry_run:
            return {"status": "simulated", **base}

        if not facilitator_url:
            return {
                "status": "failed",
                **base,
                "error": "facilitator_url is required for real settlement; use dry_run=True to simulate.",
            }

        if merchant_address is not None and not Web3.is_address(merchant_address):
            return {"status": "failed", **base, "error": "merchant_address is not a valid Ethereum address."}

        payload: Dict[str, Any] = {
            "intent": {
                "machineId": self.machine_id,
                "resource": url,
                "amountUsdg": str(max_amount),
                "nonce": str(nonce),
                "deadline": str(deadline),
            },
            "signature": signature,
            "rail": "erc4337-paymaster",
            "machineAccount": self.account,
        }
        if merchant_address:
            payload["merchantAddress"] = Web3.to_checksum_address(merchant_address)

        try:
            response = requests.post(
                f"{facilitator_url.rstrip('/')}/v1/settle", json=payload, timeout=timeout
            )
        except Exception as exc:  # noqa: BLE001 - any network failure means not settled
            return {"status": "failed", **base, "error": f"Failed to contact the Facilitator: {exc}"}

        try:
            data = response.json()
            if not isinstance(data, dict):
                data = {}
        except Exception:  # noqa: BLE001
            data = {}

        if response.status_code != 200:
            code = f" ({data['code']})" if data.get("code") else ""
            detail = f": {data['error']}" if data.get("error") else ""
            return {
                "status": "failed",
                **base,
                "error": f"Facilitator returned HTTP {response.status_code}{code}{detail}",
            }

        if data.get("status") != "settled" or not data.get("txHash") or not data.get("accessToken"):
            return {
                "status": "failed",
                **base,
                "error": "Invalid Facilitator response: status settled, txHash, and accessToken are required.",
            }

        if data.get("mock") and not allow_mock:
            return {
                "status": "failed",
                **base,
                "error": "The Facilitator is in mock mode (not a real settlement). "
                "Use allow_mock=True only for dev/test.",
            }

        result: Dict[str, Any] = {
            "status": "settled",
            **base,
            "txHash": data["txHash"],
            "accessToken": data["accessToken"],
        }
        if data.get("mock"):
            result["mock"] = True
        return result


class _MachineManager:
    def __init__(self, forge: "Forge") -> None:
        self._forge = forge

    def create(self, name: str, operator: str, account: Optional[str] = None) -> MachineClient:
        if not operator or not Web3.is_address(operator):
            raise ValueError("operator must be a valid Ethereum address.")

        if account:
            act = account
        else:
            # The signer address is publicly known: using it as the account lets others
            # register it first in MachineRegistry (SEC-FIX-01). The Python SDK does not yet have
            # address prediction via factory + random salt, so in production `account` must be explicit
            # (compute it with the TypeScript SDK: forge.machines.create with a random salt).
            if is_production():
                raise ValueError(
                    "In production, `account` must be provided explicitly (SEC-FIX-01). "
                    "The Python SDK does not predict the Machine Account address."
                )
            warnings.warn(
                "account not provided: using the signer address as the account (dev/test only).",
                stacklevel=2,
            )
            act = self._forge.keystore.address

        machine_id = compute_machine_id(operator, act)

        return MachineClient(
            machine_id=machine_id,
            name=name,
            operator=operator,
            account=act,
            keystore=self._forge.keystore,
            router_address=self._forge.router_address,
            registry_address=self._forge.registry_address,
            hook_address=self._forge.hook_address,
            usdg_address=self._forge.usdg_address,
            chain_id=self._forge.chain_id,
            w3=self._forge.w3,
            bundler=self._forge.bundler,
            entry_point=self._forge.entry_point,
        )


class Forge:
    """HEPH Forge Python client factory."""

    def __init__(
        self,
        keystore: KeyStore,
        chain: str = "robinhoodTestnet",
        registry_address: Optional[str] = None,
        router_address: Optional[str] = None,
        hook_address: Optional[str] = None,
        usdg_address: Optional[str] = None,
        rpc_url: Optional[str] = None,
        bundler_url: Optional[str] = None,
        entry_point: str = ENTRYPOINT_V07,
    ) -> None:
        self.keystore = keystore
        self.chain = chain
        # Chain ID from the canonical map (mainnet = 4663). Previously mainnet wrongly became 1.
        self.chain_id = resolve_chain_id(chain)

        provided = {
            "registry_address": registry_address,
            "router_address": router_address,
            "hook_address": hook_address,
            "usdg_address": usdg_address,
        }
        if chain == "robinhood":
            # Public chain: fail-closed, no dummy addresses (aligned with RDA-SDK-01 in the TypeScript SDK).
            missing = [k for k, v in provided.items() if not v]
            if missing:
                raise ValueError(
                    f"Addresses must be explicit on mainnet; missing: {', '.join(missing)}."
                )
            resolved = provided
        else:
            resolved = {k: (v or _DEV_DEFAULTS[k]) for k, v in provided.items()}

        self.registry_address = resolved["registry_address"]
        self.router_address = resolved["router_address"]
        self.hook_address = resolved["hook_address"]
        self.usdg_address = resolved["usdg_address"]
        self.entry_point = Web3.to_checksum_address(entry_point)
        self.w3: Optional[Web3] = None
        if rpc_url:
            self.w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 15}))
            try:
                actual_chain_id = self.w3.eth.chain_id
            except Exception as exc:  # noqa: BLE001
                raise RpcError(f"RPC {rpc_url} is unreachable: {exc}") from exc
            if actual_chain_id != self.chain_id:
                raise RpcError(
                    f"RPC reported chain ID {actual_chain_id}, but chain '{chain}' means {self.chain_id}."
                )
        self.bundler: Optional[BundlerClient] = BundlerClient(bundler_url) if bundler_url else None
        self.machines = _MachineManager(self)

    @classmethod
    def connect(
        cls,
        private_key: str,
        chain: str = "robinhoodTestnet",
        registry_address: Optional[str] = None,
        router_address: Optional[str] = None,
        hook_address: Optional[str] = None,
        usdg_address: Optional[str] = None,
        rpc_url: Optional[str] = None,
        bundler_url: Optional[str] = None,
        entry_point: str = ENTRYPOINT_V07,
    ) -> "Forge":
        ks = DevKeyStore(private_key)
        return cls(
            keystore=ks,
            chain=chain,
            registry_address=registry_address,
            router_address=router_address,
            hook_address=hook_address,
            usdg_address=usdg_address,
            rpc_url=rpc_url,
            bundler_url=bundler_url,
            entry_point=entry_point,
        )
