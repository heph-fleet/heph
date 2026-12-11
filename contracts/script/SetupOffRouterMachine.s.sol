// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HephAccountV2} from "../src/HephAccountV2.sol";
import {HephAccountFactoryV2} from "../src/HephAccountFactoryV2.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {SentinelGuardianModule} from "../src/SentinelGuardianModule.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {RobinhoodMainnet as Mainnet} from "./RobinhoodMainnet.sol";

/**
 * @title SetupOffRouterMachine
 * @notice Run by the operator: creates the machine account, registers it, allows only the
 *         OffRouter treasury within small limits, funds it and puts it under the Sentinel.
 *         Safe to run again: finished steps are skipped and the registration fee is paid once.
 *
 *         forge script script/SetupOffRouterMachine.s.sol --rpc-url robinhood_mainnet \
 *           --sig "run(address,address,address)" <factory> <operator> <sessionKeyAddress> \
 *           --account <operator keystore> --sender <operator> --broadcast
 */
contract SetupOffRouterMachine is Script {
    uint256 public constant SALT = 1;
    uint128 public constant PER_PAYMENT = 50_000; // 0.05 USDG
    uint128 public constant DAILY = 150_000; // 0.15 USDG
    uint256 public constant ACCOUNT_FLOAT = 200_000; // 0.20 USDG
    uint256 public constant CREDIT_TARGET = 500_000; // 0.50 USDG of gas credit
    uint256 public constant CREDIT_MINIMUM = 200_000;
    /// @dev What a stolen session key could cost at most: about four operations at 0.04 gwei.
    uint256 public constant GAS_BUDGET = 0.0001 ether;
    uint256 public constant GAS_BUDGET_MINIMUM = 0.00004 ether;
    uint256 public constant MAX_REGISTRATION_FEE = 2_000_000;
    uint256 public constant SESSION_DAYS = 14 days;

    error WrongFactory();
    error SessionKeyMustDiffer();
    error NotTheOperator(address registered);
    error FeeHigherThanExpected(uint256 fee);
    error AnotherGuardian(address guardian);

    function run(address factory, address operator, address sessionKey) external returns (HephAccountV2 account) {
        Mainnet.requireChain();
        Mainnet.requireRealKey(operator);
        Mainnet.requireRealKey(sessionKey);
        Mainnet.requireContracts();
        if (sessionKey == operator) revert SessionKeyMustDiffer();

        HephAccountFactoryV2 accounts = HephAccountFactoryV2(factory);
        if (
            factory.code.length == 0 || accounts.entryPoint() != Mainnet.ENTRY_POINT
                || accounts.registry() != Mainnet.REGISTRY || accounts.usdg() != Mainnet.USDG
                || accounts.paymaster() != Mainnet.PAYMASTER
        ) revert WrongFactory();

        MachineRegistry registry = MachineRegistry(Mainnet.REGISTRY);
        HephPaymaster paymaster = HephPaymaster(payable(Mainnet.PAYMASTER));
        SentinelGuardianModule sentinel = SentinelGuardianModule(Mainnet.SENTINEL);
        IERC20 usdg = IERC20(Mainnet.USDG);

        vm.startBroadcast(operator);

        // The session key is set afterwards, so the address does not depend on when this runs.
        account = accounts.createAccount(operator, address(0), 0, 0, SALT);

        bytes32 machineId = registry.machineIdOf(address(account));
        if (machineId == bytes32(0)) {
            uint256 fee = registry.registrationFee();
            if (fee > MAX_REGISTRATION_FEE) revert FeeHigherThanExpected(fee);
            if (fee > 0) usdg.approve(address(registry), fee);
            machineId = registry.registerMachine(
                address(account), sessionKey, bytes32(0), IMachineRegistry.SpendPolicy(PER_PAYMENT, DAILY, true)
            );
        } else {
            address registered = registry.getMachine(machineId).operator;
            if (registered != operator) revert NotTheOperator(registered);
        }

        if (account.sessionKey() != sessionKey || account.sessionKeyValidUntil() < block.timestamp + 1 days) {
            account.setSessionKey(sessionKey, uint48(block.timestamp + SESSION_DAYS), 0);
        }
        if (!account.isRecipient(Mainnet.OFFROUTER_TREASURY)) account.setRecipient(Mainnet.OFFROUTER_TREASURY, true);
        if (account.perPaymentLimit() != PER_PAYMENT || account.dailyLimit() != DAILY) {
            account.setPaymentLimits(PER_PAYMENT, DAILY);
        }

        if (account.sessionGasBudget() < GAS_BUDGET_MINIMUM) account.setSessionGasBudget(GAS_BUDGET);

        uint256 balance = usdg.balanceOf(address(account));
        if (balance < ACCOUNT_FLOAT) usdg.transfer(address(account), ACCOUNT_FLOAT - balance);

        uint256 credit = paymaster.creditOf(address(account));
        if (credit < CREDIT_MINIMUM) {
            usdg.approve(address(paymaster), CREDIT_TARGET - credit);
            paymaster.depositCredit(address(account), CREDIT_TARGET - credit);
        }

        // `guardianOf` covers every machine of the operator, so an existing choice is not replaced.
        address guardian = registry.guardianOf(operator);
        if (guardian == address(0)) registry.setGuardian(address(sentinel));
        else if (guardian != address(sentinel)) revert AnotherGuardian(guardian);
        if (!sentinel.isSentinelGuarded(machineId)) sentinel.setMachineGuarded(machineId, true);

        vm.stopBroadcast();

        console.log("Account:", address(account));
        console.log("Machine ID:");
        console.logBytes32(machineId);
        console.log("Session key valid until:", account.sessionKeyValidUntil());
        console.log("Session gas budget (wei):", account.sessionGasBudget());
    }
}
