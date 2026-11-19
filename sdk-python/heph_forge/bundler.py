"""ERC-4337 bundler JSON-RPC client (eth_sendUserOperation / eth_getUserOperationReceipt)."""

import time
from typing import Any, Dict, Optional

import requests


class BundlerError(Exception):
    """The bundler rejected the UserOperation or is unreachable."""


class UserOperationTimeout(BundlerError):
    """The UserOperation was sent but not confirmed within the time limit."""


class UserOperationReverted(BundlerError):
    """The UserOperation landed on-chain but its execution failed (success == false)."""


class BundlerClient:
    def __init__(self, url: str, timeout: float = 15.0) -> None:
        if not url:
            raise ValueError("bundler url is required")
        self.url = url
        self.timeout = timeout
        self._id = 0

    def _rpc(self, method: str, params: list) -> Any:
        self._id += 1
        try:
            response = requests.post(
                self.url,
                json={"jsonrpc": "2.0", "id": self._id, "method": method, "params": params},
                timeout=self.timeout,
            )
        except Exception as exc:  # noqa: BLE001
            raise BundlerError(f"Bundler is unreachable: {exc}") from exc

        try:
            body = response.json()
        except Exception as exc:  # noqa: BLE001
            raise BundlerError(f"Bundler response is not JSON (HTTP {response.status_code})") from exc

        if not isinstance(body, dict):
            raise BundlerError("Invalid bundler response")
        if body.get("error"):
            err = body["error"]
            message = err.get("message") if isinstance(err, dict) else str(err)
            raise BundlerError(f"Bundler rejected {method}: {message}")
        if response.status_code != 200:
            raise BundlerError(f"Bundler replied with HTTP {response.status_code}")
        return body.get("result")

    def send_user_operation(self, user_op_rpc: Dict[str, str], entry_point: str) -> str:
        """Sends a UserOperation; returns the userOpHash from the bundler."""
        result = self._rpc("eth_sendUserOperation", [user_op_rpc, entry_point])
        if not isinstance(result, str) or not result.startswith("0x"):
            raise BundlerError("Bundler did not return a valid userOpHash")
        return result

    def get_user_operation_receipt(self, user_op_hash: str) -> Optional[Dict[str, Any]]:
        result = self._rpc("eth_getUserOperationReceipt", [user_op_hash])
        return result if isinstance(result, dict) else None

    def wait_for_receipt(self, user_op_hash: str, timeout: float = 60.0, poll_interval: float = 1.0) -> Dict[str, Any]:
        deadline = time.monotonic() + timeout
        while True:
            receipt = self.get_user_operation_receipt(user_op_hash)
            if receipt is not None:
                return receipt
            if time.monotonic() >= deadline:
                raise UserOperationTimeout(
                    f"UserOperation {user_op_hash} was not confirmed after {timeout:.0f} seconds"
                )
            time.sleep(poll_interval)
