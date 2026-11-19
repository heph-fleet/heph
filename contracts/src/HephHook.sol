// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {BaseHook} from "v4-hooks-public/src/base/BaseHook.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IHephHook} from "./interfaces/IHephHook.sol";
import {IHephRouter} from "./interfaces/IHephRouter.sol";
import {IMachineRegistry} from "./interfaces/IMachineRegistry.sol";

/**
 * @title HephHook
 * @notice Canonical Uniswap v4 Hook for the machine pool in the HEPH ecosystem.
 *         Immutable, ownerless, non-upgradeable.
 *         Enforces 4 rules before a swap can happen:
 *         1. Machine Gate (HephRouter only, EIP-712 signature & nonce validation)
 *         2. Kill Switch (machine & fleet freeze status)
 *         3. Allowlist of input tokens
 *         4. Dynamic Forge Tier fee & Protocol Fee 0.05%
 */
contract HephHook is BaseHook, EIP712, IHephHook {
    using PoolIdLibrary for PoolKey;
    using LPFeeLibrary for uint24;

    bytes32 public constant SWAP_INTENT_TYPEHASH = keccak256(
        "SwapIntent(bytes32 machineId,bytes32 poolId,address tokenIn,address tokenOut,uint256 amountIn,uint256 minAmountOut,uint256 nonce,uint64 deadline,uint256 chainId)"
    );

    // LP fee per tier (in 1e6 basis: 100% = 1_000_000)
    uint24 public constant FEE_BRONZE = 3000; // 0.30%
    uint24 public constant FEE_SILVER = 1500; // 0.15%
    uint24 public constant FEE_GOLD = 500; // 0.05%

    // Protocol Fee (0.05%)
    uint256 public constant PROTOCOL_FEE_BPS = 500; // 0.05% in 1e6 basis

    // SEC-FIX-06: Silver without attestation only applies if the machine is active within this window.
    uint64 public constant SILVER_ACTIVITY_WINDOW = 7 days;

    address public immutable router;
    IMachineRegistry public immutable registry;
    address public immutable usdg;
    address public immutable treasury;
    address public immutable burnVault;

    mapping(bytes32 => mapping(uint256 => bool)) public isNonceUsed;
    mapping(address => bool) public override isAuthorizedLp;

    constructor(
        IPoolManager _manager,
        address _router,
        address _registry,
        address _usdg,
        address _treasury,
        address _burnVault
    ) BaseHook(_manager) EIP712("HEPH", "1") {
        if (
            _router == address(0) || _registry == address(0) || _usdg == address(0) || _treasury == address(0)
                || _burnVault == address(0)
        ) {
            revert ZeroAddress();
        }

        router = _router;
        registry = IMachineRegistry(_registry);
        usdg = _usdg;
        treasury = _treasury;
        burnVault = _burnVault;
    }

    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: false,
            beforeAddLiquidity: true,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: true,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: true,
            beforeDonate: false,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    function _beforeSwap(address sender, PoolKey calldata key, SwapParams calldata, bytes calldata hookData)
        internal
        override
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        // --- 1. Machine Gate ---
        if (sender != router) revert NotRouter();
        if (address(key.hooks) != address(this)) revert HookMismatch();

        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (c0 != usdg && c1 != usdg) revert MissingUSDG();

        (IHephRouter.SwapIntent memory intent, bytes memory signature) =
            abi.decode(hookData, (IHephRouter.SwapIntent, bytes));

        if (intent.chainId != block.chainid) revert InvalidChainId();

        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > intent.deadline) revert IntentExpired();

        if (intent.poolId != PoolId.unwrap(key.toId())) revert PoolMismatch();

        if (isNonceUsed[intent.machineId][intent.nonce]) revert NonceAlreadyUsed();
        isNonceUsed[intent.machineId][intent.nonce] = true;

        bytes32 structHash = keccak256(
            abi.encode(
                SWAP_INTENT_TYPEHASH,
                intent.machineId,
                intent.poolId,
                intent.tokenIn,
                intent.tokenOut,
                intent.amountIn,
                intent.minAmountOut,
                intent.nonce,
                intent.deadline,
                intent.chainId
            )
        );
        bytes32 digest = _hashTypedDataV4(structHash);
        address recoveredSigner = ECDSA.recover(digest, signature);

        IMachineRegistry.Machine memory m = registry.getMachine(intent.machineId);
        if (recoveredSigner != m.signer) revert InvalidSignature();

        // --- 2. Kill Switch ---
        if (registry.isFrozen(intent.machineId)) revert MachineFrozen();

        // --- 3. Allowlist Input Token ---
        if (!registry.isAssetAllowed(intent.machineId, intent.tokenIn)) revert AssetNotAllowed();

        // --- 4. Dynamic Forge Tier ---
        IMachineRegistry.Tier tier = _effectiveTier(registry.tierOf(intent.machineId), m);
        uint24 lpFee = _feeForTier(tier);

        return (BaseHook.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, lpFee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function _afterSwap(
        address,
        PoolKey calldata,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata hookData
    ) internal override returns (bytes4, int128) {
        (IHephRouter.SwapIntent memory intent,) = abi.decode(hookData, (IHephRouter.SwapIntent, bytes));

        int128 outAmount = params.zeroForOne ? delta.amount1() : delta.amount0();
        // Delta Sign defense: handle both positive and negative sign conventions defensively (AUDIT-CTR-02)
        uint128 absOut = outAmount < 0 ? uint128(-outAmount) : uint128(outAmount);
        uint256 usdgOut = uint256(absOut);

        // Record spend usage to the registry (Talos Policy)
        // forge-lint: disable-next-line(unused-return)
        registry.consumeSpend(intent.machineId, usdgOut);

        // Protocol fee is computed and taken in HephRouter.unlockCallback
        // so the PoolManager transient delta settles to 0 (AUDIT-CTR-01).
        uint256 protocolFee = (usdgOut * PROTOCOL_FEE_BPS) / 1_000_000;
        if (protocolFee > 0) {
            // forge-lint: disable-next-line(reentrancy-events)
            emit ProtocolFeeCollected(intent.machineId, protocolFee);
        }

        return (BaseHook.afterSwap.selector, 0);
    }

    /**
     * @notice Effective tier used by the hook to determine the LP fee (SEC-FIX-06).
     *         `MachineRegistry.tierOf` grants Silver solely because age >= 30 days. The hook downgrades
     *         Silver to Bronze if a machine without valid hardware attestation has never been active
     *         (`lastActiveAt == 0`) or has been inactive for more than `SILVER_ACTIVITY_WINDOW`.
     *         Gold and Bronze are unchanged.
     */
    function effectiveTierOf(bytes32 machineId) external view returns (IMachineRegistry.Tier) {
        return _effectiveTier(registry.tierOf(machineId), registry.getMachine(machineId));
    }

    function _effectiveTier(IMachineRegistry.Tier tier, IMachineRegistry.Machine memory m)
        internal
        view
        returns (IMachineRegistry.Tier)
    {
        if (tier != IMachineRegistry.Tier.Silver || m.attestationValid) return tier;
        // forge-lint: disable-next-line(block-timestamp)
        if (m.lastActiveAt == 0 || block.timestamp - m.lastActiveAt > SILVER_ACTIVITY_WINDOW) {
            return IMachineRegistry.Tier.Bronze;
        }
        return tier;
    }

    function _feeForTier(IMachineRegistry.Tier tier) internal pure returns (uint24) {
        if (tier == IMachineRegistry.Tier.Gold) return FEE_GOLD;
        if (tier == IMachineRegistry.Tier.Silver) return FEE_SILVER;
        return FEE_BRONZE;
    }

    /**
     * @notice Authorizes an official liquidity provider (LP) address for the HEPH pool (SEC-ECO-02).
     */
    function setAuthorizedLp(address lp, bool authorized) external override {
        if (msg.sender != treasury && msg.sender != router) revert NotRouter();
        isAuthorizedLp[lp] = authorized;
        emit LpAuthorized(lp, authorized);
    }

    /**
     * @notice Enforces anti-JIT Liquidity & MEV Fee Stealing protection (SEC-ECO-02).
     *         Only the protocol Treasury, the router, or an authorized LP may deposit liquidity.
     */
    function _beforeAddLiquidity(address sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        internal
        view
        override
        returns (bytes4)
    {
        if (sender != treasury && sender != router && !isAuthorizedLp[sender]) {
            revert UnauthorizedLp();
        }
        return BaseHook.beforeAddLiquidity.selector;
    }

    /**
     * @notice Prevents liquidity withdrawal by unauthorized parties (SEC-ECO-02).
     */
    function _beforeRemoveLiquidity(address sender, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        internal
        view
        override
        returns (bytes4)
    {
        if (sender != treasury && sender != router && !isAuthorizedLp[sender]) {
            revert UnauthorizedLp();
        }
        return BaseHook.beforeRemoveLiquidity.selector;
    }
}
