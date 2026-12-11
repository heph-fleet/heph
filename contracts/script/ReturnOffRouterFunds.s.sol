// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HephAccountV2} from "../src/HephAccountV2.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {RobinhoodMainnet as Mainnet} from "./RobinhoodMainnet.sol";

/**
 * @title ReturnOffRouterFunds
 * @notice Brings a machine account's money back to its owner. Run by the owner, in two parts
 *         because the paymaster makes a credit withdrawal wait. Every destination is the owner,
 *         so no address is typed. Safe to run again.
 *
 *         forge script script/ReturnOffRouterFunds.s.sol --rpc-url robinhood_mainnet \
 *           --sig "start(address,address)" <account> <operator> \
 *           --account <operator keystore> --sender <operator> --broadcast
 *         ... after 15 minutes, the same with --sig "finish(address,address)".
 */
contract ReturnOffRouterFunds is Script {
    error NotTheOwner(address owner);

    /// @notice Stops the machine's key, moves the account's USDG out and asks for the gas credit.
    function start(address account, address operator) external {
        HephAccountV2 machine = _check(account, operator);
        IERC20 usdg = IERC20(Mainnet.USDG);
        HephPaymaster paymaster = HephPaymaster(payable(Mainnet.PAYMASTER));
        uint256 balance = usdg.balanceOf(account);
        uint256 credit = paymaster.creditOf(account);

        vm.startBroadcast(operator);
        if (machine.sessionKey() != address(0)) machine.revokeSessionKey();
        if (balance > 0) machine.execute(Mainnet.USDG, 0, abi.encodeCall(usdg.transfer, (operator, balance)));
        if (credit > 0) paymaster.requestWithdrawCredit(account, credit);
        vm.stopBroadcast();

        console.log("USDG returned from the account (units):", balance);
        console.log("Gas credit requested (units):", credit);
        if (credit > 0) console.log("Run finish() 15 minutes from now.");
    }

    /// @notice Collects the requested gas credit.
    function finish(address account, address operator) external {
        _check(account, operator);
        HephPaymaster paymaster = HephPaymaster(payable(Mainnet.PAYMASTER));
        uint256 before = IERC20(Mainnet.USDG).balanceOf(operator);

        vm.startBroadcast(operator);
        paymaster.executeWithdrawCredit(account, operator);
        vm.stopBroadcast();

        console.log("Gas credit returned (units):", IERC20(Mainnet.USDG).balanceOf(operator) - before);
    }

    function _check(address account, address operator) private view returns (HephAccountV2 machine) {
        Mainnet.requireChain();
        Mainnet.requireRealKey(operator);
        machine = HephAccountV2(payable(account));
        address owner = machine.owner();
        if (owner != operator) revert NotTheOwner(owner);
    }
}
