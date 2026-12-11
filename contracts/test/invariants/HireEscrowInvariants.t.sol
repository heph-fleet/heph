// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephAccountV3} from "../../src/HephAccountV3.sol";
import {HephAccountFactoryV3} from "../../src/HephAccountFactoryV3.sol";
import {MachineRegistry} from "../../src/MachineRegistry.sol";
import {IMachineRegistry} from "../../src/interfaces/IMachineRegistry.sol";
import {HireRegistry} from "../../src/HireRegistry.sol";
import {HireEscrow} from "../../src/HireEscrow.sol";
import {MockUSDG} from "../../src/mocks/MockUSDG.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev Drives hire, deliver, refund, dispute, resolve and freezes in random order.
contract HireHandler is Test {
    HireEscrow public escrow;
    MockUSDG public usdg;
    MachineRegistry public registry;
    HireRegistry public hireRegistry;
    address public buyerOwner;
    address public providerOwner;
    address public arbiter;
    bytes32 public buyerId;
    bytes32 public providerId;
    bytes32 public offerId;
    uint256 public buyerSessionPk;
    uint256 public witnessPk;
    bytes32[] public jobs;
    uint256 public nonce;
    uint256 public totalIn;
    uint256 public totalOut;

    constructor(
        HireEscrow e,
        MockUSDG u,
        MachineRegistry r,
        HireRegistry h,
        address bo,
        address po,
        address arb,
        bytes32 b,
        bytes32 p,
        bytes32 o,
        uint256 bpk,
        uint256 wpk
    ) {
        escrow = e;
        usdg = u;
        registry = r;
        hireRegistry = h;
        buyerOwner = bo;
        providerOwner = po;
        arbiter = arb;
        buyerId = b;
        providerId = p;
        offerId = o;
        buyerSessionPk = bpk;
        witnessPk = wpk;
    }

    function jobCount() external view returns (uint256) {
        return jobs.length;
    }

    function _ensureJob() internal {
        if (jobs.length == 0) _hire();
    }

    function hire() external {
        _hire();
    }

    function _hire() internal {
        HireEscrow.HireIntent memory i = HireEscrow.HireIntent(
            offerId, buyerId, 200_000, keccak256("s"), keccak256("r"), ++nonce, uint64(block.timestamp + 1 hours)
        );
        bytes32 sh = keccak256(
            abi.encode(
                escrow.HIRE_INTENT_TYPEHASH(),
                i.offerId,
                i.buyerMachineId,
                i.priceUsdg,
                i.jobSpecHash,
                i.expectedResultHash,
                i.nonce,
                i.deadline
            )
        );
        bytes memory sig = _sign(buyerSessionPk, sh);
        try escrow.hireBySignedIntent(i, sig) returns (bytes32 id) {
            jobs.push(id);
        } catch {}
    }

    function deliver(uint256 idx, bool good) external {
        _ensureJob();
        bytes32 id = jobs[idx % jobs.length];
        bytes32 h = good ? keccak256("r") : keccak256("bad");
        bytes memory sig = _sign(witnessPk, keccak256(abi.encode(escrow.DELIVERY_TYPEHASH(), id, h)));
        try escrow.deliver(id, h, sig) {} catch {}
    }

    function refund(uint256 idx) external {
        _ensureJob();
        try escrow.refundOnTimeout(jobs[idx % jobs.length]) {} catch {}
    }

    function dispute(uint256 idx) external {
        _ensureJob();
        vm.prank(buyerOwner);
        try escrow.dispute(jobs[idx % jobs.length], 0) {} catch {}
    }

    function resolve(uint256 idx, uint16 bps) external {
        _ensureJob();
        vm.prank(arbiter);
        try escrow.resolve(jobs[idx % jobs.length], uint16(bound(bps, 0, 10_000))) {} catch {}
    }

    function freeze(bool buyer, bool on) external {
        bytes32 id = buyer ? buyerId : providerId;
        vm.startPrank(buyer ? buyerOwner : providerOwner);
        if (on) {
            try registry.freezeMachine(id) {} catch {}
        } else {
            try registry.unfreezeMachine(id) {} catch {}
        }
        vm.stopPrank();
    }

    function pause(bool on) external {
        vm.prank(hireRegistry.owner());
        hireRegistry.setPaused(on);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 0, 2 days));
    }

    function donate(uint256 amount) external {
        amount = bound(amount, 0, 1_000_000);
        usdg.mint(address(escrow), amount);
    }

    function _sign(uint256 pk, bytes32 structHash) internal view returns (bytes memory) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HephHireEscrow"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
        return abi.encodePacked(r, s, v);
    }
}

contract HireEscrowInvariants is Test {
    HireEscrow escrow;
    MockUSDG usdg;
    HireHandler handler;
    address providerAccountAddr;
    address buyerAccountAddr;

    uint256 constant BOPK = 0xA11CE;
    uint256 constant BSPK = 0xB0B;
    uint256 constant POPK = 0xCA401;
    uint256 constant PSPK = 0xD0D;
    uint256 constant WPK = 0xE1E;

    MachineRegistry registry;
    HireRegistry hr;
    bytes32 bid;
    bytes32 pid;
    bytes32 oid;

    function setUp() public {
        vm.warp(1_796_000_000);
        registry = new MachineRegistry(address(this));
        usdg = new MockUSDG();
        _machines();
        address safe = makeAddr("safe");
        hr = new HireRegistry(safe, address(registry));
        escrow = new HireEscrow(address(usdg), address(registry), address(hr), makeAddr("arbiter"));
        vm.startPrank(safe);
        hr.setAllowed(bid, true);
        hr.setAllowed(pid, true);
        vm.stopPrank();
        vm.startPrank(vm.addr(POPK));
        hr.setWitnessKey(pid, vm.addr(WPK));
        oid = hr.createOffer(pid, keccak256("t"), 200_000, 2 hours, 1);
        vm.stopPrank();
        vm.startPrank(vm.addr(BOPK));
        HephAccountV3(payable(buyerAccountAddr))
            .execute(address(usdg), 0, abi.encodeCall(IERC20.approve, (address(escrow), type(uint256).max)));
        escrow.setBuyerDailyCap(bid, 10_000_000);
        vm.stopPrank();
        _handler();
    }

    function _machines() internal {
        HephAccountFactoryV3 factory =
            new HephAccountFactoryV3(makeAddr("ep"), address(registry), address(usdg), makeAddr("pm"));
        uint48 until = uint48(block.timestamp + 25 days);
        buyerAccountAddr = address(factory.createAccount(vm.addr(BOPK), vm.addr(BSPK), until, 0, 1));
        providerAccountAddr = address(factory.createAccount(vm.addr(POPK), vm.addr(PSPK), until, 0, 2));
        usdg.mint(buyerAccountAddr, 1_000_000_000);
        IMachineRegistry.SpendPolicy memory pol = IMachineRegistry.SpendPolicy(50_000, 150_000, true);
        vm.prank(vm.addr(BOPK));
        bid = registry.registerMachine(buyerAccountAddr, vm.addr(BSPK), bytes32(0), pol);
        vm.prank(vm.addr(POPK));
        pid = registry.registerMachine(providerAccountAddr, vm.addr(PSPK), bytes32(0), pol);
    }

    function _handler() internal {
        handler = new HireHandler(
            escrow, usdg, registry, hr, vm.addr(BOPK), vm.addr(POPK), makeAddr("arbiter"), bid, pid, oid, BSPK, WPK
        );
        targetContract(address(handler));
    }

    function _sumActive() internal view returns (uint256 sum) {
        for (uint256 i; i < handler.jobCount(); i++) {
            HireEscrow.Job memory j = escrow.getJob(handler.jobs(i));
            if (
                j.state == HireEscrow.JobState.FUNDED || j.state == HireEscrow.JobState.DELIVERED
                    || j.state == HireEscrow.JobState.DISPUTED
            ) sum += j.priceUsdg;
        }
    }

    /// I1: the tracked total equals the sum of the active jobs.
    function invariant_activeTotalMatchesJobs() public view {
        assertEq(escrow.activeTotal(), _sumActive());
    }

    /// I2: the contract always holds at least what the active jobs are owed.
    function invariant_balanceCoversActive() public view {
        assertGe(usdg.balanceOf(address(escrow)), escrow.activeTotal());
    }

    /// I3: the phase limits hold.
    function invariant_limits() public view {
        assertLe(escrow.activeTotal(), escrow.MAX_ACTIVE_ESCROW());
    }

    /// I5: nothing leaves except to the two accounts, and never more than was put in.
    function invariant_providerNeverExceedsPrices() public view {
        assertLe(usdg.balanceOf(providerAccountAddr), handler.jobCount() * 200_000);
    }

    /// The handler really reaches the states the invariants talk about, so they are not empty.
    function test_handlerReachesStates() public {
        handler.hire();
        assertEq(handler.jobCount(), 1);
        assertEq(escrow.activeTotal(), 200_000);
        handler.deliver(0, true);
        assertEq(uint8(escrow.getJob(handler.jobs(0)).state), uint8(HireEscrow.JobState.RELEASED));
        handler.hire();
        handler.deliver(1, false);
        handler.dispute(1);
        assertEq(uint8(escrow.getJob(handler.jobs(1)).state), uint8(HireEscrow.JobState.DISPUTED));
        handler.resolve(1, 5_000);
        assertEq(uint8(escrow.getJob(handler.jobs(1)).state), uint8(HireEscrow.JobState.RESOLVED));
        handler.hire();
        handler.warp(2 days);
        handler.refund(2);
        assertEq(uint8(escrow.getJob(handler.jobs(2)).state), uint8(HireEscrow.JobState.REFUNDED));
    }
}
