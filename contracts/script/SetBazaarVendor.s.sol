// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script, console} from "forge-std/Script.sol";
import {HephAccountV3} from "../src/HephAccountV3.sol";
import {RobinhoodMainnet as Mainnet} from "./RobinhoodMainnet.sol";

/**
 * @title SetBazaarVendor
 * @notice Run by the operator: enables a vendor, changes its limits, or disables it with zeros.
 *
 *         forge script script/SetBazaarVendor.s.sol --rpc-url robinhood_mainnet \
 *           --sig "run(address,string,address,uint256,uint256)" \
 *           <account> <vendorId> <recipient> <perPayment> <daily> \
 *           --account <operator keystore> --sender <operator> --broadcast
 */
contract SetBazaarVendor is Script {
    error VendorIdTooLongOrEmpty();
    error NotTheOwner(address owner);

    function run(address payable account, string calldata id, address recipient, uint256 perPayment, uint256 daily)
        external
    {
        Mainnet.requireChain();
        if (bytes(id).length == 0 || bytes(id).length > 32) revert VendorIdTooLongOrEmpty();
        // The id as text, padded on the right, as `vendorKey` in `shared/bazaar.ts`.
        bytes32 vendorId = bytes32(bytes(id));
        HephAccountV3 machine = HephAccountV3(account);
        address owner = machine.owner();
        if (msg.sender != owner) revert NotTheOwner(owner);

        vm.startBroadcast(owner);
        (uint256 oldPerPayment, uint256 oldDaily) = machine.vendorLimits(vendorId);
        // A disabled vendor needs no new address.
        if (daily > 0 && machine.vendorOf(recipient) != vendorId) {
            machine.setVendorRecipient(vendorId, recipient, true);
        }
        if (oldPerPayment != perPayment || oldDaily != daily) machine.setVendor(vendorId, perPayment, daily);
        vm.stopBroadcast();

        console.log("Per payment:", perPayment);
        console.log("Daily:", daily);
        console.log("Allocated to all vendors:", machine.allocatedDaily());
    }
}
