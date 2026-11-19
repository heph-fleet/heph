// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {PoolSeeder} from "../src/PoolSeeder.sol";
import {IHephHook} from "../src/interfaces/IHephHook.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/**
 * @title DeployMainnetPool
 * @notice Script kanonis inisialisasi pool Uniswap v4 HEPH + seed likuiditas awal (RDA-DEP-02).
 *
 * Supported flow:
 *  1. Deploy `PoolSeeder` (owner = deployer during setup, transferred to the treasury at the end).
 *  2. `initializePool` at the initial price SQRT_PRICE_X96 (skipped if the pool already exists).
 *  3. Authorize the seeder as LP if deployer == treasury (otherwise,
 *     the treasury multisig must authorize the seeder address first).
 *  4. `seed` the initial liquidity if SEED_LIQUIDITY=true (the payer must approve
 *     the seeder for both tokens before/during the broadcast).
 *  5. Transfer ownership of the seeder to the treasury multisig.
 *
 * Required env values (no dummy defaults):
 *  POOL_MANAGER, USDG_ADDRESS, REWARD_TOKEN_ADDRESS, HEPH_HOOK,
 *  TREASURY_ADDRESS, DEPLOYER_ADDRESS, SQRT_PRICE_X96,
 *  TICK_LOWER, TICK_UPPER, LIQUIDITY, SEED_LIQUIDITY (true/false)
 */
contract DeployMainnetPool is Script {
    using PoolIdLibrary for PoolKey;

    address internal constant DUMMY_1111 = address(0x1111111111111111111111111111111111111111);
    address internal constant DUMMY_2222 = address(0x2222222222222222222222222222222222222222);
    address internal constant DUMMY_3333 = address(0x3333333333333333333333333333333333333333);

    struct PoolConfig {
        address deployer;
        address poolManager;
        address usdg;
        address rewardToken;
        address hook;
        address treasury;
        uint160 sqrtPriceX96;
        int24 tickLower;
        int24 tickUpper;
        uint256 liquidity;
        bool seedLiquidity;
    }

    function run() external {
        PoolConfig memory cfg = _loadConfig();

        (Currency currency0, Currency currency1) = cfg.usdg < cfg.rewardToken
            ? (Currency.wrap(cfg.usdg), Currency.wrap(cfg.rewardToken))
            : (Currency.wrap(cfg.rewardToken), Currency.wrap(cfg.usdg));

        PoolKey memory key = PoolKey({
            currency0: currency0,
            currency1: currency1,
            fee: 0x800000, // DYNAMIC_FEE_FLAG: the fee is determined by HephHook per tier
            tickSpacing: 60,
            hooks: IHooks(cfg.hook)
        });
        require(address(key.hooks) == cfg.hook, "DeployMainnetPool: hook mismatch");

        vm.startBroadcast(cfg.deployer);
        console.log("=== Inisialisasi Pool HEPH ===");
        console.log("Chain ID:", block.chainid);
        console.log("PoolId:", uint256(PoolId.unwrap(key.toId())));

        PoolSeeder seeder = new PoolSeeder(cfg.poolManager, cfg.deployer);
        console.log("PoolSeeder deployed at:", address(seeder));

        try seeder.initializePool(key, cfg.sqrtPriceX96) returns (int24 tick) {
            console.log("Pool initialized at tick:");
            console.logInt(tick);
        } catch {
            console.log("Pool was already initialized, continuing to seeding.");
        }

        if (cfg.deployer == cfg.treasury) {
            IHephHook(cfg.hook).setAuthorizedLp(address(seeder), true);
            console.log("Seeder authorized as LP by the treasury.");
        } else {
            console.log("NOTE: deployer != treasury.");
            console.log("The treasury multisig must call setAuthorizedLp on HephHook for:");
            console.log(address(seeder));
            console.log("BEFORE running seeding with SEED_LIQUIDITY=true.");
        }

        if (cfg.seedLiquidity) {
            seeder.seed(key, cfg.tickLower, cfg.tickUpper, int256(cfg.liquidity), cfg.deployer, cfg.treasury);
            console.log("Initial liquidity seeded successfully.");
        }

        seeder.transferOwnership(cfg.treasury);
        console.log("PoolSeeder ownership transferred to the treasury.");

        vm.stopBroadcast();
        console.log("=== Pool HEPH Siap ===");
    }

    function _loadConfig() internal returns (PoolConfig memory cfg) {
        cfg.deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        cfg.poolManager = vm.envAddress("POOL_MANAGER");
        cfg.usdg = vm.envAddress("USDG_ADDRESS");
        cfg.rewardToken = vm.envAddress("REWARD_TOKEN_ADDRESS");
        cfg.hook = vm.envAddress("HEPH_HOOK");
        cfg.treasury = vm.envAddress("TREASURY_ADDRESS");
        cfg.sqrtPriceX96 = uint160(vm.envUint("SQRT_PRICE_X96"));
        int256 tickLowerRaw = vm.envInt("TICK_LOWER");
        int256 tickUpperRaw = vm.envInt("TICK_UPPER");
        if (tickLowerRaw < type(int24).min || tickUpperRaw > type(int24).max) {
            revert("DeployMainnetPool: tick is outside the int24 range.");
        }
        cfg.tickLower = int24(tickLowerRaw);
        cfg.tickUpper = int24(tickUpperRaw);
        cfg.liquidity = vm.envUint("LIQUIDITY");
        cfg.seedLiquidity = vm.envOr("SEED_LIQUIDITY", false);

        // --- Guard: no dummy/zero on any chain ---
        if (
            cfg.poolManager == address(0) || cfg.usdg == address(0) || cfg.rewardToken == address(0)
                || cfg.hook == address(0) || cfg.treasury == address(0)
        ) {
            revert("DeployMainnetPool: zero address detected. Fill in all official env addresses.");
        }
        if (
            cfg.poolManager == DUMMY_1111 || cfg.usdg == DUMMY_2222 || cfg.rewardToken == DUMMY_2222
                || cfg.rewardToken == DUMMY_3333
        ) {
            revert("DeployMainnetPool: dummy address detected. Fill in the official addresses.");
        }
        if (cfg.usdg == cfg.rewardToken) revert("DeployMainnetPool: USDG and the reward token must not be the same.");
        if (cfg.tickLower >= cfg.tickUpper) revert("DeployMainnetPool: TICK_LOWER must be < TICK_UPPER.");
        if (cfg.liquidity == 0) revert("DeployMainnetPool: LIQUIDITY must be > 0.");
        if (cfg.sqrtPriceX96 == 0) revert("DeployMainnetPool: SQRT_PRICE_X96 must be > 0.");
    }
}
