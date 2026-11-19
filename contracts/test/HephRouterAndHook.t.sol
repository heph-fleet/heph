// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephRouter} from "../src/HephRouter.sol";
import {HephHook} from "../src/HephHook.sol";
import {MachineRegistry, IHephStake} from "../src/MachineRegistry.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {IHephRouter} from "../src/interfaces/IHephRouter.sol";
import {IHephHook} from "../src/interfaces/IHephHook.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta, toBalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {HookMiner} from "v4-hooks-public/src/utils/HookMiner.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

contract MockTestToken is ERC20 {
    constructor(string memory name, string memory sym) ERC20(name, sym) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockStakeForTier is IHephStake {
    mapping(address => bool) public hasStake;

    function setStake(address op, bool val) external {
        hasStake[op] = val;
    }

    function hasMinStakeGold(address op) external view override returns (bool) {
        return hasStake[op];
    }
}

contract MockPoolManager {
    HephHook public hook;
    mapping(address => uint256) public synced;
    bool public invertDelta;

    function setInvertDelta(bool _invert) external {
        invertDelta = _invert;
    }

    function setHook(HephHook _hook) external {
        hook = _hook;
    }

    function unlock(bytes calldata data) external returns (bytes memory) {
        return IUnlockCallback(msg.sender).unlockCallback(data);
    }

    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData)
        external
        returns (BalanceDelta)
    {
        // 1. Invoke beforeSwap hook
        hook.beforeSwap(msg.sender, key, params, hookData);

        // 1:1 rate
        uint128 inAmount = uint128(uint256(-params.amountSpecified));
        uint128 outAmount = inAmount;

        int128 delta0;
        int128 delta1;

        if (invertDelta) {
            // Canonical Uniswap v4 PoolManager convention:
            // Input token (paid by user to pool) is positive delta.
            // Output token (paid by pool to user) is negative delta.
            delta0 = params.zeroForOne ? int128(inAmount) : -int128(outAmount);
            delta1 = params.zeroForOne ? -int128(outAmount) : int128(inAmount);
        } else {
            delta0 = params.zeroForOne ? -int128(inAmount) : int128(outAmount);
            delta1 = params.zeroForOne ? int128(outAmount) : -int128(inAmount);
        }

        BalanceDelta delta = toBalanceDelta(delta0, delta1);

        // 2. Invoke afterSwap hook
        hook.afterSwap(msg.sender, key, params, delta, hookData);

        return delta;
    }

    function sync(Currency currency) external {
        synced[Currency.unwrap(currency)] = 1;
    }

    function settle() external payable returns (uint256) {
        return 0;
    }

    function take(Currency currency, address to, uint256 amount) external {
        ERC20(Currency.unwrap(currency)).transfer(to, amount);
    }

    fallback() external payable {}
    receive() external payable {}
}

contract HephRouterAndHookTest is Test {
    using PoolIdLibrary for PoolKey;
    using MessageHashUtils for bytes32;

    MachineRegistry public registry;
    MockStakeForTier public stakeContract;
    MockPoolManager public poolManager;
    HephRouter public router;
    HephHook public hook;

    MockTestToken public tokenIn;
    MockTestToken public usdg;

    address public owner = address(0xAA1);
    address public treasury = address(0xAA2);
    address public burnVault = address(0xAA3);
    address public operator = address(0xBB1);
    address public machineAccount = address(0xCC1);
    address public stranger = address(0xFF1);

    uint256 public signerPrivateKey = 0x516;
    address public machineSigner;

    bytes32 public machineId;
    PoolKey public poolKey;

    function setUp() public {
        vm.warp(1_700_000_000);

        machineSigner = vm.addr(signerPrivateKey);

        tokenIn = new MockTestToken("Revenue Token", "REV");
        usdg = new MockTestToken("USDG", "USDG");

        poolManager = new MockPoolManager();

        vm.prank(owner);
        registry = new MachineRegistry(owner);

        stakeContract = new MockStakeForTier();
        vm.prank(owner);
        registry.setStakeContract(address(stakeContract));

        // Sort currencies: currency0 < currency1
        address c0 = address(tokenIn) < address(usdg) ? address(tokenIn) : address(usdg);
        address c1 = address(tokenIn) < address(usdg) ? address(usdg) : address(tokenIn);

        // Precompute Router address to feed into Hook constructor
        address routerAddress = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);

        // Mine Hook address with BEFORE_SWAP_FLAG | AFTER_SWAP_FLAG | BEFORE_ADD_LIQUIDITY_FLAG | BEFORE_REMOVE_LIQUIDITY_FLAG
        uint160 hookFlags = uint160(
            Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
                | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
        );
        bytes memory constructorArgs = abi.encode(
            IPoolManager(address(poolManager)), routerAddress, address(registry), address(usdg), treasury, burnVault
        );

        (, bytes32 salt) = HookMiner.find(address(this), hookFlags, type(HephHook).creationCode, constructorArgs);

        hook = new HephHook{salt: salt}(
            IPoolManager(address(poolManager)), routerAddress, address(registry), address(usdg), treasury, burnVault
        );

        // Deploy Router at precomputed address
        router = new HephRouter(address(poolManager), address(registry), address(hook), address(usdg));
        require(address(router) == routerAddress, "Router address mismatch");

        poolManager.setHook(hook);

        vm.prank(owner);
        registry.setHook(address(hook));

        poolKey =
            PoolKey({currency0: Currency.wrap(c0), currency1: Currency.wrap(c1), fee: 0, tickSpacing: 60, hooks: hook});

        // Register default machine
        IMachineRegistry.SpendPolicy memory policy =
            IMachineRegistry.SpendPolicy({maxUsdgOutPerSwap: 50e18, dailyUsdgOutCap: 200e18, enabled: true});

        vm.prank(operator);
        machineId =
            registry.registerMachine(machineAccount, machineSigner, keccak256("hardware-attestation-heph"), policy);

        // Allow input token in registry
        vm.prank(operator);
        registry.setAssetAllowed(machineId, address(tokenIn), true);

        // Fund accounts
        tokenIn.mint(machineAccount, 1_000e18);
        usdg.mint(address(poolManager), 10_000e18); // Pool liquidity
    }

    // --- Helper to create the EIP-712 SwapIntent signature ---

    function _signIntent(uint256 signerPk, IHephRouter.SwapIntent memory intent) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                hook.SWAP_INTENT_TYPEHASH(),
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

        bytes32 domainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("HEPH")),
                keccak256(bytes("1")),
                block.chainid,
                address(hook)
            )
        );

        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _buildSwapRequest(uint128 amountIn, uint128 minOut, uint256 nonce, uint256 pk)
        internal
        view
        returns (IHephRouter.SwapRequest memory req)
    {
        bool zeroForOne = Currency.unwrap(poolKey.currency0) == address(tokenIn);

        IHephRouter.SwapIntent memory intent = IHephRouter.SwapIntent({
            machineId: machineId,
            poolId: PoolId.unwrap(poolKey.toId()),
            tokenIn: address(tokenIn),
            tokenOut: address(usdg),
            amountIn: amountIn,
            minAmountOut: minOut,
            nonce: nonce,
            deadline: uint64(vm.getBlockTimestamp() + 300),
            chainId: block.chainid
        });

        bytes memory sig = _signIntent(pk, intent);
        bytes memory hookData = abi.encode(intent, sig);

        return IHephRouter.SwapRequest({
            key: poolKey, zeroForOne: zeroForOne, amountIn: amountIn, minAmountOut: minOut, hookData: hookData
        });
    }

    // --- End-to-End Successful Swap ---

    function test_RouterAndHook_Swap_Success() public {
        uint128 swapAmount = 10e18;
        IHephRouter.SwapRequest memory req = _buildSwapRequest(swapAmount, 9e18, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), swapAmount);
        uint256 amountOut = router.swap(req);
        vm.stopPrank();

        uint256 expectedProtocolFee = (uint256(swapAmount) * 500) / 1_000_000;
        uint256 expectedBurnFee = (expectedProtocolFee * 2000) / 10000; // 20% BurnVault
        uint256 expectedTreasuryFee = expectedProtocolFee - expectedBurnFee; // 80% Treasury
        uint256 expectedNetAmountOut = uint256(swapAmount) - expectedProtocolFee;

        assertEq(amountOut, expectedNetAmountOut);
        assertEq(usdg.balanceOf(machineAccount), expectedNetAmountOut);
        assertEq(tokenIn.balanceOf(machineAccount), 1_000e18 - swapAmount);

        // Check Talos policy spend consumed in registry
        uint64 day = uint64(block.timestamp / 1 days);
        assertEq(registry.dailySpent(machineId, day), swapAmount);

        // Check protocol fee split: 80% treasury, 20% burnVault
        assertEq(usdg.balanceOf(treasury), expectedTreasuryFee);
        assertEq(usdg.balanceOf(burnVault), expectedBurnFee);
    }

    // --- Machine Gate Reverts ---

    function test_Hook_RevertIf_NotRouter() public {
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);

        // Call from poolManager, but sender is stranger (not router)
        vm.prank(address(poolManager));
        vm.expectRevert(IHephHook.NotRouter.selector);
        hook.beforeSwap(stranger, poolKey, SwapParams(true, -10e18, 0), req.hookData);
    }

    function test_Hook_RevertIf_InvalidSignature() public {
        uint256 fakePk = 0xBAD;
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, fakePk);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephHook.InvalidSignature.selector);
        router.swap(req);
        vm.stopPrank();
    }

    function test_Hook_RevertIf_NonceReplayed() public {
        IHephRouter.SwapRequest memory req1 = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 20e18);
        router.swap(req1);

        // Same nonce 1 again reverts
        vm.expectRevert(IHephHook.NonceAlreadyUsed.selector);
        router.swap(req1);
        vm.stopPrank();
    }

    function test_Hook_RevertIf_IntentExpired() public {
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);

        // Warp time past deadline
        vm.warp(block.timestamp + 301);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephRouter.IntentExpired.selector);
        router.swap(req);
        vm.stopPrank();
    }

    // --- Kill Switch Reverts ---

    function test_Hook_RevertIf_MachineFrozen() public {
        vm.prank(operator);
        registry.freezeMachine(machineId);

        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephHook.MachineFrozen.selector);
        router.swap(req);
        vm.stopPrank();
    }

    function test_Hook_RevertIf_FleetFrozen() public {
        vm.prank(operator);
        registry.freezeFleet();

        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephHook.MachineFrozen.selector);
        router.swap(req);
        vm.stopPrank();
    }

    // --- Allowlist Reverts ---

    function test_Hook_RevertIf_AssetNotAllowed() public {
        vm.prank(operator);
        registry.setAssetAllowed(machineId, address(tokenIn), false);

        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephHook.AssetNotAllowed.selector);
        router.swap(req);
        vm.stopPrank();
    }

    // --- Router Validations ---

    function test_Router_RevertIf_MachineIdMismatch() public {
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);

        // Stranger calls router with machineAccount's intent
        vm.startPrank(stranger);
        tokenIn.mint(stranger, 10e18);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephRouter.MachineIdMismatch.selector);
        router.swap(req);
        vm.stopPrank();
    }

    function test_Router_RevertIf_AmountMismatch() public {
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, 1, signerPrivateKey);
        // Tamper req.amountIn so it doesn't match signed intent
        req.amountIn = 11e18;

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 20e18);
        vm.expectRevert(IHephRouter.AmountMismatch.selector);
        router.swap(req);
        vm.stopPrank();
    }

    function test_Router_RevertIf_SlippageExceeded() public {
        // Minimum out set higher than swap return (15 USDG for 10 input)
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 15e18, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephRouter.SlippageExceeded.selector);
        router.swap(req);
        vm.stopPrank();
    }

    // --- Dynamic Tier Fees Verification ---

    function _lpFee(uint256 nonce) internal returns (uint24) {
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 9e18, nonce, signerPrivateKey);
        vm.prank(address(poolManager));
        (,, uint24 lpFee) = hook.beforeSwap(address(router), poolKey, SwapParams(true, -10e18, 0), req.hookData);
        return lpFee & 0xBFFFFF;
    }

    /// @dev Real swap via the router so `registry.consumeSpend` records `lastActiveAt`.
    function _realSwap(uint256 nonce) internal {
        uint128 swapAmount = 10e18;
        IHephRouter.SwapRequest memory req = _buildSwapRequest(swapAmount, 9e18, nonce, signerPrivateKey);
        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), swapAmount);
        router.swap(req);
        vm.stopPrank();
    }

    function test_DynamicTier_Fees() public {
        // 1. Bronze (initial state) -> Fee 0.30% (3000)
        assertEq(_lpFee(1), hook.FEE_BRONZE());

        // 2. Warp 30 days: registry.tierOf = Silver, but the machine is PASSIVE (lastActiveAt == 0)
        //    -> the hook downgrades to Bronze (SEC-FIX-06).
        vm.warp(vm.getBlockTimestamp() + 30 days);
        assertEq(uint8(registry.tierOf(machineId)), uint8(IMachineRegistry.Tier.Silver));
        assertEq(_lpFee(2), hook.FEE_BRONZE());

        // 3. After real activity -> Silver (0.15% fee)
        _realSwap(3);
        assertEq(_lpFee(4), hook.FEE_SILVER());

        // 4. Gold criteria (valid attestation, operator stake, 90 days) are unaffected by the activity window
        vm.prank(owner);
        registry.setAttestation(machineId, keccak256("hardware-attestation-heph"), true);
        stakeContract.setStake(operator, true);
        vm.warp(vm.getBlockTimestamp() + 60 days);
        assertEq(_lpFee(5), hook.FEE_GOLD());
    }

    // --- Cross-language golden vectors ---
    // The TypeScript SDK (`sdk/test/golden-vectors.test.ts`) and Python (`sdk-python/tests/test_forge.py`)
    // must produce exactly the same values. If either changes, the SDK would produce a signature
    // rejected by the hook (e.g. `uint64 deadline` vs `uint256`) or a wrong poolId.

    function test_GoldenVectors_SwapIntentTypehashAndStructHash() public view {
        assertEq(hook.SWAP_INTENT_TYPEHASH(), 0x8a810234b39e82ee278c33707f49e8bbcd71c10a63e41787a69b1ff5dacb101e);

        bytes32 structHash = keccak256(
            abi.encode(
                hook.SWAP_INTENT_TYPEHASH(),
                bytes32(hex"1111111111111111111111111111111111111111111111111111111111111111"),
                bytes32(hex"2222222222222222222222222222222222222222222222222222222222222222"),
                address(0x1111111111111111111111111111111111111111),
                address(0x2222222222222222222222222222222222222222),
                uint256(5_000_000),
                uint256(4_950_000),
                uint256(12345),
                uint64(1_800_000_000),
                uint256(4663)
            )
        );
        assertEq(structHash, 0x7c39462fe4a11bb9e51a5fc423a4ebe909131faf8018b623d4ffe57e46c0dc43);
    }

    function test_GoldenVectors_DynamicFeePoolId() public pure {
        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(address(0x0000000000000000000000000000000000000001)),
            currency1: Currency.wrap(address(0x0000000000000000000000000000000000000002)),
            fee: 0x800000, // DYNAMIC_FEE_FLAG
            tickSpacing: 60,
            hooks: IHooks(address(0x00000000000000000000000000000000000000C0))
        });
        assertEq(PoolId.unwrap(key.toId()), 0xd2cfca575c78d9a2f24e51b38125bc67c29b841184fd0000e9b58c58681a6ad4);
    }

    // --- SEC-FIX-06: A passive Silver is downgraded to Bronze ---

    function test_SilverTier_PassiveMachine_IsBronzeInHook() public {
        vm.warp(vm.getBlockTimestamp() + 30 days);

        assertEq(uint8(registry.tierOf(machineId)), uint8(IMachineRegistry.Tier.Silver));
        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(IMachineRegistry.Tier.Bronze));
        assertEq(_lpFee(1), hook.FEE_BRONZE());
    }

    function test_SilverTier_ActiveMachine_StaysSilver() public {
        vm.warp(vm.getBlockTimestamp() + 30 days);
        _realSwap(1);

        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(IMachineRegistry.Tier.Silver));
        assertEq(_lpFee(2), hook.FEE_SILVER());
    }

    function test_SilverTier_ActivityWindowBoundary() public {
        vm.warp(vm.getBlockTimestamp() + 30 days);
        _realSwap(1);

        // Exactly 7 days after activity: still Silver
        vm.warp(vm.getBlockTimestamp() + 7 days);
        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(IMachineRegistry.Tier.Silver));

        // 1 second later: Bronze
        vm.warp(vm.getBlockTimestamp() + 1);
        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(IMachineRegistry.Tier.Bronze));
        assertEq(_lpFee(2), hook.FEE_BRONZE());

        // Active again: back to Silver
        _realSwap(3);
        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(IMachineRegistry.Tier.Silver));
    }

    function test_SilverTier_AttestedMachine_NotDowngraded() public {
        // New machine (< 30 days) with valid attestation -> Silver in the registry, stays Silver in the hook
        vm.prank(owner);
        registry.setAttestation(machineId, keccak256("hardware-attestation-heph"), true);

        assertEq(uint8(registry.tierOf(machineId)), uint8(IMachineRegistry.Tier.Silver));
        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(IMachineRegistry.Tier.Silver));
        assertEq(_lpFee(1), hook.FEE_SILVER());
    }

    function test_BronzeTier_StaysBronzeInHook() public {
        // The hook can only downgrade Silver; Bronze is never upgraded
        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(IMachineRegistry.Tier.Bronze));
    }

    function testFuzz_SilverTier_EffectiveTierFollowsActivityWindow(uint32 idle) public {
        vm.warp(vm.getBlockTimestamp() + 30 days);
        _realSwap(1);

        uint256 idleSeconds = bound(uint256(idle), 0, 60 days);
        vm.warp(vm.getBlockTimestamp() + idleSeconds);

        IMachineRegistry.Tier expected =
            idleSeconds <= hook.SILVER_ACTIVITY_WINDOW() ? IMachineRegistry.Tier.Silver : IMachineRegistry.Tier.Bronze;
        // After > 90 days of total registration without attestation, Gold is never reached (it needs attestation)
        assertEq(uint8(hook.effectiveTierOf(machineId)), uint8(expected));
    }

    // --- Anti-JIT Liquidity & LP Protection (SEC-ECO-02) ---

    function test_Hook_UnauthorizedLpReverted() public {
        address attacker = address(0xDEAD);
        ModifyLiquidityParams memory params =
            ModifyLiquidityParams({tickLower: -60, tickUpper: 60, liquidityDelta: 1000, salt: bytes32(0)});

        // An outsider (attacker) is rejected when adding liquidity to the HEPH pool
        vm.prank(address(poolManager));
        vm.expectRevert(IHephHook.UnauthorizedLp.selector);
        hook.beforeAddLiquidity(attacker, poolKey, params, "");

        // The attacker is rejected when removing liquidity
        vm.prank(address(poolManager));
        vm.expectRevert(IHephHook.UnauthorizedLp.selector);
        hook.beforeRemoveLiquidity(attacker, poolKey, params, "");
    }

    function test_Hook_AuthorizedLpSuccess() public {
        address authorizedLp = address(0x1122);
        ModifyLiquidityParams memory params =
            ModifyLiquidityParams({tickLower: -60, tickUpper: 60, liquidityDelta: 1000, salt: bytes32(0)});

        // LP authorization by the treasury
        vm.prank(treasury);
        hook.setAuthorizedLp(authorizedLp, true);
        assertTrue(hook.isAuthorizedLp(authorizedLp));

        // The authorized LP successfully calls beforeAddLiquidity
        vm.prank(address(poolManager));
        bytes4 selector = hook.beforeAddLiquidity(authorizedLp, poolKey, params, "");
        assertEq(selector, hook.beforeAddLiquidity.selector);
    }

    // --- Slippage Griefing Zero minAmountOut Protection (SEC-ECO-04) ---

    function test_Router_ZeroMinAmountOutReverts() public {
        IHephRouter.SwapRequest memory req = _buildSwapRequest(10e18, 0, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), 10e18);
        vm.expectRevert(IHephRouter.SlippageExceeded.selector);
        router.swap(req);
        vm.stopPrank();
    }

    // --- Canonical Uniswap v4 Negative Output Delta Convention (AUDIT-CTR-02) ---

    function test_RouterAndHook_Swap_CanonicalUniswapV4NegativeDelta() public {
        poolManager.setInvertDelta(true);

        uint128 amountIn = 10e18;
        uint128 minOut = 9.9e18;
        IHephRouter.SwapRequest memory req = _buildSwapRequest(amountIn, minOut, 1, signerPrivateKey);

        vm.startPrank(machineAccount);
        tokenIn.approve(address(router), amountIn);
        uint256 out = router.swap(req);
        vm.stopPrank();

        uint256 grossOut = 10e18;
        uint256 protocolFee = (grossOut * 500) / 1_000_000;
        uint256 expectedNet = grossOut - protocolFee;

        assertEq(out, expectedNet, "Net amount out mismatch under canonical Uniswap v4 negative delta");
        assertEq(usdg.balanceOf(machineAccount), expectedNet, "USDG balance mismatch under negative delta");

        // Verify the Talos policy consume spend is recorded exactly
        uint64 day = uint64(block.timestamp / 1 days);
        assertEq(registry.dailySpent(machineId, day), grossOut, "Daily spent mismatch in registry");
    }
}
