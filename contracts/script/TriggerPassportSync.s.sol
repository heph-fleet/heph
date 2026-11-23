// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {PassportBroadcaster} from "../src/omnichain/PassportBroadcaster.sol";
import {MessagingFee, MessagingReceipt} from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";

/**
 * @title TriggerPassportSync
 * @notice Live mainnet script to broadcast HEPH-REF-001 state across LayerZero V2 to Arbitrum One.
 */
contract TriggerPassportSync is Script {
    address internal constant BROADCASTER = 0xeB4de8502Ff34A150C966F9a9BBEE5DEe1e0CD29;
    uint32 internal constant ARBITRUM_ONE_EID = 30110;

    // HEPH-REF-001 machineId
    bytes32 internal constant MACHINE_ID = 0x3d3e122788f9ef4df923b71b39fea1b162bccc9a97386520290883feeaf4bc4e;
    bytes internal constant LZ_OPTIONS = hex"00030100110100000000000000000000000000030d40"; // 200,000 gas on Arbitrum One

    function run() external {
        address caller = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        PassportBroadcaster broadcaster = PassportBroadcaster(payable(BROADCASTER));

        MessagingFee memory fee = broadcaster.quote(MACHINE_ID, ARBITRUM_ONE_EID, LZ_OPTIONS, false);
        console.log("LayerZero Native Fee Quote (ETH):", fee.nativeFee);

        vm.startBroadcast(caller);
        MessagingReceipt memory receipt =
            broadcaster.sync{value: fee.nativeFee}(MACHINE_ID, ARBITRUM_ONE_EID, LZ_OPTIONS);
        console.log("==> Cross-chain Broadcast Emitted!");
        console.log("    GUID:");
        console.logBytes32(receipt.guid);
        console.log("    Nonce:", receipt.nonce);
        vm.stopBroadcast();
    }
}
