// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {AnamnesisAnchor} from "../src/AnamnesisAnchor.sol";
import {IAnamnesisAnchor} from "../src/interfaces/IAnamnesisAnchor.sol";

/**
 * @title DeployAnamnesisAnchor
 * @notice Foundry deployment script for HEPH v1.6 AnamnesisAnchor.
 *         Enforces Safe Multisig ownership on Robinhood Chain Mainnet (4663).
 */
contract DeployAnamnesisAnchor is Script {
    address public constant SAFE_MULTISIG_TREASURY = 0x883A333986124fBF2A66D9a2780a8B185a370D00;

    function run() external returns (AnamnesisAnchor anchorContract) {
        address deployer = msg.sender;

        address defaultOwner = block.chainid == 4663 ? SAFE_MULTISIG_TREASURY : deployer;
        address initialOwner = vm.envOr("ANAMNESIS_OWNER", defaultOwner);
        address anchorer = vm.envOr("ANAMNESIS_ANCHORER", address(0));

        // Mainnet guard: non-upgradeable anchor contract must be owned by HEPH Safe Multisig.
        if (block.chainid == 4663) {
            if (initialOwner == address(0)) {
                revert("Mainnet guard: ANAMNESIS_OWNER cannot be zero.");
            }
            if (initialOwner != SAFE_MULTISIG_TREASURY) {
                revert("Mainnet guard: initialOwner must be HEPH Safe Multisig (0x883A...0D00).");
            }
        }

        console.log("=== Deploying HEPH AnamnesisAnchor (v1.6) ===");
        console.log("Chain ID:", block.chainid);
        console.log("Deployer:", deployer);
        console.log("Owner:", initialOwner);
        console.log("Configured Anchorer:", anchorer);

        vm.startBroadcast();

        anchorContract = new AnamnesisAnchor(initialOwner);
        console.log("AnamnesisAnchor deployed at:", address(anchorContract));

        if (anchorer != address(0)) {
            if (initialOwner == deployer) {
                anchorContract.setAnchorer(anchorer, true);
                console.log("Anchorer enabled immediately by deployer owner:", anchorer);
            } else {
                bytes memory safeCalldata = abi.encodeCall(IAnamnesisAnchor.setAnchorer, (anchorer, true));
                console.log("Safe Multisig action required (Scenario A1):");
                console.log("  Target:", address(anchorContract));
                console.logBytes(safeCalldata);
            }
        }

        vm.stopBroadcast();

        console.log("=== AnamnesisAnchor Deployment Complete ===");
    }
}
