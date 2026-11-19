// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {IPaymaster, PostOpMode} from "../src/interfaces/erc4337/IPaymaster.sol";
import {IEntryPoint} from "../src/interfaces/erc4337/IEntryPoint.sol";
import {PackedUserOperation} from "../src/interfaces/erc4337/PackedUserOperation.sol";
import {IPriceFeed} from "../src/interfaces/IPriceFeed.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockUSDG is ERC20 {
    constructor() ERC20("USDG Mock", "USDG") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockEntryPointForPaymaster is IEntryPoint {
    mapping(address => uint256) public deposits;

    function depositTo(address account) external payable override {
        deposits[account] += msg.value;
    }

    function withdrawTo(address payable withdrawAddress, uint256 amount) external override {
        require(deposits[msg.sender] >= amount, "Insufficient deposit");
        deposits[msg.sender] -= amount;
        (bool ok,) = withdrawAddress.call{value: amount}("");
        require(ok, "Transfer failed");
    }

    function getDepositInfo(address) external pure override returns (uint112, bool, uint112, uint32, uint48) {
        return (0, false, 0, 0, 0);
    }

    function balanceOf(address account) external view override returns (uint256) {
        return deposits[account];
    }

    function handleOps(PackedUserOperation[] calldata, address payable) external pure override {}

    function getUserOpHash(PackedUserOperation calldata) external pure override returns (bytes32) {
        return bytes32(0);
    }

    receive() external payable {}
}

contract MockPriceFeed is IPriceFeed {
    int256 public price = 3000e8; // $3000
    uint256 public updatedAt;
    uint8 public feedDecimals = 8;

    constructor() {
        updatedAt = block.timestamp;
    }

    function setPrice(int256 newPrice) external {
        price = newPrice;
        updatedAt = block.timestamp;
    }

    function setUpdatedAt(uint256 newUpdatedAt) external {
        updatedAt = newUpdatedAt;
    }

    function latestRoundData() external view override returns (uint80, int256, uint256, uint256, uint80) {
        return (1, price, block.timestamp, updatedAt, 1);
    }

    function decimals() external view override returns (uint8) {
        return feedDecimals;
    }
}

contract HephPaymasterTest is Test {
    HephPaymaster public paymaster;
    MachineRegistry public registry;
    MockUSDG public usdg;
    MockEntryPointForPaymaster public entryPoint;
    MockPriceFeed public priceFeed;

    address public owner = address(0xAA1);
    address public treasury = address(0xAA2);
    address public operator = address(0xBB1);
    address public machineAccount = address(0xCC1);
    address public machineSigner = address(0xCC2);
    address public stranger = address(0xFF1);

    bytes32 public machineId;

    function setUp() public {
        vm.warp(1_700_000_000);

        usdg = new MockUSDG();
        entryPoint = new MockEntryPointForPaymaster();
        priceFeed = new MockPriceFeed();

        vm.prank(owner);
        registry = new MachineRegistry(owner);

        vm.prank(owner);
        paymaster = new HephPaymaster(address(entryPoint), address(registry), address(usdg), treasury, owner);

        // Register default machine
        IMachineRegistry.SpendPolicy memory policy =
            IMachineRegistry.SpendPolicy({maxUsdgOutPerSwap: 50e18, dailyUsdgOutCap: 200e18, enabled: true});

        vm.prank(operator);
        machineId = registry.registerMachine(machineAccount, machineSigner, keccak256("hardware-attestation"), policy);

        // Mint USDG to operator & stranger
        usdg.mint(operator, 1_000_000e6); // 1,000,000 USDG
        usdg.mint(stranger, 100e6);
    }

    function _createSampleUserOp(address sender) internal pure returns (PackedUserOperation memory) {
        return PackedUserOperation({
            sender: sender,
            nonce: 0,
            initCode: "",
            callData: "",
            accountGasLimits: bytes32(0),
            preVerificationGas: 0,
            gasFees: bytes32(0),
            paymasterAndData: "",
            signature: ""
        });
    }

    // --- Constructor & Admin ---

    function test_Constructor_ZeroAddressReverts() public {
        vm.expectRevert(HephPaymaster.ZeroAddress.selector);
        new HephPaymaster(address(0), address(registry), address(usdg), treasury, owner);

        vm.expectRevert(HephPaymaster.ZeroAddress.selector);
        new HephPaymaster(address(entryPoint), address(0), address(usdg), treasury, owner);

        vm.expectRevert(HephPaymaster.ZeroAddress.selector);
        new HephPaymaster(address(entryPoint), address(registry), address(0), treasury, owner);

        vm.expectRevert(HephPaymaster.ZeroAddress.selector);
        new HephPaymaster(address(entryPoint), address(registry), address(usdg), address(0), owner);

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("OwnableInvalidOwner(address)")), address(0)));
        new HephPaymaster(address(entryPoint), address(registry), address(usdg), treasury, address(0));
    }

    function test_Constructor_InvalidTokenReverts() public {
        // Address without bytecode reverts InvalidToken (IMM-02)
        address emptyTokenAddress = address(0x1234567890123456789012345678901234567890);
        vm.expectRevert(HephPaymaster.InvalidToken.selector);
        new HephPaymaster(address(entryPoint), address(registry), emptyTokenAddress, treasury, owner);
    }

    function test_Admin_Setters() public {
        vm.startPrank(owner);
        paymaster.setPriceFeed(address(priceFeed));
        assertEq(address(paymaster.priceFeed()), address(priceFeed));

        paymaster.setFixedEthUsdPrice(3500e8);
        assertEq(paymaster.fixedEthUsdPrice(), 3500e8);

        address newTreasury = address(0x999);
        paymaster.setTreasury(newTreasury);
        assertEq(paymaster.treasury(), newTreasury);

        paymaster.setMaxCostUsdgPerUserOp(1e6); // 1 USDG
        assertEq(paymaster.maxCostUsdgPerUserOp(), 1e6);

        paymaster.setMaxPriceStaleness(7200);
        assertEq(paymaster.maxPriceStaleness(), 7200);
        vm.stopPrank();

        // Non-owner reverts
        vm.prank(stranger);
        vm.expectRevert();
        paymaster.setTreasury(address(0x123));
    }

    // --- Credit Deposit & Withdrawal ---

    function test_DepositCredit_Success() public {
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 100e6);
        paymaster.depositCredit(machineAccount, 100e6);
        vm.stopPrank();

        assertEq(paymaster.creditOf(machineAccount), 100e6);
        assertEq(usdg.balanceOf(address(paymaster)), 100e6);
    }

    function test_WithdrawCredit_ByOperator_Success() public {
        // Deposit 100 USDG
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 100e6);
        paymaster.depositCredit(machineAccount, 100e6);

        // Direct withdrawCredit by operator reverts with TimelockRequired (AUDIT-CTR-03)
        address recipient = address(0x888);
        vm.expectRevert(HephPaymaster.TimelockRequired.selector);
        paymaster.withdrawCredit(machineAccount, 40e6, recipient);

        // Operator requests withdrawal with 15-minute cooldown (AUDIT-CTR-03)
        paymaster.requestWithdrawCredit(machineAccount, 40e6);
        assertEq(paymaster.creditOf(machineAccount), 60e6);

        // Cannot execute before cooldown
        vm.expectRevert(HephPaymaster.WithdrawalCooldownActive.selector);
        paymaster.executeWithdrawCredit(machineAccount, recipient);

        // Warp past cooldown
        vm.warp(block.timestamp + paymaster.WITHDRAWAL_COOLDOWN() + 1);
        paymaster.executeWithdrawCredit(machineAccount, recipient);
        vm.stopPrank();

        assertEq(paymaster.creditOf(machineAccount), 60e6);
        assertEq(usdg.balanceOf(recipient), 40e6);
    }

    function test_WithdrawCredit_ByOwner_Success() public {
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 50e6);
        paymaster.depositCredit(machineAccount, 50e6);
        vm.stopPrank();

        vm.prank(owner);
        paymaster.withdrawCredit(machineAccount, 50e6, owner);

        assertEq(paymaster.creditOf(machineAccount), 0);
        assertEq(usdg.balanceOf(owner), 50e6);
    }

    function test_WithdrawCredit_RevertIf_NotAuthorized() public {
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 50e6);
        paymaster.depositCredit(machineAccount, 50e6);
        vm.stopPrank();

        vm.prank(stranger);
        vm.expectRevert(HephPaymaster.NotAuthorized.selector);
        paymaster.withdrawCredit(machineAccount, 50e6, stranger);
    }

    function test_WithdrawCredit_RevertIf_InsufficientCredit() public {
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 10e6);
        paymaster.depositCredit(machineAccount, 10e6);

        vm.expectRevert(HephPaymaster.InsufficientCredit.selector);
        paymaster.requestWithdrawCredit(machineAccount, 11e6);
        vm.stopPrank();

        vm.prank(owner);
        vm.expectRevert(HephPaymaster.InsufficientCredit.selector);
        paymaster.withdrawCredit(machineAccount, 11e6, owner);
    }

    function test_WithdrawCredit_RevertIf_UnregisteredAccount() public {
        address unreg = address(0x777);

        vm.prank(operator);
        vm.expectRevert(HephPaymaster.MachineNotRegistered.selector);
        paymaster.withdrawCredit(unreg, 10e6, operator);
    }

    // --- EntryPoint Gas Management ---

    function test_DepositAndWithdrawGasEntryPoint() public {
        vm.deal(owner, 10 ether);

        vm.prank(owner);
        paymaster.depositGasToEntryPoint{value: 5 ether}();

        assertEq(entryPoint.balanceOf(address(paymaster)), 5 ether);

        address payable recipient = payable(address(0x555));
        vm.prank(owner);
        paymaster.withdrawGasFromEntryPoint(recipient, 2 ether);

        assertEq(entryPoint.balanceOf(address(paymaster)), 3 ether);
        assertEq(recipient.balance, 2 ether);
    }

    // --- validatePaymasterUserOp ---

    function test_ValidatePaymasterUserOp_Success() public {
        // Deposit 10 USDG
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 10e6);
        paymaster.depositCredit(machineAccount, 10e6);
        vm.stopPrank();

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        // Max cost: 0.0001 ETH ($0.30 at $3000/ETH, well under $0.50 cap)
        uint256 maxCostWei = 1e14; // 0.0001 ETH

        vm.prank(address(entryPoint));
        (bytes memory context, uint256 validationData) =
            paymaster.validatePaymasterUserOp(userOp, bytes32(0), maxCostWei);

        uint48 unpackedValidUntil = uint48(validationData >> 160);
        uint160 sigFailed = uint160(validationData);
        assertEq(sigFailed, 0);
        assertEq(unpackedValidUntil, uint48(block.timestamp + 300));
        (address decodedAccount, uint256 estimatedUsdg) = abi.decode(context, (address, uint256));
        assertEq(decodedAccount, machineAccount);
        assertEq(estimatedUsdg, 300000); // $0.30 in 6 decimals
    }

    function test_ValidatePaymasterUserOp_RevertIf_NotEntryPoint() public {
        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        vm.prank(stranger);
        vm.expectRevert(HephPaymaster.NotEntryPoint.selector);
        paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
    }

    function test_ValidatePaymasterUserOp_RevertIf_MachineNotRegistered() public {
        PackedUserOperation memory userOp = _createSampleUserOp(stranger);

        vm.prank(address(entryPoint));
        vm.expectRevert(HephPaymaster.MachineNotRegistered.selector);
        paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
    }

    function test_ValidatePaymasterUserOp_RevertIf_MachineFrozen() public {
        vm.prank(operator);
        registry.freezeMachine(machineId);

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        vm.prank(address(entryPoint));
        vm.expectRevert(HephPaymaster.MachineFrozen.selector);
        paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
    }

    function test_ValidatePaymasterUserOp_RevertIf_InsufficientCredit() public {
        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        // No credit deposited
        vm.prank(address(entryPoint));
        vm.expectRevert(HephPaymaster.InsufficientCredit.selector);
        paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
    }

    function test_ValidatePaymasterUserOp_RevertIf_ExceedsCap() public {
        // Deposit credit
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 100e6);
        paymaster.depositCredit(machineAccount, 100e6);
        vm.stopPrank();

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        // 0.001 ETH ($3.00, exceeds $0.50 cap)
        uint256 highCostWei = 1e15;

        vm.prank(address(entryPoint));
        vm.expectRevert(HephPaymaster.UserOpCostExceedsCap.selector);
        paymaster.validatePaymasterUserOp(userOp, bytes32(0), highCostWei);
    }

    // --- postOp ---

    function test_PostOp_Success() public {
        // Deposit 10 USDG
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 10e6);
        paymaster.depositCredit(machineAccount, 10e6);
        vm.stopPrank();

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);
        uint256 maxCostWei = 1e14; // 0.0001 ETH ($0.30)

        vm.prank(address(entryPoint));
        (bytes memory context,) = paymaster.validatePaymasterUserOp(userOp, bytes32(0), maxCostWei);

        // Actual gas cost: 0.00005 ETH ($0.15)
        uint256 actualGasCostWei = 5e13;

        vm.prank(address(entryPoint));
        paymaster.postOp(PostOpMode.opSucceeded, context, actualGasCostWei, 1 gwei);

        // 10 USDG - $0.15 = 9.85 USDG
        assertEq(paymaster.creditOf(machineAccount), 9_850_000);
        assertEq(paymaster.totalCollectedUsdg(), 150_000);
    }

    function test_PostOp_RevertIf_NotEntryPoint() public {
        bytes memory context = abi.encode(machineAccount, 1000);

        vm.prank(stranger);
        vm.expectRevert(HephPaymaster.NotEntryPoint.selector);
        paymaster.postOp(PostOpMode.opSucceeded, context, 1000, 1 gwei);
    }

    // --- Oracle Price Feed & Staleness ---

    function test_PriceFeed_Integration() public {
        vm.prank(owner);
        paymaster.setPriceFeed(address(priceFeed));

        // Deposit USDG
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 10e6);
        paymaster.depositCredit(machineAccount, 10e6);
        vm.stopPrank();

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        // 0.0001 ETH at $3000 = $0.30
        vm.prank(address(entryPoint));
        (bytes memory context,) = paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
        (, uint256 estimatedUsdg) = abi.decode(context, (address, uint256));
        assertEq(estimatedUsdg, 300000);

        // Update oracle to $4000
        priceFeed.setPrice(4000e8);

        vm.prank(address(entryPoint));
        (context,) = paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
        (, estimatedUsdg) = abi.decode(context, (address, uint256));
        assertEq(estimatedUsdg, 400000); // $0.40
    }

    function test_PriceFeed_StalePriceReverts() public {
        vm.prank(owner);
        paymaster.setPriceFeed(address(priceFeed));

        // Set oracle updatedAt 2 hours in the past (> 1 hour maxPriceStaleness)
        priceFeed.setUpdatedAt(vm.getBlockTimestamp() - 7200);

        // Deposit USDG
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 10e6);
        paymaster.depositCredit(machineAccount, 10e6);
        vm.stopPrank();

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        vm.prank(address(entryPoint));
        vm.expectRevert(HephPaymaster.StalePrice.selector);
        paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
    }

    function test_PriceFeed_NegativePriceReverts() public {
        vm.prank(owner);
        paymaster.setPriceFeed(address(priceFeed));

        priceFeed.setPrice(0);

        // Deposit USDG
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 10e6);
        paymaster.depositCredit(machineAccount, 10e6);
        vm.stopPrank();

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);

        vm.prank(address(entryPoint));
        vm.expectRevert(HephPaymaster.InvalidPrice.selector);
        paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);
    }

    // --- Treasury Withdrawal ---

    function test_WithdrawUsdgToTreasury() public {
        // Deposit credit & execute postOp to accumulate collected USDG
        vm.startPrank(operator);
        usdg.approve(address(paymaster), 10e6);
        paymaster.depositCredit(machineAccount, 10e6);
        vm.stopPrank();

        PackedUserOperation memory userOp = _createSampleUserOp(machineAccount);
        vm.prank(address(entryPoint));
        (bytes memory context,) = paymaster.validatePaymasterUserOp(userOp, bytes32(0), 1e14);

        vm.prank(address(entryPoint));
        paymaster.postOp(PostOpMode.opSucceeded, context, 5e13, 1 gwei);

        uint256 collected = paymaster.totalCollectedUsdg();
        assertEq(collected, 150_000);

        vm.prank(owner);
        paymaster.withdrawUsdgToTreasury(collected);

        assertEq(paymaster.totalCollectedUsdg(), 0);
        assertEq(usdg.balanceOf(treasury), collected);

        // Withdrawing more than collected reverts
        vm.prank(owner);
        vm.expectRevert(HephPaymaster.AmountExceedsCollected.selector);
        paymaster.withdrawUsdgToTreasury(1);
    }
}
