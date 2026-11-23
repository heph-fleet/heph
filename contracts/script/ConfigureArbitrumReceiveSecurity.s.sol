// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {ILayerZeroEndpointV2} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {SetConfigParam} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/IMessageLibManager.sol";
import {UlnConfig} from "@layerzerolabs/lz-evm-messagelib-v2/contracts/uln/UlnBase.sol";

/**
 * @title ConfigureArbitrumReceiveSecurity
 * @notice Configures explicit Multi-DVN security stack for HEPH PassportMirror on Arbitrum One Mainnet.
 */
contract ConfigureArbitrumReceiveSecurity is Script {
    address internal constant MIRROR = 0xbf1F9ea84820B619EdC58eD15304Eb22547fBC07;
    address internal constant LZ_ENDPOINT_ARBITRUM = 0x1a44076050125825900e736c501f859c50fE728c;
    address internal constant RECEIVE_ULN_302 = 0x7B9E184e07a6EE1aC23eAe0fe8D6Be2f663f05e6;

    uint32 internal constant ROBINHOOD_MAINNET_EID = 30416;

    // Official DVN addresses on Arbitrum One Mainnet (EID 30110)
    // Strictly ascending order:
    // 0x19670Df5E16bEa2ba9b9e68b48C054C5bAEa06B8 < 0x2f55C492897526677C5B68fb199ea31E2c126416
    address internal constant HORIZEN_DVN = 0x19670Df5E16bEa2ba9b9e68b48C054C5bAEa06B8;
    address internal constant LZ_LABS_DVN = 0x2f55C492897526677C5B68fb199ea31E2c126416;

    function run() external {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        vm.startBroadcast(deployer);

        ILayerZeroEndpointV2 endpoint = ILayerZeroEndpointV2(LZ_ENDPOINT_ARBITRUM);

        // ULN Config (Type 2): Must sort required DVNs in strictly ascending order
        address[] memory requiredDvns = new address[](2);
        requiredDvns[0] = HORIZEN_DVN;
        requiredDvns[1] = LZ_LABS_DVN;

        address[] memory optionalDvns = new address[](0);

        UlnConfig memory ulnConfig = UlnConfig({
            confirmations: 15,
            requiredDVNCount: 2,
            optionalDVNCount: 0,
            optionalDVNThreshold: 0,
            requiredDVNs: requiredDvns,
            optionalDVNs: optionalDvns
        });

        SetConfigParam[] memory params = new SetConfigParam[](1);
        params[0] = SetConfigParam({
            eid: ROBINHOOD_MAINNET_EID,
            configType: 2, // CONFIG_TYPE_ULN
            config: abi.encode(ulnConfig)
        });

        endpoint.setConfig(MIRROR, RECEIVE_ULN_302, params);
        console.log("==> LayerZero Multi-DVN Receive Stack configured on Arbitrum One Mainnet!");

        vm.stopBroadcast();
    }
}
