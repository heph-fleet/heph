// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {MockUSDG} from "../src/mocks/MockUSDG.sol";

/**
 * @title DeployMockUSDG
 * @notice Standalone Foundry script to deploy MockUSDG on testnet.
 */
contract DeployMockUSDG is Script {
    address internal constant DEFAULT_FOUNDRY_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    function run() external returns (MockUSDG usdg) {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        if (deployer == address(0) || deployer == DEFAULT_FOUNDRY_SENDER) {
            if (msg.sender != address(0) && msg.sender != DEFAULT_FOUNDRY_SENDER) {
                deployer = msg.sender;
            } else if (tx.origin != address(0) && tx.origin != DEFAULT_FOUNDRY_SENDER) {
                deployer = tx.origin;
            }
        }

        vm.startBroadcast(deployer);
        usdg = new MockUSDG();
        console.log("MockUSDG deployed at:", address(usdg));
        vm.stopBroadcast();
    }
}
