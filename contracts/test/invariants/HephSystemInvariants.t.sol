// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {HephHandler, HandlerConfig, MockTestTokenInv, MockStakeInv, MockPoolManagerInv} from "./HephHandler.sol";
import {HephRouter} from "../../src/HephRouter.sol";
import {HephHook} from "../../src/HephHook.sol";
import {HephPaymaster} from "../../src/HephPaymaster.sol";
import {MachineRegistry} from "../../src/MachineRegistry.sol";
import {IMachineRegistry} from "../../src/interfaces/IMachineRegistry.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-hooks-public/src/utils/HookMiner.sol";

contract HephSystemInvariants is StdInvariant, Test {
    HephHandler public handler;

    MachineRegistry public registry;
    HephRouter public router;
    HephHook public hook;
    HephPaymaster public paymaster;
    MockStakeInv public stakeContract;
    MockPoolManagerInv public poolManager;
    MockTestTokenInv public tokenIn;
    MockTestTokenInv public usdg;

    address public owner = address(0xAA1);
    address public treasury = address(0xAA2);
    address public burnVault = address(0xAA3);
    address public operator = address(0xBB1);
    address public machineAccount = address(0xCC1);

    uint256 public signerPk = 0x516;
    address public machineSigner;

    bytes32 public machineId;
    PoolKey public poolKey;

    function setUp() public {
        vm.warp(1_700_000_000);

        machineSigner = vm.addr(signerPk);

        tokenIn = new MockTestTokenInv("Revenue Token", "REV");
        usdg = new MockTestTokenInv("USDG", "USDG");

        poolManager = new MockPoolManagerInv();

        vm.prank(owner);
        registry = new MachineRegistry(owner);

        stakeContract = new MockStakeInv();
        vm.prank(owner);
        registry.setStakeContract(address(stakeContract));

        // Sort currencies
        address c0 = address(tokenIn) < address(usdg) ? address(tokenIn) : address(usdg);
        address c1 = address(tokenIn) < address(usdg) ? address(usdg) : address(tokenIn);

        // Precompute Router address
        address routerAddress = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);

        // Mine Hook address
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

        router = new HephRouter(address(poolManager), address(registry), address(hook), address(usdg));

        poolManager.setHook(hook);

        vm.prank(owner);
        registry.setHook(address(hook));

        poolKey =
            PoolKey({currency0: Currency.wrap(c0), currency1: Currency.wrap(c1), fee: 0, tickSpacing: 60, hooks: hook});

        // Register default machine
        IMachineRegistry.SpendPolicy memory policy = IMachineRegistry.SpendPolicy({
            maxUsdgOutPerSwap: 50e18, // 50 USDG per swap
            dailyUsdgOutCap: 150e18, // 150 USDG per day
            enabled: true
        });

        vm.prank(operator);
        machineId =
            registry.registerMachine(machineAccount, machineSigner, keccak256("hardware-attestation-heph"), policy);

        // Allow input token
        vm.prank(operator);
        registry.setAssetAllowed(machineId, address(tokenIn), true);

        // Deploy Paymaster
        address mockEntryPoint = address(0xEEE7172);
        vm.prank(owner);
        paymaster = new HephPaymaster(mockEntryPoint, address(registry), address(usdg), treasury, owner);

        // Seed liquidity for poolManager
        usdg.mint(address(poolManager), 1_000_000e18);

        // Deploy handler and target it for invariants
        HandlerConfig memory cfg = HandlerConfig({
            registry: registry,
            router: router,
            hook: hook,
            paymaster: paymaster,
            stakeContract: stakeContract,
            poolManager: poolManager,
            tokenIn: tokenIn,
            usdg: usdg,
            owner: owner,
            operator: operator,
            machineAccount: machineAccount,
            treasury: treasury,
            burnVault: burnVault,
            signerPk: signerPk,
            machineId: machineId,
            poolKey: poolKey
        });

        handler = new HephHandler(cfg);

        targetContract(address(handler));
    }

    // --- Invariant 1: INV-08 Router Never Holds Funds ---
    function invariant_INV08_RouterNeverHoldsFunds() public view {
        assertEq(tokenIn.balanceOf(address(router)), 0, "INV-08: Router holds tokenIn");
        assertEq(usdg.balanceOf(address(router)), 0, "INV-08: Router holds USDG");
    }

    // --- Invariant 2: INV-03 Daily Spend Never Exceeds Daily Cap ---
    function invariant_INV03_DailySpendNeverExceedsCap() public view {
        uint64 day = uint64(block.timestamp / 1 days);
        uint256 spentToday = registry.dailySpent(machineId, day);
        IMachineRegistry.SpendPolicy memory policy = registry.getPolicy(machineId);

        if (policy.dailyUsdgOutCap > 0) {
            assertTrue(spentToday <= policy.dailyUsdgOutCap, "INV-03: daily spent exceeded cap");
        }
    }

    // --- Invariant 3: INV-05 Protocol Fees Split (80% Treasury, 20% BurnVault) ---
    function invariant_INV05_ProtocolFeesAccruedSplit() public view {
        uint256 treasuryBalance = usdg.balanceOf(treasury);
        assertEq(treasuryBalance, handler.ghostTotalTreasuryFees(), "INV-05: Treasury fee mismatch");
        uint256 burnVaultBalance = usdg.balanceOf(burnVault);
        assertEq(burnVaultBalance, handler.ghostTotalBurnFees(), "INV-05: BurnVault fee mismatch");
    }

    // --- Invariant 4: INV-10 Gold Tier Requires All Strict Criteria ---
    function invariant_INV10_GoldTierIntegrity() public view {
        IMachineRegistry.Tier tier = registry.tierOf(machineId);
        if (tier == IMachineRegistry.Tier.Gold) {
            IMachineRegistry.Machine memory m = registry.getMachine(machineId);
            assertTrue(m.attestationValid, "INV-10: Gold without valid attestation");
            assertTrue((block.timestamp - m.registeredAt) >= 90 days, "INV-10: Gold before 90 days");
            assertTrue(stakeContract.hasMinStakeGold(operator), "INV-10: Gold without operator stake");
        }
    }

    // --- Invariant 5: INV-11 Paymaster Credits Non-Negative ---
    function invariant_INV11_PaymasterCreditIntegrity() public view {
        uint256 credit = paymaster.creditOf(machineAccount);
        // creditOf is uint256 so cannot be negative, verify contract has sufficient USDG backing
        assertTrue(usdg.balanceOf(address(paymaster)) >= credit, "INV-11: USDG undercollateralized");
    }
}
