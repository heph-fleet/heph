// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {HephRouter} from "../src/HephRouter.sol";
import {HephHook} from "../src/HephHook.sol";
import {BurnVault} from "../src/BurnVault.sol";
import {CreatorFeeSplitter} from "../src/CreatorFeeSplitter.sol";
import {HephStake} from "../src/HephStake.sol";
import {FleetSubscription} from "../src/FleetSubscription.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-hooks-public/src/utils/HookMiner.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/**
 * @title DeployExtensionsAndHook
 * @notice Stage 2 deployment script for HEPH on Mainnet/Testnet.
 *         Run AFTER the Team Lead launches the $HEPH token on Pons V2 and provides its official CA.
 *         Deploys BurnVault, CreatorFeeSplitter, HephStake, FleetSubscription, HephHook (Uniswap v4),
 *         HephRouter, wires all relationships to MachineRegistry, then transfers all
 *         ownership to the Safe Multisig Treasury.
 */
contract DeployExtensionsAndHook is Script {
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address internal constant DEFAULT_FOUNDRY_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    struct Stage2Addresses {
        address deployer;
        address poolManager;
        address registry;
        address paymaster;
        address usdg;
        address treasury;
        address hephToken;
        address slashingAuthority;
    }

    struct Stage2Contracts {
        BurnVault burnVault;
        CreatorFeeSplitter feeSplitter;
        HephStake stakeContract;
        FleetSubscription subscription;
        HephHook hook;
        HephRouter router;
    }

    function run() external returns (Stage2Contracts memory ext) {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        if (deployer == address(0) || deployer == DEFAULT_FOUNDRY_SENDER) {
            if (msg.sender != address(0) && msg.sender != DEFAULT_FOUNDRY_SENDER) {
                deployer = msg.sender;
            } else if (tx.origin != address(0) && tx.origin != DEFAULT_FOUNDRY_SENDER) {
                deployer = tx.origin;
            }
        }

        if (block.chainid != 31337 && deployer == DEFAULT_FOUNDRY_SENDER) {
            revert("Broadcaster mismatch: pass --sender <address> or set DEPLOYER_ADDRESS");
        }

        Stage2Addresses memory addrs = Stage2Addresses({
            deployer: deployer,
            poolManager: vm.envOr("POOL_MANAGER", address(0)),
            registry: vm.envOr("REGISTRY_ADDRESS", address(0)),
            paymaster: vm.envOr("PAYMASTER_ADDRESS", address(0)),
            usdg: vm.envOr("USDG_ADDRESS", address(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168)),
            treasury: vm.envOr("TREASURY_ADDRESS", address(0x883A333986124fBF2A66D9a2780a8B185a370D00)),
            hephToken: vm.envOr("HEPH_TOKEN_ADDRESS", address(0)),
            slashingAuthority: vm.envOr("SLASHING_AUTHORITY", address(0x883A333986124fBF2A66D9a2780a8B185a370D00))
        });

        // Mainnet guard: reject zero addresses, default private keys, and unauthorized deployers
        if (block.chainid != 31337 && block.chainid != 46630) {
            require(
                addrs.poolManager != address(0) && addrs.poolManager.code.length > 0,
                "Mainnet guard: POOL_MANAGER must be active"
            );
            require(
                addrs.registry != address(0) && addrs.registry.code.length > 0,
                "Mainnet guard: REGISTRY_ADDRESS must be active"
            );
            require(
                addrs.usdg != address(0) && addrs.usdg.code.length > 0, "Mainnet guard: USDG_ADDRESS must be active"
            );
            require(
                addrs.hephToken != address(0) && addrs.hephToken.code.length > 0,
                "Mainnet guard: HEPH_TOKEN_ADDRESS must be active on the chain"
            );
            require(
                addrs.treasury != address(0) && addrs.treasury.code.length > 0,
                "Mainnet guard: TREASURY_ADDRESS must be an active Safe multisig"
            );
            require(addrs.treasury != deployer, "Mainnet guard: TREASURY_ADDRESS must not be the deployer EOA");

            uint8 hephDec = IERC20Metadata(addrs.hephToken).decimals();
            require(hephDec == 18, "Mainnet guard: the $HEPH token must have exactly 18 decimals");
        }

        vm.startBroadcast(addrs.deployer);
        console.log("=== Starting Stage 2 Deployment: Extensions, Hook, & Wiring ===");
        console.log("Deployer:", addrs.deployer);
        console.log("$HEPH token (from the Team Lead):", addrs.hephToken);
        console.log("Safe Multisig Treasury:", addrs.treasury);

        // 1. Deploy BurnVault & Fee Splitter
        ext.burnVault = new BurnVault(addrs.hephToken, addrs.deployer);
        console.log("BurnVault deployed at:", address(ext.burnVault));

        ext.feeSplitter = new CreatorFeeSplitter(address(ext.burnVault), addrs.treasury);
        console.log("CreatorFeeSplitter deployed at:", address(ext.feeSplitter));

        // 2. Deploy HephStake
        ext.stakeContract =
            new HephStake(addrs.hephToken, address(ext.burnVault), addrs.slashingAuthority, addrs.deployer);
        console.log("HephStake deployed at:", address(ext.stakeContract));

        // 3. Deploy FleetSubscription
        ext.subscription = new FleetSubscription(addrs.usdg, address(ext.burnVault), addrs.treasury);
        console.log("FleetSubscription deployed at:", address(ext.subscription));

        // 4. Precompute Router address & Mine Hook CREATE2 Salt
        uint256 currentNonce = vm.getNonce(addrs.deployer);
        address routerAddress = vm.computeCreateAddress(addrs.deployer, currentNonce + 1);
        console.log("Precomputed HephRouter address at nonce", currentNonce + 1, ":", routerAddress);

        uint160 hookFlags = uint160(
            Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
                | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
        );
        bytes memory constructorArgs = abi.encode(
            IPoolManager(addrs.poolManager),
            routerAddress,
            addrs.registry,
            addrs.usdg,
            addrs.treasury,
            address(ext.burnVault)
        );

        console.log("Mining hook address with the CREATE2 proxy:", CREATE2_DEPLOYER);
        (, bytes32 salt) = HookMiner.find(CREATE2_DEPLOYER, hookFlags, type(HephHook).creationCode, constructorArgs);

        ext.hook = new HephHook{salt: salt}(
            IPoolManager(addrs.poolManager),
            routerAddress,
            addrs.registry,
            addrs.usdg,
            addrs.treasury,
            address(ext.burnVault)
        );
        console.log("HephHook deployed at (mined flags 0x0AC0):", address(ext.hook));

        ext.router = new HephRouter(addrs.poolManager, addrs.registry, address(ext.hook), addrs.usdg);
        require(address(ext.router) == routerAddress, "Router address mismatch");
        console.log("HephRouter deployed at:", address(ext.router));

        // 5. On-Chain Ecosystem Wiring to MachineRegistry
        MachineRegistry reg = MachineRegistry(addrs.registry);
        reg.setHook(address(ext.hook));
        console.log("Registry hook configured to:", address(ext.hook));

        reg.setStakeContract(address(ext.stakeContract));
        console.log("Registry stakeContract configured to:", address(ext.stakeContract));

        reg.setRegistrationConfig(addrs.usdg, addrs.treasury, address(ext.burnVault), 2 * 1e6);
        console.log("Registry registration fee updated to split 80% Treasury / 20% BurnVault");

        // 6. Transfer Ownership to the Safe Multisig Treasury (IMM-01)
        reg.transferOwnership(addrs.treasury);
        console.log("MachineRegistry ownership transferred to Treasury Multisig:", addrs.treasury);

        ext.burnVault.transferOwnership(addrs.treasury);
        console.log("BurnVault ownership transferred to Treasury Multisig:", addrs.treasury);

        ext.stakeContract.transferOwnership(addrs.treasury);
        console.log("HephStake ownership transferred to Treasury Multisig:", addrs.treasury);

        if (addrs.paymaster != address(0)) {
            HephPaymaster(payable(addrs.paymaster)).transferOwnership(addrs.treasury);
            console.log("HephPaymaster ownership transferred to Treasury Multisig:", addrs.treasury);
        }

        vm.stopBroadcast();
        console.log("=== Stage 2 Deployment & Ecosystem Wiring 100% Complete ===");
    }
}
