// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephAccountV3} from "../src/HephAccountV3.sol";
import {HephAccountFactoryV3} from "../src/HephAccountFactoryV3.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {MockUSDG} from "../src/mocks/MockUSDG.sol";
import {PackedUserOperation} from "../src/interfaces/erc4337/PackedUserOperation.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

contract HephAccountV3Test is Test {
    uint256 constant OWNER_PK = 0xA11CE;
    uint256 constant SESSION_PK = 0xB0B;
    uint256 constant STRANGER_PK = 0xBAD;

    address owner = vm.addr(OWNER_PK);
    address session = vm.addr(SESSION_PK);
    address stranger = vm.addr(STRANGER_PK);
    address entryPoint = makeAddr("entryPoint");
    address paymaster = makeAddr("paymaster");
    address vendor = makeAddr("vendor");

    MachineRegistry registry;
    MockUSDG usdg;
    HephAccountFactoryV3 factory;
    HephAccountV3 account;
    bytes32 machineId;
    uint48 validUntil;

    bytes32 constant TEXEL = "texel";
    bytes32 constant OTHER_VENDOR = "other-vendor";
    address vendorB = makeAddr("vendorB");

    uint256 constant PER_PAYMENT = 50_000;
    uint256 constant DAILY = 150_000;
    uint256 constant BUDGET = 1 ether;

    function setUp() public {
        vm.warp(1_796_000_000);
        registry = new MachineRegistry(address(this));
        usdg = new MockUSDG();
        factory = new HephAccountFactoryV3(entryPoint, address(registry), address(usdg), paymaster);
        validUntil = uint48(block.timestamp + 20 days);
        account = factory.createAccount(owner, session, validUntil, 0, 1);
        usdg.mint(address(account), 10_000_000);

        vm.startPrank(owner);
        account.setDailyLimit(DAILY);
        account.setVendor(TEXEL, PER_PAYMENT, DAILY);
        account.setVendorRecipient(TEXEL, vendor, true);
        account.setSessionGasBudget(BUDGET);
        machineId = registry.registerMachine(
            address(account),
            session,
            bytes32(0),
            IMachineRegistry.SpendPolicy(uint128(PER_PAYMENT), uint128(DAILY), true)
        );
        vm.stopPrank();
    }

    // --- helpers ---

    function _op(bytes memory callData, uint256 pk, bytes memory paymasterData, bytes32 hash)
        internal
        view
        returns (PackedUserOperation memory op)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, MessageHashUtils.toEthSignedMessageHash(hash));
        op.sender = address(account);
        op.callData = callData;
        op.paymasterAndData = paymasterData;
        op.signature = abi.encodePacked(r, s, v);
    }

    function _validate(bytes memory callData, uint256 pk) internal returns (uint256) {
        bytes32 hash = keccak256(callData);
        PackedUserOperation memory op = _op(callData, pk, abi.encodePacked(paymaster, uint256(0)), hash);
        vm.prank(entryPoint);
        return account.validateUserOp(op, hash, 0);
    }

    function _payData(address to, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeCall(HephAccountV3.pay, (to, amount));
    }

    function _pay(address to, uint256 amount) internal {
        vm.prank(entryPoint);
        account.pay(to, amount);
    }

    /// @dev An operation with the gas settings of a real one, signed with `pk`.
    function _gasOp(uint256 pk, uint128 maxFee, uint256 preVerificationGas)
        internal
        view
        returns (PackedUserOperation memory op, bytes32 hash)
    {
        hash = keccak256(abi.encode(pk, maxFee, preVerificationGas));
        op = _op(_payData(vendor, 1), pk, abi.encodePacked(paymaster, uint128(120_000), uint128(80_000)), hash);
        op.accountGasLimits = bytes32((uint256(150_000) << 128) | 140_000);
        op.preVerificationGas = preVerificationGas;
        op.gasFees = bytes32((uint256(7) << 128) | maxFee);
    }

    function _sendGasOp(uint256 pk, uint128 maxFee, uint256 preVerificationGas) internal returns (uint256) {
        (PackedUserOperation memory op, bytes32 hash) = _gasOp(pk, maxFee, preVerificationGas);
        vm.prank(entryPoint);
        return account.validateUserOp(op, hash, 0);
    }

    // --- the session key's gas budget ---

    function test_GasBudgetTakesTheLargestPossibleCost() public {
        _sendGasOp(SESSION_PK, 1 gwei, 60_000);
        uint256 cost = (150_000 + 140_000 + 120_000 + 80_000 + 60_000) * 1 gwei;
        assertEq(account.sessionGasBudget(), BUDGET - cost);
    }

    function test_GasBudgetStopsAnExpensiveOperation() public {
        uint256 cost = (490_000 + 60_000) * uint256(1 gwei);
        vm.prank(owner);
        account.setSessionGasBudget(cost - 1);
        (PackedUserOperation memory op, bytes32 hash) = _gasOp(SESSION_PK, 1 gwei, 60_000);
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.GasBudgetExceeded.selector, cost, cost - 1));
        account.validateUserOp(op, hash, 0);
        assertEq(account.sessionGasBudget(), cost - 1);

        vm.prank(owner);
        account.setSessionGasBudget(cost);
        _sendGasOp(SESSION_PK, 1 gwei, 60_000);
        assertEq(account.sessionGasBudget(), 0);
    }

    function testFuzz_GasBudgetIsNeverOverdrawn(uint128 maxFee, uint64 preVerificationGas) public {
        (PackedUserOperation memory op, bytes32 hash) = _gasOp(SESSION_PK, maxFee, preVerificationGas);
        uint256 gas = 490_000 + uint256(preVerificationGas);
        bool fits = uint256(maxFee) <= BUDGET / gas;
        vm.prank(entryPoint);
        try account.validateUserOp(op, hash, 0) {
            assertTrue(fits, "an operation beyond the budget passed");
            assertEq(account.sessionGasBudget(), BUDGET - gas * maxFee);
        } catch {
            assertFalse(fits, "an affordable operation was refused");
            assertEq(account.sessionGasBudget(), BUDGET);
        }
    }

    function test_OwnerAndStrangerDoNotUseTheBudget() public {
        assertEq(uint160(_sendGasOp(OWNER_PK, 100 ether, 60_000)), 0);
        assertEq(uint160(_sendGasOp(STRANGER_PK, 1 gwei, 60_000)), 1);
        assertEq(account.sessionGasBudget(), BUDGET);
    }

    function test_OnlyTheOwnerSetsTheBudget() public {
        vm.prank(session);
        vm.expectRevert(HephAccountV3.NotOwner.selector);
        account.setSessionGasBudget(type(uint256).max);
        vm.prank(entryPoint);
        vm.expectRevert(HephAccountV3.NotOwner.selector);
        account.setSessionGasBudget(type(uint256).max);
    }

    function test_RevokingTheKeyEmptiesTheBudget() public {
        vm.prank(owner);
        account.revokeSessionKey();
        assertEq(account.sessionGasBudget(), 0);
    }

    function test_NewAccountHasNoGasBudget() public {
        HephAccountV3 fresh = factory.createAccount(owner, session, validUntil, 0, 9);
        assertEq(fresh.sessionGasBudget(), 0);
    }

    // --- vendors ---

    /// @dev A second vendor with its own smaller limits, taken out of the account's daily total.
    function _addSecondVendor() internal {
        vm.startPrank(owner);
        account.setVendor(TEXEL, PER_PAYMENT, 100_000);
        account.setVendor(OTHER_VENDOR, 20_000, 50_000);
        account.setVendorRecipient(OTHER_VENDOR, vendorB, true);
        vm.stopPrank();
    }

    /// @dev Z1: with no vendor enabled, nothing can be paid.
    function test_NoVendorMeansNoPayment() public {
        HephAccountV3 fresh = factory.createAccount(owner, session, validUntil, 0, 11);
        usdg.mint(address(fresh), 100);
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.RecipientNotAllowed.selector, vendor));
        fresh.pay(vendor, 1);
    }

    /// @dev Z4: each vendor has its own per-payment and daily limits.
    function test_VendorLimitsHold() public {
        _addSecondVendor();
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.AmountOutsideLimit.selector, 20_001, 20_000));
        this.validateExternal(_payData(vendorB, 20_001), SESSION_PK);
        _pay(vendorB, 20_000);
        _pay(vendorB, 20_000);
        vm.expectRevert(
            abi.encodeWithSelector(
                HephAccountV3.VendorDailyLimitExceeded.selector, OTHER_VENDOR, 40_000, 20_000, 50_000
            )
        );
        _pay(vendorB, 20_000);
        vm.warp(block.timestamp + 1 days);
        _pay(vendorB, 20_000);
    }

    /// @dev Z6: one vendor cannot use what another has left.
    function test_VendorCannotUseAnotherVendorsAllowance() public {
        _addSecondVendor();
        _pay(vendorB, 20_000);
        _pay(vendorB, 20_000);
        _pay(vendorB, 10_000);
        vm.expectRevert(
            abi.encodeWithSelector(HephAccountV3.VendorDailyLimitExceeded.selector, OTHER_VENDOR, 50_000, 1, 50_000)
        );
        _pay(vendorB, 1);
        _pay(vendor, PER_PAYMENT);
        assertEq(account.vendorPaidOnDay(TEXEL, block.timestamp / 1 days), PER_PAYMENT);
        assertEq(account.paidOnDay(block.timestamp / 1 days), 2 * PER_PAYMENT);
    }

    function test_AllocationStaysWithinTheDailyTotal() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.AllocationExceedsDailyLimit.selector, DAILY + 1, DAILY));
        account.setVendor(OTHER_VENDOR, 1, 1);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.AllocationExceedsDailyLimit.selector, DAILY, DAILY - 1));
        account.setDailyLimit(DAILY - 1);
        account.setVendor(TEXEL, 0, 0);
        account.setDailyLimit(0);
        assertEq(account.allocatedDaily(), 0);
        vm.stopPrank();
    }

    /// @dev The account's total still holds when the owner moves allowance during a day.
    function test_ReallocationDoesNotRaiseTheDaysTotal() public {
        _pay(vendor, PER_PAYMENT);
        _pay(vendor, PER_PAYMENT);
        vm.startPrank(owner);
        account.setVendor(TEXEL, 0, 0);
        account.setVendor(OTHER_VENDOR, PER_PAYMENT, DAILY);
        account.setVendorRecipient(OTHER_VENDOR, vendorB, true);
        vm.stopPrank();
        _pay(vendorB, PER_PAYMENT);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.DailyLimitExceeded.selector, DAILY, 1, DAILY));
        _pay(vendorB, 1);
    }

    /// @dev Z8: lowering or disabling a vendor takes effect at once.
    function test_DisabledVendorCannotBePaidAndKeepsTodaysSpend() public {
        _pay(vendor, PER_PAYMENT);
        vm.prank(owner);
        account.setVendor(TEXEL, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.AmountOutsideLimit.selector, 1, 0));
        _pay(vendor, 1);
        vm.prank(owner);
        account.setVendor(TEXEL, PER_PAYMENT, PER_PAYMENT);
        vm.expectRevert(
            abi.encodeWithSelector(HephAccountV3.VendorDailyLimitExceeded.selector, TEXEL, PER_PAYMENT, 1, PER_PAYMENT)
        );
        _pay(vendor, 1);
    }

    function test_AnAddressBelongsToOneVendor() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.RecipientTaken.selector, vendor, TEXEL));
        account.setVendorRecipient(OTHER_VENDOR, vendor, true);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.RecipientTaken.selector, vendor, TEXEL));
        account.setVendorRecipient(OTHER_VENDOR, vendor, false);
        account.setVendorRecipient(TEXEL, vendorB, true);
        account.setVendorRecipient(TEXEL, vendor, false);
        account.setVendorRecipient(OTHER_VENDOR, vendor, true);
        assertEq(account.vendorOf(vendor), OTHER_VENDOR);
        assertEq(account.vendorOf(vendorB), TEXEL);
        vm.stopPrank();
    }

    function test_PaymentRecordsTheVendor() public {
        uint256 day = block.timestamp / 1 days;
        vm.expectEmit(address(account));
        emit HephAccountV3.Paid(vendor, 7, day, 7);
        vm.expectEmit(address(account));
        emit HephAccountV3.VendorPaid(TEXEL, vendor, 7, day, 7);
        _pay(vendor, 7);
    }

    // --- review: edge cases and abuse ---

    function test_ZeroAddressesAreRefused() public {
        vm.startPrank(owner);
        vm.expectRevert(HephAccountV3.ZeroAddress.selector);
        account.setSessionKey(address(0), validUntil, 0);
        vm.expectRevert(HephAccountV3.ZeroAddress.selector);
        account.transferOwnership(address(0));
        vm.expectRevert(HephAccountV3.ZeroAddress.selector);
        account.execute(address(0), 0, "");
        vm.stopPrank();
        vm.expectRevert(HephAccountV3.ZeroAddress.selector);
        new HephAccountV3(address(0), address(registry), address(usdg), paymaster, owner, session, validUntil, 0);
    }

    function test_AccountReceivesEth() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(account).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(account).balance, 1 ether);
    }

    /// @dev The account itself is not the owner: settings cannot be changed through `execute`.
    function test_SettingsCannotBeChangedThroughTheAccount() public {
        bytes memory data = abi.encodeCall(HephAccountV3.setVendor, (TEXEL, DAILY, DAILY));
        vm.prank(entryPoint);
        vm.expectRevert(HephAccountV3.NotOwner.selector);
        account.execute(address(account), 0, data);
    }

    /// @dev Known property: enabling a vendor again brings its listed addresses back.
    function test_EnablingAgainRestoresListedAddresses() public {
        vm.startPrank(owner);
        account.setVendor(TEXEL, 0, 0);
        account.setVendor(TEXEL, PER_PAYMENT, DAILY);
        vm.stopPrank();
        _pay(vendor, 1);
    }

    /// @dev Known property: days are UTC days, so two full days' worth fits around midnight.
    function test_LimitsAreCountedPerUtcDay() public {
        vm.warp((block.timestamp / 1 days + 1) * 1 days - 1);
        for (uint256 i = 0; i < 3; i++) {
            _pay(vendor, PER_PAYMENT);
        }
        vm.warp(block.timestamp + 1);
        _pay(vendor, PER_PAYMENT);
        assertEq(usdg.balanceOf(vendor), DAILY + PER_PAYMENT);
    }

    /// @dev Known property of the registry: whoever registers an address first holds it. The
    ///      account then never pays, the owner keeps the funds, and a new salt gives a new account.
    function test_RegisteringFirstBlocksPaymentsButNotTheOwner() public {
        HephAccountV3 other = factory.createAccount(owner, session, validUntil, 0, 21);
        usdg.mint(address(other), 100);
        vm.prank(stranger);
        registry.registerMachine(address(other), stranger, bytes32(0), IMachineRegistry.SpendPolicy(10, 10, true));
        vm.startPrank(owner);
        vm.expectRevert(IMachineRegistry.AccountAlreadyRegistered.selector);
        registry.registerMachine(address(other), session, bytes32(0), IMachineRegistry.SpendPolicy(10, 10, true));
        other.execute(address(usdg), 0, abi.encodeCall(usdg.transfer, (owner, 100)));
        vm.stopPrank();
        assertEq(usdg.balanceOf(owner), 100);
    }

    // --- what the session key may do ---

    function test_SessionKeyPaysAnAllowedRecipient() public {
        uint256 data = _validate(_payData(vendor, PER_PAYMENT), SESSION_PK);
        assertEq(uint160(data), 0, "signature accepted");
        assertEq(uint48(data >> 160), validUntil);
        _pay(vendor, PER_PAYMENT);
        assertEq(usdg.balanceOf(vendor), PER_PAYMENT);
        assertEq(account.paidOnDay(block.timestamp / 1 days), PER_PAYMENT);
    }

    function test_SessionKeyCannotPayAnotherRecipient() public {
        bytes memory data = _payData(stranger, 1);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.RecipientNotAllowed.selector, stranger));
        this.validateExternal(data, SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.RecipientNotAllowed.selector, stranger));
        _pay(stranger, 1);
    }

    function test_SessionKeyCannotExceedThePaymentLimit() public {
        for (uint256 i = 0; i < 2; i++) {
            uint256 amount = i == 0 ? PER_PAYMENT + 1 : 0;
            vm.expectRevert(abi.encodeWithSelector(HephAccountV3.AmountOutsideLimit.selector, amount, PER_PAYMENT));
            this.validateExternal(_payData(vendor, amount), SESSION_PK);
        }
    }

    function test_DailyLimitHoldsAndResetsTheNextDay() public {
        _pay(vendor, PER_PAYMENT);
        _pay(vendor, PER_PAYMENT);
        _pay(vendor, PER_PAYMENT);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.DailyLimitExceeded.selector, DAILY, 1, DAILY));
        _pay(vendor, 1);
        vm.warp(block.timestamp + 1 days);
        _pay(vendor, PER_PAYMENT);
        assertEq(usdg.balanceOf(vendor), DAILY + PER_PAYMENT);
    }

    function test_SessionKeyCannotCallAnythingElse() public {
        address[] memory dests = new address[](0);
        uint256[] memory values = new uint256[](0);
        bytes[] memory datas = new bytes[](0);
        bytes[6] memory calls = [
            abi.encodeCall(HephAccountV3.execute, (address(usdg), 0, abi.encodeCall(usdg.transfer, (vendor, 1)))),
            abi.encodeCall(HephAccountV3.executeBatch, (dests, values, datas)),
            abi.encodeCall(HephAccountV3.setVendorRecipient, (TEXEL, stranger, true)),
            abi.encodeCall(usdg.approve, (stranger, type(uint256).max)),
            bytes(""),
            bytes.concat(_payData(vendor, 1), bytes1(0))
        ];
        for (uint256 i = 0; i < calls.length; i++) {
            vm.expectRevert(HephAccountV3.SessionKeyCanOnlyPay.selector);
            this.validateExternal(calls[i], SESSION_PK);
        }
    }

    function test_SessionKeyNeedsThePaymaster() public {
        bytes memory data = _payData(vendor, 1);
        bytes32 hash = keccak256(data);
        bytes[3] memory sponsors = [bytes(""), abi.encodePacked(stranger), abi.encodePacked(bytes10(0))];
        for (uint256 i = 0; i < sponsors.length; i++) {
            PackedUserOperation memory op = _op(data, SESSION_PK, sponsors[i], hash);
            vm.prank(entryPoint);
            vm.expectRevert(HephAccountV3.PaymasterRequired.selector);
            account.validateUserOp(op, hash, 0);
        }
    }

    function test_FrozenMachineCannotPay() public {
        vm.prank(owner);
        registry.freezeMachine(machineId);
        vm.expectRevert(HephAccountV3.MachineFrozen.selector);
        _pay(vendor, 1);
        vm.prank(owner);
        registry.unfreezeMachine(machineId);
        _pay(vendor, 1);
    }

    function test_FrozenFleetCannotPay() public {
        vm.prank(owner);
        registry.freezeFleet(owner);
        vm.expectRevert(HephAccountV3.MachineFrozen.selector);
        _pay(vendor, 1);
    }

    function test_UnregisteredAccountCannotPay() public {
        HephAccountV3 other = factory.createAccount(owner, session, validUntil, 0, 2);
        usdg.mint(address(other), 100);
        vm.startPrank(owner);
        other.setDailyLimit(10);
        other.setVendor(TEXEL, 10, 10);
        other.setVendorRecipient(TEXEL, vendor, true);
        vm.stopPrank();
        vm.prank(entryPoint);
        vm.expectRevert(HephAccountV3.MachineNotRegistered.selector);
        other.pay(vendor, 1);
    }

    function test_RegistrationByAnotherWalletDoesNotCount() public {
        HephAccountV3 other = factory.createAccount(owner, session, validUntil, 0, 6);
        usdg.mint(address(other), 100);
        vm.startPrank(owner);
        other.setDailyLimit(10);
        other.setVendor(TEXEL, 10, 10);
        other.setVendorRecipient(TEXEL, vendor, true);
        vm.stopPrank();
        vm.prank(stranger);
        registry.registerMachine(address(other), stranger, bytes32(0), IMachineRegistry.SpendPolicy(10, 10, true));
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.RegisteredByAnother.selector, stranger));
        other.pay(vendor, 1);
    }

    function test_NewAccountAllowsNothing() public {
        HephAccountV3 fresh = factory.createAccount(owner, session, validUntil, 0, 3);
        assertEq(fresh.dailyLimit(), 0);
        assertEq(fresh.allocatedDaily(), 0);
        assertEq(fresh.vendorOf(vendor), bytes32(0));
    }

    function test_OnlyTheEntryPointPaysAndValidates() public {
        vm.prank(session);
        vm.expectRevert(HephAccountV3.NotEntryPoint.selector);
        account.pay(vendor, 1);
        vm.prank(owner);
        vm.expectRevert(HephAccountV3.NotEntryPoint.selector);
        account.pay(vendor, 1);
        PackedUserOperation memory op;
        vm.expectRevert(HephAccountV3.NotEntryPoint.selector);
        account.validateUserOp(op, bytes32(0), 0);
    }

    function test_StrangerAndRevokedKeyAreRefused() public {
        assertEq(_validate(_payData(vendor, 1), STRANGER_PK), 1);
        vm.prank(owner);
        account.revokeSessionKey();
        assertEq(_validate(_payData(vendor, 1), SESSION_PK), 1);
    }

    function test_MalformedSignatureFails() public {
        PackedUserOperation memory op;
        op.signature = hex"1234";
        vm.prank(entryPoint);
        assertEq(account.validateUserOp(op, bytes32(0), 0), 1);
    }

    // --- the owner ---

    function test_OwnerOperationMayDoAnythingAndPaysItsPrefund() public {
        bytes memory data =
            abi.encodeCall(HephAccountV3.execute, (address(usdg), 0, abi.encodeCall(usdg.transfer, (stranger, 5))));
        bytes32 hash = keccak256(data);
        PackedUserOperation memory op = _op(data, OWNER_PK, "", hash);
        vm.deal(address(account), 1 ether);
        vm.prank(entryPoint);
        assertEq(account.validateUserOp(op, hash, 0.1 ether), 0);
        assertEq(entryPoint.balance, 0.1 ether);
        vm.prank(entryPoint);
        account.execute(address(usdg), 0, abi.encodeCall(usdg.transfer, (stranger, 5)));
        assertEq(usdg.balanceOf(stranger), 5);
    }

    function test_OwnerRecoversFundsWhileFrozen() public {
        vm.startPrank(owner);
        registry.freezeMachine(machineId);
        account.execute(address(usdg), 0, abi.encodeCall(usdg.transfer, (owner, 10_000_000)));
        vm.stopPrank();
        assertEq(usdg.balanceOf(owner), 10_000_000);
    }

    function test_OnlyTheOwnerChangesSettings() public {
        address[2] memory others = [session, entryPoint];
        for (uint256 i = 0; i < others.length; i++) {
            vm.startPrank(others[i]);
            vm.expectRevert(HephAccountV3.NotOwner.selector);
            account.setVendorRecipient(TEXEL, stranger, true);
            vm.expectRevert(HephAccountV3.NotOwner.selector);
            account.setVendor(TEXEL, 1, 1);
            vm.expectRevert(HephAccountV3.NotOwner.selector);
            account.setDailyLimit(type(uint256).max);
            vm.expectRevert(HephAccountV3.NotOwner.selector);
            account.setSessionKey(stranger, validUntil, 0);
            vm.expectRevert(HephAccountV3.NotOwner.selector);
            account.revokeSessionKey();
            vm.expectRevert(HephAccountV3.NotOwner.selector);
            account.transferOwnership(stranger);
            vm.stopPrank();
        }
        vm.prank(stranger);
        vm.expectRevert(HephAccountV3.NotAuthorized.selector);
        account.execute(address(usdg), 0, "");
    }

    function test_BadSettingsAreRefused() public {
        vm.startPrank(owner);
        address[3] memory bad = [address(0), address(account), address(usdg)];
        for (uint256 i = 0; i < bad.length; i++) {
            vm.expectRevert(HephAccountV3.InvalidRecipient.selector);
            account.setVendorRecipient(TEXEL, bad[i], true);
        }
        vm.expectRevert(HephAccountV3.InvalidVendor.selector);
        account.setVendor(bytes32(0), 1, 1);
        vm.expectRevert(HephAccountV3.InvalidVendor.selector);
        account.setVendorRecipient(bytes32(0), stranger, true);
        vm.expectRevert(HephAccountV3.InvalidRecipient.selector);
        account.setVendorRecipient(TEXEL, stranger, false);
        vm.expectRevert(HephAccountV3.InvalidLimits.selector);
        account.setVendor(TEXEL, 2, 1);
        vm.expectRevert(HephAccountV3.InvalidLimits.selector);
        account.setVendor(TEXEL, 0, 1);
        vm.expectRevert(HephAccountV3.InvalidSessionKey.selector);
        account.setSessionKey(owner, validUntil, 0);
        uint48 tooLong = uint48(block.timestamp + 30 days + 1);
        vm.expectRevert(HephAccountV3.InvalidSessionPeriod.selector);
        account.setSessionKey(stranger, tooLong, 0);
        vm.expectRevert(HephAccountV3.InvalidSessionPeriod.selector);
        account.setSessionKey(stranger, 0, 0);
        vm.expectRevert(HephAccountV3.InvalidSessionPeriod.selector);
        account.setSessionKey(stranger, validUntil, validUntil);
        vm.stopPrank();
    }

    function test_CreationRefusesAnEndlessSessionKey() public {
        vm.expectRevert(HephAccountV3.InvalidSessionPeriod.selector);
        factory.createAccount(owner, session, 0, 0, 4);
    }

    function test_NewOwnerEndsTheSessionKey() public {
        vm.prank(owner);
        account.transferOwnership(stranger);
        assertEq(account.owner(), stranger);
        assertEq(account.sessionKey(), address(0));
    }

    /// @dev The registration stays with the old operator, so a new owner's session key cannot pay.
    function test_NewOwnerCannotPayThroughTheOldRegistration() public {
        vm.startPrank(owner);
        account.transferOwnership(stranger);
        vm.stopPrank();
        vm.startPrank(stranger);
        account.setSessionKey(session, validUntil, 0);
        account.setSessionGasBudget(BUDGET);
        vm.stopPrank();
        vm.prank(entryPoint);
        vm.expectRevert(abi.encodeWithSelector(HephAccountV3.RegisteredByAnother.selector, owner));
        account.pay(vendor, 1);
    }

    function test_OwnerRunsABatchAndMismatchedArraysAreRefused() public {
        address[] memory dests = new address[](2);
        uint256[] memory values = new uint256[](2);
        bytes[] memory datas = new bytes[](2);
        for (uint256 i = 0; i < 2; i++) {
            dests[i] = address(usdg);
            datas[i] = abi.encodeCall(usdg.transfer, (vendor, 10));
        }
        vm.prank(owner);
        account.executeBatch(dests, values, datas);
        assertEq(usdg.balanceOf(vendor), 20);

        vm.prank(owner);
        vm.expectRevert(HephAccountV3.ArrayLengthMismatch.selector);
        account.executeBatch(dests, new uint256[](1), datas);
        vm.prank(session);
        vm.expectRevert(HephAccountV3.NotAuthorized.selector);
        account.executeBatch(dests, values, datas);
    }

    function test_FailedOwnerCallKeepsItsReason() public {
        vm.prank(owner);
        vm.expectPartialRevert(bytes4(keccak256("ERC20InsufficientBalance(address,uint256,uint256)")));
        account.execute(address(usdg), 0, abi.encodeCall(usdg.transfer, (owner, type(uint256).max)));
    }

    // --- ERC-1271 ---

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_OwnerSignsInForTheAccount() public view {
        bytes32 hash = keccak256("sign in");
        bytes memory signature = _sign(OWNER_PK, account.messageDigest(hash));
        assertEq(account.isValidSignature(hash, signature), IERC1271.isValidSignature.selector);
    }

    function test_SignatureIsRefusedFromOthersAndInOtherForms() public {
        bytes32 hash = keccak256("sign in");
        bytes4 invalid = 0xffffffff;
        assertEq(account.isValidSignature(hash, _sign(SESSION_PK, account.messageDigest(hash))), invalid);
        assertEq(account.isValidSignature(hash, _sign(STRANGER_PK, account.messageDigest(hash))), invalid);
        // A plain signature over the hash, such as a permit, is not accepted.
        assertEq(account.isValidSignature(hash, _sign(OWNER_PK, hash)), invalid);
        assertEq(account.isValidSignature(hash, hex"00"), invalid);
        // Nor is a signature made for another account of the same owner.
        HephAccountV3 other = factory.createAccount(owner, session, validUntil, 0, 5);
        assertEq(account.isValidSignature(hash, _sign(OWNER_PK, other.messageDigest(hash))), invalid);
        // Nor one over a different message.
        bytes memory signature = _sign(OWNER_PK, account.messageDigest(hash));
        assertEq(account.isValidSignature(keccak256("other"), signature), invalid);
    }

    // --- factory ---

    function test_FactoryAddressIsPredictableAndStable() public {
        address predicted = factory.getAddress(owner, session, validUntil, 0, 9);
        HephAccountV3 created = factory.createAccount(owner, session, validUntil, 0, 9);
        assertEq(address(created), predicted);
        assertEq(address(factory.createAccount(owner, session, validUntil, 0, 9)), predicted);
        assertTrue(predicted != factory.getAddress(stranger, session, validUntil, 0, 9));
        vm.expectRevert(HephAccountFactoryV3.ZeroAddress.selector);
        new HephAccountFactoryV3(entryPoint, address(0), address(usdg), paymaster);
    }

    // --- fuzz ---

    function testFuzz_ValidationAcceptsOnlyPaymentsInsideTheRules(address to, uint256 amount) public {
        bool allowed = to == vendor && amount > 0 && amount <= PER_PAYMENT;
        try this.validateExternal(_payData(to, amount), SESSION_PK) returns (uint256 data) {
            assertTrue(allowed);
            assertEq(uint160(data), 0);
        } catch {
            assertFalse(allowed);
        }
    }

    function testFuzz_SessionKeyReachesOnlyPay(bytes calldata data) public {
        vm.assume(data.length < 4 || bytes4(data) != HephAccountV3.pay.selector);
        vm.expectRevert(HephAccountV3.SessionKeyCanOnlyPay.selector);
        this.validateExternal(data, SESSION_PK);
    }

    function validateExternal(bytes memory callData, uint256 pk) external returns (uint256) {
        return _validate(callData, pk);
    }
}
