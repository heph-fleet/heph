// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {HephAccountV3} from "../src/HephAccountV3.sol";
import {HephAccountFactoryV3} from "../src/HephAccountFactoryV3.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {HireRegistryV2} from "../src/HireRegistryV2.sol";
import {HireEscrowV2} from "../src/HireEscrowV2.sol";
import {MockUSDG} from "../src/mocks/MockUSDG.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

abstract contract HireV2Base is Test {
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
    HireRegistryV2 hireRegistry;
    HireEscrowV2 escrow;
    HephAccountV3 buyerAccount;
    HephAccountV3 providerAccount;
    bytes32 buyerId;
    bytes32 providerId;
    bytes32 offerId;

    uint256 constant PRICE = 200_000;
    bytes32 constant SPEC = keccak256("spec");
    bytes32 constant RESULT = keccak256("result");
    string constant URI = "https://provider.example/results/1";
    uint256 nonce;

    function _setUp() internal {
        vm.warp(1_796_000_000);
        registry = new MachineRegistry(address(this));
        usdg = new MockUSDG();
        factory = new HephAccountFactoryV3(makeAddr("entryPoint"), address(registry), address(usdg), makeAddr("pm"));
        uint48 validUntil = uint48(block.timestamp + 29 days);
        buyerAccount = factory.createAccount(buyerOwner, buyerSession, validUntil, 0, 1);
        providerAccount = factory.createAccount(providerOwner, providerSession, validUntil, 0, 2);
        usdg.mint(address(buyerAccount), 100_000_000);

        IMachineRegistry.SpendPolicy memory policy = IMachineRegistry.SpendPolicy(50_000, 150_000, true);
        vm.prank(buyerOwner);
        buyerId = registry.registerMachine(address(buyerAccount), buyerSession, bytes32(0), policy);
        vm.prank(providerOwner);
        providerId = registry.registerMachine(address(providerAccount), providerSession, bytes32(0), policy);

        hireRegistry = new HireRegistryV2(safe, address(registry));
        escrow = new HireEscrowV2(address(usdg), address(registry), address(hireRegistry), arbiter);

        vm.startPrank(safe);
        hireRegistry.setAllowed(buyerId, true);
        hireRegistry.setAllowed(providerId, true);
        vm.stopPrank();

        vm.startPrank(providerOwner);
        hireRegistry.setWitnessKey(providerId, witness);
        offerId = hireRegistry.createOffer(providerId, keccak256("delivery.photo"), PRICE, 2 hours, 2);
        vm.stopPrank();

        vm.startPrank(buyerOwner);
        buyerAccount.execute(address(usdg), 0, abi.encodeCall(IERC20.approve, (address(escrow), type(uint128).max)));
        escrow.setBuyerDailyCap(buyerId, 10_000_000);
        vm.stopPrank();
    }

    function _intent(uint256 n) internal view returns (HireEscrowV2.HireIntent memory) {
        return HireEscrowV2.HireIntent({
            offerId: offerId,
            buyerMachineId: buyerId,
            priceUsdg: PRICE,
            jobSpecHash: SPEC,
            nonce: n,
            deadline: uint64(block.timestamp + 1 hours)
        });
    }

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HephHireEscrowV2"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
    }

    function _sign(uint256 pk, bytes32 structHash) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", _domain(), structHash)));
        return abi.encodePacked(r, s, v);
    }

    function _signIntent(HireEscrowV2.HireIntent memory i, uint256 pk) internal view returns (bytes memory) {
        return _sign(
            pk,
            keccak256(
                abi.encode(
                    escrow.HIRE_INTENT_TYPEHASH(),
                    i.offerId,
                    i.buyerMachineId,
                    i.priceUsdg,
                    i.jobSpecHash,
                    i.nonce,
                    i.deadline
                )
            )
        );
    }

    function _hire() internal returns (bytes32 jobId) {
        HireEscrowV2.HireIntent memory i = _intent(++nonce);
        vm.prank(relayer);
        jobId = escrow.hireBySignedIntent(i, _signIntent(i, BUYER_SESSION_PK));
    }

    function _deliverSig(bytes32 jobId, bytes32 resultHash, string memory uri, uint256 pk)
        internal
        view
        returns (bytes memory)
    {
        return _sign(pk, keccak256(abi.encode(escrow.DELIVERY_TYPEHASH(), jobId, resultHash, keccak256(bytes(uri)))));
    }

    function _deliver(bytes32 jobId) internal {
        vm.prank(relayer);
        escrow.deliver(jobId, RESULT, URI, _deliverSig(jobId, RESULT, URI, WITNESS_PK));
    }
}

contract HireEscrowV2Test is HireV2Base {
    function setUp() public {
        _setUp();
    }

    // --- registry ---

    function test_registry_onlyBuyerConfirmMode() public {
        vm.startPrank(providerOwner);
        vm.expectRevert(HireRegistryV2.UnsupportedProofMode.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), PRICE, 2 hours, 1);
        vm.expectRevert(HireRegistryV2.UnsupportedProofMode.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), PRICE, 2 hours, 3);
        vm.stopPrank();
    }

    function test_registry_guards() public {
        vm.startPrank(providerOwner);
        vm.expectRevert(HireRegistryV2.PriceOutOfRange.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), 500_001, 2 hours, 2);
        vm.expectRevert(HireRegistryV2.PriceOutOfRange.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), 0, 2 hours, 2);
        vm.expectRevert(HireRegistryV2.DurationOutOfRange.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), PRICE, 59 minutes, 2);
        vm.expectRevert(HireRegistryV2.DurationOutOfRange.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), PRICE, 8 days, 2);
        vm.expectRevert(HireRegistryV2.InvalidWitnessKey.selector);
        hireRegistry.setWitnessKey(providerId, providerOwner);
        vm.stopPrank();

        vm.prank(buyerOwner);
        vm.expectRevert(HireRegistryV2.NotMachineOperator.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), PRICE, 2 hours, 2);

        vm.prank(providerOwner);
        registry.freezeMachine(providerId);
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistryV2.MachineIsFrozen.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), PRICE, 2 hours, 2);
        vm.prank(providerOwner);
        registry.unfreezeMachine(providerId);

        vm.prank(safe);
        hireRegistry.setPaused(true);
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistryV2.IsPaused.selector);
        hireRegistry.createOffer(providerId, keccak256("x"), PRICE, 2 hours, 2);
    }

    function test_registry_setActiveAndAdmin() public {
        vm.prank(buyerOwner);
        vm.expectRevert(HireRegistryV2.NotMachineOperator.selector);
        hireRegistry.setActive(offerId, false);
        vm.prank(providerOwner);
        hireRegistry.setActive(offerId, false);
        HireEscrowV2.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrowV2.OfferInactive.selector);
        escrow.hireBySignedIntent(i, sig);
        vm.prank(providerOwner);
        vm.expectRevert(HireRegistryV2.UnknownOffer.selector);
        hireRegistry.setActive(bytes32(uint256(1)), true);

        vm.prank(safe);
        vm.expectRevert(HireRegistryV2.RenounceDisabled.selector);
        hireRegistry.renounceOwnership();
        vm.expectRevert(HireRegistryV2.ZeroAddress.selector);
        new HireRegistryV2(safe, address(0));
    }

    function test_escrow_constructorRefusesZero() public {
        vm.expectRevert(HireEscrowV2.ZeroAddress.selector);
        new HireEscrowV2(address(usdg), address(registry), address(hireRegistry), address(0));
    }

    function test_hire_priceMismatchAndExpiredIntent() public {
        HireEscrowV2.HireIntent memory i = _intent(1);
        i.priceUsdg = PRICE - 1;
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrowV2.PriceMismatch.selector);
        escrow.hireBySignedIntent(i, sig);
        i = _intent(2);
        i.deadline = uint64(block.timestamp - 1);
        sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(HireEscrowV2.IntentExpired.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_invalidateNonce_cancelsSignedIntent() public {
        HireEscrowV2.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.prank(relayer);
        vm.expectRevert(HireEscrowV2.NotMachineOperator.selector);
        escrow.invalidateNonce(buyerId, 1);
        vm.prank(buyerOwner);
        escrow.invalidateNonce(buyerId, 1);
        vm.expectRevert(HireEscrowV2.NonceUsed.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_setBuyerDailyCap_guards() public {
        vm.prank(relayer);
        vm.expectRevert(HireEscrowV2.NotMachineOperator.selector);
        escrow.setBuyerDailyCap(buyerId, 1);
        vm.prank(buyerOwner);
        vm.expectRevert(HireEscrowV2.CapTooHigh.selector);
        escrow.setBuyerDailyCap(buyerId, 10_000_001);
    }

    function test_hire_revertsWhenSessionKeyRevoked() public {
        HireEscrowV2.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.prank(buyerOwner);
        buyerAccount.revokeSessionKey();
        vm.expectRevert(HireEscrowV2.SessionKeyNotActive.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    // --- hire ---

    function test_hire_locksFunds() public {
        uint256 before_ = usdg.balanceOf(address(buyerAccount));
        bytes32 jobId = _hire();
        assertEq(usdg.balanceOf(address(escrow)), PRICE);
        assertEq(usdg.balanceOf(address(buyerAccount)), before_ - PRICE);
        assertEq(escrow.activeTotal(), PRICE);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrowV2.JobState.FUNDED));
    }

    function test_hire_revertsOnReplayAndBadSigner() public {
        HireEscrowV2.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        escrow.hireBySignedIntent(i, sig);
        vm.expectRevert(HireEscrowV2.NonceUsed.selector);
        escrow.hireBySignedIntent(i, sig);

        HireEscrowV2.HireIntent memory j = _intent(2);
        bytes memory bad = _signIntent(j, PROVIDER_SESSION_PK);
        vm.expectRevert(HireEscrowV2.InvalidSignature.selector);
        escrow.hireBySignedIntent(j, bad);
    }

    function test_hire_revertsWhenFrozenOrNotAllowedOrPaused() public {
        vm.prank(buyerOwner);
        registry.freezeMachine(buyerId);
        HireEscrowV2.HireIntent memory i = _intent(1);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.MachineFrozen.selector, buyerId));
        escrow.hireBySignedIntent(i, sig);
        vm.prank(buyerOwner);
        registry.unfreezeMachine(buyerId);

        vm.prank(safe);
        hireRegistry.setAllowed(providerId, false);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.NotAllowed.selector, providerId));
        escrow.hireBySignedIntent(i, sig);
        vm.prank(safe);
        hireRegistry.setAllowed(providerId, true);

        vm.prank(safe);
        hireRegistry.setPaused(true);
        vm.expectRevert(HireEscrowV2.IsPaused.selector);
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_limits() public {
        for (uint256 n = 1; n <= 50; n++) {
            if (n % 10 == 1) vm.warp(block.timestamp + 1 days);
            _hire();
        }
        assertEq(escrow.activeTotal(), 10_000_000);
        HireEscrowV2.HireIntent memory i = _intent(51);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.EscrowFull.selector, 10_000_000, PRICE));
        escrow.hireBySignedIntent(i, sig);
    }

    function test_hire_dailyCap() public {
        vm.prank(buyerOwner);
        escrow.setBuyerDailyCap(buyerId, PRICE);
        _hire();
        HireEscrowV2.HireIntent memory i = _intent(2);
        bytes memory sig = _signIntent(i, BUYER_SESSION_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.DailyCapExceeded.selector, PRICE, PRICE, PRICE));
        escrow.hireBySignedIntent(i, sig);
        vm.warp(block.timestamp + 1 days);
        escrow.hireBySignedIntent(_intentAt(2), _signIntent(_intentAt(2), BUYER_SESSION_PK));
    }

    function _intentAt(uint256 n) internal view returns (HireEscrowV2.HireIntent memory) {
        return _intent(n);
    }

    // --- report ---

    function test_deliver_doesNotPay_andStartsWindow() public {
        bytes32 jobId = _hire();
        uint256 providerBefore = usdg.balanceOf(address(providerAccount));
        _deliver(jobId);
        HireEscrowV2.Job memory job = escrow.getJob(jobId);
        assertEq(uint8(job.state), uint8(HireEscrowV2.JobState.DELIVERED));
        assertEq(job.resultHash, RESULT);
        assertEq(usdg.balanceOf(address(providerAccount)), providerBefore);
        assertEq(usdg.balanceOf(address(escrow)), PRICE);
        assertEq(escrow.activeTotal(), PRICE);
    }

    function test_deliver_signatureCoversUri() public {
        bytes32 jobId = _hire();
        bytes memory sig = _deliverSig(jobId, RESULT, URI, WITNESS_PK);
        vm.expectRevert(HireEscrowV2.InvalidWitnessSignature.selector);
        escrow.deliver(jobId, RESULT, "https://evil.example/other", sig);
        vm.expectRevert(HireEscrowV2.InvalidWitnessSignature.selector);
        escrow.deliver(jobId, keccak256("other"), URI, sig);
        bytes memory wrongKey = _deliverSig(jobId, RESULT, URI, PROVIDER_SESSION_PK);
        vm.expectRevert(HireEscrowV2.InvalidWitnessSignature.selector);
        escrow.deliver(jobId, RESULT, URI, wrongKey);
    }

    function test_deliver_tooLateAndOnlyOnce() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        bytes memory again = _deliverSig(jobId, RESULT, URI, WITNESS_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.DELIVERED));
        escrow.deliver(jobId, RESULT, URI, again);

        bytes32 late = _hire();
        bytes memory sig = _deliverSig(late, RESULT, URI, WITNESS_PK);
        vm.warp(block.timestamp + 2 hours + 1);
        vm.expectRevert(HireEscrowV2.DeliveryTooLate.selector);
        escrow.deliver(late, RESULT, URI, sig);
    }

    function test_deliver_blockedWhileProviderFrozen() public {
        bytes32 jobId = _hire();
        vm.prank(providerOwner);
        registry.freezeMachine(providerId);
        bytes memory sig = _deliverSig(jobId, RESULT, URI, WITNESS_PK);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.MachineFrozen.selector, providerId));
        escrow.deliver(jobId, RESULT, URI, sig);
    }

    // --- accept ---

    function test_accept_paysProviderAtOnce() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.prank(buyerOwner);
        escrow.accept(jobId);
        assertEq(usdg.balanceOf(address(providerAccount)), PRICE);
        assertEq(usdg.balanceOf(address(escrow)), 0);
        assertEq(escrow.activeTotal(), 0);
        assertEq(uint8(escrow.getJob(jobId).state), uint8(HireEscrowV2.JobState.RELEASED));
    }

    function test_accept_onlyBuyer_andOnlyDelivered() public {
        bytes32 jobId = _hire();
        vm.prank(buyerOwner);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.FUNDED));
        escrow.accept(jobId);
        _deliver(jobId);
        vm.prank(providerOwner);
        vm.expectRevert(HireEscrowV2.NotBuyer.selector);
        escrow.accept(jobId);
        vm.prank(relayer);
        vm.expectRevert(HireEscrowV2.NotBuyer.selector);
        escrow.accept(jobId);
    }

    function test_accept_worksWhileBuyerFrozen() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.startPrank(buyerOwner);
        registry.freezeMachine(buyerId);
        escrow.accept(jobId);
        vm.stopPrank();
        assertEq(usdg.balanceOf(address(providerAccount)), PRICE);
    }

    // --- release after the window ---

    function test_release_afterWindowOnly() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        uint256 readyAt = block.timestamp + 24 hours;
        vm.warp(readyAt);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.TooEarly.selector, readyAt));
        escrow.releaseOnTimeout(jobId);
        vm.warp(readyAt + 1);
        vm.prank(relayer);
        escrow.releaseOnTimeout(jobId);
        assertEq(usdg.balanceOf(address(providerAccount)), PRICE);
        assertEq(escrow.activeTotal(), 0);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.RELEASED));
        escrow.releaseOnTimeout(jobId);
    }

    function test_release_aFrozenBuyerCannotHoldBackPayment() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.prank(buyerOwner);
        registry.freezeMachine(buyerId);
        vm.warp(block.timestamp + 24 hours + 1);
        escrow.releaseOnTimeout(jobId);
        assertEq(usdg.balanceOf(address(providerAccount)), PRICE);
    }

    function test_release_notBeforeDeliver() public {
        bytes32 jobId = _hire();
        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.FUNDED));
        escrow.releaseOnTimeout(jobId);
    }

    // --- dispute ---

    function test_dispute_withinWindowThenArbiterSplits() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.prank(buyerOwner);
        escrow.dispute(jobId, keccak256("photo is blank"));
        vm.warp(block.timestamp + 25 hours);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.DISPUTED));
        escrow.releaseOnTimeout(jobId);

        vm.prank(arbiter);
        escrow.resolve(jobId, 7_000);
        assertEq(usdg.balanceOf(address(providerAccount)), (PRICE * 7_000) / 10_000);
        assertEq(usdg.balanceOf(address(escrow)), 0);
        assertEq(escrow.activeTotal(), 0);
    }

    function test_dispute_afterWindowRefused_andNotByOthers() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.prank(relayer);
        vm.expectRevert(HireEscrowV2.NotBuyer.selector);
        escrow.dispute(jobId, bytes32(0));
        vm.warp(block.timestamp + 24 hours + 1);
        vm.prank(buyerOwner);
        vm.expectRevert(HireEscrowV2.ConfirmWindowClosed.selector);
        escrow.dispute(jobId, bytes32(0));
    }

    function test_dispute_exactEndOfWindowIsStillDisputable_notReleasable() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.warp(block.timestamp + 24 hours);
        vm.expectRevert();
        escrow.releaseOnTimeout(jobId);
        vm.prank(buyerOwner);
        escrow.dispute(jobId, bytes32(0));
    }

    function test_dispute_frozenBuyerCannotDispute() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.startPrank(buyerOwner);
        registry.freezeMachine(buyerId);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.MachineFrozen.selector, buyerId));
        escrow.dispute(jobId, bytes32(0));
        vm.stopPrank();
    }

    function test_resolve_onlyArbiterAndOnlyDisputed() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.DELIVERED));
        escrow.resolve(jobId, 5_000);
        vm.prank(buyerOwner);
        escrow.dispute(jobId, bytes32(0));
        vm.prank(buyerOwner);
        vm.expectRevert(HireEscrowV2.NotArbiter.selector);
        escrow.resolve(jobId, 5_000);
        vm.prank(arbiter);
        vm.expectRevert(HireEscrowV2.InvalidBps.selector);
        escrow.resolve(jobId, 10_001);
    }

    function test_dispute_unresolvedGoesBackToBuyerAfterFourteenDays() public {
        uint256 buyerBefore = usdg.balanceOf(address(buyerAccount));
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.prank(buyerOwner);
        escrow.dispute(jobId, bytes32(0));
        vm.warp(block.timestamp + 14 days);
        vm.expectRevert();
        escrow.refundOnTimeout(jobId);
        vm.warp(block.timestamp + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(usdg.balanceOf(address(buyerAccount)), buyerBefore);
    }

    // --- refund ---

    function test_refund_whenNothingReported() public {
        bytes32 jobId = _hire();
        uint256 buyerBefore = usdg.balanceOf(address(buyerAccount)) + PRICE;
        uint256 readyAt = block.timestamp + 2 hours + 1 hours;
        vm.warp(readyAt);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.TooEarly.selector, readyAt));
        escrow.refundOnTimeout(jobId);
        vm.warp(readyAt + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(usdg.balanceOf(address(buyerAccount)), buyerBefore);
        assertEq(escrow.activeTotal(), 0);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.REFUNDED));
        escrow.refundOnTimeout(jobId);
    }

    function test_refund_notPossibleAfterReport() public {
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(abi.encodeWithSelector(HireEscrowV2.WrongState.selector, HireEscrowV2.JobState.DELIVERED));
        escrow.refundOnTimeout(jobId);
    }

    function test_refund_worksWhileBothFrozenAndPaused() public {
        bytes32 jobId = _hire();
        vm.prank(buyerOwner);
        registry.freezeMachine(buyerId);
        vm.prank(providerOwner);
        registry.freezeMachine(providerId);
        vm.prank(safe);
        hireRegistry.setPaused(true);
        vm.warp(block.timestamp + 3 hours + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(escrow.activeTotal(), 0);
    }

    // --- fuzz ---

    function testFuzz_resolveConservesMoney(uint16 bps) public {
        bps = uint16(bound(bps, 0, 10_000));
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.prank(buyerOwner);
        escrow.dispute(jobId, bytes32(0));
        uint256 providerBefore = usdg.balanceOf(address(providerAccount));
        uint256 buyerBefore = usdg.balanceOf(address(buyerAccount));
        vm.prank(arbiter);
        escrow.resolve(jobId, bps);
        uint256 toProvider = usdg.balanceOf(address(providerAccount)) - providerBefore;
        uint256 toBuyer = usdg.balanceOf(address(buyerAccount)) - buyerBefore;
        assertEq(toProvider + toBuyer, PRICE);
        assertEq(usdg.balanceOf(address(escrow)), 0);
    }

    /// @dev At any time after a report exactly one of "buyer may dispute" and "anyone may release" is open.
    function testFuzz_windowIsExclusive(uint256 delay) public {
        delay = bound(delay, 0, 3 days);
        bytes32 jobId = _hire();
        _deliver(jobId);
        vm.warp(block.timestamp + delay);
        uint256 snap = vm.snapshotState();
        bool canDispute;
        vm.prank(buyerOwner);
        try escrow.dispute(jobId, bytes32(0)) {
            canDispute = true;
        } catch {}
        vm.revertToState(snap);
        bool canRelease;
        try escrow.releaseOnTimeout(jobId) {
            canRelease = true;
        } catch {}
        assertTrue(canDispute != canRelease);
    }
}

/// @dev Random sequences of actions; the escrow must always hold what it owes.
contract HireV2Handler is Test {
    HireEscrowV2 public escrow;
    MockUSDG public usdg;
    bytes32[] public jobs;
    uint256 public nonce;
    HireV2Base public base;

    address buyerOwner;
    address arbiter;
    uint256 witnessPk;
    uint256 sessionPk;
    bytes32 buyerId;
    bytes32 offerId;

    constructor(
        HireEscrowV2 e,
        MockUSDG u,
        address buyerOwner_,
        address arbiter_,
        uint256 witnessPk_,
        uint256 sessionPk_,
        bytes32 buyerId_,
        bytes32 offerId_
    ) {
        escrow = e;
        usdg = u;
        buyerOwner = buyerOwner_;
        arbiter = arbiter_;
        witnessPk = witnessPk_;
        sessionPk = sessionPk_;
        buyerId = buyerId_;
        offerId = offerId_;
    }

    function jobCount() external view returns (uint256) {
        return jobs.length;
    }

    function _sign(uint256 pk, bytes32 structHash) internal view returns (bytes memory) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HephHireEscrowV2"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
        return abi.encodePacked(r, s, v);
    }

    function hire(uint256 skip) external {
        vm.warp(block.timestamp + (skip % 2 days));
        HireEscrowV2.HireIntent memory i = HireEscrowV2.HireIntent(
            offerId, buyerId, 200_000, keccak256("spec"), ++nonce, uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _sign(
            sessionPk,
            keccak256(
                abi.encode(
                    escrow.HIRE_INTENT_TYPEHASH(),
                    i.offerId,
                    i.buyerMachineId,
                    i.priceUsdg,
                    i.jobSpecHash,
                    i.nonce,
                    i.deadline
                )
            )
        );
        try escrow.hireBySignedIntent(i, sig) returns (bytes32 id) {
            jobs.push(id);
        } catch {}
    }

    function deliver(uint256 which) external {
        if (jobs.length == 0) return;
        bytes32 id = jobs[which % jobs.length];
        bytes32 h = keccak256("r");
        bytes memory sig =
            _sign(witnessPk, keccak256(abi.encode(escrow.DELIVERY_TYPEHASH(), id, h, keccak256(bytes("u")))));
        try escrow.deliver(id, h, "u", sig) {} catch {}
    }

    function accept(uint256 which) external {
        if (jobs.length == 0) return;
        vm.prank(buyerOwner);
        try escrow.accept(jobs[which % jobs.length]) {} catch {}
    }

    function dispute(uint256 which) external {
        if (jobs.length == 0) return;
        vm.prank(buyerOwner);
        try escrow.dispute(jobs[which % jobs.length], bytes32(0)) {} catch {}
    }

    function resolve(uint256 which, uint16 bps) external {
        if (jobs.length == 0) return;
        vm.prank(arbiter);
        try escrow.resolve(jobs[which % jobs.length], bps) {} catch {}
    }

    function release(uint256 which) external {
        if (jobs.length == 0) return;
        try escrow.releaseOnTimeout(jobs[which % jobs.length]) {} catch {}
    }

    function refund(uint256 which) external {
        if (jobs.length == 0) return;
        try escrow.refundOnTimeout(jobs[which % jobs.length]) {} catch {}
    }

    function wait(uint256 secs) external {
        vm.warp(block.timestamp + (secs % 16 days));
    }
}

contract HireEscrowV2InvariantTest is StdInvariant, HireV2Base {
    HireV2Handler handler;

    function setUp() public {
        _setUp();
        handler = new HireV2Handler(escrow, usdg, buyerOwner, arbiter, WITNESS_PK, BUYER_SESSION_PK, buyerId, offerId);
        targetContract(address(handler));
    }

    /// @dev I2: the escrow holds at least what it owes to jobs that are not settled; and never more than the cap.
    function invariant_balanceCoversActiveTotal() public view {
        assertGe(usdg.balanceOf(address(escrow)), escrow.activeTotal());
        assertLe(escrow.activeTotal(), escrow.MAX_ACTIVE_ESCROW());
    }

    /// @dev I1: `activeTotal` equals the sum of the price of the jobs that are funded, delivered or disputed.
    function invariant_activeTotalMatchesJobs() public view {
        uint256 sum;
        uint256 n = handler.jobCount();
        for (uint256 k = 0; k < n; k++) {
            HireEscrowV2.Job memory job = escrow.getJob(handler.jobs(k));
            if (
                job.state == HireEscrowV2.JobState.FUNDED || job.state == HireEscrowV2.JobState.DELIVERED
                    || job.state == HireEscrowV2.JobState.DISPUTED
            ) sum += job.priceUsdg;
        }
        assertEq(sum, escrow.activeTotal());
    }

    /// @dev I3: money paid out plus money still held equals what was put in (nothing created or lost).
    function invariant_moneyIsConserved() public view {
        uint256 total = 100_000_000;
        assertEq(
            usdg.balanceOf(address(buyerAccount)) + usdg.balanceOf(address(providerAccount))
                + usdg.balanceOf(address(escrow)),
            total
        );
    }
}
