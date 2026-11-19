// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {MockUSDG} from "../src/mocks/MockUSDG.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {HephAccountFactory} from "../src/HephAccountFactory.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {HephRouter} from "../src/HephRouter.sol";
import {HephHook} from "../src/HephHook.sol";
import {BurnVault} from "../src/BurnVault.sol";
import {CreatorFeeSplitter} from "../src/CreatorFeeSplitter.sol";
import {HephStake} from "../src/HephStake.sol";
import {SurplusSweeper} from "../src/SurplusSweeper.sol";
import {FleetSubscription} from "../src/FleetSubscription.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-hooks-public/src/utils/HookMiner.sol";

/**
 * @title DeployTestnetWithMock
 * @notice All-in-one Foundry deployment script for Robinhood Chain Testnet (Chain ID 46630):
 *         1. Deploys MockUSDG with 6 decimals and a public faucet().
 *         2. Deploys the complete HEPH ecosystem (Registry, Paymaster, Sweeper,
 *            Hook, Router, BurnVault, Stake, etc.) wired to MockUSDG in a SINGLE broadcast.
 *         3. Configures on-chain relations (Registry fee, Hook, Stake).
 */
contract DeployTestnetWithMock is Script {
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address internal constant DEFAULT_FOUNDRY_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    struct DeploymentAddresses {
        address deployer;
        address entryPoint;
        address poolManager;
        address usdg;
        address treasury;
        address hephToken;
        address slashingAuthority;
    }

    struct EcosystemContracts {
        MockUSDG mockUsdg;
        BurnVault burnVault;
        CreatorFeeSplitter feeSplitter;
        MachineRegistry registry;
        HephAccountFactory accountFactory;
        HephPaymaster paymaster;
        HephStake stakeContract;
        SurplusSweeper sweeper;
        FleetSubscription subscription;
        HephHook hook;
        HephRouter router;
    }

    function run() external returns (EcosystemContracts memory eco) {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        if (deployer == address(0) || deployer == DEFAULT_FOUNDRY_SENDER) {
            if (msg.sender != address(0) && msg.sender != DEFAULT_FOUNDRY_SENDER) {
                deployer = msg.sender;
            } else if (tx.origin != address(0) && tx.origin != DEFAULT_FOUNDRY_SENDER) {
                deployer = tx.origin;
            }
        }

        DeploymentAddresses memory addrs = DeploymentAddresses({
            deployer: deployer,
            entryPoint: vm.envOr("ENTRY_POINT", address(0x0000000071727De22E5E9d8BAf0edAc6f37da032)),
            poolManager: vm.envOr("POOL_MANAGER", address(0x1111111111111111111111111111111111111111)),
            usdg: address(0),
            treasury: vm.envOr("TREASURY_ADDRESS", deployer),
            hephToken: vm.envOr("HEPH_TOKEN_ADDRESS", address(0x3333333333333333333333333333333333333333)),
            slashingAuthority: vm.envOr("SLASHING_AUTHORITY", deployer)
        });

        console.log("=================================================");
        console.log("  Starting HEPH Ecosystem + MockUSDG Deployment");
        console.log("  Deployer:", addrs.deployer);
        console.log("  Chain ID:", block.chainid);
        console.log("=================================================");

        vm.startBroadcast(addrs.deployer);

        // 1. Deploy MockUSDG
        eco.mockUsdg = new MockUSDG();
        addrs.usdg = address(eco.mockUsdg);
        console.log("[1/11] MockUSDG deployed at:", addrs.usdg);

        // 2. Deploy BurnVault & Fee Splitter
        eco.burnVault = new BurnVault(addrs.hephToken, addrs.deployer);
        console.log("[2/11] BurnVault deployed at:", address(eco.burnVault));

        eco.feeSplitter = new CreatorFeeSplitter(address(eco.burnVault), addrs.treasury);
        console.log("[3/11] CreatorFeeSplitter deployed at:", address(eco.feeSplitter));

        // 3. Deploy MachineRegistry & Account Abstraction
        eco.registry = new MachineRegistry(addrs.deployer);
        console.log("[4/11] MachineRegistry deployed at:", address(eco.registry));

        eco.accountFactory = new HephAccountFactory(addrs.entryPoint);
        console.log("[5/11] HephAccountFactory deployed at:", address(eco.accountFactory));

        eco.paymaster =
            new HephPaymaster(addrs.entryPoint, address(eco.registry), addrs.usdg, addrs.treasury, addrs.deployer);
        console.log("[6/11] HephPaymaster deployed at:", address(eco.paymaster));

        // 4. Deploy Staking, Sweeper, & Subscription
        eco.stakeContract =
            new HephStake(addrs.hephToken, address(eco.burnVault), addrs.slashingAuthority, addrs.deployer);
        console.log("[7/11] HephStake deployed at:", address(eco.stakeContract));

        eco.sweeper = new SurplusSweeper(address(eco.registry), addrs.usdg);
        console.log("[8/11] SurplusSweeper deployed at:", address(eco.sweeper));

        eco.subscription = new FleetSubscription(addrs.usdg, address(eco.burnVault), addrs.treasury);
        console.log("[9/11] FleetSubscription deployed at:", address(eco.subscription));

        // 5. Precompute Router address & Mine Hook CREATE2 Salt
        uint256 currentNonce = vm.getNonce(addrs.deployer);
        address routerAddress = vm.computeCreateAddress(addrs.deployer, currentNonce + 1);
        console.log("Precomputed HephRouter address at nonce", currentNonce + 1, ":", routerAddress);

        eco.hook = _deployHook(addrs, routerAddress, address(eco.registry), address(eco.burnVault));
        console.log("[10/11] HephHook deployed at (mined flags 0x0AC0):", address(eco.hook));

        eco.router = new HephRouter(addrs.poolManager, address(eco.registry), address(eco.hook), addrs.usdg);
        require(address(eco.router) == routerAddress, "Router address mismatch");
        console.log("[11/11] HephRouter deployed at:", address(eco.router));

        // 6. On-Chain Ecosystem Wiring
        eco.registry.setHook(address(eco.hook));
        console.log("Registry hook configured to:", address(eco.hook));

        eco.registry.setStakeContract(address(eco.stakeContract));
        console.log("Registry stakeContract configured to:", address(eco.stakeContract));

        // Set registration fee $2 USDG (6 decimals) split 80/20 (GAP-CTR-01)
        eco.registry.setRegistrationConfig(addrs.usdg, addrs.treasury, address(eco.burnVault), 2 * 1e6);
        console.log("Registry registration fee set to $2 USDG (80% Treasury, 20% BurnVault)");

        // 7. Transfer Ownership to the Safe Multisig Treasury if specified (IMM-01)
        if (addrs.treasury != addrs.deployer && addrs.treasury != address(0)) {
            eco.registry.transferOwnership(addrs.treasury);
            console.log("Registry ownership transferred to Treasury Multisig:", addrs.treasury);

            eco.burnVault.transferOwnership(addrs.treasury);
            console.log("BurnVault ownership transferred to Treasury Multisig:", addrs.treasury);

            eco.paymaster.transferOwnership(addrs.treasury);
            console.log("HephPaymaster ownership transferred to Treasury Multisig:", addrs.treasury);

            eco.stakeContract.transferOwnership(addrs.treasury);
            console.log("HephStake ownership transferred to Treasury Multisig:", addrs.treasury);
        }

        vm.stopBroadcast();
        console.log("=== HEPH Ecosystem + MockUSDG Deployment 100% Complete ===");
    }

    function _deployHook(
        DeploymentAddresses memory addrs,
        address routerAddress,
        address registryAddress,
        address burnVaultAddress
    ) internal returns (HephHook hook) {
        uint160 hookFlags = uint160(
            Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
                | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
        );
        bytes memory constructorArgs = abi.encode(
            IPoolManager(addrs.poolManager),
            routerAddress,
            registryAddress,
            addrs.usdg,
            addrs.treasury,
            burnVaultAddress
        );

        // Guard CREATE2 Deployer Proxy (IMM-07)
        if (CREATE2_DEPLOYER.code.length == 0) {
            console.log("CRITICAL ERROR: Arachnid CREATE2 Deployer Proxy (0x4e59b4...) does not exist on this chain.");
            revert("CREATE2 Deployer proxy missing on active chain");
        }

        console.log("Mining hook address with the CREATE2 proxy:", CREATE2_DEPLOYER);
        (, bytes32 salt) = HookMiner.find(CREATE2_DEPLOYER, hookFlags, type(HephHook).creationCode, constructorArgs);

        hook = new HephHook{salt: salt}(
            IPoolManager(addrs.poolManager),
            routerAddress,
            registryAddress,
            addrs.usdg,
            addrs.treasury,
            burnVaultAddress
        );
    }
}
