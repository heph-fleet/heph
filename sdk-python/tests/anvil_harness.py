"""Integration test harness: local Anvil + real EntryPoint v0.7 + HEPH contract fixture + mock bundler.

All on-chain components are REAL (Uniswap v4 PoolManager, HephHook/Router/Registry/AccountFactory,
EntryPoint v0.7). Only the bundler is a mock: it implements `eth_sendUserOperation` and
`eth_getUserOperationReceipt` by calling `EntryPoint.handleOps` from an Anvil EOA. A production bundler
(ERC-7562 rules, mempool, etc.) is NOT tested here.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Optional

import requests
from eth_abi import decode as abi_decode
from web3 import Web3

from heph_forge.abis import ENTRYPOINT_ABI
from heph_forge.userop import ENTRYPOINT_V07

HERE = os.path.dirname(os.path.abspath(__file__))
CONTRACTS_DIR = os.path.abspath(os.path.join(HERE, "..", "..", "contracts"))
FIXTURES_DIR = os.path.join(HERE, "fixtures")

# Well-known Anvil test keys (local chain only).
DEPLOYER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"  # account #0
OPERATOR_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"  # account #1
MACHINE_PK = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"  # account #2
OTHER_PK = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"  # account #4
MACHINE_ADDRESS = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
CREATE2_PROXY = "0x4e59b44847b379578588920cA78FbF26c0B4956C"

FAILED_OP_SELECTOR = "0x220266b6"  # FailedOp(uint256,string)


def tools_available() -> bool:
    fixtures = all(
        os.path.exists(os.path.join(FIXTURES_DIR, f)) for f in ("entrypoint_v07.hex", "create2_proxy.hex")
    )
    return bool(shutil.which("anvil") and shutil.which("forge") and fixtures)


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def rpc(url: str, method: str, params: list) -> Any:
    body = requests.post(url, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, timeout=30).json()
    if "error" in body:
        raise RuntimeError(f"{method}: {body['error']}")
    return body["result"]


class AnvilChain:
    """Anvil + real EntryPoint/CREATE2 proxy + HEPH contract fixture."""

    def __init__(self) -> None:
        self.port = _free_port()
        self.url = f"http://127.0.0.1:{self.port}"
        self.proc: Optional[subprocess.Popen] = None
        self.addresses: Dict[str, str] = {}
        self._broadcast_dir = tempfile.mkdtemp(prefix="heph-broadcast-")

    def start(self) -> "AnvilChain":
        self.proc = subprocess.Popen(
            ["anvil", "--port", str(self.port), "--chain-id", "31337", "--silent"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(60):
            try:
                rpc(self.url, "eth_chainId", [])
                break
            except Exception:  # noqa: BLE001
                time.sleep(0.5)
        else:
            raise RuntimeError("anvil is not ready")

        for address, fname in ((ENTRYPOINT_V07, "entrypoint_v07.hex"), (CREATE2_PROXY, "create2_proxy.hex")):
            with open(os.path.join(FIXTURES_DIR, fname), encoding="utf-8") as f:
                rpc(self.url, "anvil_setCode", [address, f.read().strip()])

        self._deploy_fixture()
        return self

    def _deploy_fixture(self) -> None:
        env = dict(os.environ)
        env.update(
            DEPLOYER_PK=DEPLOYER_PK,
            OPERATOR_PK=OPERATOR_PK,
            MACHINE_SESSION_KEY=MACHINE_ADDRESS,
            # Do not write broadcast artifacts into the repo (contracts/broadcast is only for real deploys).
            FOUNDRY_BROADCAST=self._broadcast_dir,
        )
        result = subprocess.run(
            [
                "forge", "script", "script/LocalSdkFixture.s.sol:LocalSdkFixture",
                "--rpc-url", self.url, "--broadcast", "--private-key", DEPLOYER_PK, "-vv",
            ],
            cwd=CONTRACTS_DIR,
            env=env,
            capture_output=True,
            text=True,
            timeout=420,
        )
        out = result.stdout + result.stderr
        for name, value in re.findall(r"FIXTURE\|(\w+)\|\s*(0x[0-9a-fA-F]+)", out):
            self.addresses[name] = Web3.to_checksum_address(value) if len(value) == 42 else value
        if result.returncode != 0 or "machineId" not in self.addresses:
            raise RuntimeError(f"fixture failed (exit {result.returncode}):\n{out[-3000:]}")

    def set_balance(self, address: str, wei: int) -> None:
        rpc(self.url, "anvil_setBalance", [address, hex(wei)])

    def stop(self) -> None:
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        shutil.rmtree(self._broadcast_dir, ignore_errors=True)


def _decode_failed_op(message: str) -> str:
    """Extracts the FailedOp reason (e.g. 'AA24 signature error') from the web3/anvil error message."""
    match = re.search(r"(0x220266b6[0-9a-fA-F]+)", message)
    if match:
        try:
            _idx, reason = abi_decode(["uint256", "string"], bytes.fromhex(match.group(1)[10:]))
            return str(reason)
        except Exception:  # noqa: BLE001
            pass
    return message[:300]


class BundlerStub:
    """Mock JSON-RPC bundler on top of Anvil: calls EntryPoint.handleOps from anvil EOA #0."""

    def __init__(self, chain_url: str) -> None:
        self.w3 = Web3(Web3.HTTPProvider(chain_url))
        self.entry = self.w3.eth.contract(address=Web3.to_checksum_address(ENTRYPOINT_V07), abi=ENTRYPOINT_ABI)
        self.beneficiary = self.w3.eth.accounts[0]
        self.receipts: Dict[str, Dict[str, Any]] = {}
        self.sent: list = []
        self.port = _free_port()
        self.url = f"http://127.0.0.1:{self.port}"
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
                try:
                    result = stub.dispatch(body["method"], body.get("params", []))
                    payload = {"jsonrpc": "2.0", "id": body.get("id"), "result": result}
                except Exception as exc:  # noqa: BLE001
                    payload = {
                        "jsonrpc": "2.0",
                        "id": body.get("id"),
                        "error": {"code": -32500, "message": _decode_failed_op(str(exc))},
                    }
                raw = json.dumps(payload).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def log_message(self, *args: Any) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def start(self) -> "BundlerStub":
        self._thread.start()
        return self

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()

    # --- bundler logic ---
    def _to_packed(self, op: Dict[str, str]) -> tuple:
        def i(key: str) -> int:
            return int(op[key], 16)

        def pack(high: int, low: int) -> bytes:
            return high.to_bytes(16, "big") + low.to_bytes(16, "big")

        return (
            Web3.to_checksum_address(op["sender"]),
            i("nonce"),
            b"",
            bytes.fromhex(op["callData"][2:]),
            pack(i("verificationGasLimit"), i("callGasLimit")),
            i("preVerificationGas"),
            pack(i("maxPriorityFeePerGas"), i("maxFeePerGas")),
            b"",
            bytes.fromhex(op["signature"][2:]),
        )

    def dispatch(self, method: str, params: list) -> Any:
        if method == "eth_sendUserOperation":
            op, entry_point = params
            if entry_point.lower() != ENTRYPOINT_V07.lower():
                raise ValueError("EntryPoint not supported")
            packed = self._to_packed(op)
            user_op_hash = "0x" + bytes(self.entry.functions.getUserOpHash(packed).call()).hex()
            # Simulate first: failed validation (AA2x) is rejected like a real bundler.
            self.entry.functions.handleOps([packed], self.beneficiary).call({"from": self.beneficiary})
            tx_hash = self.entry.functions.handleOps([packed], self.beneficiary).transact(
                {"from": self.beneficiary, "gas": 8_000_000}
            )
            receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash)
            events = self.entry.events.UserOperationEvent().process_receipt(receipt)
            ev = events[0]["args"] if events else None
            self.sent.append(user_op_hash)
            self.receipts[user_op_hash.lower()] = {
                "userOpHash": user_op_hash,
                "entryPoint": ENTRYPOINT_V07,
                "sender": op["sender"],
                "success": bool(ev["success"]) if ev else False,
                "actualGasCost": hex(int(ev["actualGasCost"])) if ev else "0x0",
                "actualGasUsed": hex(int(ev["actualGasUsed"])) if ev else "0x0",
                "reason": "" if (ev and ev["success"]) else "UserOperation execution failed (revert in the account calldata)",
                "logs": [
                    {"address": log["address"], "topics": [t.hex() if t.hex().startswith("0x") else "0x" + t.hex() for t in log["topics"]],
                     "data": log["data"].hex() if log["data"].hex().startswith("0x") else "0x" + log["data"].hex()}
                    for log in receipt["logs"]
                ],
                "receipt": {"transactionHash": tx_hash.hex() if tx_hash.hex().startswith("0x") else "0x" + tx_hash.hex()},
            }
            return user_op_hash
        if method == "eth_getUserOperationReceipt":
            return self.receipts.get(params[0].lower())
        raise ValueError(f"unsupported method: {method}")
