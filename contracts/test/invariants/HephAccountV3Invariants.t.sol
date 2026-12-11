// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephAccountV3} from "../../src/HephAccountV3.sol";
import {HephAccountFactoryV3} from "../../src/HephAccountFactoryV3.sol";
import {MachineRegistry} from "../../src/MachineRegistry.sol";
import {IMachineRegistry} from "../../src/interfaces/IMachineRegistry.sol";
import {MockUSDG} from "../../src/mocks/MockUSDG.sol";
import {PackedUserOperation} from "../../src/interfaces/erc4337/PackedUserOperation.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @dev Random payments, vendor settings, freezes and days. Records what actually left the account.
contract AccountV3Handler is Test {
    uint256 public constant SESSION_PK = 0xB0B;
    HephAccountV3 public immutable account;
    MockUSDG public immutable usdg;
    MachineRegistry public immutable registry;
    bytes32 public immutable machineId;
    address public immutable owner;
    address public immutable entryPoint;
    address[3] public recipients;

    uint256 public paid;
    uint256 public paidWhileFrozen;
    /// @dev Payments that left a limit exceeded, judged by the settings in force when made.
    uint256 public overLimit;
    mapping(address => uint256) public received;
    mapping(uint256 => uint256) public paidPerDay;
    uint256[] public days_;
    uint256 public gasReserved;

    constructor(
        HephAccountV3 _account,
        MockUSDG _usdg,
        MachineRegistry _registry,
        bytes32 _machineId,
        address _owner,
        address _entryPoint,
        address[3] memory _recipients
    ) {
        account = _account;
        usdg = _usdg;
        registry = _registry;
        machineId = _machineId;
        owner = _owner;
        entryPoint = _entryPoint;
        recipients = _recipients;
    }

    function pay(uint256 who, uint256 amount) external {
        _try(recipients[who % 3], bound(amount, 0, 100_000));
    }

    /// @dev Payments that pass the account's rules, so that the limits are really reached.
    function payAllowed(uint256 amount) external {
        (uint256 perPayment,) = account.vendorLimits("a");
        _try(recipients[0], bound(amount, 1, perPayment == 0 ? 1 : perPayment));
    }

    /// @dev The owner changes a vendor's limits, including disabling it.
    function setVendor(bool second, uint256 perPayment, uint256 daily) external {
        daily = bound(daily, 0, 150_000);
        perPayment = daily == 0 ? 0 : bound(perPayment, 1, daily);
        vm.prank(owner);
        try account.setVendor(second ? bytes32("b") : bytes32("a"), perPayment, daily) {} catch {}
    }

    function _try(address to, uint256 amount) private {
        bool frozen = registry.isFrozen(machineId);
        uint256 before = usdg.balanceOf(address(account));
        vm.prank(entryPoint);
        try account.pay(to, amount) {
            uint256 moved = before - usdg.balanceOf(address(account));
            uint256 day = block.timestamp / 1 days;
            if (paidPerDay[day] == 0) days_.push(day);
            paidPerDay[day] += moved;
            paid += moved;
            received[to] += moved;
            bytes32 vendorId = account.vendorOf(to);
            (uint256 perPayment, uint256 daily) = account.vendorLimits(vendorId);
            if (
                vendorId == bytes32(0) || moved > perPayment || account.vendorPaidOnDay(vendorId, day) > daily
                    || paidPerDay[day] > account.dailyLimit()
            ) overLimit++;
            if (frozen) paidWhileFrozen += moved;
        } catch {}
    }

    /// @dev Session-key operations with any gas settings; counts what they took from the budget.
    function validate(uint64 maxFee, uint32 preVerificationGas) external {
        PackedUserOperation memory op;
        op.sender = address(account);
        op.callData = abi.encodeCall(HephAccountV3.pay, (recipients[0], 1));
        op.paymasterAndData = abi.encodePacked(account.paymaster(), uint128(120_000), uint128(80_000));
        op.preVerificationGas = preVerificationGas;
        op.gasFees = bytes32(uint256(maxFee % 100 gwei));
        bytes32 hash = keccak256(abi.encode(maxFee, preVerificationGas));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SESSION_PK, MessageHashUtils.toEthSignedMessageHash(hash));
        op.signature = abi.encodePacked(r, s, v);
        uint256 before = account.sessionGasBudget();
        vm.prank(entryPoint);
        try account.validateUserOp(op, hash, 0) {
            gasReserved += before - account.sessionGasBudget();
        } catch {}
    }

    function toggleFreeze() external {
        bool frozen = registry.isFrozen(machineId);
        vm.prank(owner);
        if (frozen) registry.unfreezeMachine(machineId);
        else registry.freezeMachine(machineId);
    }

    function pass(uint256 time) external {
        vm.warp(block.timestamp + bound(time, 1, 2 days));
    }

    function dayCount() external view returns (uint256) {
        return days_.length;
    }
}

contract HephAccountV3Invariants is Test {
    uint256 constant PER_PAYMENT = 50_000;
    uint256 constant DAILY = 150_000;
    uint256 constant FUNDS = 100_000_000;
    uint256 constant BUDGET = 0.01 ether;

    HephAccountV3 account;
    MockUSDG usdg;
    AccountV3Handler handler;
    address allowed = makeAddr("allowed");
    address other = makeAddr("other");
    address third = makeAddr("third");

    function setUp() public {
        vm.warp(1_796_000_000);
        address owner = makeAddr("owner");
        address entryPoint = makeAddr("entryPoint");
        MachineRegistry registry = new MachineRegistry(address(this));
        usdg = new MockUSDG();
        HephAccountFactoryV3 factory =
            new HephAccountFactoryV3(entryPoint, address(registry), address(usdg), makeAddr("paymaster"));
        account = factory.createAccount(owner, vm.addr(0xB0B), uint48(block.timestamp + 1 days), 0, 1);
        usdg.mint(address(account), FUNDS);
        vm.startPrank(owner);
        account.setDailyLimit(DAILY);
        account.setVendor("a", PER_PAYMENT, 100_000);
        account.setVendor("b", 20_000, 50_000);
        account.setVendorRecipient("a", allowed, true);
        account.setVendorRecipient("b", other, true);
        account.setSessionGasBudget(BUDGET);
        bytes32 id = registry.registerMachine(
            address(account),
            owner,
            bytes32(0),
            IMachineRegistry.SpendPolicy(uint128(PER_PAYMENT), uint128(DAILY), true)
        );
        vm.stopPrank();
        handler = new AccountV3Handler(account, usdg, registry, id, owner, entryPoint, [allowed, other, third]);
        targetContract(address(handler));
    }

    /// @dev Guards against a handler that can never pay, which would prove nothing.
    function test_HandlerPays() public {
        handler.payAllowed(1);
        assertGt(handler.paid(), 0);
        handler.validate(uint64(1 gwei), 1000);
        assertGt(handler.gasReserved(), 0);
    }

    function invariant_MoneyReachesOnlyAllowedRecipients() public view {
        assertEq(usdg.balanceOf(allowed) + usdg.balanceOf(other), handler.paid());
        assertEq(usdg.balanceOf(allowed), handler.received(allowed));
        assertEq(usdg.balanceOf(third), 0);
        assertEq(usdg.balanceOf(address(account)) + handler.paid(), FUNDS);
    }

    function invariant_NoDayExceedsTheDailyLimit() public view {
        for (uint256 i = 0; i < handler.dayCount(); i++) {
            assertLe(handler.paidPerDay(handler.days_(i)), DAILY);
        }
    }

    function invariant_NoPaymentExceedsALimitInForce() public view {
        assertEq(handler.overLimit(), 0);
    }

    function invariant_AllocationMatchesTheVendors() public view {
        (, uint256 a) = account.vendorLimits("a");
        (, uint256 b) = account.vendorLimits("b");
        assertEq(account.allocatedDaily(), a + b);
        assertLe(account.allocatedDaily(), account.dailyLimit());
    }

    function invariant_SessionGasStaysWithinTheBudget() public view {
        assertEq(handler.gasReserved() + account.sessionGasBudget(), BUDGET);
    }

    function invariant_NothingMovesWhileFrozen() public view {
        assertEq(handler.paidWhileFrozen(), 0);
    }
}
