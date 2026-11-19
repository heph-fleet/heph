// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephStake} from "../src/HephStake.sol";
import {IHephStake} from "../src/interfaces/IHephStake.sol";
import {MockERC20} from "./utils/MockERC20.sol";

contract HephStakeTest is Test {
    HephStake public stakeContract;
    MockERC20 public hephToken;

    address public owner = address(0xAAAA);
    address public burnVault = address(0xBBBB);
    address public slashingAuthority = address(0x5555);
    address public operator = address(0x0001);
    address public stranger = address(0x9999);

    function setUp() public {
        hephToken = new MockERC20("HEPH Token", "HEPH", 18);
        stakeContract = new HephStake(address(hephToken), burnVault, slashingAuthority, owner);

        hephToken.mint(operator, 50_000e18);
        vm.prank(operator);
        hephToken.approve(address(stakeContract), type(uint256).max);
    }

    function test_Stake_Success() public {
        vm.prank(operator);
        stakeContract.stake(10_000e18);

        assertEq(stakeContract.stakeOf(operator), 10_000e18);
        assertTrue(stakeContract.hasMinStakeGold(operator));
    }

    function test_Stake_RevertIf_ZeroAmount() public {
        vm.prank(operator);
        vm.expectRevert(IHephStake.ZeroAmount.selector);
        stakeContract.stake(0);
    }

    function test_Unbonding_Lifecycle() public {
        vm.startPrank(operator);
        stakeContract.stake(15_000e18);

        stakeContract.requestUnstake(5_000e18);
        assertEq(stakeContract.stakeOf(operator), 10_000e18);
        assertTrue(stakeContract.hasMinStakeGold(operator));

        (uint256 amt, uint64 unlockTime) = stakeContract.unbondRequestOf(operator);
        assertEq(amt, 5_000e18);
        assertEq(unlockTime, block.timestamp + 7 days);

        // Cannot withdraw before 7 days
        vm.expectRevert(IHephStake.UnbondingNotMatured.selector);
        stakeContract.withdrawUnstaked();

        vm.warp(block.timestamp + 6 days);
        vm.expectRevert(IHephStake.UnbondingNotMatured.selector);
        stakeContract.withdrawUnstaked();

        // After 7 days, withdraw succeeds
        vm.warp(block.timestamp + 1 days + 1);
        uint256 balanceBefore = hephToken.balanceOf(operator);
        stakeContract.withdrawUnstaked();
        uint256 balanceAfter = hephToken.balanceOf(operator);

        assertEq(balanceAfter - balanceBefore, 5_000e18);

        (amt,) = stakeContract.unbondRequestOf(operator);
        assertEq(amt, 0);

        // Cannot withdraw again once drained
        vm.expectRevert(IHephStake.NoActiveUnbond.selector);
        stakeContract.withdrawUnstaked();

        vm.stopPrank();
    }

    function test_Unbonding_ImmediateTierLoss() public {
        vm.startPrank(operator);
        stakeContract.stake(10_000e18);
        assertTrue(stakeContract.hasMinStakeGold(operator));

        stakeContract.requestUnstake(1_000e18);
        assertEq(stakeContract.stakeOf(operator), 9_000e18);
        assertFalse(stakeContract.hasMinStakeGold(operator));
        vm.stopPrank();
    }

    function test_CancelUnstake_Success() public {
        vm.startPrank(operator);
        stakeContract.stake(10_000e18);
        stakeContract.requestUnstake(5_000e18);

        assertEq(stakeContract.stakeOf(operator), 5_000e18);
        assertFalse(stakeContract.hasMinStakeGold(operator));

        stakeContract.cancelUnstake();

        assertEq(stakeContract.stakeOf(operator), 10_000e18);
        assertTrue(stakeContract.hasMinStakeGold(operator));

        (uint256 amt,) = stakeContract.unbondRequestOf(operator);
        assertEq(amt, 0);
        vm.stopPrank();
    }

    function test_CancelUnstake_RevertIf_NoActiveUnbond() public {
        vm.prank(operator);
        vm.expectRevert(IHephStake.NoActiveUnbond.selector);
        stakeContract.cancelUnstake();
    }

    function test_Slash_ActiveStake() public {
        vm.prank(operator);
        stakeContract.stake(20_000e18);

        bytes32 evidence = keccak256("fake-firmware-attestation");

        vm.prank(slashingAuthority);
        stakeContract.slash(operator, 15_000e18, evidence);

        assertEq(stakeContract.stakeOf(operator), 5_000e18);
        assertEq(hephToken.balanceOf(burnVault), 15_000e18);
        assertFalse(stakeContract.hasMinStakeGold(operator));
    }

    function test_Slash_UnbondingStake_FrontRunningDefeated() public {
        vm.prank(operator);
        stakeContract.stake(20_000e18);

        // Malicious operator tries to front-run slashing by requesting full unbond
        vm.prank(operator);
        stakeContract.requestUnstake(20_000e18);
        assertEq(stakeContract.stakeOf(operator), 0);

        bytes32 evidence = keccak256("frontrun-slash-attempt");

        // Slashing authority slashes during unbonding period
        vm.prank(slashingAuthority);
        stakeContract.slash(operator, 15_000e18, evidence);

        assertEq(hephToken.balanceOf(burnVault), 15_000e18);
        (uint256 remainingUnbond,) = stakeContract.unbondRequestOf(operator);
        assertEq(remainingUnbond, 5_000e18);

        // After unbond period, operator can only withdraw the remaining 5,000 HEPH
        vm.warp(block.timestamp + 7 days + 1);
        uint256 balBefore = hephToken.balanceOf(operator);
        vm.prank(operator);
        stakeContract.withdrawUnstaked();
        assertEq(hephToken.balanceOf(operator) - balBefore, 5_000e18);
    }

    function test_Slash_BothActiveAndUnbonding() public {
        vm.startPrank(operator);
        stakeContract.stake(10_000e18);
        stakeContract.requestUnstake(6_000e18); // 4,000 active, 6,000 unbonding
        vm.stopPrank();

        bytes32 evidence = keccak256("hybrid-slash");

        vm.prank(slashingAuthority);
        stakeContract.slash(operator, 7_000e18, evidence);

        assertEq(stakeContract.stakeOf(operator), 0);
        (uint256 unbondLeft,) = stakeContract.unbondRequestOf(operator);
        assertEq(unbondLeft, 3_000e18);
        assertEq(hephToken.balanceOf(burnVault), 7_000e18);
    }

    function test_Slash_RevertIf_InsufficientTotalStake() public {
        vm.prank(operator);
        stakeContract.stake(5_000e18);

        vm.prank(slashingAuthority);
        vm.expectRevert(IHephStake.InsufficientStake.selector);
        stakeContract.slash(operator, 6_000e18, keccak256("evidence"));
    }

    function test_Slash_RevertIf_NotAuthority() public {
        vm.prank(operator);
        stakeContract.stake(20_000e18);

        vm.prank(stranger);
        vm.expectRevert(IHephStake.NotSlashingAuthority.selector);
        stakeContract.slash(operator, 5_000e18, keccak256("evidence"));
    }

    function test_Constructor_ZeroAddressReverts() public {
        vm.expectRevert(IHephStake.ZeroAddress.selector);
        new HephStake(address(0), burnVault, slashingAuthority, owner);

        vm.expectRevert(IHephStake.ZeroAddress.selector);
        new HephStake(address(hephToken), address(0), slashingAuthority, owner);

        vm.expectRevert(IHephStake.ZeroAddress.selector);
        new HephStake(address(hephToken), burnVault, address(0), owner);

        vm.expectRevert(abi.encodeWithSelector(bytes4(keccak256("OwnableInvalidOwner(address)")), address(0)));
        new HephStake(address(hephToken), burnVault, slashingAuthority, address(0));
    }

    function test_Constructor_InvalidDecimalsReverts() public {
        // Token with 6 decimals reverts with InvalidToken (IMM-04)
        MockERC20 token6 = new MockERC20("6 Dec Token", "DEC6", 6);
        vm.expectRevert(IHephStake.InvalidToken.selector);
        new HephStake(address(token6), burnVault, slashingAuthority, owner);
    }
}
