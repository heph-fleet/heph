// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script, console} from "forge-std/Script.sol";
import {HephAccountFactoryV2} from "../src/HephAccountFactoryV2.sol";
import {RobinhoodMainnet} from "./RobinhoodMainnet.sol";

/**
 * @title DeployAccountV2
 * @notice Deploys `HephAccountFactoryV2` against the canonical contracts. The factory has no owner.
 *
 *         forge script script/DeployAccountV2.s.sol --rpc-url robinhood_mainnet \
 *           --account <keystore> --sender <address> --broadcast
 */
contract DeployAccountV2 is Script {
    function run() external returns (HephAccountFactoryV2 factory) {
        return deploy(msg.sender);
    }

    function deploy(address deployer) public returns (HephAccountFactoryV2 factory) {
        RobinhoodMainnet.requireChain();
        RobinhoodMainnet.requireRealKey(deployer);
        RobinhoodMainnet.requireContracts();

        vm.startBroadcast(deployer);
        factory = new HephAccountFactoryV2(
            RobinhoodMainnet.ENTRY_POINT, RobinhoodMainnet.REGISTRY, RobinhoodMainnet.USDG, RobinhoodMainnet.PAYMASTER
        );
        vm.stopBroadcast();

        console.log("HephAccountFactoryV2:", address(factory));
    }
}
