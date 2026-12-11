// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephAccountV3} from "../src/HephAccountV3.sol";
import {HephAccountFactoryV3} from "../src/HephAccountFactoryV3.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {HireRegistry} from "../src/HireRegistry.sol";
import {HireEscrow} from "../src/HireEscrow.sol";
import {MockUSDG} from "../src/mocks/MockUSDG.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev A token that keeps one percent of every transfer.
contract FeeToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

/// @dev A token that calls back into the escrow while it pays out, to try to take the money twice.
contract ReentrantToken is ERC20 {
    HireEscrow public target;
    bytes32 public jobId;
    bool public armed;
    bool public reenterBlocked;

    constructor() ERC20("Evil", "EVIL") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(HireEscrow t, bytes32 id) external {
        target = t;
        jobId = id;
        armed = true;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (armed) {
            armed = false;
            try target.refundOnTimeout(jobId) {}
            catch {
                reenterBlocked = true;
            }
            try target.dispute(jobId, bytes32(0)) {}
            catch {
                reenterBlocked = true;
            }
        }
        return super.transfer(to, amount);
    }
}

contract HireEscrowTest is Test {
    uint256 constant BUYER_OWNER_PK = 0xA11CE;
    uint256 constant BUYER_SESSION_PK = 0xB0B;
    uint256 constant PROVIDER_OWNER_PK = 0xCA401;
    uint256 constant PROVIDER_SESSION_PK = 0xD0D;
    uint256 constant WITNESS_PK = 0xE1E;

    address buyerOwner = vm.addr(BUYER_OWNER_PK);
    address buyerSession = vm.addr(BUYER_SESSION_PK);
    address providerOwner = vm.addr(PROVIDER_OWNER_PK);
    address providerSession = vm.addr(PROVIDER_SESSION_PK);
    address witness = vm.addr(WITNESS_PK);
    address arbiter = makeAddr("arbiter");
    address safe = makeAddr("safe");
    address relayer = makeAddr("relayer");

    MachineRegistry registry;
    MockUSDG usdg;
    HephAccountFactoryV3 factory;
    HireRegistry hireRegistry;
    HireEscrow escrow;
    HephAccountV3 buyerAccount;
    HephAccountV3 providerAccount;
    bytes32 buyerId;
    bytes32 providerId;
    bytes32 offerId;

    uint256 constant PRICE = 200_000;
    bytes32 constant SPEC = keccak256("spec");
    bytes32 constant EXPECTED = keccak256("result");
    uint256 nonce;

    function setUp() public {
        vm.warp(1_796_000_000);
        registry = new MachineRegistry(address(this));
        usdg = new MockUSDG();
        factory = new HephAccountFactoryV3(makeAddr("entryPoint"), address(registry), address(usdg), makeAddr("pm"));
        uint48 validUntil = uint48(block.timestamp + 20 days);
        buyerAccount = factory.createAccount(buyerOwner, buyerSession, validUntil, 0, 1);
        providerAccount = factory.createAccount(providerOwner, providerSession, validUntil, 0, 2);
        usdg.mint(address(buyerAccount), 10_000_000);

        IMachineRegistry.SpendPolicy memory policy = IMachineRegistry.SpendPolicy(50_000, 150_000, true);
        vm.prank(buyerOwner);
        buyerId = registry.registerMachine(address(buyerAccount), buyerSession, bytes32(0), policy);
        vm.prank(providerOwner);
        providerId = registry.registerMachine(address(providerAccount), providerSession, bytes32(0), policy);

        hireRegistry = new HireRegistry(safe, address(registry));
        escrow = new HireEscrow(address(usdg), address(registry), address(hireRegistry), arbiter);

        vm.startPrank(safe);
        hireRegistry.setAllowed(buyerId, true);
        hireRegistry.setAllowed(providerId, true);
        vm.stopPrank();

        vm.startPrank(providerOwner);
        hireRegistry.setWitnessKey(providerId, witness);
        offerId = hireRegistry.createOffer(providerId, keccak256("data.report"), PRICE, 2 hours, 1);
        vm.stopPrank();

        // The buyer operator gives a bounded allowance and opens a daily cap.
        vm.startPrank(buyerOwner);
        buyerAccount.execute(address(usdg), 0, abi.encodeCall(IERC20.approve, (address(escrow), 2_000_000)));
        escrow.setBuyerDailyCap(buyerId, 1_000_000);
        vm.stopPrank();
    }

    // --- helpers ---

    function _intent(uint256 n) internal view returns (HireEscrow.HireIntent memory) {
        return HireEscrow.HireIntent({
            offerId: offerId,
            buyerMachineId: buyerId,
            priceUsdg: PRICE,
            jobSpecHash: SPEC,
            expectedResultHash: EXPECTED,
            nonce: n,
            deadline: uint64(block.timestamp + 1 hours)
        });
    }

    function _sign(uint256 pk, bytes32 structHash) internal view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domain(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HephHireEscrow"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
    }

    function _signIntent(HireEscrow.HireIntent memory i, uint256 pk) internal view returns (bytes memory) {
        return _sign(
            pk,
            keccak256(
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
            )
        );
    }

    function _hire() internal returns (bytes32 jobId) {
        HireEscrow.HireIntent memory i = _intent(++nonce);
        vm.prank(relayer);
        jobId = escrow.hireBySignedIntent(i, _signIntent(i, BUYER_SESSION_PK));
    }

    function _deliverSig(bytes32 jobId, bytes32 resultHash, uint256 pk) internal view returns (bytes memory) {
        return _sign(pk, keccak256(abi.encode(escrow.DELIVERY_TYPEHASH(), jobId, resultHash)));
    }

    function _deliver(bytes32 jobId, bytes32 resultHash) internal {
        vm.prank(relayer);
        escrow.deliver(jobId, resultHash, _deliverSig(jobId, resultHash, WITNESS_PK));
    }

    // --- happy path ---

    function test_hire_locksFunds() public {
        uint256 before_ = usdg.balanceOf(address(buyerAccount));
        bytes32 jobId = _hire();
        assertEq(usdg.balanceOf(address(escrow)), PRICE);
        assertEq(usdg.balanceOf(address(buyerAccount)), before_ - PRICE);
        assertEq(escrow.activeTotal(), PRICE);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.FUNDED));
    }

    function test_deliver_matchingHash_releasesToProviderAccount() public {
        bytes32 jobId = _hire();
        _deliver(jobId, EXPECTED);
        assertEq(usdg.balanceOf(address(providerAccount)), PRICE);
        assertEq(usdg.balanceOf(address(escrow)), 0);
        assertEq(escrow.activeTotal(), 0);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.RELEASED));
    }

    // --- hire guards ---

    function test_hire_revertsOnWrongSigner() public {
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, PROVIDER_SESSION_PK);
        vm.expectRevert(HireEscrow.InvalidSignature.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsOnReplay() public {
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        escrow.hireBySignedIntent(i, sig);
        vm.expectRevert(HireEscrow.NonceUsed.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenExpired() public {
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.warp(i.deadline + 1);
        vm.expectRevert(HireEscrow.IntentExpired.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsOnPriceChange() public {
        HireEscrow.HireIntent memory i = _intent(1);
        i.priceUsdg = PRICE - 1;
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrow.PriceMismatch.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenDailyCapClosed() public {
        vm.prank(buyerOwner);
        escrow.setBuyerDailyCap(buyerId, 0);
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.DailyCapExceeded.selector, 0, PRICE, 0));
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_dailyCapResetsNextDay() public {
        vm.prank(buyerOwner);
        escrow.setBuyerDailyCap(buyerId, PRICE);
        _hire();
        HireEscrow.HireIntent memory i = _intent(++nonce);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert();
        escrow.hireBySignedIntent(i, sig);
        vm.warp(block.timestamp + 1 days);
        i = _intent(++nonce);
        escrow.hireBySignedIntent(i, _signIntent(i, BUYER_SESSION_PK));
    }

    function test_hire_revertsWhenBuyerFrozen() public {
        vm.prank(buyerOwner);
        registry.freezeMachine(buyerId);
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.MachineFrozen.selector, buyerId));
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenProviderFrozen() public {
        vm.prank(providerOwner);
        registry.freezeMachine(providerId);
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.MachineFrozen.selector, providerId));
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenFleetFrozen() public {
        vm.prank(providerOwner);
        registry.freezeFleet();
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.MachineFrozen.selector, providerId));
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenNotAllowed() public {
        vm.prank(safe);
        hireRegistry.setAllowed(providerId, false);
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.NotAllowed.selector, providerId));
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenPaused() public {
        vm.prank(safe);
        hireRegistry.setPaused(true);
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrow.IsPaused.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenOfferInactive() public {
        vm.prank(providerOwner);
        hireRegistry.setActive(offerId, false);
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrow.OfferInactive.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenSessionKeyRevoked() public {
        vm.prank(buyerOwner);
        buyerAccount.revokeSessionKey();
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrow.SessionKeyNotActive.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWithoutAllowance() public {
        vm.prank(buyerOwner);
        buyerAccount.execute(address(usdg), 0, abi.encodeCall(IERC20.approve, (address(escrow), 0)));
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert();
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenEscrowFull() public {
        vm.startPrank(providerOwner);
        bytes32 big = hireRegistry.createOffer(providerId, keccak256("x"), 500_000, 2 hours, 1);
        vm.stopPrank();
        vm.startPrank(buyerOwner);
        buyerAccount.execute(address(usdg), 0, abi.encodeCall(IERC20.approve, (address(escrow), type(uint256).max)));
        escrow.setBuyerDailyCap(buyerId, 10_000_000);
        vm.stopPrank();
        for (uint256 n = 1; n <= 20; n++) {
            HireEscrow.HireIntent memory i = _intent(n);
            i.offerId = big;
            i.priceUsdg = 500_000;
            escrow.hireBySignedIntent(i, _signIntent(i, BUYER_SESSION_PK));
        }
        assertEq(escrow.activeTotal(), 10_000_000);
        HireEscrow.HireIntent memory j = _intent(21);
        j.offerId = big;
        j.priceUsdg = 500_000;
        bytes memory sig = _signIntent(j, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.EscrowFull.selector, 10_000_000, 500_000));
        escrow.hireBySignedIntent(j, sig);
    }

    // --- deliver ---

    function test_deliver_revertsOnWrongWitness() public {
        bytes32 jobId = _hire();
        bytes memory sig = _deliverSig(jobId, EXPECTED, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrow.InvalidWitnessSignature.selector);
        escrow.deliver(jobId, EXPECTED, sig);
    }

    function test_deliver_signatureBoundToJobAndHash() public {
        bytes32 jobId = _hire();
        bytes memory sig = _deliverSig(jobId, EXPECTED, WITNESS_PK);
        vm.expectRevert(HireEscrow.InvalidWitnessSignature.selector);
        escrow.deliver(jobId, keccak256("other"), sig);
    }

    function test_deliver_revertsAfterDeadline() public {
        bytes32 jobId = _hire();
        vm.warp(block.timestamp + 2 hours + 1);
        bytes memory sig = _deliverSig(jobId, EXPECTED, WITNESS_PK);
        vm.expectRevert(HireEscrow.DeliveryTooLate.selector);
        escrow.deliver(jobId, EXPECTED, sig);
    }

    function test_deliver_revertsWhenProviderFrozen() public {
        bytes32 jobId = _hire();
        vm.prank(providerOwner);
        registry.freezeMachine(providerId);
        bytes memory sig = _deliverSig(jobId, EXPECTED, WITNESS_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.MachineFrozen.selector, providerId));
        escrow.deliver(jobId, EXPECTED, sig);
    }

    function test_deliver_cannotBeDoneTwice() public {
        bytes32 jobId = _hire();
        _deliver(jobId, EXPECTED);
        bytes memory sig = _deliverSig(jobId, EXPECTED, WITNESS_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.WrongState.selector, HireEscrow.JobState.RELEASED));
        escrow.deliver(jobId, EXPECTED, sig);
    }

    /// A buyer that freezes itself cannot keep the result and take the money back.
    function test_deliver_buyerFrozen_stillPaysProvider() public {
        bytes32 jobId = _hire();
        vm.prank(buyerOwner);
        registry.freezeMachine(buyerId);
        _deliver(jobId, EXPECTED);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.RELEASED));
        assertEq(usdg.balanceOf(address(providerAccount)), PRICE);
        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.WrongState.selector, HireEscrow.JobState.RELEASED));
        escrow.refundOnTimeout(jobId);
    }

    function test_invalidateNonce_cancelsSignedIntent() public {
        HireEscrow.HireIntent memory i = _intent(7);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.prank(relayer);
        vm.expectRevert(HireEscrow.NotMachineOperator.selector);
        escrow.invalidateNonce(buyerId, 7);
        vm.prank(buyerOwner);
        escrow.invalidateNonce(buyerId, 7);
        vm.expectRevert(HireEscrow.NonceUsed.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsWhenTokenTakesAFee() public {
        FeeToken fee = new FeeToken();
        HireEscrow feeEscrow = new HireEscrow(address(fee), address(registry), address(hireRegistry), arbiter);
        fee.mint(address(buyerAccount), 1_000_000);
        vm.startPrank(buyerOwner);
        buyerAccount.execute(address(fee), 0, abi.encodeCall(IERC20.approve, (address(feeEscrow), 1_000_000)));
        feeEscrow.setBuyerDailyCap(buyerId, 1_000_000);
        vm.stopPrank();
        HireEscrow.HireIntent memory i = _intent(1);
        bytes32 sh = keccak256(
            abi.encode(
                feeEscrow.HIRE_INTENT_TYPEHASH(),
                i.offerId,
                i.buyerMachineId,
                i.priceUsdg,
                i.jobSpecHash,
                i.expectedResultHash,
                i.nonce,
                i.deadline
            )
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HephHireEscrow"),
                keccak256("1"),
                block.chainid,
                address(feeEscrow)
            )
        );
        (uint8 v, bytes32 r, bytes32 sg) =
            vm.sign(BUYER_SESSION_PK, keccak256(abi.encodePacked("\x19\x01", domain, sh)));
        vm.expectRevert(HireEscrow.UnexpectedTransferAmount.selector);
        feeEscrow.hireBySignedIntent(i, abi.encodePacked(r, sg, v));
    }

    // --- refund, dispute, resolve ---

    function test_refund_afterTimeoutNotBefore() public {
        bytes32 jobId = _hire();
        uint256 readyAt = block.timestamp + 2 hours + 1 hours;
        vm.warp(readyAt);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.TooEarly.selector, readyAt));
        escrow.refundOnTimeout(jobId);
        vm.warp(readyAt + 1);
        uint256 before_ = usdg.balanceOf(address(buyerAccount));
        escrow.refundOnTimeout(jobId);
        assertEq(usdg.balanceOf(address(buyerAccount)), before_ + PRICE);
        assertEq(escrow.activeTotal(), 0);
    }

    function test_refund_worksWhileBothFrozenAndPaused() public {
        bytes32 jobId = _hire();
        vm.prank(buyerOwner);
        registry.freezeMachine(buyerId);
        vm.prank(providerOwner);
        registry.freezeFleet();
        vm.prank(safe);
        hireRegistry.setPaused(true);
        vm.warp(block.timestamp + 3 hours + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.REFUNDED));
    }

    function test_refund_cannotBeDoneTwice() public {
        bytes32 jobId = _hire();
        vm.warp(block.timestamp + 3 hours + 1);
        escrow.refundOnTimeout(jobId);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.WrongState.selector, HireEscrow.JobState.REFUNDED));
        escrow.refundOnTimeout(jobId);
    }

    function test_mismatch_isNotReleased_thenRefundsAfterWindow() public {
        bytes32 jobId = _hire();
        _deliver(jobId, keccak256("wrong"));
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.DELIVERED));
        assertEq(usdg.balanceOf(address(providerAccount)), 0);
        vm.warp(block.timestamp + 24 hours + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.REFUNDED));
    }

    function test_dispute_thenResolveSplits() public {
        bytes32 jobId = _hire();
        _deliver(jobId, keccak256("wrong"));
        vm.prank(buyerOwner);
        escrow.dispute(jobId, keccak256("reason"));
        vm.prank(arbiter);
        escrow.resolve(jobId, 2_500);
        assertEq(usdg.balanceOf(address(providerAccount)), PRICE / 4);
        assertEq(escrow.activeTotal(), 0);
        assertEq(usdg.balanceOf(address(escrow)), 0);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.RESOLVED));
    }

    function test_dispute_unresolvedRefundsAfterWindow() public {
        bytes32 jobId = _hire();
        _deliver(jobId, keccak256("wrong"));
        vm.prank(buyerOwner);
        escrow.dispute(jobId, keccak256("reason"));
        vm.warp(block.timestamp + 14 days + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.REFUNDED));
    }

    function test_dispute_onlyBuyerAndOnlyMismatchAndOnlyInWindow() public {
        bytes32 jobId = _hire();
        _deliver(jobId, keccak256("wrong"));
        vm.prank(relayer);
        vm.expectRevert(HireEscrow.NotBuyer.selector);
        escrow.dispute(jobId, 0);
        vm.warp(block.timestamp + 24 hours + 1);
        vm.prank(buyerOwner);
        vm.expectRevert(HireEscrow.DisputeWindowClosed.selector);
        escrow.dispute(jobId, 0);

        bytes32 j2 = _hire();
        _deliver(j2, EXPECTED); // matching hash releases at once
        vm.prank(buyerOwner);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.WrongState.selector, HireEscrow.JobState.RELEASED));
        escrow.dispute(j2, 0);
    }

    function test_resolve_onlyArbiterAndOnlyDisputed() public {
        bytes32 jobId = _hire();
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.WrongState.selector, HireEscrow.JobState.FUNDED));
        escrow.resolve(jobId, 5_000);
        vm.prank(relayer);
        vm.expectRevert(HireEscrow.NotArbiter.selector);
        escrow.resolve(jobId, 5_000);
        vm.prank(arbiter);
        vm.expectRevert(HireEscrow.InvalidBps.selector);
        escrow.resolve(jobId, 10_001);
    }

    // --- registry ---

    function test_registry_startsClosed() public {
        HireRegistry fresh = new HireRegistry(safe, address(registry));
        assertFalse(fresh.allowed(buyerId));
        assertEq(fresh.witnessKeyOf(providerId), address(0));
        assertFalse(fresh.paused());
    }

    function test_registry_createOfferGuards() public {
        vm.startPrank(providerOwner);
        vm.expectRevert(HireRegistry.PriceOutOfRange.selector);
        hireRegistry.createOffer(providerId, 0, 500_001, 2 hours, 1);
        vm.expectRevert(HireRegistry.DurationOutOfRange.selector);
        hireRegistry.createOffer(providerId, 0, 1, 59 minutes, 1);
        vm.expectRevert(HireRegistry.DurationOutOfRange.selector);
        hireRegistry.createOffer(providerId, 0, 1, 8 days, 1);
        vm.expectRevert(HireRegistry.UnsupportedProofMode.selector);
        hireRegistry.createOffer(providerId, 0, 1, 2 hours, 2);
        vm.stopPrank();
        vm.prank(relayer);
        vm.expectRevert(HireRegistry.NotMachineOperator.selector);
        hireRegistry.createOffer(providerId, 0, 1, 2 hours, 1);
    }

    function test_registry_witnessKeyMustBeSeparate() public {
        vm.startPrank(providerOwner);
        vm.expectRevert(HireRegistry.InvalidWitnessKey.selector);
        hireRegistry.setWitnessKey(providerId, providerSession);
        vm.expectRevert(HireRegistry.InvalidWitnessKey.selector);
        hireRegistry.setWitnessKey(providerId, providerOwner);
        vm.expectRevert(HireRegistry.InvalidWitnessKey.selector);
        hireRegistry.setWitnessKey(providerId, address(providerAccount));
        vm.stopPrank();
        vm.prank(relayer);
        vm.expectRevert(HireRegistry.NotMachineOperator.selector);
        hireRegistry.setWitnessKey(providerId, witness);
    }

    function test_registry_adminCannotRenounceAndIsTwoStep() public {
        vm.prank(safe);
        vm.expectRevert(HireRegistry.RenounceDisabled.selector);
        hireRegistry.renounceOwnership();
        address next = makeAddr("next");
        vm.prank(safe);
        hireRegistry.transferOwnership(next);
        assertEq(hireRegistry.owner(), safe);
        vm.prank(next);
        hireRegistry.acceptOwnership();
        assertEq(hireRegistry.owner(), next);
    }

    function test_registry_createOfferNeedsAllowedAndWitness() public {
        vm.prank(safe);
        hireRegistry.setAllowed(providerId, false);
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistry.NotAllowed.selector);
        hireRegistry.createOffer(providerId, 0, 1, 2 hours, 1);
    }

    function test_registry_constructorRefusesZeroMachineRegistry() public {
        vm.expectRevert(HireRegistry.ZeroAddress.selector);
        new HireRegistry(safe, address(0));
    }

    function test_registry_pausedStopsNewOffers() public {
        vm.prank(safe);
        hireRegistry.setPaused(true);
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistry.IsPaused.selector);
        hireRegistry.createOffer(providerId, 0, 1, 2 hours, 1);
    }

    function test_registry_createOfferNeedsWitnessKey() public {
        // A fresh registry where the provider is allowed but has no witness key yet.
        HireRegistry fresh = new HireRegistry(safe, address(registry));
        vm.prank(safe);
        fresh.setAllowed(providerId, true);
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistry.NoWitnessKey.selector);
        fresh.createOffer(providerId, 0, 1, 2 hours, 1);
    }

    function test_registry_frozenProviderCannotCreateOffer() public {
        vm.prank(providerOwner);
        registry.freezeMachine(providerId);
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistry.MachineIsFrozen.selector);
        hireRegistry.createOffer(providerId, 0, 1, 2 hours, 1);
    }

    function test_registry_setActiveGuards() public {
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistry.UnknownOffer.selector);
        hireRegistry.setActive(keccak256("nothing"), false);
        vm.prank(relayer);
        vm.expectRevert(HireRegistry.NotMachineOperator.selector);
        hireRegistry.setActive(offerId, false);
        // The provider's operator can stop and restart its own offer.
        vm.startPrank(providerOwner);
        hireRegistry.setActive(offerId, false);
        assertFalse(hireRegistry.getOffer(offerId).active);
        hireRegistry.setActive(offerId, true);
        assertTrue(hireRegistry.getOffer(offerId).active);
        vm.stopPrank();
    }

    /// A frozen buyer cannot dispute (spec section 9), but is still refunded in full once the window ends.
    function test_dispute_frozenBuyerCannotDisputeButIsRefundedInFull() public {
        bytes32 jobId = _hire();
        _deliver(jobId, keccak256("wrong"));
        vm.prank(buyerOwner);
        registry.freezeMachine(buyerId);
        vm.prank(buyerOwner);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.MachineFrozen.selector, buyerId));
        escrow.dispute(jobId, keccak256("why"));
        vm.warp(block.timestamp + 24 hours + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrow.JobState.REFUNDED));
    }

    // --- events (H13) ---

    function test_events_fullLifecycle() public {
        HireEscrow.HireIntent memory i = _intent(++nonce);
        bytes32 jobId = keccak256(abi.encode(offerId, buyerId, i.nonce));
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HireEscrow.JobFunded(jobId, buyerId, providerId, offerId, PRICE, SPEC, EXPECTED, uint64(block.timestamp));
        escrow.hireBySignedIntent(i, sig);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit HireEscrow.JobDelivered(jobId, buyerId, providerId, EXPECTED, true);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HireEscrow.JobReleased(jobId, buyerId, providerId, address(providerAccount), PRICE);
        _deliver(jobId, EXPECTED);
    }

    function test_events_refundDisputeResolve() public {
        bytes32 j1 = _hire();
        vm.warp(block.timestamp + 3 hours + 1);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HireEscrow.JobRefunded(j1, buyerId, providerId, address(buyerAccount), PRICE);
        escrow.refundOnTimeout(j1);

        bytes32 j2 = _hire();
        _deliver(j2, keccak256("wrong"));
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HireEscrow.JobDisputed(j2, buyerId, providerId, keccak256("why"));
        vm.prank(buyerOwner);
        escrow.dispute(j2, keccak256("why"));
        vm.expectEmit(true, true, true, true, address(escrow));
        emit HireEscrow.JobResolved(j2, buyerId, providerId, 5_000, PRICE / 2, PRICE / 2);
        vm.prank(arbiter);
        escrow.resolve(j2, 5_000);
    }

    function test_registryEvents() public {
        vm.startPrank(providerOwner);
        bytes32 expectedOffer = keccak256(abi.encode(providerId, uint64(1)));
        vm.expectEmit(true, true, false, true, address(hireRegistry));
        emit HireRegistry.OfferCreated(expectedOffer, providerId, keccak256("x"), 1, 1 hours);
        hireRegistry.createOffer(providerId, keccak256("x"), 1, 1 hours, 1);
        vm.stopPrank();
    }

    // --- reentrancy (H10) ---

    function test_reentrancy_payoutCannotBeTakenTwice() public {
        ReentrantToken evil = new ReentrantToken();
        HireEscrow evilEscrow = new HireEscrow(address(evil), address(registry), address(hireRegistry), arbiter);
        evil.mint(address(buyerAccount), 1_000_000);
        vm.startPrank(buyerOwner);
        buyerAccount.execute(address(evil), 0, abi.encodeCall(IERC20.approve, (address(evilEscrow), 1_000_000)));
        evilEscrow.setBuyerDailyCap(buyerId, 1_000_000);
        vm.stopPrank();

        HireEscrow.HireIntent memory i = _intent(1);
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                keccak256(
                    abi.encode(
                        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                        keccak256("HephHireEscrow"),
                        keccak256("1"),
                        block.chainid,
                        address(evilEscrow)
                    )
                ),
                keccak256(
                    abi.encode(
                        evilEscrow.HIRE_INTENT_TYPEHASH(),
                        i.offerId,
                        i.buyerMachineId,
                        i.priceUsdg,
                        i.jobSpecHash,
                        i.expectedResultHash,
                        i.nonce,
                        i.deadline
                    )
                )
            )
        );
        (uint8 v, bytes32 r, bytes32 sg) = vm.sign(BUYER_SESSION_PK, digest);
        bytes32 jobId = evilEscrow.hireBySignedIntent(i, abi.encodePacked(r, sg, v));

        evil.arm(evilEscrow, jobId);
        bytes32 dh = keccak256(abi.encode(evilEscrow.DELIVERY_TYPEHASH(), jobId, EXPECTED));
        bytes32 dd = keccak256(
            abi.encodePacked(
                "\x19\x01",
                keccak256(
                    abi.encode(
                        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                        keccak256("HephHireEscrow"),
                        keccak256("1"),
                        block.chainid,
                        address(evilEscrow)
                    )
                ),
                dh
            )
        );
        (v, r, sg) = vm.sign(WITNESS_PK, dd);
        evilEscrow.deliver(jobId, EXPECTED, abi.encodePacked(r, sg, v));

        assertTrue(evil.reenterBlocked(), "the callback was not blocked");
        assertEq(evil.balanceOf(address(providerAccount)), PRICE);
        assertEq(evil.balanceOf(address(evilEscrow)), 0);
        assertEq(evilEscrow.activeTotal(), 0);
    }

    // --- registry extras ---

    function test_hire_revertsOnSelfHire() public {
        vm.prank(safe);
        hireRegistry.setAllowed(buyerId, true);
        vm.startPrank(buyerOwner);
        hireRegistry.setWitnessKey(buyerId, makeAddr("w2"));
        bytes32 own = hireRegistry.createOffer(buyerId, keccak256("x"), 1_000, 2 hours, 1);
        vm.stopPrank();
        HireEscrow.HireIntent memory i = _intent(1);
        i.offerId = own;
        i.priceUsdg = 1_000;
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrow.SelfHire.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_revertsOnUnknownOffer() public {
        HireEscrow.HireIntent memory i = _intent(1);
        i.offerId = keccak256("nope");
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrow.UnknownOffer.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_capSetting_onlyBuyerOperator() public {
        vm.prank(relayer);
        vm.expectRevert(HireEscrow.NotMachineOperator.selector);
        escrow.setBuyerDailyCap(buyerId, 1);
        vm.prank(buyerOwner);
        vm.expectRevert(HireEscrow.CapTooHigh.selector);
        escrow.setBuyerDailyCap(buyerId, 10_000_001);
    }

    function test_hiredByRelayer_jobIsBoundToIntentNotSender() public {
        HireEscrow.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.prank(makeAddr("anyone"));
        bytes32 jobId = escrow.hireBySignedIntent(i, sig);
        HireEscrow.Job memory j = escrow.getJob(jobId);
        assertEq(j.buyerAccount, address(buyerAccount));
        assertEq(j.providerAccount, address(providerAccount));
    }

    /// @dev Same values and digests as `sdk/test/hire.test.ts`. If a type changes on either side, one of them fails.
    function test_goldenDigests_matchSdk() public {
        vm.chainId(4663);
        address at = address(0xe5);
        HireEscrow fixedEscrow = new HireEscrow(address(usdg), address(registry), address(hireRegistry), arbiter);
        vm.etch(at, address(fixedEscrow).code);
        // The domain separator depends on the address only through `address(this)`; recompute it here.
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HephHireEscrow"),
                keccak256("1"),
                uint256(4663),
                at
            )
        );
        bytes32 intentHash = keccak256(
            abi.encode(
                fixedEscrow.HIRE_INTENT_TYPEHASH(),
                bytes32(hex"0101010101010101010101010101010101010101010101010101010101010101"),
                bytes32(hex"0202020202020202020202020202020202020202020202020202020202020202"),
                uint256(200_000),
                bytes32(hex"0303030303030303030303030303030303030303030303030303030303030303"),
                bytes32(hex"0404040404040404040404040404040404040404040404040404040404040404"),
                uint256(7),
                uint64(1_796_003_600)
            )
        );
        assertEq(
            keccak256(abi.encodePacked(hex"1901", domain, intentHash)),
            0x538662b0f5a2950ceda8dec6d5f0c79ce6a841707e0aabd27377f95321d424c5
        );
        bytes32 deliveryHash = keccak256(
            abi.encode(
                fixedEscrow.DELIVERY_TYPEHASH(),
                bytes32(hex"0505050505050505050505050505050505050505050505050505050505050505"),
                bytes32(hex"0606060606060606060606060606060606060606060606060606060606060606")
            )
        );
        assertEq(
            keccak256(abi.encodePacked(hex"1901", domain, deliveryHash)),
            0x8a744dea14151bf13fe75c77c282056a7b8d26307023f8dc88ec06abeaf4f29c
        );
    }

    // --- fuzz ---

    /// @dev Whatever the split, nothing is created or lost, and money goes only to the two accounts.
    function testFuzz_resolve_conserves(uint16 bps) public {
        bps = uint16(bound(bps, 0, 10_000));
        bytes32 jobId = _hire();
        _deliver(jobId, keccak256("wrong"));
        vm.prank(buyerOwner);
        escrow.dispute(jobId, 0);
        uint256 buyerBefore = usdg.balanceOf(address(buyerAccount));
        vm.prank(arbiter);
        escrow.resolve(jobId, bps);
        uint256 toProvider = usdg.balanceOf(address(providerAccount));
        uint256 toBuyer = usdg.balanceOf(address(buyerAccount)) - buyerBefore;
        assertEq(toProvider + toBuyer, PRICE);
        assertEq(usdg.balanceOf(address(escrow)), 0);
    }

    function testFuzz_nonceUsedOnce(uint256 n) public {
        HireEscrow.HireIntent memory i = _intent(n);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        escrow.hireBySignedIntent(i, sig);
        vm.expectRevert(HireEscrow.NonceUsed.selector);
        escrow.hireBySignedIntent(i, sig);
    }
}
