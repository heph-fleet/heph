// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {SentinelGuardianModule} from "../src/SentinelGuardianModule.sol";

/**
 * @title DeploySentinel
 * @notice Foundry deployment script for the HEPH Sentinel Guardian Module.
 *         Deploys SentinelGuardianModule, links it as guardian on MachineRegistry,
 *         and optionally opts in the reference machine (HEPH-REF-001).
 */
contract DeploySentinel is Script {
    address public constant CANONICAL_MAINNET_REGISTRY = 0x45A173603b6b71B307Ccf709Bd0fB0723F715b31;
    address public constant SAFE_MULTISIG_TREASURY = 0x883A333986124fBF2A66D9a2780a8B185a370D00;
    bytes32 public constant REF_001_ID = 0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e;

    function run() external returns (SentinelGuardianModule sentinel) {
        address deployer = msg.sender;

        address registryAddress = vm.envOr("REGISTRY_ADDRESS", CANONICAL_MAINNET_REGISTRY);
        address initialOwner = vm.envOr("SENTINEL_OWNER", deployer);
        address initialSentinel = vm.envOr("SENTINEL_TRIGGER_ADDRESS", deployer);

        // Mainnet safety guard: reject zero or dummy address on Robinhood Chain Mainnet (4663)
        if (block.chainid == 4663) {
            if (registryAddress == address(0)) {
                revert("Mainnet guard: REGISTRY_ADDRESS cannot be zero.");
            }
            if (initialOwner == address(0) || initialSentinel == address(0)) {
                revert("Mainnet guard: owner and sentinel trigger addresses must be non-zero.");
            }
        }

        console.log("=== Deploying HEPH Sentinel Guardian Module ===");
        console.log("Chain ID:", block.chainid);
        console.log("Deployer:", deployer);
        console.log("Registry Address:", registryAddress);
        console.log("Initial Owner:", initialOwner);
        console.log("Initial Sentinel Trigger:", initialSentinel);

        vm.startBroadcast();

        // 1. Deploy SentinelGuardianModule
        sentinel = new SentinelGuardianModule(registryAddress, initialOwner, initialSentinel);
        console.log("SentinelGuardianModule deployed at:", address(sentinel));

        // 2. Link Sentinel as authorized guardian on MachineRegistry
        try MachineRegistry(registryAddress).setGuardian(address(sentinel)) {
            console.log("MachineRegistry.setGuardian set successfully to:", address(sentinel));
        } catch {
            console.log("Info: MachineRegistry.setGuardian skipped or failed");
        }

        // 3. Opt in reference machine REF-001 if sender is its operator
        try sentinel.setMachineGuarded(REF_001_ID, true) {
            console.log("HEPH-REF-001 successfully opted in to Sentinel Guarding!");
        } catch {
            console.log("Info: setMachineGuarded for REF-001 skipped");
        }

        vm.stopBroadcast();

        console.log("=== Sentinel Deployment Complete ===");
    }
}
