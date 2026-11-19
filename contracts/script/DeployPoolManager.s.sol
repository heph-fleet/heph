// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";

/**
 * @title DeployPoolManager
 * @notice Deployment script for the Uniswap v4 PoolManager on Robinhood Chain Mainnet / Testnet.
 *         Deploys the canonical PoolManager instance with the initial owner set to the Safe Multisig Treasury.
 */
contract DeployPoolManager is Script {
    address internal constant DEFAULT_FOUNDRY_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    function run() external returns (PoolManager manager) {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        if (deployer == address(0) || deployer == DEFAULT_FOUNDRY_SENDER) {
            if (msg.sender != address(0) && msg.sender != DEFAULT_FOUNDRY_SENDER) {
                deployer = msg.sender;
            } else if (tx.origin != address(0) && tx.origin != DEFAULT_FOUNDRY_SENDER) {
                deployer = tx.origin;
            }
        }

        address treasury = vm.envOr("TREASURY_ADDRESS", address(0x883A333986124fBF2A66D9a2780a8B185a370D00));

        if (block.chainid != 31337 && block.chainid != 46630) {
            require(treasury != address(0), "Mainnet guard: TREASURY_ADDRESS must not be zero");
            require(
                treasury != deployer,
                "Mainnet guard: TREASURY_ADDRESS must not be the deployer EOA (use a Safe multisig)"
            );
            require(treasury.code.length > 0, "Mainnet guard: TREASURY_ADDRESS is not deployed on the chain");
        }

        vm.startBroadcast(deployer);
        console.log("=== Starting Uniswap v4 PoolManager Deployment ===");
        console.log("Deployer:", deployer);
        console.log("Chain ID:", block.chainid);
        console.log("Treasury (Initial Owner):", treasury);

        manager = new PoolManager(treasury);
        console.log("PoolManager deployed successfully at:", address(manager));

        vm.stopBroadcast();
    }
}
