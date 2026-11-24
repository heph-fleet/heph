// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {HephAccountFactory} from "../src/HephAccountFactory.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {SurplusSweeper} from "../src/SurplusSweeper.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/**
 * @title DeployCore
 * @notice Stage 1 deployment script for the core HEPH infrastructure on Mainnet/Testnet.
 *         Deploys MachineRegistry, HephAccountFactory, HephPaymaster, and SurplusSweeper
 *         before the Team Lead launches the $HEPH token on Pons V2.
 */
contract DeployCore is Script {
    address internal constant DEFAULT_FOUNDRY_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    struct CoreAddresses {
        address deployer;
        address entryPoint;
        address usdg;
        address treasury;
    }

    struct CoreContracts {
        MachineRegistry registry;
        HephAccountFactory accountFactory;
        HephPaymaster paymaster;
        SurplusSweeper sweeper;
    }

    function run() external returns (CoreContracts memory core) {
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

        CoreAddresses memory addrs = CoreAddresses({
            deployer: deployer,
            entryPoint: vm.envOr("ENTRY_POINT", address(0x0000000071727De22E5E9d8BAf0edAc6f37da032)),
            usdg: vm.envOr("USDG_ADDRESS", address(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168)),
            treasury: vm.envOr("TREASURY_ADDRESS", address(0x883A333986124fBF2A66D9a2780a8B185a370D00))
        });

        // Mainnet guard: reject zero addresses, default private keys, and unauthorized deployers
        if (block.chainid != 31337 && block.chainid != 46630) {
            if (addrs.usdg == address(0) || addrs.treasury == address(0) || addrs.entryPoint == address(0)) {
                revert("Mainnet guard: zero address detected.");
            }
            if (addrs.usdg.code.length == 0) {
                revert("Mainnet guard: USDG_ADDRESS has no active bytecode on this chain.");
            }
            if (addrs.entryPoint.code.length == 0) {
                revert("Mainnet guard: ENTRY_POINT has no active bytecode on this chain.");
            }
            if (addrs.treasury == deployer) {
                revert("Mainnet guard: TREASURY_ADDRESS must not be the deployer EOA. Use a Safe multisig.");
            }
            if (addrs.treasury.code.length == 0) {
                revert("Mainnet guard: TREASURY_ADDRESS is not deployed on this chain.");
            }
        }

        vm.startBroadcast(addrs.deployer);
        console.log("=== Starting Stage 1 Deployment: Core HEPH Infrastructure ===");
        console.log("Deployer:", addrs.deployer);
        console.log("Chain ID:", block.chainid);
        console.log("USDG (Paxos Global Dollar):", addrs.usdg);
        console.log("Safe Multisig Treasury:", addrs.treasury);
        console.log("EntryPoint v0.7:", addrs.entryPoint);

        // 1. Deploy MachineRegistry
        // Ownership is temporarily held by the deployer for Stage 2 configuration (Hook & Staking)
        core.registry = new MachineRegistry(addrs.deployer);
        console.log("MachineRegistry deployed at:", address(core.registry));

        // 2. Deploy HephAccountFactory
        core.accountFactory = new HephAccountFactory(addrs.entryPoint);
        console.log("HephAccountFactory deployed at:", address(core.accountFactory));

        // 3. Deploy HephPaymaster
        core.paymaster =
            new HephPaymaster(addrs.entryPoint, address(core.registry), addrs.usdg, addrs.treasury, addrs.deployer);
        console.log("HephPaymaster deployed at:", address(core.paymaster));

        // 4. Deploy SurplusSweeper
        core.sweeper = new SurplusSweeper(address(core.registry), addrs.usdg);
        console.log("SurplusSweeper deployed at:", address(core.sweeper));

        // 5. Initial $2 USDG registration fee setup (100% temporarily to the Treasury until BurnVault is active)
        core.registry.setRegistrationConfig(addrs.usdg, addrs.treasury, address(0), 2 * 1e6);
        console.log("MachineRegistry: Initial registration fee configured ($2 USDG -> Treasury)");

        vm.stopBroadcast();
        console.log("=== Stage 1 (Core Infrastructure) Deployment Complete ===");
        console.log("Next step: the Team Lead launches the $HEPH token on Pons V2.");
    }
}
