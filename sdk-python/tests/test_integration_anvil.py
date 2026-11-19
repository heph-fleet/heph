"""Integration tests of the Python SDK against REAL HEPH contracts on Anvil (SDK-FIX-07).

Skipped automatically if `anvil`/`forge` is not on PATH. See tests/anvil_harness.py for the coverage
limits: the bundler used is a mock (EntryPoint and all HEPH/Uniswap v4 contracts are real).
"""

import unittest
import warnings

from eth_account import Account
from web3 import Web3

from heph_forge import (
    BundlerError,
    CallbackKeyStore,
    DevKeyStore,
    Forge,
    InsufficientGasFunds,
    MachineFrozenError,
    RegistrationMismatch,
    RpcError,
    UserOperationReverted,
)
from heph_forge.abis import ENTRYPOINT_ABI
from heph_forge.userop import ENTRYPOINT_V07, UserOperation

from . import anvil_harness as h

SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
GOLDEN_USEROP_HASH = "0x6fa2559bb340b0d9efa857188117ce21e5fd59e0ebb1ed9df96e058d3ec327ea"

REGISTRY_FREEZE_ABI = [
    {"type": "function", "name": "freezeMachine", "stateMutability": "nonpayable",
     "inputs": [{"type": "bytes32", "name": "machineId"}], "outputs": []},
    {"type": "function", "name": "unfreezeMachine", "stateMutability": "nonpayable",
     "inputs": [{"type": "bytes32", "name": "machineId"}], "outputs": []},
]


@unittest.skipUnless(h.tools_available(), "anvil/forge unavailable (or fixture bytecode is missing)")
class TestSdkAgainstRealContracts(unittest.TestCase):
    chain: h.AnvilChain
    bundler: h.BundlerStub

    @classmethod
    def setUpClass(cls) -> None:
        warnings.simplefilter("ignore")
        cls.chain = h.AnvilChain().start()
        cls.bundler = h.BundlerStub(cls.chain.url).start()
        cls.a = cls.chain.addresses
        cls.w3 = Web3(Web3.HTTPProvider(cls.chain.url))

    @classmethod
    def tearDownClass(cls) -> None:
        cls.bundler.stop()
        cls.chain.stop()

    def setUp(self) -> None:
        # The machine account pays gas from its own ETH (no paymaster).
        self.chain.set_balance(self.a["account"], 10 * 10**18)

    # ---------------------------------------------------------------- helpers
    def forge(self, keystore=None, private_key: str = h.MACHINE_PK, bundler: bool = True) -> Forge:
        kwargs = dict(
            chain="anvil",
            registry_address=self.a["registry"],
            router_address=self.a["router"],
            hook_address=self.a["hook"],
            usdg_address=self.a["usdg"],
            rpc_url=self.chain.url,
            bundler_url=self.bundler.url if bundler else None,
        )
        if keystore is not None:
            return Forge(keystore=keystore, **kwargs)
        return Forge.connect(private_key, **kwargs)

    def machine(self, forge: Forge = None):
        forge = forge or self.forge()
        return forge.machines.create("itest", self.a["operator"], account=self.a["account"])

    def operator_tx(self, fn_name: str) -> None:
        registry = self.w3.eth.contract(address=self.a["registry"], abi=REGISTRY_FREEZE_ABI)
        machine_id = bytes.fromhex(self.a["machineId"][2:])
        tx = getattr(registry.functions, fn_name)(machine_id).transact({"from": self.a["operator"]})
        self.w3.eth.wait_for_transaction_receipt(tx)

    # ---------------------------------------------------------------- fixture & RPC
    def test_fixture_machine_id_matches_sdk_identity(self):
        self.assertEqual(self.machine().machine_id, self.a["machineId"])

    def test_rpc_chain_id_mismatch_is_rejected(self):
        with self.assertRaises(RpcError):
            Forge.connect(
                h.MACHINE_PK, chain="robinhoodTestnet", rpc_url=self.chain.url
            )

    def test_unreachable_rpc_is_rejected(self):
        with self.assertRaises(RpcError):
            Forge.connect(h.MACHINE_PK, chain="anvil", rpc_url="http://127.0.0.1:1")

    def test_read_apis_reflect_chain_state(self):
        m = self.machine()
        info = m.get_info()
        self.assertEqual(info["operator"], self.a["operator"])
        self.assertEqual(info["signer"], h.MACHINE_ADDRESS)
        self.assertEqual(info["account"], self.a["account"])
        self.assertFalse(info["frozen"])
        self.assertEqual(m.tier(), "Bronze")
        self.assertEqual(m.effective_tier(), "Bronze")
        self.assertFalse(m.is_frozen())
        self.assertEqual(m.token_balance(self.a["revenue"]), 10**18)
        self.assertEqual(m.verify_registration()["status"], "registered")

    def test_verify_registration_reports_unregistered_and_claimed(self):
        forge = self.forge()
        # Another account that is not registered yet
        other = forge.machines.create("x", self.a["operator"], account=Account.from_key(h.OTHER_PK).address)
        self.assertEqual(other.verify_registration()["status"], "unregistered")
        # A different operator for an already registered account => claimed by another operator
        impostor = forge.machines.create("y", Account.from_key(h.OTHER_PK).address, account=self.a["account"])
        with self.assertRaises(RegistrationMismatch):
            impostor.verify_registration()

    # ---------------------------------------------------------------- UserOperation
    def test_local_user_op_hash_equals_entrypoint_hash(self):
        """The local hash must exactly equal EntryPoint.getUserOpHash (real EntryPoint v0.7)."""
        entry = self.w3.eth.contract(address=Web3.to_checksum_address(ENTRYPOINT_V07), abi=ENTRYPOINT_ABI)
        # Fixed sender: this hash is also hardcoded in test_onchain_unit.py (GOLDEN_USEROP_HASH), so the value
        # used by the unit test is proven equal to the result of the real EntryPoint v0.7.
        op = UserOperation(
            sender="0x979faaAeD25E375c21747E2F9Ee6f45805951E5D",
            nonce=7,
            call_data=bytes.fromhex("deadbeef"),
            call_gas_limit=123_456,
            verification_gas_limit=234_567,
            pre_verification_gas=34_567,
            max_fee_per_gas=3_000_000_000,
            max_priority_fee_per_gas=1_000_000_000,
        )
        on_chain = bytes(entry.functions.getUserOpHash(op.packed_tuple()).call())
        self.assertEqual(op.hash(ENTRYPOINT_V07, 31337), on_chain)
        self.assertEqual("0x" + on_chain.hex(), GOLDEN_USEROP_HASH)

    # ---------------------------------------------------------------- real swap
    def test_swap_executes_on_the_real_pool_via_user_operation(self):
        m = self.machine()
        amount_in = 10_000_000
        rev_before = m.token_balance(self.a["revenue"])
        usdg_before = m.usdg_balance()

        result = m.swap(self.a["revenue"], amount_in, min_amount_out=9_000_000)

        self.assertEqual(result["status"], "executed")
        self.assertTrue(result["txHash"].startswith("0x"))
        usdg_after = m.usdg_balance()
        received = usdg_after - usdg_before
        self.assertEqual(rev_before - m.token_balance(self.a["revenue"]), amount_in)
        self.assertGreaterEqual(received, 9_000_000)
        self.assertLess(received, amount_in)  # 0.30% LP fee + 0.05% protocol fee deducted
        self.assertEqual(result["amountOut"], received)  # MachineSwap event = real balance
        self.assertGreater(result["protocolFee"], 0)
        # The registry records the activity (consumeSpend called by the hook)
        self.assertGreater(m.get_info()["lastActiveAt"], 0)

    def test_second_swap_uses_next_entrypoint_nonce(self):
        m = self.machine()
        first = m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)
        second = m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)
        self.assertNotEqual(first["userOpHash"], second["userOpHash"])
        self.assertEqual(second["status"], "executed")

    def test_swap_with_external_signer_normalizes_high_s_signatures(self):
        """An external signer (e.g. KMS) that returns a high s must still be accepted by the contract."""
        raw_key = h.MACHINE_PK

        def hsm_sign(digest: bytes) -> bytes:
            sig = Account.unsafe_sign_hash(digest, raw_key)
            s_high = SECP256K1_N - sig.s
            v_high = 55 - sig.v
            return sig.r.to_bytes(32, "big") + s_high.to_bytes(32, "big") + bytes([v_high])

        ks = CallbackKeyStore(h.MACHINE_ADDRESS, hsm_sign)
        m = self.machine(self.forge(keystore=ks))
        result = m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)
        self.assertEqual(result["status"], "executed")

    # ---------------------------------------------------------------- failures must be honest
    def test_swap_reverting_on_chain_raises_instead_of_pretending(self):
        m = self.machine()
        usdg_before = m.usdg_balance()
        # min_amount_out == amount_in: impossible to satisfy after fees => router reverts SlippageExceeded
        with self.assertRaises(UserOperationReverted):
            m.swap(self.a["revenue"], 1_000_000, min_amount_out=1_000_000)
        self.assertEqual(m.usdg_balance(), usdg_before)

    def test_frozen_machine_is_rejected_before_sending(self):
        m = self.machine()
        self.operator_tx("freezeMachine")
        try:
            sent_before = len(self.bundler.sent)
            with self.assertRaises(MachineFrozenError):
                m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)
            self.assertEqual(len(self.bundler.sent), sent_before)  # no UserOperation was sent
        finally:
            self.operator_tx("unfreezeMachine")
        self.assertFalse(m.is_frozen())

    def test_insufficient_gas_funds_is_rejected_before_sending(self):
        m = self.machine()
        self.chain.set_balance(self.a["account"], 0)
        sent_before = len(self.bundler.sent)
        with self.assertRaises(InsufficientGasFunds):
            m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)
        self.assertEqual(len(self.bundler.sent), sent_before)

    def test_keystore_that_is_not_the_registered_signer_is_rejected(self):
        wrong = self.forge(private_key=h.OTHER_PK)
        m = wrong.machines.create("z", self.a["operator"], account=self.a["account"])
        with self.assertRaises(RegistrationMismatch):
            m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)

    def test_bad_user_op_signature_is_rejected_by_the_bundler(self):
        """Wrong UserOperation signature => the EntryPoint rejects it and the SDK raises BundlerError.

        The reason code is AA21 (not AA24 like the ERC-4337 reference account): `HephAccount.validateUserOp`
        returns early when the signature is invalid, before paying the prefund, so
        the EntryPoint reports an unpaid prefund. The UserOperation is still correctly rejected.
        """

        class LyingKeyStore(DevKeyStore):
            """Claims the correct machine address but signs the UserOperation with another key."""

            def __init__(self) -> None:
                super().__init__(h.MACHINE_PK)
                self._other = DevKeyStore(h.OTHER_PK)

            def sign_message(self, message: bytes) -> str:
                return self._other.sign_message(message)

        m = self.machine(self.forge(keystore=LyingKeyStore()))
        with self.assertRaises(BundlerError) as ctx:
            m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)
        self.assertRegex(str(ctx.exception), r"AA2[14]")

    def test_swap_argument_validation(self):
        m = self.machine()
        with self.assertRaises(ValueError):
            m.swap(self.a["revenue"], 0, min_amount_out=1)
        with self.assertRaises(ValueError):
            m.swap(self.a["revenue"], 1_000_000, min_amount_out=0)  # the router rejects 0 (SlippageExceeded)
        with self.assertRaises(ValueError):
            m.swap(self.a["usdg"], 1_000_000, min_amount_out=1)  # token_in must not be USDG

    def test_swap_requires_a_bundler(self):
        m = self.machine(self.forge(bundler=False))
        with self.assertRaises(Exception) as ctx:
            m.swap(self.a["revenue"], 1_000_000, min_amount_out=900_000)
        self.assertEqual(type(ctx.exception).__name__, "ChainNotConfigured")


if __name__ == "__main__":
    unittest.main()
