// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-hooks-public/src/utils/HookMiner.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {HephAccountFactory} from "../src/HephAccountFactory.sol";
import {HephHook} from "../src/HephHook.sol";
import {HephRouter} from "../src/HephRouter.sol";
import {PoolSeeder} from "../src/PoolSeeder.sol";
import {MockUSDG} from "../src/mocks/MockUSDG.sol";
import {MockERC20} from "../test/utils/MockERC20.sol";

/**
 * @title LocalSdkFixture
 * @notice LOCAL ANVIL fixture to test the SDKs (Python/TypeScript) against real HEPH contracts:
 *         real Uniswap v4 PoolManager, HephHook (mined flag address), HephRouter, MachineRegistry,
 *         HephAccountFactory, a dynamic-fee pool that has been given liquidity, and one Machine Account
 *         registered with the SDK's session key.
 *
 *         NOT a production deploy script. It rejects chains other than Anvil 31337, and uses the Anvil test keys
 *         passed through env. Prerequisites (done by the test harness via `anvil_setCode`):
 *         EntryPoint v0.7 at the canonical address and the Arachnid CREATE2 proxy.
 */
contract LocalSdkFixture is Script {
    using PoolIdLibrary for PoolKey;

    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address internal constant ENTRY_POINT = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;
    uint160 internal constant SQRT_PRICE_1_1 = 79228162514264337593543950336; // 2**96
    uint256 internal constant LIQUIDITY = 1e15;
    int24 internal constant TICK_LOWER = -887220; // multiple of tickSpacing 60
    int24 internal constant TICK_UPPER = 887220;

    struct Fixture {
        address deployer;
        address operator;
        address manager;
        address usdg;
        address revenue;
        address registry;
        address factory;
        address hook;
        address router;
        address seeder;
        address account;
        bytes32 machineId;
        bytes32 poolId;
    }

    function run() external {
        require(block.chainid == 31337, "LocalSdkFixture: local Anvil only (31337)");
        require(ENTRY_POINT.code.length > 0, "LocalSdkFixture: install EntryPoint v0.7 via anvil_setCode");
        require(CREATE2_DEPLOYER.code.length > 0, "LocalSdkFixture: install the CREATE2 proxy via anvil_setCode");

        uint256 deployerPk = vm.envUint("DEPLOYER_PK");
        uint256 operatorPk = vm.envUint("OPERATOR_PK");
        address machineKey = vm.envAddress("MACHINE_SESSION_KEY");

        Fixture memory f;
        f.deployer = vm.addr(deployerPk);
        f.operator = vm.addr(operatorPk);

        vm.startBroadcast(deployerPk);
        _deployCore(f);
        _deployHookAndRouter(f);
        _seedPool(f);
        f.account = address(HephAccountFactory(f.factory).createAccount(f.operator, machineKey, 0, 0, 1));
        MockERC20(f.revenue).mint(f.account, 1e18);
        vm.stopBroadcast();

        // Registration is done by the OPERATOR (operator = msg.sender in MachineRegistry).
        vm.startBroadcast(operatorPk);
        _registerMachine(f, machineKey);
        vm.stopBroadcast();

        _print(f);
    }

    function _deployCore(Fixture memory f) internal {
        f.manager = vm.deployCode("PoolManager.sol:PoolManager", abi.encode(f.deployer));
        f.usdg = address(new MockUSDG());
        f.revenue = address(new MockERC20("Revenue Token", "REV", 18));
        f.registry = address(new MachineRegistry(f.deployer));
        f.factory = address(new HephAccountFactory(ENTRY_POINT));
    }

    function _deployHookAndRouter(Fixture memory f) internal {
        // Treasury = deployer (local). BurnVault = dummy address receiving protocol fees.
        address burnVault = address(0xB0B0);
        address routerAddress = vm.computeCreateAddress(f.deployer, vm.getNonce(f.deployer) + 1);
        uint160 hookFlags = uint160(
            Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
                | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
        );
        bytes memory ctorArgs =
            abi.encode(IPoolManager(f.manager), routerAddress, f.registry, f.usdg, f.deployer, burnVault);
        (, bytes32 salt) = HookMiner.find(CREATE2_DEPLOYER, hookFlags, type(HephHook).creationCode, ctorArgs);

        f.hook = address(
            new HephHook{salt: salt}(IPoolManager(f.manager), routerAddress, f.registry, f.usdg, f.deployer, burnVault)
        );
        f.router = address(new HephRouter(f.manager, f.registry, f.hook, f.usdg));
        require(f.router == routerAddress, "LocalSdkFixture: router address does not match the prediction");
        MachineRegistry(f.registry).setHook(f.hook);
    }

    function _seedPool(Fixture memory f) internal {
        // Dynamic-fee pool (0x800000), tickSpacing 60, initial 1:1 price (raw units) + full-range liquidity.
        PoolSeeder seeder = new PoolSeeder(f.manager, f.deployer);
        f.seeder = address(seeder);
        HephHook(f.hook).setAuthorizedLp(f.seeder, true);

        PoolKey memory key = _poolKey(f);
        f.poolId = PoolId.unwrap(key.toId());
        seeder.initializePool(key, SQRT_PRICE_1_1);

        MockUSDG(f.usdg).mint(f.deployer, LIQUIDITY * 2);
        MockERC20(f.revenue).mint(f.deployer, LIQUIDITY * 2);
        MockUSDG(f.usdg).approve(f.seeder, type(uint256).max);
        MockERC20(f.revenue).approve(f.seeder, type(uint256).max);
        seeder.seed(key, TICK_LOWER, TICK_UPPER, int256(LIQUIDITY), f.deployer, f.deployer);
    }

    function _poolKey(Fixture memory f) internal pure returns (PoolKey memory) {
        (address c0, address c1) = f.usdg < f.revenue ? (f.usdg, f.revenue) : (f.revenue, f.usdg);
        return PoolKey({
            currency0: Currency.wrap(c0),
            currency1: Currency.wrap(c1),
            fee: 0x800000,
            tickSpacing: 60,
            hooks: IHooks(f.hook)
        });
    }

    function _registerMachine(Fixture memory f, address machineKey) internal {
        IMachineRegistry.SpendPolicy memory policy =
            IMachineRegistry.SpendPolicy({maxUsdgOutPerSwap: 1e12, dailyUsdgOutCap: 1e13, enabled: true});
        f.machineId = MachineRegistry(f.registry).registerMachine(f.account, machineKey, bytes32(0), policy);
        MachineRegistry(f.registry).setAssetAllowed(f.machineId, f.revenue, true);
    }

    function _print(Fixture memory f) internal pure {
        console.log("FIXTURE|deployer|", f.deployer);
        console.log("FIXTURE|operator|", f.operator);
        console.log("FIXTURE|manager|", f.manager);
        console.log("FIXTURE|usdg|", f.usdg);
        console.log("FIXTURE|revenue|", f.revenue);
        console.log("FIXTURE|registry|", f.registry);
        console.log("FIXTURE|factory|", f.factory);
        console.log("FIXTURE|hook|", f.hook);
        console.log("FIXTURE|router|", f.router);
        console.log("FIXTURE|account|", f.account);
        console.log("FIXTURE|machineId|", vm.toString(f.machineId));
        console.log("FIXTURE|poolId|", vm.toString(f.poolId));
    }
}
