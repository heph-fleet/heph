// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {ILayerZeroEndpointV2} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";
import {SetConfigParam} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/IMessageLibManager.sol";
import {ExecutorConfig} from "@layerzerolabs/lz-evm-messagelib-v2/contracts/SendLibBase.sol";
import {UlnConfig} from "@layerzerolabs/lz-evm-messagelib-v2/contracts/uln/UlnBase.sol";

/**
 * @title ConfigureLayerZeroSecurity
 * @notice Configures explicit Multi-DVN and Executor security stack for HEPH PassportBroadcaster on Robinhood Chain Mainnet.
 */
contract ConfigureLayerZeroSecurity is Script {
    address internal constant BROADCASTER = 0xeB4de8502Ff34A150C966F9a9BBEE5DEe1e0CD29;
    address internal constant LZ_ENDPOINT_ROBINHOOD = 0x6F475642a6e85809B1c36Fa62763669b1b48DD5B;
    address internal constant SEND_ULN_302 = 0xC39161c743D0307EB9BCc9FEF03eeb9Dc4802de7;

    uint32 internal constant ARBITRUM_ONE_EID = 30110;

    // Official DVN & Executor addresses on Robinhood Chain Mainnet (EID 30416)
    address internal constant EXECUTOR = 0x4208D6E27538189bB48E603D6123A94b8Abe0A0b;
    address internal constant HORIZEN_DVN = 0x1258A278519c7f4bd997a9c3BFd4Aa802a028D89;
    address internal constant LZ_LABS_DVN = 0xd01ae6905d48315f7bE10C7330aeCF8360Ef5b12;

    function run() external {
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        vm.startBroadcast(deployer);

        ILayerZeroEndpointV2 endpoint = ILayerZeroEndpointV2(LZ_ENDPOINT_ROBINHOOD);

        // 1. Executor Config (Type 1)
        ExecutorConfig memory execConfig = ExecutorConfig({maxMessageSize: 10000, executor: EXECUTOR});

        // 2. ULN Config (Type 2): Must sort required DVNs in strictly ascending order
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

        SetConfigParam[] memory params = new SetConfigParam[](2);
        params[0] = SetConfigParam({
            eid: ARBITRUM_ONE_EID,
            configType: 1, // CONFIG_TYPE_EXECUTOR
            config: abi.encode(execConfig)
        });
        params[1] = SetConfigParam({
            eid: ARBITRUM_ONE_EID,
            configType: 2, // CONFIG_TYPE_ULN
            config: abi.encode(ulnConfig)
        });

        endpoint.setConfig(BROADCASTER, SEND_ULN_302, params);
        console.log("==> LayerZero Multi-DVN & Executor configured on Robinhood Mainnet!");

        vm.stopBroadcast();
    }
}
