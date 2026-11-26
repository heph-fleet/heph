// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {SentinelGuardianModule} from "../src/SentinelGuardianModule.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";

contract SentinelSecurityTest is Test {
    MachineRegistry public registry;
    SentinelGuardianModule public sentinelModule;

    address public owner = address(0xAA1);
    address public operator = address(0xBB1);
    address public sentinel = address(0x555);
    address public attacker = address(0xDEAD);
    address public hook = address(0xDD1);
    address public machineAccount = address(0xCC1);
    address public machineSigner = address(0xCC2);

    bytes32 public sampleAttestation = keccak256("hardware-sample-tpm");
    bytes32 public machineId;

    event SentinelAuthorized(address indexed sentinel, bool authorized);
    event SentinelGuardedUpdated(bytes32 indexed machineId, address indexed operator, bool enabled);
    event SentinelFleetGuardedUpdated(address indexed operator, bool enabled);
    event SentinelMachineFrozen(
        bytes32 indexed machineId, address indexed triggeredBy, bytes32 indexed reasonCode, uint64 timestamp
    );
    event SentinelFleetFrozen(
        address indexed operator, address indexed triggeredBy, bytes32 indexed reasonCode, uint64 timestamp
    );
    event MachineFrozen(bytes32 indexed machineId, address indexed by);
    event MachineUnfrozen(bytes32 indexed machineId, address indexed by);

    function setUp() public {
        vm.warp(1_700_000_000);

        vm.startPrank(owner);
        registry = new MachineRegistry(owner);
        registry.setHook(hook);
        sentinelModule = new SentinelGuardianModule(address(registry), owner, sentinel);
        vm.stopPrank();

        IMachineRegistry.SpendPolicy memory policy =
            IMachineRegistry.SpendPolicy({maxUsdgOutPerSwap: 500e6, dailyUsdgOutCap: 2000e6, enabled: true});

        vm.prank(operator);
        machineId = registry.registerMachine(machineAccount, machineSigner, sampleAttestation, policy);

        // Operator configures Sentinel as guardian on MachineRegistry
        vm.prank(operator);
        registry.setGuardian(address(sentinelModule));

        // Operator opts into Sentinel autonomous protection on the module
        vm.prank(operator);
        sentinelModule.setMachineGuarded(machineId, true);
    }

    // --- Scenario S1: Operator Enables Sentinel Guardian ---
    function test_S1_OperatorEnablesSentinelGuardian() public view {
        assertEq(registry.guardianOf(operator), address(sentinelModule));
        assertTrue(sentinelModule.isSentinelGuarded(machineId));
        assertFalse(registry.isFrozen(machineId));
    }

    // --- Scenario S2: Sentinel Triggers Freeze with Reason Code ---
    function test_S2_SentinelTriggersFreezeWithReasonCode() public {
        bytes32 reason = bytes32("RATE_SPIKE");

        vm.expectEmit(true, true, true, true, address(registry));
        emit MachineFrozen(machineId, address(sentinelModule));

        vm.expectEmit(true, true, true, true, address(sentinelModule));
        emit SentinelMachineFrozen(machineId, sentinel, reason, uint64(block.timestamp));

        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, reason);

        assertTrue(registry.isFrozen(machineId));
    }

    // --- Scenario S3: Frozen Machine Cannot Transact ---
    function test_S3_FrozenMachineCannotTransact() public {
        bytes32 reason = bytes32("CAP_VELOCITY");
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, reason);

        assertTrue(registry.isFrozen(machineId));

        // Attempting to consume spend from hook reverts immediately
        vm.prank(hook);
        vm.expectRevert(IMachineRegistry.MachineIsFrozen.selector);
        registry.consumeSpend(machineId, 100e6);
    }

    // --- Scenario S4: Sentinel Key Security Invariant (Freeze-Only Guarantee) ---
    function test_S4_SentinelCannotUnfreezeOrModifyPolicies() public {
        // Freeze first
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, bytes32("REPEATED_REJECTS"));
        assertTrue(registry.isFrozen(machineId));

        // Invariant 1: Sentinel cannot unfreeze directly on MachineRegistry
        vm.prank(sentinel);
        vm.expectRevert(IMachineRegistry.NotOperator.selector);
        registry.unfreezeMachine(machineId);

        // Invariant 2: Sentinel module has no unfreeze method (low level call must fail)
        vm.prank(sentinel);
        (bool success,) = address(sentinelModule).call(abi.encodeWithSignature("unfreezeMachine(bytes32)", machineId));
        assertFalse(success);

        // Invariant 3: Sentinel cannot alter spend policy
        IMachineRegistry.SpendPolicy memory roguePolicy =
            IMachineRegistry.SpendPolicy({maxUsdgOutPerSwap: 1_000_000e6, dailyUsdgOutCap: 1_000_000e6, enabled: true});
        vm.prank(sentinel);
        vm.expectRevert(IMachineRegistry.NotOperator.selector);
        registry.setPolicy(machineId, roguePolicy);

        // Invariant 4: Sentinel cannot alter session signer
        vm.prank(sentinel);
        vm.expectRevert(IMachineRegistry.NotOperator.selector);
        registry.setSigner(machineId, attacker);

        // Machine remains safely frozen
        assertTrue(registry.isFrozen(machineId));
    }

    // --- Scenarios S5-S8: Reason Code Evaluations ---
    function test_S5_RateSpikeFreeze() public {
        bytes32 reason = bytes32("RATE_SPIKE");
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, reason);
        assertTrue(registry.isFrozen(machineId));
    }

    function test_S6_RepeatedRejectsFreeze() public {
        bytes32 reason = bytes32("REPEATED_REJECTS");
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, reason);
        assertTrue(registry.isFrozen(machineId));
    }

    function test_S7_NewCounterpartyFreeze() public {
        bytes32 reason = bytes32("NEW_COUNTERPARTY");
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, reason);
        assertTrue(registry.isFrozen(machineId));
    }

    function test_S8_CapVelocityFreeze() public {
        bytes32 reason = bytes32("CAP_VELOCITY");
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, reason);
        assertTrue(registry.isFrozen(machineId));
    }

    // --- Scenario S9: Operator Disables Sentinel ---
    function test_S9_DisablingSentinelPreventsFreeze() public {
        // Operator disables Sentinel protection
        vm.prank(operator);
        sentinelModule.setMachineGuarded(machineId, false);
        assertFalse(sentinelModule.isSentinelGuarded(machineId));

        // Sentinel freeze call should now revert
        vm.prank(sentinel);
        vm.expectRevert(abi.encodeWithSelector(SentinelGuardianModule.SentinelNotGuarded.selector, machineId));
        sentinelModule.freezeMachine(machineId, bytes32("RATE_SPIKE"));

        // Machine is not frozen
        assertFalse(registry.isFrozen(machineId));
    }

    // --- Scenario S10: Operator Unfreezes After Incident Review ---
    function test_S10_OperatorUnfreezesMachine() public {
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, bytes32("OFF_HOURS"));
        assertTrue(registry.isFrozen(machineId));

        // Operator unfreezes via MachineRegistry
        vm.prank(operator);
        registry.unfreezeMachine(machineId);

        assertFalse(registry.isFrozen(machineId));

        // Machine can now transact normally again
        vm.prank(hook);
        IMachineRegistry.Tier tier = registry.consumeSpend(machineId, 50e6);
        assertEq(uint256(tier), uint256(IMachineRegistry.Tier.Bronze));
    }

    // --- Fleet Freezing Tests ---
    function test_FleetGuardAndFreeze() public {
        vm.prank(operator);
        sentinelModule.setFleetGuarded(true);
        assertTrue(sentinelModule.isFleetGuarded(operator));

        vm.prank(sentinel);
        sentinelModule.freezeFleet(operator, bytes32("RATE_SPIKE"));

        assertTrue(registry.fleetFrozenOf(operator));

        // Hook transactions for all machines of this operator are blocked
        vm.prank(hook);
        vm.expectRevert(IMachineRegistry.FleetIsFrozen.selector);
        registry.consumeSpend(machineId, 10e6);
    }

    // --- Batch Freezing Tests ---
    function test_BatchFreeze() public {
        bytes32[] memory ids = new bytes32[](2);
        ids[0] = machineId;
        ids[1] = keccak256("non-existent-machine-id"); // Should not revert batch

        vm.prank(sentinel);
        sentinelModule.freezeBatch(ids, bytes32("CAP_VELOCITY"));

        assertTrue(registry.isFrozen(machineId));
    }

    // --- Idempotency Test ---
    function test_FreezeIdempotencyDoesNotRevert() public {
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, bytes32("RATE_SPIKE"));
        assertTrue(registry.isFrozen(machineId));

        // Re-executing freeze on already frozen machine succeeds without revert
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, bytes32("RATE_SPIKE"));
        assertTrue(registry.isFrozen(machineId));
    }

    // --- Unauthorized Caller Tests ---
    function test_UnauthorizedCallerCannotFreeze() public {
        vm.prank(attacker);
        vm.expectRevert(SentinelGuardianModule.NotSentinel.selector);
        sentinelModule.freezeMachine(machineId, bytes32("RATE_SPIKE"));
    }

    function test_NonOperatorCannotToggleSentinel() public {
        vm.prank(attacker);
        vm.expectRevert(SentinelGuardianModule.NotMachineOperator.selector);
        sentinelModule.setMachineGuarded(machineId, false);
    }

    function test_RevertIf_NotAuthorizedOnRegistry() public {
        // Reset guardian on registry to zero address
        vm.prank(operator);
        registry.setGuardian(address(0));

        // Sentinel freeze should now revert with NotAuthorizedOnRegistry
        vm.prank(sentinel);
        vm.expectRevert(abi.encodeWithSelector(SentinelGuardianModule.NotAuthorizedOnRegistry.selector, operator));
        sentinelModule.freezeMachine(machineId, bytes32("RATE_SPIKE"));
    }

    // --- Fuzz Tests ---
    function testFuzz_UnauthorizedCallersCannotFreeze(address randomCaller, bytes32 randomReason) public {
        vm.assume(randomCaller != sentinel && randomCaller != owner);

        vm.prank(randomCaller);
        vm.expectRevert(SentinelGuardianModule.NotSentinel.selector);
        sentinelModule.freezeMachine(machineId, randomReason);
    }

    function testFuzz_SentinelCanFreezeWithAnyReason(bytes32 reason) public {
        vm.prank(sentinel);
        sentinelModule.freezeMachine(machineId, reason);
        assertTrue(registry.isFrozen(machineId));
    }
}
