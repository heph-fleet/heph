"""Unit tests (no chain/Foundry) for the Python SDK on-chain features: UserOperation, bundler, external keystore."""

import unittest
from unittest.mock import patch

from eth_account import Account
from eth_account.messages import encode_defunct, encode_typed_data

from heph_forge import (
    BundlerClient,
    BundlerError,
    CallbackKeyStore,
    ChainNotConfigured,
    Forge,
    KeystoreError,
    RpcError,
    UserOperation,
    UserOperationTimeout,
    get_heph_domain,
    SWAP_INTENT_TYPES,
)
from heph_forge.userop import ENTRYPOINT_V07

KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"
ADDRESS = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
OTHER_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"
SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141

# This hash equals the real EntryPoint v0.7 (proven in test_integration_anvil.py).
GOLDEN_USEROP_HASH = "0x6fa2559bb340b0d9efa857188117ce21e5fd59e0ebb1ed9df96e058d3ec327ea"


def golden_op(**overrides) -> UserOperation:
    kwargs = dict(
        sender="0x979faaAeD25E375c21747E2F9Ee6f45805951E5D",
        nonce=7,
        call_data=bytes.fromhex("deadbeef"),
        call_gas_limit=123_456,
        verification_gas_limit=234_567,
        pre_verification_gas=34_567,
        max_fee_per_gas=3_000_000_000,
        max_priority_fee_per_gas=1_000_000_000,
    )
    kwargs.update(overrides)
    return UserOperation(**kwargs)


class FakeResponse:
    def __init__(self, status_code=200, body=None, raises=False):
        self.status_code = status_code
        self._body = body
        self._raises = raises

    def json(self):
        if self._raises:
            raise ValueError("not json")
        return self._body


class TestUserOperation(unittest.TestCase):
    def test_gas_fields_are_packed_high_then_low(self):
        op = golden_op()
        self.assertEqual(
            "0x" + op.account_gas_limits.hex(),
            "0x000000000000000000000000000394470000000000000000000000000001e240",
        )  # verificationGasLimit (upper) | callGasLimit (lower)
        self.assertEqual(
            "0x" + op.gas_fees.hex(),
            "0x0000000000000000000000003b9aca00000000000000000000000000b2d05e00",
        )  # maxPriorityFeePerGas (upper) | maxFeePerGas (lower)

    def test_hash_matches_the_golden_entrypoint_vector(self):
        self.assertEqual("0x" + golden_op().hash(ENTRYPOINT_V07, 31337).hex(), GOLDEN_USEROP_HASH)

    def test_hash_depends_on_chain_and_entrypoint(self):
        op = golden_op()
        self.assertNotEqual(op.hash(ENTRYPOINT_V07, 31337), op.hash(ENTRYPOINT_V07, 4663))
        self.assertNotEqual(
            op.hash(ENTRYPOINT_V07, 31337),
            op.hash("0x0000000000000000000000000000000000000001", 31337),
        )

    def test_hash_depends_on_signature_free_fields_only(self):
        self.assertEqual(golden_op().hash(ENTRYPOINT_V07, 1), golden_op(signature=b"\x01" * 65).hash(ENTRYPOINT_V07, 1))

    def test_rpc_format_is_unpacked_v07(self):
        rpc = golden_op(signature=b"\xab" * 65).to_rpc()
        self.assertEqual(
            sorted(rpc),
            sorted(["sender", "nonce", "callData", "callGasLimit", "verificationGasLimit", "preVerificationGas",
                    "maxFeePerGas", "maxPriorityFeePerGas", "signature"]),
        )
        self.assertEqual(rpc["nonce"], "0x7")
        self.assertEqual(rpc["callGasLimit"], hex(123_456))
        self.assertEqual(rpc["callData"], "0xdeadbeef")

    def test_unsupported_features_are_refused_instead_of_sent_wrongly(self):
        with self.assertRaises(NotImplementedError):
            golden_op(init_code=b"\x01").to_rpc()
        with self.assertRaises(NotImplementedError):
            golden_op(paymaster_and_data=b"\x01" * 20).to_rpc()

    def test_gas_value_must_fit_uint128(self):
        with self.assertRaises(ValueError):
            _ = golden_op(call_gas_limit=1 << 128).account_gas_limits

    def test_required_prefund(self):
        op = golden_op()
        self.assertEqual(op.required_prefund, (234_567 + 123_456 + 34_567) * 3_000_000_000)


class TestBundlerClient(unittest.TestCase):
    URL = "http://bundler.test"
    HASH = "0x" + "11" * 32

    def test_send_returns_hash(self):
        with patch("heph_forge.bundler.requests.post", return_value=FakeResponse(200, {"result": self.HASH})) as post:
            result = BundlerClient(self.URL).send_user_operation({"sender": "0x1"}, ENTRYPOINT_V07)
        self.assertEqual(result, self.HASH)
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["method"], "eth_sendUserOperation")
        self.assertEqual(payload["params"], [{"sender": "0x1"}, ENTRYPOINT_V07])  # [userOp, entryPoint]

    def test_json_rpc_error_becomes_bundler_error_with_reason(self):
        body = {"error": {"code": -32500, "message": "AA23 reverted"}}
        with patch("heph_forge.bundler.requests.post", return_value=FakeResponse(200, body)):
            with self.assertRaises(BundlerError) as ctx:
                BundlerClient(self.URL).send_user_operation({}, ENTRYPOINT_V07)
        self.assertIn("AA23", str(ctx.exception))

    def test_network_error_non_json_and_bad_hash_are_bundler_errors(self):
        client = BundlerClient(self.URL)
        with patch("heph_forge.bundler.requests.post", side_effect=ConnectionError("ECONNREFUSED")):
            with self.assertRaises(BundlerError):
                client.send_user_operation({}, ENTRYPOINT_V07)
        with patch("heph_forge.bundler.requests.post", return_value=FakeResponse(502, raises=True)):
            with self.assertRaises(BundlerError):
                client.send_user_operation({}, ENTRYPOINT_V07)
        with patch("heph_forge.bundler.requests.post", return_value=FakeResponse(200, {"result": "not-a-hash"})):
            with self.assertRaises(BundlerError):
                client.send_user_operation({}, ENTRYPOINT_V07)

    def test_wait_for_receipt_polls_until_available(self):
        receipt = {"success": True}
        responses = [FakeResponse(200, {"result": None}), FakeResponse(200, {"result": None}),
                     FakeResponse(200, {"result": receipt})]
        with patch("heph_forge.bundler.requests.post", side_effect=responses):
            got = BundlerClient(self.URL).wait_for_receipt(self.HASH, timeout=5, poll_interval=0.01)
        self.assertEqual(got, receipt)

    def test_wait_for_receipt_times_out(self):
        with patch("heph_forge.bundler.requests.post", return_value=FakeResponse(200, {"result": None})):
            with self.assertRaises(UserOperationTimeout):
                BundlerClient(self.URL).wait_for_receipt(self.HASH, timeout=0.05, poll_interval=0.01)


def make_signer(key=KEY, *, high_s=False, v_form="legacy"):
    def sign(digest: bytes) -> bytes:
        sig = Account.unsafe_sign_hash(digest, key)
        s, v = sig.s, sig.v
        if high_s:
            s, v = SECP256K1_N - s, 55 - v
        if v_form == "parity":
            v -= 27
        return sig.r.to_bytes(32, "big") + s.to_bytes(32, "big") + bytes([v])

    return sign


class TestCallbackKeyStore(unittest.TestCase):
    def test_sign_message_recovers_the_declared_address(self):
        ks = CallbackKeyStore(ADDRESS, make_signer())
        message = b"\x11" * 32
        sig = ks.sign_message(message)
        self.assertEqual(Account.recover_message(encode_defunct(message), signature=sig), ADDRESS)

    def test_sign_typed_data_recovers_the_declared_address(self):
        ks = CallbackKeyStore(ADDRESS, make_signer())
        full = {
            "types": SWAP_INTENT_TYPES,
            "domain": get_heph_domain("0x00000000000000000000000000000000000000c0", 4663),
            "primaryType": "SwapIntent",
            "message": {
                "machineId": "0x" + "11" * 32, "poolId": "0x" + "22" * 32,
                "tokenIn": "0x1111111111111111111111111111111111111111",
                "tokenOut": "0x2222222222222222222222222222222222222222",
                "amountIn": 5_000_000, "minAmountOut": 4_950_000, "nonce": 12345,
                "deadline": 1_800_000_000, "chainId": 4663,
            },
        }
        sig = ks.sign_typed_data(full)
        self.assertEqual(Account.recover_message(encode_typed_data(full_message=full), signature=sig), ADDRESS)

    def test_high_s_signatures_are_normalized_to_low_s(self):
        ks = CallbackKeyStore(ADDRESS, make_signer(high_s=True))
        sig = bytes.fromhex(ks.sign_message(b"\x22" * 32)[2:])
        self.assertLessEqual(int.from_bytes(sig[32:64], "big"), SECP256K1_N // 2)
        self.assertEqual(Account.recover_message(encode_defunct(b"\x22" * 32), signature=sig), ADDRESS)

    def test_parity_v_values_are_accepted(self):
        ks = CallbackKeyStore(ADDRESS, make_signer(v_form="parity"))
        sig = bytes.fromhex(ks.sign_message(b"\x33" * 32)[2:])
        self.assertIn(sig[64], (27, 28))

    def test_signature_for_another_key_is_rejected(self):
        ks = CallbackKeyStore(ADDRESS, make_signer(OTHER_KEY))
        with self.assertRaises(KeystoreError) as ctx:
            ks.sign_message(b"\x44" * 32)
        self.assertIn("different key", str(ctx.exception))

    def test_malformed_signer_output_is_rejected(self):
        for bad in (b"", b"\x00" * 64, b"\x00" * 66, "not bytes"):
            with self.subTest(bad=bad):
                ks = CallbackKeyStore(ADDRESS, lambda digest, b=bad: b)
                with self.assertRaises(KeystoreError):
                    ks.sign_message(b"\x55" * 32)

    def test_invalid_v_and_zero_r_are_rejected(self):
        sig = bytearray(make_signer()(b"\x66" * 32))
        sig[64] = 5
        with self.assertRaises(KeystoreError):
            CallbackKeyStore(ADDRESS, lambda d: bytes(sig)).sign_message(b"\x66" * 32)
        zero_r = bytes(32) + bytes(sig[32:64]) + bytes([27])
        with self.assertRaises(KeystoreError):
            CallbackKeyStore(ADDRESS, lambda d: zero_r).sign_message(b"\x66" * 32)

    def test_signer_exceptions_are_wrapped(self):
        def boom(digest: bytes) -> bytes:
            raise TimeoutError("HSM not responding")

        with self.assertRaises(KeystoreError) as ctx:
            CallbackKeyStore(ADDRESS, boom).sign_message(b"\x77" * 32)
        self.assertIn("HSM not responding", str(ctx.exception))

    def test_private_key_is_never_held_by_the_keystore(self):
        ks = CallbackKeyStore(ADDRESS, make_signer())
        self.assertEqual(ks.address, ADDRESS)
        self.assertFalse(any(KEY[2:] in repr(v) for v in vars(ks).values() if not callable(v)))

    def test_non_callable_is_rejected(self):
        with self.assertRaises(TypeError):
            CallbackKeyStore(ADDRESS, "not callable")  # type: ignore[arg-type]

    def test_works_in_production_unlike_dev_keystore(self):
        import os

        with patch.dict(os.environ, {"NODE_ENV": "production"}):
            ks = CallbackKeyStore(ADDRESS, make_signer())
            self.assertTrue(ks.sign_message(b"\x88" * 32).startswith("0x"))


class TestForgeChainAccess(unittest.TestCase):
    def test_unreachable_rpc_raises_rpc_error(self):
        with self.assertRaises(RpcError):
            Forge.connect(KEY, chain="anvil", rpc_url="http://127.0.0.1:1")

    def test_chain_reads_and_swap_need_configuration(self):
        import warnings

        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            machine = Forge.connect(KEY, chain="anvil").machines.create("m", ADDRESS)
        with self.assertRaises(ChainNotConfigured):
            machine.get_info()
        with self.assertRaises(ChainNotConfigured):
            machine.swap("0x1111111111111111111111111111111111111111", 1, 1)


if __name__ == "__main__":
    unittest.main()
