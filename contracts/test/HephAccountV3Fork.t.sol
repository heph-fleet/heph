// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test, console} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {HephAccountV3} from "../src/HephAccountV3.sol";
import {HephAccountFactoryV3} from "../src/HephAccountFactoryV3.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {PackedUserOperation} from "../src/interfaces/erc4337/PackedUserOperation.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

interface IEntryPointV07 {
    function handleOps(PackedUserOperation[] calldata ops, address payable beneficiary) external;
    function getUserOpHash(PackedUserOperation calldata userOp) external view returns (bytes32);
    function getNonce(address sender, uint192 key) external view returns (uint256);
}

/**
 * @dev The account against the deployed mainnet contracts, on a local fork. Nothing is sent to
 *      the network. Skipped unless `FORK_RPC` is set:
 *      `FORK_RPC=https://rpc.mainnet.chain.robinhood.com forge test --match-contract Fork`
 */
contract HephAccountV3ForkTest is Test {
    IEntryPointV07 constant ENTRY_POINT = IEntryPointV07(0x0000000071727De22E5E9d8BAf0edAc6f37da032);
    MachineRegistry constant REGISTRY = MachineRegistry(0x45A173603b6b71B307Ccf709Bd0fB0723F715b31);
    HephPaymaster constant PAYMASTER = HephPaymaster(payable(0xa1739BC3CAd77BE357b687c6328801a884180973));
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    bytes32 constant USER_OP_EVENT =
        keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)");

    uint256 constant OWNER_PK = 0xA11CE5;
    uint256 constant SESSION_PK = 0xB0B5;
    address owner = vm.addr(OWNER_PK);
    address vendor = makeAddr("forkVendor");

    HephAccountV3 account;
    bytes32 machineId;
    bool forked;

    function setUp() public {
        string memory rpc = vm.envOr("FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;
        require(block.chainid == 4663, "not Robinhood Chain");

        HephAccountFactoryV3 factory =
            new HephAccountFactoryV3(address(ENTRY_POINT), address(REGISTRY), address(USDG), address(PAYMASTER));
        account = factory.createAccount(owner, vm.addr(SESSION_PK), uint48(block.timestamp + 20 days), 0, 1);

        // USDG for the test, taken from the paymaster's balance on the fork.
        vm.prank(address(PAYMASTER));
        USDG.transfer(owner, 4_000_000);

        vm.startPrank(owner);
        USDG.transfer(address(account), 500_000);
        USDG.approve(address(REGISTRY), 2_000_000);
        machineId = REGISTRY.registerMachine(
            address(account), vm.addr(SESSION_PK), bytes32(0), IMachineRegistry.SpendPolicy(50_000, 150_000, true)
        );
        account.setDailyLimit(100_000);
        account.setVendor("texel", 50_000, 100_000);
        account.setVendorRecipient("texel", vendor, true);
        account.setSessionGasBudget(0.001 ether);
        USDG.approve(address(PAYMASTER), 500_000);
        PAYMASTER.depositCredit(address(account), 500_000);
        vm.stopPrank();
    }

    modifier onlyFork() {
        if (!forked) {
            vm.skip(true);
            return;
        }
        _;
    }

    function _build(bytes memory callData) internal view returns (PackedUserOperation[] memory ops) {
        uint256 priority = block.basefee / 10;
        uint256 maxFee = block.basefee * 2 + priority;
        if (maxFee == 0) maxFee = 50_000_000;
        ops = new PackedUserOperation[](1);
        ops[0] = PackedUserOperation({
            sender: address(account),
            nonce: ENTRY_POINT.getNonce(address(account), 0),
            initCode: "",
            callData: callData,
            accountGasLimits: bytes32((uint256(150_000) << 128) | 150_000),
            preVerificationGas: 60_000,
            gasFees: bytes32((priority << 128) | maxFee),
            paymasterAndData: abi.encodePacked(address(PAYMASTER), uint128(120_000), uint128(80_000)),
            signature: ""
        });
        bytes32 hash = ENTRY_POINT.getUserOpHash(ops[0]);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SESSION_PK, MessageHashUtils.toEthSignedMessageHash(hash));
        ops[0].signature = abi.encodePacked(r, s, v);
    }

    /// @dev Sends the operation as any bundler would and reports whether its call succeeded.
    function _send(PackedUserOperation[] memory ops) internal returns (bool success) {
        address relayer = makeAddr("relayer");
        vm.recordLogs();
        vm.prank(relayer, relayer);
        ENTRY_POINT.handleOps(ops, payable(relayer));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == USER_OP_EVENT) {
                (, success,,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
                return success;
            }
        }
        revert("no operation event");
    }

    function _expectRejected(PackedUserOperation[] memory ops, bytes memory reason) internal {
        address relayer = makeAddr("relayer");
        vm.prank(relayer, relayer);
        (bool ok, bytes memory data) =
            address(ENTRY_POINT).call(abi.encodeCall(ENTRY_POINT.handleOps, (ops, payable(relayer))));
        assertFalse(ok, "the operation must be refused");
        assertTrue(_contains(data, reason), "unexpected reason");
    }

    function _contains(bytes memory data, bytes memory part) internal pure returns (bool) {
        for (uint256 i = 0; i + part.length <= data.length; i++) {
            uint256 j;
            while (j < part.length && data[i + j] == part[j]) j++;
            if (j == part.length) return true;
        }
        return false;
    }

    function _pay(address to, uint256 amount) internal view returns (PackedUserOperation[] memory) {
        return _build(abi.encodeCall(HephAccountV3.pay, (to, amount)));
    }

    function testFork_PaymentThroughTheRealEntryPointAndPaymaster() public onlyFork {
        uint256 creditBefore = PAYMASTER.creditOf(address(account));
        uint256 gasBefore = gasleft();
        assertTrue(_send(_pay(vendor, 50_000)));
        console.log("handleOps gas", gasBefore - gasleft());
        assertEq(USDG.balanceOf(vendor), 50_000);
        assertLt(PAYMASTER.creditOf(address(account)), creditBefore, "gas was charged to the credit");
    }

    function testFork_RefusedBeforeExecution() public onlyFork {
        _expectRejected(_pay(makeAddr("elsewhere"), 1), abi.encodePacked(HephAccountV3.RecipientNotAllowed.selector));
        _expectRejected(_pay(vendor, 50_001), abi.encodePacked(HephAccountV3.AmountOutsideLimit.selector));
        _expectRejected(
            _build(
                abi.encodeCall(HephAccountV3.execute, (address(USDG), 0, abi.encodeCall(USDG.transfer, (vendor, 1))))
            ),
            abi.encodePacked(HephAccountV3.SessionKeyCanOnlyPay.selector)
        );
        assertEq(USDG.balanceOf(address(account)), 500_000);
    }

    function testFork_DailyLimitMovesNothing() public onlyFork {
        assertTrue(_send(_pay(vendor, 50_000)));
        assertTrue(_send(_pay(vendor, 50_000)));
        assertFalse(_send(_pay(vendor, 1)));
        assertEq(USDG.balanceOf(vendor), 100_000);
    }

    function testFork_FrozenMachineIsRefused() public onlyFork {
        vm.prank(owner);
        REGISTRY.freezeMachine(machineId);
        _expectRejected(_pay(vendor, 1), abi.encodePacked(HephPaymaster.MachineFrozen.selector));
        assertEq(USDG.balanceOf(vendor), 0);
        vm.prank(owner);
        REGISTRY.unfreezeMachine(machineId);
        assertTrue(_send(_pay(vendor, 1)));
    }

    /// @dev A stolen session key that picks an expensive gas setting and submits it itself.
    function testFork_StolenKeyCannotSpendMoreGasThanTheBudget() public onlyFork {
        uint256 fee = block.basefee * 2;
        // Room for one operation of 600,000 gas, not for two.
        uint256 budget = 800_000 * fee;
        vm.prank(owner);
        account.setSessionGasBudget(budget);
        uint256 creditBefore = PAYMASTER.creditOf(address(account));
        bytes memory refused = abi.encodePacked(HephAccountV3.GasBudgetExceeded.selector);

        _expectRejected(_expensive(fee, 1_000_000), refused);
        assertEq(PAYMASTER.creditOf(address(account)), creditBefore);

        assertTrue(_send(_expensive(fee, 100_000)));
        assertEq(account.sessionGasBudget(), budget - 600_000 * fee);
        _expectRejected(_expensive(fee, 100_000), refused);
    }

    function _expensive(uint256 fee, uint256 preVerificationGas)
        internal
        view
        returns (PackedUserOperation[] memory ops)
    {
        ops = _pay(vendor, 1);
        ops[0].gasFees = bytes32((fee << 128) | fee);
        ops[0].preVerificationGas = preVerificationGas;
        bytes32 hash = ENTRY_POINT.getUserOpHash(ops[0]);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SESSION_PK, MessageHashUtils.toEthSignedMessageHash(hash));
        ops[0].signature = abi.encodePacked(r, s, v);
    }

    function testFork_SignInThroughERC1271() public onlyFork {
        bytes32 hash = MessageHashUtils.toEthSignedMessageHash(bytes("example sign-in message"));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, account.messageDigest(hash));
        assertEq(account.isValidSignature(hash, abi.encodePacked(r, s, v)), bytes4(0x1626ba7e));
    }
}
