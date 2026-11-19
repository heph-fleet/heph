# heph_forge_ros2

Official ROS2 integration package for **HEPH** (*Hook for Embodied Physical Hardware*).
It lets autonomous robots, drones, and charging stations perform self-managed financial operations on Robinhood Chain:

- Swapping token revenue into USDG through the HEPH Uniswap v4 pool.
- Automatic payment for battery power & compute to the HEPH Facilitator (HTTP 402).
- Enforcement of daily spending limits (*Talos Policy*) and the emergency button (*Talos Kill Switch*).

## Installation & Build

Inside a ROS2 workspace (e.g. `~/ros2_ws/src`):

```bash
cd ~/ros2_ws/src
git clone https://github.com/heph-protocol/heph.git
cd ~/ros2_ws
colcon build --packages-select heph_forge_ros2
source install/setup.bash
```

## Honest Status (2026-11-14)

- **Payments** (`pay_service`): `success` is `true` only when the Facilitator confirms settlement.
  Without configuration (`facilitator_url`, `merchant_address`, key, `operator`) the result **fails**, not a false success.
- **Swap** (`swap_revenue`): live via an ERC-4337 UserOperation when `rpc_url` and `bundler_url` are configured
  (Python SDK 0.1+; tested against real contracts on Anvil, the bundler in tests is a mock). Without that configuration
  the result fails (`SwapNotConfigured`). Paymaster is not supported yet: gas is paid from the machine account's ETH.
- **Simulation** must be explicit: `-p dry_run:=true`. The hash is prefixed `0xsimulated_` and no real payment is made.
- **Balance / tier / freeze** are read from the chain when `rpc_url` is configured (tier = the effective tier used by the hook).
  Without RPC or if RPC fails, telemetry reports `usdg_balance: null`, `tier: "unknown"`,
  `onchain_state: "unavailable"` / `"error"`; `/heph/balance` is `NaN`. No invented numbers.
- **Local daily limit** (`daily_cap_usdg`) is optional (0 = disabled). Authoritative enforcement is on-chain (Talos Policy).
- **`/heph/*` services** are registered when the interface package `heph_forge_interfaces` (`ament_cmake`, folder
  `../heph_forge_interfaces`) has been built and sourced; otherwise the node logs a warning and keeps running
  (topics active). **Verified on ROS 2 Humble (Docker `ros:humble-ros-base`, 2026-11-14):** `colcon build` of both packages
  succeeds, the interface types are generated, three services are registered, and `ros2 service call` returns the correct results
  (including the live end-to-end path against a mock Facilitator). Not yet tested on physical devices/robots.
- **Keys** are still software keys (`DevKeyStore`); under `NODE_ENV`/`HEPH_ENV=production` the SDK rejects them.
  There is no TPM / Secure Element integration in the Python SDK yet.

## Build

```bash
cd ~/ros2_ws
colcon build --packages-select heph_forge_interfaces heph_forge_ros2
source install/setup.bash
```

The node requires the Python SDK: `pip3 install ./sdk-python` (not `-e`) and `pip3 install web3 eth-account requests`.

**Upgrade pip first: `pip3 install --upgrade pip`.** Ubuntu 22.04 / ROS Humble ships pip 22.0.2, which silently
installs an empty package named `UNKNOWN 0.0.0` with no error message (`import heph_forge` then fails). Only pip should
be upgraded; **do not upgrade the system setuptools** (colcon requires `setuptools<80`). Check with
`pip3 show heph-forge`.

`heph_forge_interfaces` must be built first (done automatically by colcon because `heph_forge_ros2` depends on it).

## Running the Node

```bash
# Simulation (pays nothing)
ros2 run heph_forge_ros2 heph_node --ros-args -p dry_run:=true

# Live payments (testnet). IMPORTANT: quote all 0x... values (see the note below)
export HEPH_MACHINE_PRIVATE_KEY=0x...        # or -p key_file_path:=/path/key (chmod 0600)
ros2 run heph_forge_ros2 heph_node --ros-args \
  -p chain_id:=46630 \
  -p operator:="'0xOperator...'" -p account:="'0xMachineAccount...'" \
  -p facilitator_url:=https://facilitator.example \
  -p merchant_address:="'0xMerchant...'"
```

**Quote addresses.** ROS parses `-p operator:=0x7099...` as a YAML number (`6.4e+47`), not a string. Without quotes
the value has already lost precision; the node rejects it with a clear message, ignores it (fail-closed), and does not
create the machine client. Use `:="'0x...'"` or a YAML parameter file with quoted values.

Main parameters: `operator` (required, no default), `account` (required in production), `chain_id` (46630 | 4663),
`facilitator_url`, `merchant_address`, `rpc_url`, `bundler_url`, `registry_address`/`router_address`/`hook_address`/`usdg_address`
(required on mainnet), `dry_run`, `allow_mock` (dev/test only), `daily_cap_usdg`, `status_interval`.

## Published Topics

- `/heph/status` (`std_msgs/msg/String`): JSON payload of the node status (unknown values are clearly marked).
- `/heph/balance` (`std_msgs/msg/Float64`): USDG balance when known; `NaN` when unknown.

## ROS2 Services — require the `heph_forge_interfaces` package, see Honest Status

Definitions are in `../heph_forge_interfaces/srv/`; registered once that package is built and sourced:

- `/heph/pay_service` (`PayService`): Pay for a service through the Facilitator.
- `/heph/swap_revenue` (`SwapRevenue`): Swap revenue to USDG (requires `rpc_url` + `bundler_url`).
- `/heph/get_status` (`GetStatus`): Node status snapshot.
