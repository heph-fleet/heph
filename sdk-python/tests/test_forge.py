"""Unit and integration test suite for heph-forge Python SDK (and the ROS2 node binding)."""

import os
import sys
import unittest
import warnings
from unittest.mock import patch

from eth_abi import encode
from eth_account import Account
from eth_account.messages import encode_typed_data
from web3 import Web3

from heph_forge import (
    CHAIN_IDS,
    DYNAMIC_FEE_FLAG,
    DevKeyStore,
    Forge,
    PAYMENT_402_TYPES,
    SWAP_INTENT_TYPES,
    compute_machine_id,
    compute_pool_id,
    encode_hook_data,
    get_heph_domain,
    get_heph_facilitator_domain,
    resolve_chain_id,
)


TEST_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
EXPECTED_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
OPERATOR_ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
MERCHANT = "0x90F79bf6EB2c4f870365E785982E1f101E93b906"
FACILITATOR = "http://facilitator.test"
TX = "0x" + "ab" * 32

# Golden vectors: computed from the CONTRACT DEFINITION and identical to the test in Foundry
# (HephRouterAndHook.t.sol) and TypeScript (sdk/test/golden-vectors.test.ts).
GOLDEN_TYPEHASH = "0x8a810234b39e82ee278c33707f49e8bbcd71c10a63e41787a69b1ff5dacb101e"
GOLDEN_DIGEST = "0x0a7cbf097b7664cf30388c74033d67f587ca1fe859650620f02c3baff7cde710"
GOLDEN_POOL_ID = "0xd2cfca575c78d9a2f24e51b38125bc67c29b841184fd0000e9b58c58681a6ad4"
GOLDEN_HOOK = "0x00000000000000000000000000000000000000c0"
GOLDEN_INTENT = {
    "machineId": "0x" + "11" * 32,
    "poolId": "0x" + "22" * 32,
    "tokenIn": "0x1111111111111111111111111111111111111111",
    "tokenOut": "0x2222222222222222222222222222222222222222",
    "amountIn": 5_000_000,
    "minAmountOut": 4_950_000,
    "nonce": 12345,
    "deadline": 1_800_000_000,
    "chainId": 4663,
}

CONTRACT_SWAP_TYPE = (
    "SwapIntent(bytes32 machineId,bytes32 poolId,address tokenIn,address tokenOut,"
    "uint256 amountIn,uint256 minAmountOut,uint256 nonce,uint64 deadline,uint256 chainId)"
)


def contract_style_digest(intent, hook_address, chain_id):
    """Digest exactly like HephHook (EIP712('HEPH','1') + SWAP_INTENT_TYPEHASH with uint64)."""
    typehash = Web3.keccak(text=CONTRACT_SWAP_TYPE)
    struct_hash = Web3.keccak(
        encode(
            ["bytes32", "bytes32", "bytes32", "address", "address", "uint256", "uint256", "uint256", "uint64", "uint256"],
            [
                typehash,
                bytes.fromhex(intent["machineId"][2:]),
                bytes.fromhex(intent["poolId"][2:]),
                intent["tokenIn"],
                intent["tokenOut"],
                intent["amountIn"],
                intent["minAmountOut"],
                intent["nonce"],
                intent["deadline"],
                intent["chainId"],
            ],
        )
    )
    domain_typehash = Web3.keccak(
        text="EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    )
    domain_sep = Web3.keccak(
        encode(
            ["bytes32", "bytes32", "bytes32", "uint256", "address"],
            [domain_typehash, Web3.keccak(text="HEPH"), Web3.keccak(text="1"), chain_id, hook_address],
        )
    )
    return Web3.keccak(b"\x19\x01" + domain_sep + struct_hash)


def eip712_digest(full_message):
    """EIP-712 digest produced by eth_account for full_message."""
    signable = encode_typed_data(full_message=full_message)
    return Web3.keccak(b"\x19" + signable.version + signable.header + signable.body)


class FakeResponse:
    def __init__(self, status_code, body):
        self.status_code = status_code
        self._body = body

    def json(self):
        if self._body is None:
            raise ValueError("no json")
        return self._body


def settled_response(**extra):
    return FakeResponse(200, {"status": "settled", "txHash": TX, "accessToken": "tok_1", **extra})


class _QuietCase(unittest.TestCase):
    def setUp(self):
        # `machines.create` without an account warns (dev/test only); not relevant here.
        warnings.simplefilter("ignore")
        self.addCleanup(warnings.resetwarnings)


class TestForgePythonSDK(_QuietCase):
    def test_keystore_address_derivation(self):
        ks = DevKeyStore(TEST_PRIVATE_KEY)
        self.assertEqual(ks.address.lower(), EXPECTED_ADDRESS.lower())

    def test_compute_machine_id(self):
        m_id = compute_machine_id(OPERATOR_ADDRESS, EXPECTED_ADDRESS)
        self.assertTrue(m_id.startswith("0x"))
        self.assertEqual(len(m_id), 66)

    def test_compute_pool_id(self):
        pool_id = compute_pool_id(
            currency0="0x0000000000000000000000000000000000000001",
            currency1="0x0000000000000000000000000000000000000002",
            fee=3000,
            tick_spacing=60,
            hooks="0x00000000000000000000000000000000000000c0",
        )
        self.assertTrue(pool_id.startswith("0x"))
        self.assertEqual(len(pool_id), 66)

    def test_swap_quote(self):
        forge = Forge.connect(TEST_PRIVATE_KEY)
        machine = forge.machines.create("drone-01", OPERATOR_ADDRESS)

        quote = machine.quote_swap("0x1111111111111111111111111111111111111111", 1_000_000)
        self.assertEqual(quote["amountIn"], 1_000_000)
        self.assertEqual(quote["lpFee"], 3000)  # 0.30%
        self.assertEqual(quote["protocolFee"], 500)  # 0.05%
        self.assertEqual(quote["amountOut"], 996_500)

    def test_swap_intent_signature_is_valid_for_the_contract_digest(self):
        """Verification against a HephHook-style digest, NOT against the SDK's own schema.

        The old version verified with the SDK's own SWAP_INTENT_TYPES so the `uint256 deadline` bug
        (contract: `uint64`) slipped through, while the hook rejected its signature (InvalidSignature).
        """
        forge = Forge.connect(TEST_PRIVATE_KEY)
        machine = forge.machines.create("delivery-bot", OPERATOR_ADDRESS)

        prepared = machine.prepare_swap(
            token_in="0x1111111111111111111111111111111111111111",
            amount_in=5_000_000,
            min_amount_out=4_950_000,
            nonce=12345,
        )

        self.assertTrue(prepared["hookData"].startswith("0x"))
        digest = contract_style_digest(prepared["intent"], machine.hook_address, machine.chain_id)
        recovered = Account._recover_hash(digest, signature=prepared["signature"])
        self.assertEqual(recovered.lower(), EXPECTED_ADDRESS.lower())

    def test_prepare_swap_uses_dynamic_fee_pool_id(self):
        forge = Forge.connect(TEST_PRIVATE_KEY)
        machine = forge.machines.create("delivery-bot", OPERATOR_ADDRESS)
        token_in = "0x1111111111111111111111111111111111111111"

        prepared = machine.prepare_swap(token_in=token_in, amount_in=1, min_amount_out=1, nonce=1)

        expected = compute_pool_id(token_in, machine.usdg_address, DYNAMIC_FEE_FLAG, 60, machine.hook_address)
        self.assertEqual(prepared["intent"]["poolId"], expected)
        self.assertNotEqual(
            prepared["intent"]["poolId"],
            compute_pool_id(token_in, machine.usdg_address, 0, 60, machine.hook_address),
        )

    def test_encode_hook_data_roundtrip(self):
        data = encode_hook_data(
            {**GOLDEN_INTENT, "tokenIn": Web3.to_checksum_address(GOLDEN_INTENT["tokenIn"]),
             "tokenOut": Web3.to_checksum_address(GOLDEN_INTENT["tokenOut"])},
            "0x" + "aa" * 65,
        )
        self.assertTrue(data.startswith("0x"))


class TestGoldenVectors(_QuietCase):
    def test_swap_intent_type_string_matches_contract_typehash(self):
        type_string = "SwapIntent(" + ",".join(
            f"{f['type']} {f['name']}" for f in SWAP_INTENT_TYPES["SwapIntent"]
        ) + ")"
        self.assertEqual(type_string, CONTRACT_SWAP_TYPE)
        self.assertEqual("0x" + Web3.keccak(text=type_string).hex(), GOLDEN_TYPEHASH)

    def test_sdk_digest_equals_contract_digest(self):
        full_message = {
            "types": SWAP_INTENT_TYPES,
            "domain": get_heph_domain(GOLDEN_HOOK, 4663),
            "primaryType": "SwapIntent",
            "message": GOLDEN_INTENT,
        }
        self.assertEqual("0x" + eip712_digest(full_message).hex(), GOLDEN_DIGEST)
        self.assertEqual("0x" + contract_style_digest(GOLDEN_INTENT, GOLDEN_HOOK, 4663).hex(), GOLDEN_DIGEST)

    def test_pool_id_with_dynamic_fee_matches_v4_pool_id(self):
        pool_id = compute_pool_id(
            "0x0000000000000000000000000000000000000001",
            "0x0000000000000000000000000000000000000002",
            DYNAMIC_FEE_FLAG,
            60,
            GOLDEN_HOOK,
        )
        self.assertEqual(pool_id, GOLDEN_POOL_ID)

    def test_payment_402_deadline_is_uint64(self):
        deadline = next(f for f in PAYMENT_402_TYPES["Payment402Intent"] if f["name"] == "deadline")
        self.assertEqual(deadline["type"], "uint64")


class TestPackaging(unittest.TestCase):
    def test_pyproject_declares_explicit_packages(self):
        """Regression: without an explicit `packages`, `pip install sdk-python` produces an empty "UNKNOWN 0.0.0" package
        or fails to build the wheel because there are two top-level directories (heph_forge and tests)."""
        path = os.path.join(os.path.dirname(__file__), "..", "pyproject.toml")
        with open(path, encoding="utf-8") as f:
            text = f.read()
        self.assertIn("[tool.setuptools]", text)
        self.assertIn('packages = ["heph_forge"]', text)


class TestChainAndAddresses(_QuietCase):
    def test_chain_ids(self):
        self.assertEqual(CHAIN_IDS, {"robinhoodTestnet": 46630, "robinhood": 4663, "anvil": 31337})
        self.assertEqual(resolve_chain_id("robinhood"), 4663)
        self.assertEqual(resolve_chain_id("robinhoodTestnet"), 46630)

    def test_unknown_chain_is_rejected(self):
        with self.assertRaises(ValueError):
            resolve_chain_id("ethereum")
        with self.assertRaises(ValueError):
            Forge.connect(TEST_PRIVATE_KEY, chain="ethereum")

    def test_mainnet_requires_explicit_addresses(self):
        with self.assertRaises(ValueError) as ctx:
            Forge.connect(TEST_PRIVATE_KEY, chain="robinhood")
        self.assertIn("registry_address", str(ctx.exception))

        forge = Forge.connect(
            TEST_PRIVATE_KEY,
            chain="robinhood",
            registry_address="0x1111111111111111111111111111111111111111",
            router_address="0x2222222222222222222222222222222222222222",
            hook_address="0x3333333333333333333333333333333333333333",
            usdg_address="0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
        )
        self.assertEqual(forge.chain_id, 4663)

    def test_testnet_keeps_dev_defaults(self):
        forge = Forge.connect(TEST_PRIVATE_KEY)
        self.assertEqual(forge.chain_id, 46630)
        self.assertTrue(forge.router_address)


class TestPayFacilitator(_QuietCase):
    def setUp(self):
        super().setUp()
        forge = Forge.connect(TEST_PRIVATE_KEY)
        self.machine = forge.machines.create("charging-car", OPERATOR_ADDRESS)

    def _pay(self, **kwargs):
        return self.machine.pay("https://dock.example/charge", 250_000, **kwargs)

    def test_without_facilitator_is_failed_not_settled(self):
        with patch("heph_forge.client.requests.post") as post, patch("heph_forge.client.requests.get") as get:
            res = self._pay()
        self.assertEqual(res["status"], "failed")
        self.assertNotIn("accessToken", res)
        self.assertNotIn("txHash", res)
        post.assert_not_called()
        get.assert_not_called()

    def test_dry_run_is_simulated_and_makes_no_network_call(self):
        with patch("heph_forge.client.requests.post") as post, patch("heph_forge.client.requests.get") as get:
            res = self._pay(dry_run=True)
        self.assertEqual(res["status"], "simulated")
        self.assertTrue(res["signature"].startswith("0x"))
        self.assertNotIn("accessToken", res)
        post.assert_not_called()
        get.assert_not_called()

    def test_settled_only_after_facilitator_confirms(self):
        with patch("heph_forge.client.requests.post", return_value=settled_response()) as post:
            res = self._pay(facilitator_url=FACILITATOR + "/", merchant_address=MERCHANT)

        self.assertEqual(res["status"], "settled")
        self.assertEqual(res["txHash"], TX)
        self.assertEqual(res["accessToken"], "tok_1")

        args, kwargs = post.call_args
        self.assertEqual(args[0], f"{FACILITATOR}/v1/settle")
        body = kwargs["json"]
        self.assertEqual(body["merchantAddress"], MERCHANT)
        self.assertEqual(body["rail"], "erc4337-paymaster")
        self.assertEqual(body["machineAccount"], self.machine.account)
        self.assertEqual(body["intent"]["amountUsdg"], "250000")

    def test_signature_is_pinned_to_the_configured_router_domain(self):
        with patch("heph_forge.client.requests.post", return_value=settled_response()):
            res = self._pay(facilitator_url=FACILITATOR)

        full_message = {
            "types": PAYMENT_402_TYPES,
            "domain": get_heph_facilitator_domain(self.machine.router_address, self.machine.chain_id),
            "primaryType": "Payment402Intent",
            "message": res["intent"],
        }
        recovered = Account.recover_message(encode_typed_data(full_message=full_message), signature=res["signature"])
        self.assertEqual(recovered.lower(), EXPECTED_ADDRESS.lower())

    def test_non_200_responses_are_failed_with_code(self):
        for status, code in ((503, "SETTLEMENT_UNAVAILABLE"), (502, "BUNDLER_REJECTED"),
                             (501, "RAIL_NOT_SUPPORTED"), (400, "MERCHANT_REQUIRED")):
            with self.subTest(status=status):
                with patch("heph_forge.client.requests.post",
                           return_value=FakeResponse(status, {"status": "failed", "code": code})):
                    res = self._pay(facilitator_url=FACILITATOR)
                self.assertEqual(res["status"], "failed")
                self.assertNotIn("accessToken", res)
                self.assertIn(f"HTTP {status}", res["error"])
                self.assertIn(code, res["error"])

    def test_200_without_token_or_hash_is_failed(self):
        with patch("heph_forge.client.requests.post",
                   return_value=FakeResponse(200, {"status": "settled"})):
            res = self._pay(facilitator_url=FACILITATOR)
        self.assertEqual(res["status"], "failed")

    def test_200_with_non_settled_status_is_failed(self):
        with patch("heph_forge.client.requests.post",
                   return_value=FakeResponse(200, {"status": "failed", "txHash": TX, "accessToken": "t"})):
            res = self._pay(facilitator_url=FACILITATOR)
        self.assertEqual(res["status"], "failed")

    def test_non_json_response_is_failed(self):
        with patch("heph_forge.client.requests.post", return_value=FakeResponse(200, None)):
            res = self._pay(facilitator_url=FACILITATOR)
        self.assertEqual(res["status"], "failed")

    def test_mock_settlement_is_rejected_unless_allowed(self):
        with patch("heph_forge.client.requests.post", return_value=settled_response(mock=True)):
            rejected = self._pay(facilitator_url=FACILITATOR)
            allowed = self._pay(facilitator_url=FACILITATOR, allow_mock=True)
        self.assertEqual(rejected["status"], "failed")
        self.assertIn("mock", rejected["error"])
        self.assertEqual(allowed["status"], "settled")
        self.assertTrue(allowed["mock"])

    def test_network_error_is_failed(self):
        with patch("heph_forge.client.requests.post", side_effect=ConnectionError("ECONNREFUSED")):
            res = self._pay(facilitator_url=FACILITATOR)
        self.assertEqual(res["status"], "failed")
        self.assertIn("ECONNREFUSED", res["error"])

    def test_invalid_merchant_address_is_rejected_before_any_request(self):
        with patch("heph_forge.client.requests.post") as post:
            res = self._pay(facilitator_url=FACILITATOR, merchant_address="not-an-address")
        self.assertEqual(res["status"], "failed")
        post.assert_not_called()


class TestProductionGuards(_QuietCase):
    def test_dev_keystore_is_refused_in_production(self):
        for var in ("NODE_ENV", "HEPH_ENV"):
            with self.subTest(var=var):
                with patch.dict(os.environ, {var: "production"}):
                    with self.assertRaises(RuntimeError):
                        DevKeyStore(TEST_PRIVATE_KEY)

    def test_account_fallback_to_signer_is_refused_in_production(self):
        forge = Forge.connect(TEST_PRIVATE_KEY)  # created outside production
        with patch.dict(os.environ, {"NODE_ENV": "production"}):
            with self.assertRaises(ValueError):
                forge.machines.create("m", OPERATOR_ADDRESS)
            # With an explicit account it is still allowed
            machine = forge.machines.create("m", OPERATOR_ADDRESS, account=MERCHANT)
            self.assertEqual(machine.account, MERCHANT)

    def test_account_fallback_warns_outside_production(self):
        forge = Forge.connect(TEST_PRIVATE_KEY)
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            machine = forge.machines.create("m", OPERATOR_ADDRESS)
        self.assertEqual(machine.account, EXPECTED_ADDRESS)
        self.assertTrue(any("signer address" in str(w.message) for w in caught))

    def test_operator_must_be_valid(self):
        forge = Forge.connect(TEST_PRIVATE_KEY)
        with self.assertRaises(ValueError):
            forge.machines.create("m", "")


def _import_node_module():
    ros2_pkg = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "..", "ros2", "heph_forge_ros2")
    )
    if ros2_pkg not in sys.path:
        sys.path.insert(0, ros2_pkg)
    from heph_forge_ros2 import heph_node

    return heph_node


def make_node(params=None, env=None):
    """Creates a HephNode with the ROS parameters already filled in (non-ROS environments use the fallback Node)."""
    heph_node = _import_node_module()

    class _Node(heph_node.HephNode):
        def declare_parameter(self, name, default_value):
            super().declare_parameter(name, (params or {}).get(name, default_value))

    clean = {"HEPH_MACHINE_PRIVATE_KEY": ""}
    clean.update(env or {})
    with patch.dict(os.environ, clean):
        return _Node()


LIVE_PARAMS = {
    "operator": OPERATOR_ADDRESS,
    "account": MERCHANT,
    "facilitator_url": FACILITATOR,
    "merchant_address": MERCHANT,
}
KEY_ENV = {"HEPH_MACHINE_PRIVATE_KEY": TEST_PRIVATE_KEY}


class FakeChainClient:
    """Mock machine client with chain access (no network) to test the ROS node."""

    has_chain = True
    has_bundler = True

    def __init__(self, balance_raw=0, frozen=False, tier="Bronze", swap_error=None, read_error=None):
        self.balance_raw = balance_raw
        self.frozen = frozen
        self.tier_name = tier
        self.swap_error = swap_error
        self.read_error = read_error
        self.swap_calls = []
        self.machine_id = "0x" + "11" * 32

    def _read(self):
        if self.read_error:
            raise self.read_error

    def usdg_decimals(self):
        self._read()
        return 6

    def usdg_balance(self):
        self._read()
        return self.balance_raw

    def is_frozen(self):
        self._read()
        return self.frozen

    def effective_tier(self):
        return self.tier_name

    def tier(self):
        return self.tier_name

    def swap(self, token_in, amount_in, min_amount_out):
        self.swap_calls.append((token_in, amount_in, min_amount_out))
        if self.swap_error:
            raise self.swap_error
        return {"amountOut": 996_000, "txHash": "0x" + "cd" * 32}

    def pay(self, *args, **kwargs):
        return {"status": "simulated"}


class TestRos2Node(_QuietCase):
    def test_interfaces_are_actually_created(self):
        """Regression: the publisher/timer used to sit after `return` (dead code) so it was never created."""
        node = make_node()
        self.assertEqual(node.created["publishers"], ["/heph/status", "/heph/balance"])
        self.assertEqual(node.created["timers"], [5.0])
        self.assertTrue(hasattr(node, "status_pub"))
        self.assertTrue(hasattr(node, "timer"))
        self.assertEqual(node.interface_errors, [])

    def test_services_report_missing_interfaces_honestly(self):
        node = make_node()
        self.assertFalse(node.services_enabled)
        self.assertEqual(node.created["services"], [])
        self.assertTrue(any("service" in msg.lower() and level == "WARN" for level, msg in node.logs))

    def test_telemetry_reports_unknown_not_invented_numbers(self):
        node = make_node()
        self.assertIsNone(node.state["usdg_balance"])
        self.assertFalse(node.state["balance_known"])
        self.assertEqual(node.state["tier"], "unknown")
        self.assertEqual(node.state["onchain_state"], "unavailable")
        node._publish_telemetry()
        self.assertEqual(len(node.status_pub.published), 1)
        self.assertTrue(node.balance_pub.published[0].data != node.balance_pub.published[0].data)  # NaN

    def test_no_default_operator(self):
        node = make_node()
        self.assertEqual(node.operator, "")
        self.assertNotIn("7099", node.operator)

    def test_live_pay_without_client_fails_not_simulated(self):
        node = make_node()
        res = node.pay_service("https://dock.example/charge", 100_000)
        self.assertFalse(res["success"])
        self.assertIn("NoMachineClient", res["error"])
        self.assertEqual(res["tx_hash"], "")

    def test_live_swap_without_chain_configuration_fails_honestly(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        res = node.swap_revenue("0x1111111111111111111111111111111111111111", 1_000_000, 990_000)
        self.assertFalse(res["success"])
        self.assertIn("SwapNotConfigured", res["error"])
        self.assertIn("rpc_url", res["error"])
        self.assertEqual(res["tx_hash"], "")

    def test_live_swap_succeeds_only_through_the_client(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        node.client = FakeChainClient()
        res = node.swap_revenue("0x1111111111111111111111111111111111111111", 1_000_000, 990_000)
        self.assertTrue(res["success"])
        self.assertEqual(res["amount_out"], 996_000)
        self.assertEqual(res["tx_hash"], "0x" + "cd" * 32)
        self.assertEqual(node.client.swap_calls, [("0x1111111111111111111111111111111111111111", 1_000_000, 990_000)])

    def test_live_swap_failure_is_reported_not_swallowed(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        node.client = FakeChainClient(swap_error=RuntimeError("UserOperationReverted: SlippageExceeded"))
        res = node.swap_revenue("0x1111111111111111111111111111111111111111", 1_000_000, 990_000)
        self.assertFalse(res["success"])
        self.assertIn("SlippageExceeded", res["error"])
        self.assertEqual(res["tx_hash"], "")

    def test_telemetry_reads_balance_tier_and_freeze_from_chain(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        node.client = FakeChainClient(balance_raw=2_500_000, tier="Silver")
        node._refresh_chain_state()
        self.assertEqual(node.state["usdg_balance"], 2.5)
        self.assertTrue(node.state["balance_known"])
        self.assertEqual(node.state["tier"], "Silver")
        self.assertEqual(node.state["onchain_state"], "ok")
        self.assertFalse(node.state["frozen"])

    def test_frozen_machine_on_chain_blocks_local_operations(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        node.client = FakeChainClient(frozen=True)
        node._refresh_chain_state()
        self.assertTrue(node.state["frozen"])
        self.assertEqual(node.pay_service("https://dock.example/charge", 1)["error"], "MachineIsFrozen")
        self.assertEqual(node.swap_revenue("0x1", 1, 1)["error"], "MachineIsFrozen")

    def test_chain_read_failure_is_reported_as_unknown_not_invented(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        node.client = FakeChainClient(read_error=ConnectionError("rpc down"))
        node._refresh_chain_state()
        self.assertIsNone(node.state["usdg_balance"])
        self.assertFalse(node.state["balance_known"])
        self.assertEqual(node.state["tier"], "unknown")
        self.assertEqual(node.state["onchain_state"], "error")
        self.assertIn("rpc down", node.state["last_error"])

    def test_unreachable_rpc_keeps_facilitator_payments_available(self):
        """A dead RPC at startup must not kill Facilitator payments (which do not need RPC)."""
        node = make_node({**LIVE_PARAMS, "rpc_url": "http://127.0.0.1:1"}, KEY_ENV)
        self.assertIsNotNone(node.client)
        self.assertFalse(node.client.has_chain)
        self.assertIn("unreachable", node.chain_error)
        with patch("heph_forge.client.requests.post", return_value=settled_response()):
            self.assertTrue(node.pay_service("https://dock.example/charge", 250_000)["success"])

    def test_dry_run_is_explicit_and_labelled(self):
        node = make_node()
        node.dry_run = True
        pay = node.pay_service("https://dock.example/charge", 100_000)
        swap = node.swap_revenue("0x1111111111111111111111111111111111111111", 1_000_000, 990_000)
        self.assertTrue(pay["success"])
        self.assertTrue(pay["tx_hash"].startswith("0xsimulated_"))
        self.assertTrue(swap["success"])
        self.assertTrue(swap["tx_hash"].startswith("0xsimulated_"))

    def test_live_pay_succeeds_only_when_facilitator_settles(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        self.assertIsNotNone(node.client)

        with patch("heph_forge.client.requests.post", return_value=settled_response()):
            ok = node.pay_service("https://dock.example/charge", 250_000, "dock-001")
        self.assertTrue(ok["success"])
        self.assertEqual(ok["amount_paid"], 250_000)
        self.assertEqual(ok["tx_hash"], TX)
        self.assertEqual(ok["access_token"], "tok_1")
        self.assertAlmostEqual(node.state["daily_spent"], 0.25)

    def test_live_pay_failure_is_reported_and_not_counted(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        with patch("heph_forge.client.requests.post",
                   return_value=FakeResponse(503, {"status": "failed", "code": "SETTLEMENT_UNAVAILABLE"})):
            res = node.pay_service("https://dock.example/charge", 250_000)
        self.assertFalse(res["success"])
        self.assertIn("SETTLEMENT_UNAVAILABLE", res["error"])
        self.assertEqual(res["tx_hash"], "")
        self.assertEqual(node.state["daily_spent"], 0.0)

    def test_local_daily_cap_is_enforced_when_configured(self):
        node = make_node({**LIVE_PARAMS, "daily_cap_usdg": 0.30}, KEY_ENV)
        with patch("heph_forge.client.requests.post", return_value=settled_response()):
            first = node.pay_service("https://dock.example/charge", 250_000)
            second = node.pay_service("https://dock.example/charge", 250_000)
        self.assertTrue(first["success"])
        self.assertFalse(second["success"])
        self.assertEqual(second["error"], "DailyCapExceeded")

    def test_non_string_address_parameter_is_rejected_fail_closed(self):
        """ROS parses `-p operator:=0x...` as a number (DOUBLE). The node must not crash, and must not
        use the numeric value that has lost precision (proven on ROS 2 Humble)."""
        node = make_node({**LIVE_PARAMS, "operator": 6.42829559307851e47}, KEY_ENV)
        self.assertEqual(node.operator, "")
        self.assertIn("operator", node.param_errors)
        self.assertIsNone(node.client)
        self.assertIn("quote", node.client_error)
        self.assertTrue(
            any(level == "ERROR" and "is not a string" in msg and "operator" in msg for level, msg in node.logs)
        )
        res = node.pay_service("https://dock.example/charge", 100_000)
        self.assertFalse(res["success"])
        self.assertIn("NoMachineClient", res["error"])

    def test_quoted_string_address_parameters_are_accepted(self):
        node = make_node(LIVE_PARAMS, KEY_ENV)
        self.assertEqual(node.param_errors, [])
        self.assertEqual(node.operator, OPERATOR_ADDRESS)
        self.assertIsNotNone(node.client)

    def test_unsupported_chain_id_creates_no_client(self):
        node = make_node({**LIVE_PARAMS, "chain_id": 1}, KEY_ENV)
        self.assertIsNone(node.client)
        self.assertIn("chain_id", node.client_error)

    def test_main_exits_nonzero_without_ros(self):
        heph_node = _import_node_module()
        with patch.object(heph_node, "ROS_AVAILABLE", False):
            with self.assertRaises(SystemExit) as ctx:
                heph_node.main()
        self.assertEqual(ctx.exception.code, 1)

    def test_secure_private_key_resolution_via_file_and_env(self):
        import tempfile

        with tempfile.NamedTemporaryFile("w+", delete=False) as f:
            f.write(TEST_PRIVATE_KEY)
            tmp_key_path = f.name

        try:
            file_node = make_node({"key_file_path": tmp_key_path})
            self.assertEqual(file_node._resolve_private_key(), TEST_PRIVATE_KEY)
        finally:
            if os.path.exists(tmp_key_path):
                os.remove(tmp_key_path)

        env_node = make_node(env=KEY_ENV)
        with patch.dict(os.environ, KEY_ENV):
            self.assertEqual(env_node._resolve_private_key(), TEST_PRIVATE_KEY)


ROS2_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "ros2"))
IFACE_DIR = os.path.join(ROS2_DIR, "heph_forge_interfaces")
ROS_PRIMITIVES = {"bool", "string", "uint64", "int64", "float64", "uint32", "int32", "uint8", "float32"}


def parse_srv(name):
    """Parses a .srv file into (request_fields, response_fields); validates basic rosidl syntax."""
    path = os.path.join(IFACE_DIR, "srv", f"{name}.srv")
    with open(path, encoding="utf-8") as f:
        lines = [ln.strip() for ln in f.read().splitlines()]
    sections, current = [[], []], 0
    for ln in lines:
        if ln == "---":
            current += 1
            if current > 1:
                raise AssertionError(f"{name}.srv has more than one '---'")
            continue
        if not ln or ln.startswith("#"):
            continue
        type_, field = ln.split()[:2]
        if type_ not in ROS_PRIMITIVES:
            raise AssertionError(f"{name}.srv: unknown type '{type_}'")
        if not field.islower() or not field.replace("_", "").isalnum():
            raise AssertionError(f"{name}.srv: field name must be lowercase snake_case: '{field}'")
        sections[current].append(field)
    if current != 1:
        raise AssertionError(f"{name}.srv must have exactly one '---'")
    return set(sections[0]), set(sections[1])


class _Bag:
    """Mock request/response object: records the attributes filled by the callback."""

    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class TestRos2InterfacePackage(_QuietCase):
    """STRUCTURE check of the interface package. Not proof that `colcon build` succeeds (there is no ROS 2 in CI yet)."""

    def test_old_ament_python_package_has_no_interface_files(self):
        base = os.path.join(ROS2_DIR, "heph_forge_ros2")
        self.assertFalse(os.path.exists(os.path.join(base, "srv")))
        self.assertFalse(os.path.exists(os.path.join(base, "msg")))

    def test_cmake_lists_every_interface_file(self):
        with open(os.path.join(IFACE_DIR, "CMakeLists.txt"), encoding="utf-8") as f:
            cmake = f.read()
        self.assertIn("rosidl_generate_interfaces", cmake)
        self.assertIn("ament_package()", cmake)
        for sub in ("srv", "msg"):
            for fname in sorted(os.listdir(os.path.join(IFACE_DIR, sub))):
                self.assertIn(f'"{sub}/{fname}"', cmake, f"{sub}/{fname} is not registered in CMakeLists.txt")

    def test_interface_package_xml_is_a_valid_rosidl_package(self):
        with open(os.path.join(IFACE_DIR, "package.xml"), encoding="utf-8") as f:
            xml = f.read()
        for needle in (
            "<name>heph_forge_interfaces</name>",
            "<buildtool_depend>ament_cmake</buildtool_depend>",
            "<buildtool_depend>rosidl_default_generators</buildtool_depend>",
            "<exec_depend>rosidl_default_runtime</exec_depend>",
            "<member_of_group>rosidl_interface_packages</member_of_group>",
            "<build_type>ament_cmake</build_type>",
        ):
            self.assertIn(needle, xml)

    def test_python_package_depends_on_interfaces_and_node_imports_them(self):
        with open(os.path.join(ROS2_DIR, "heph_forge_ros2", "package.xml"), encoding="utf-8") as f:
            self.assertIn("<depend>heph_forge_interfaces</depend>", f.read())
        node_src = os.path.join(ROS2_DIR, "heph_forge_ros2", "heph_forge_ros2", "heph_node.py")
        with open(node_src, encoding="utf-8") as f:
            self.assertIn("from heph_forge_interfaces.srv import", f.read())

    def test_srv_files_are_well_formed(self):
        for name in ("GetStatus", "PayService", "SwapRevenue"):
            parse_srv(name)  # raises AssertionError if invalid

    def test_pay_service_callback_fills_exactly_the_response_fields(self):
        node = make_node()
        node.dry_run = True
        req_fields, resp_fields = parse_srv("PayService")
        request = _Bag(url="https://dock.example/charge", max_amount=100_000, resource_id="d1")
        self.assertEqual(set(request.__dict__), req_fields)
        response = _Bag()
        node._srv_pay(request, response)
        self.assertEqual(set(response.__dict__), resp_fields)

    def test_swap_service_callback_fills_exactly_the_response_fields(self):
        node = make_node()
        req_fields, resp_fields = parse_srv("SwapRevenue")
        request = _Bag(token_in="0x1111111111111111111111111111111111111111", amount_in=1_000_000, min_amount_out=1)
        self.assertEqual(set(request.__dict__), req_fields)
        response = _Bag()
        node._srv_swap(request, response)
        self.assertEqual(set(response.__dict__), resp_fields)
        self.assertFalse(response.success)

    def test_status_service_callback_fills_exactly_the_response_fields(self):
        node = make_node()
        _, resp_fields = parse_srv("GetStatus")
        response = _Bag()
        node._srv_status(_Bag(), response)
        self.assertEqual(set(response.__dict__), resp_fields)
        self.assertEqual(response.usdg_balance, 0)  # unknown, not an invented number
        self.assertIn("unavailable", response.last_error)


if __name__ == "__main__":
    unittest.main()
