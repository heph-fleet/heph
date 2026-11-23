// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {MockEndpointV2} from "../mocks/MockEndpointV2.sol";
import {PassportBroadcaster} from "../../src/omnichain/PassportBroadcaster.sol";
import {PassportMirror} from "../../src/omnichain/PassportMirror.sol";
import {PassportState} from "../../src/omnichain/PassportTypes.sol";
import {MachineRegistry} from "../../src/MachineRegistry.sol";
import {IMachineRegistry} from "../../src/interfaces/IMachineRegistry.sol";
import {MockUSDG} from "../../src/mocks/MockUSDG.sol";
import {Origin, MessagingFee} from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";

contract PassportOmnichainTest is Test {
    // Endpoints & IDs
    uint32 internal constant ROBINHOOD_EID = 30300; // Mock source eid
    uint32 internal constant ARBITRUM_EID = 30110; // Mock destination eid

    MockEndpointV2 internal srcEndpoint;
    MockEndpointV2 internal dstEndpoint;

    MachineRegistry internal registry;
    PassportBroadcaster internal broadcaster;
    PassportMirror internal mirror;

    address internal owner = makeAddr("owner");
    address internal operator = makeAddr("operator");
    address internal machineAccount1 = makeAddr("machineAccount1");
    address internal machineAccount2 = makeAddr("machineAccount2");
    address internal machineAccount3 = makeAddr("machineAccount3");
    address internal stranger = makeAddr("stranger");

    bytes32 internal ref001;
    bytes32 internal ref002;
    bytes32 internal ref003;

    function setUp() public {
        vm.deal(owner, 100 ether);
        vm.deal(operator, 100 ether);
        vm.deal(stranger, 100 ether);

        // 1. Deploy Mock Endpoints
        srcEndpoint = new MockEndpointV2(ROBINHOOD_EID);
        dstEndpoint = new MockEndpointV2(ARBITRUM_EID);

        srcEndpoint.setDestEndpoint(ARBITRUM_EID, address(dstEndpoint));
        dstEndpoint.setDestEndpoint(ROBINHOOD_EID, address(srcEndpoint));

        // 2. Deploy Registry on Source Chain
        registry = new MachineRegistry(owner);

        // 3. Deploy Broadcaster & Mirror
        broadcaster = new PassportBroadcaster(address(srcEndpoint), owner, address(registry));
        mirror = new PassportMirror(address(dstEndpoint), owner, 24 hours);

        // 4. Wire Peers
        bytes32 broadcasterPeer = bytes32(uint256(uint160(address(broadcaster))));
        bytes32 mirrorPeer = bytes32(uint256(uint160(address(mirror))));

        vm.startPrank(owner);
        broadcaster.setPeer(ARBITRUM_EID, mirrorPeer);
        mirror.setPeer(ROBINHOOD_EID, broadcasterPeer);
        vm.stopPrank();

        // 5. Register Reference Machines
        vm.startPrank(operator);
        IMachineRegistry.SpendPolicy memory policy =
            IMachineRegistry.SpendPolicy({maxUsdgOutPerSwap: 50e6, dailyUsdgOutCap: 200e6, enabled: true});

        ref001 = registry.registerMachine(machineAccount1, operator, keccak256("attest1"), policy);
        ref002 = registry.registerMachine(machineAccount2, operator, keccak256("attest2"), policy);
        ref003 = registry.registerMachine(machineAccount3, operator, keccak256("attest3"), policy);
        vm.stopPrank();
    }

    /// @notice Scenario O1: Initial sync of 3 reference machines to destination chain
    function test_O1_InitialSync_AllMachinesActive() public {
        vm.startPrank(operator);
        broadcaster.sync{value: 0.001 ether}(ref001, ARBITRUM_EID);
        broadcaster.sync{value: 0.001 ether}(ref002, ARBITRUM_EID);
        broadcaster.sync{value: 0.001 ether}(ref003, ARBITRUM_EID);
        vm.stopPrank();

        assertTrue(mirror.isActive(ref001), "REF-001 should be active");
        assertTrue(mirror.isActive(ref002), "REF-002 should be active");
        assertTrue(mirror.isActive(ref003), "REF-003 should be active");

        PassportState memory p1 = mirror.getPassport(ref001);
        assertEq(p1.machineId, ref001);
        assertEq(p1.operator, operator);
        assertEq(p1.smartAccount, machineAccount1);
        assertEq(p1.version, 1);
        assertFalse(p1.machineFrozen);
        assertFalse(p1.fleetFrozen);
    }

    /// @notice Scenario O2: Freeze REF-003 on Robinhood Chain -> isActive becomes false on Mirror
    function test_O2_Freeze_PropagatesToMirror() public {
        // First sync
        vm.prank(operator);
        broadcaster.sync{value: 0.001 ether}(ref003, ARBITRUM_EID);
        assertTrue(mirror.isActive(ref003));

        // Freeze on source chain
        vm.prank(operator);
        registry.freezeMachine(ref003);
        assertTrue(registry.isFrozen(ref003));

        // Broadcast updated state
        vm.prank(operator);
        broadcaster.sync{value: 0.001 ether}(ref003, ARBITRUM_EID);

        // Verification on Mirror
        assertFalse(mirror.isActive(ref003), "REF-003 must be inactive after freeze sync");

        PassportState memory p3 = mirror.getPassport(ref003);
        assertTrue(p3.machineFrozen, "machineFrozen flag must be true");
        assertEq(p3.version, 2, "version must increment to 2");
    }

    /// @notice Scenario O3: Unfreeze REF-003 -> returns true, version increments
    function test_O3_Unfreeze_RestoresActiveWithHigherVersion() public {
        // Setup frozen state
        vm.startPrank(operator);
        registry.freezeMachine(ref003);
        broadcaster.sync{value: 0.001 ether}(ref003, ARBITRUM_EID);
        assertFalse(mirror.isActive(ref003));

        // Unfreeze
        registry.unfreezeMachine(ref003);
        assertFalse(registry.isFrozen(ref003));

        // Broadcast unfreeze
        broadcaster.sync{value: 0.001 ether}(ref003, ARBITRUM_EID);
        vm.stopPrank();

        assertTrue(mirror.isActive(ref003), "REF-003 must be active again");
        PassportState memory p3 = mirror.getPassport(ref003);
        assertFalse(p3.machineFrozen);
        assertEq(p3.version, 2);
    }

    /// @notice Scenario O4: Replay attack (resending stale/duplicate version payload) rejected by Mirror
    function test_O4_ReplayAttack_StaleVersionRejected() public {
        vm.prank(operator);
        broadcaster.sync{value: 0.001 ether}(ref001, ARBITRUM_EID);
        assertEq(mirror.getPassport(ref001).version, 1);

        // Construct a stale version payload (version 1)
        PassportState memory staleState = PassportState({
            machineId: ref001,
            operator: operator,
            smartAccount: machineAccount1,
            tier: 0,
            machineFrozen: true, // Attacker tries to falsely freeze using old version
            fleetFrozen: false,
            version: 1, // Stale!
            updatedAt: uint64(block.timestamp)
        });

        bytes memory message = abi.encode(staleState);
        bytes32 broadcasterPeer = bytes32(uint256(uint160(address(broadcaster))));

        // Directly invoke deliverMessage simulating replayed packet
        vm.expectRevert();
        dstEndpoint.deliverMessage(ROBINHOOD_EID, broadcasterPeer, address(mirror), keccak256("guid"), message, 99);

        // Status on mirror remains active and unchanged!
        assertTrue(mirror.isActive(ref001), "REF-001 must not be compromised by stale version");
        assertFalse(mirror.getPassport(ref001).machineFrozen);
    }

    /// @notice Scenario O5: Message from non-peer address rejected by Mirror
    function test_O5_UnauthorizedPeer_Rejected() public {
        bytes32 roguePeer = bytes32(uint256(uint160(stranger)));

        PassportState memory state = PassportState({
            machineId: ref001,
            operator: stranger,
            smartAccount: stranger,
            tier: 2,
            machineFrozen: false,
            fleetFrozen: false,
            version: 99,
            updatedAt: uint64(block.timestamp)
        });

        bytes memory message = abi.encode(state);

        vm.expectRevert();
        dstEndpoint.deliverMessage(ROBINHOOD_EID, roguePeer, address(mirror), keccak256("fakeGuid"), message, 1);
    }

    /// @notice Scenario O6: Keeper offline, permissionless sync() called manually
    function test_O6_PermissionlessSync_ByStrangerOrOperator() public {
        // Stranger triggers sync and pays fee
        vm.prank(stranger);
        broadcaster.sync{value: 0.001 ether}(ref002, ARBITRUM_EID);

        assertTrue(mirror.isActive(ref002), "Sync triggered by stranger succeeds");
        assertEq(mirror.getPassport(ref002).version, 1);
    }

    /// @notice Security test: Staleness fail-closed when data > 24 hours
    function test_StalenessTimeout_FailClosed() public {
        vm.prank(operator);
        broadcaster.sync{value: 0.001 ether}(ref001, ARBITRUM_EID);
        assertTrue(mirror.isActive(ref001));

        // Warp time forward by 24 hours + 1 second
        vm.warp(block.timestamp + 24 hours + 1);

        // isActive must now return false because the status is stale
        assertFalse(mirror.isActive(ref001), "Stale passport must return isActive == false");

        // Refreshing status via sync restores isActive
        vm.prank(operator);
        broadcaster.sync{value: 0.001 ether}(ref001, ARBITRUM_EID);
        assertTrue(mirror.isActive(ref001), "Fresh sync restores isActive == true");
    }

    /// @notice Fleet freeze test: Freezing the entire operator fleet
    function test_FleetFreeze_PropagatesToMirror() public {
        vm.startPrank(operator);
        broadcaster.sync{value: 0.001 ether}(ref001, ARBITRUM_EID);
        broadcaster.sync{value: 0.001 ether}(ref002, ARBITRUM_EID);

        // Operator freezes fleet
        registry.freezeFleet();
        broadcaster.sync{value: 0.001 ether}(ref001, ARBITRUM_EID);
        vm.stopPrank();

        assertFalse(mirror.isActive(ref001), "Fleet freeze makes ref001 inactive");
        assertTrue(mirror.getPassport(ref001).fleetFrozen);
    }

    /// @notice Quote fee calculation test
    function test_QuoteFee() public view {
        MessagingFee memory fee = broadcaster.quote(ref001, ARBITRUM_EID);
        assertEq(fee.nativeFee, 0.001 ether);
    }

    /// @notice Rescue ether withdrawal test on Mirror
    function test_Mirror_WithdrawEther_OwnerOnly() public {
        vm.deal(address(mirror), 1 ether);
        assertEq(address(mirror).balance, 1 ether);

        address payable recipient = payable(makeAddr("recipient"));

        // Stranger cannot withdraw
        vm.prank(stranger);
        vm.expectRevert();
        mirror.withdraw(recipient, 1 ether);

        // Owner can withdraw
        vm.prank(owner);
        mirror.withdraw(recipient, 1 ether);

        assertEq(address(mirror).balance, 0);
        assertEq(recipient.balance, 1 ether);
    }

    /// @notice Staleness limit bounds validation test
    function test_StalenessLimit_BoundsRevert() public {
        vm.startPrank(owner);
        // Too short (< 1 hour) must revert
        vm.expectRevert(PassportMirror.LimitOutOfRange.selector);
        mirror.setStalenessLimit(59 minutes);

        // Too long (> 30 days) must revert
        vm.expectRevert(PassportMirror.LimitOutOfRange.selector);
        mirror.setStalenessLimit(31 days);

        // Valid range (between 1 hour and 30 days)
        mirror.setStalenessLimit(48 hours);
        assertEq(mirror.stalenessLimit(), 48 hours);
        vm.stopPrank();
    }

    /// @notice Security test: smartAccount address(0) automatically yields isActive == false
    function test_ZeroSmartAccount_Inactive() public {
        PassportState memory state = PassportState({
            machineId: ref001,
            operator: operator,
            smartAccount: address(0), // Corrupted / invalid
            tier: 0,
            machineFrozen: false,
            fleetFrozen: false,
            version: 10,
            updatedAt: uint64(block.timestamp)
        });

        bytes memory message = abi.encode(state);
        bytes32 broadcasterPeer = bytes32(uint256(uint160(address(broadcaster))));

        dstEndpoint.deliverMessage(ROBINHOOD_EID, broadcasterPeer, address(mirror), keccak256("guid0"), message, 10);

        assertFalse(mirror.isActive(ref001), "Zero smartAccount must never be active");
    }

    /// @notice Rescue ERC-20 token withdrawal test on Mirror and Broadcaster
    function test_RescueERC20Token_MirrorAndBroadcaster() public {
        MockUSDG token = new MockUSDG();
        token.mint(address(mirror), 100e6);
        token.mint(address(broadcaster), 200e6);

        address recipient = makeAddr("recipient");

        // Stranger reverts
        vm.prank(stranger);
        vm.expectRevert();
        mirror.withdrawToken(address(token), recipient, 100e6);

        // Owner succeeds on Mirror
        vm.prank(owner);
        mirror.withdrawToken(address(token), recipient, 100e6);
        assertEq(token.balanceOf(recipient), 100e6);

        // Owner succeeds on Broadcaster
        vm.prank(owner);
        broadcaster.withdrawToken(address(token), recipient, 200e6);
        assertEq(token.balanceOf(recipient), 300e6);
    }

    /// @notice Rescue native ether test on Broadcaster
    function test_Broadcaster_WithdrawEther_OwnerOnly() public {
        vm.deal(address(broadcaster), 2 ether);
        address payable recipient = payable(makeAddr("recipient"));

        vm.prank(stranger);
        vm.expectRevert();
        broadcaster.withdraw(recipient, 2 ether);

        vm.prank(owner);
        broadcaster.withdraw(recipient, 2 ether);
        assertEq(recipient.balance, 2 ether);
    }
}
