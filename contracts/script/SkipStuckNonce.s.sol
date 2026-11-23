// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {ILayerZeroEndpointV2} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";

/**
 * @title SkipStuckNonce
 * @notice Skips stuck/unverified initial test nonce (Nonce 1) on Arbitrum One Endpoint
 *         so verified Nonce 2 can execute immediately.
 */
contract SkipStuckNonce is Script {
    address internal constant MIRROR = 0xbf1F9ea84820B619EdC58eD15304Eb22547fBC07;
    address internal constant LZ_ENDPOINT_ARBITRUM = 0x1a44076050125825900e736c501f859c50fE728c;
    bytes32 internal constant BROADCASTER_B32 = 0x000000000000000000000000eb4de8502ff34a150c966f9a9bbee5dee1e0cd29;
    uint32 internal constant ROBINHOOD_MAINNET_EID = 30416;

    function run() external {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        vm.startBroadcast(deployer);

        ILayerZeroEndpointV2 endpoint = ILayerZeroEndpointV2(LZ_ENDPOINT_ARBITRUM);

        // Skip unverified initial test nonce (Nonce 1)
        endpoint.skip(MIRROR, ROBINHOOD_MAINNET_EID, BROADCASTER_B32, 1);
        console.log("==> Nonce 1 successfully skipped on Arbitrum One Endpoint!");

        vm.stopBroadcast();
    }
}
