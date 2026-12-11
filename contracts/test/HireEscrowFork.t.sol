// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {HephAccountV3} from "../src/HephAccountV3.sol";
import {HephAccountFactoryV3} from "../src/HephAccountFactoryV3.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {IMachineRegistry} from "../src/interfaces/IMachineRegistry.sol";
import {HireRegistry} from "../src/HireRegistry.sol";
import {HireEscrow} from "../src/HireEscrow.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @dev Hire escrow against the deployed mainnet MachineRegistry and USDG, on a local fork.
 *      Nothing is sent to the network. Skipped unless `FORK_RPC` is set:
 *      `FORK_RPC=https://rpc.mainnet.chain.robinhood.com forge test --match-contract HireEscrowFork`
 */
contract HireEscrowForkTest is Test {
    MachineRegistry constant REGISTRY = MachineRegistry(0x45A173603b6b71B307Ccf709Bd0fB0723F715b31);
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    address constant PAYMASTER = 0xa1739BC3CAd77BE357b687c6328801a884180973;
    address constant ENTRY_POINT = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;

    uint256 constant BUYER_OWNER_PK = 0xA11CE5;
    uint256 constant BUYER_SESSION_PK = 0xB0B5;
    uint256 constant PROVIDER_OWNER_PK = 0xCA4015;
    uint256 constant PROVIDER_SESSION_PK = 0xD0D5;
    uint256 constant WITNESS_PK = 0xE1E5;
    uint256 constant PRICE = 100_000; // 0.10 USDG, as in scenario H3
    bytes32 constant EXPECTED = keccak256("result");

    HireRegistry hireRegistry;
    HireEscrow escrow;
    HephAccountV3 buyerAccount;
    HephAccountV3 providerAccount;
    bytes32 buyerId;
    bytes32 providerId;
    bytes32 offerId;
    address safe = makeAddr("safe");
    bool forked;

    function setUp() public {
        string memory rpc = vm.envOr("FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;
        require(block.chainid == 4663, "not Robinhood Chain");

        HephAccountFactoryV3 factory =
            new HephAccountFactoryV3(ENTRY_POINT, address(REGISTRY), address(USDG), PAYMASTER);
        uint48 until = uint48(block.timestamp + 20 days);
        buyerAccount = factory.createAccount(vm.addr(BUYER_OWNER_PK), vm.addr(BUYER_SESSION_PK), until, 0, 11);
        providerAccount = factory.createAccount(vm.addr(PROVIDER_OWNER_PK), vm.addr(PROVIDER_SESSION_PK), until, 0, 12);

        // USDG for the test, taken from the paymaster's balance on the fork.
        vm.startPrank(PAYMASTER);
        USDG.transfer(vm.addr(BUYER_OWNER_PK), 3_000_000);
        USDG.transfer(vm.addr(PROVIDER_OWNER_PK), 3_000_000);
        vm.stopPrank();

        IMachineRegistry.SpendPolicy memory pol = IMachineRegistry.SpendPolicy(50_000, 150_000, true);
        vm.startPrank(vm.addr(BUYER_OWNER_PK));
        USDG.transfer(address(buyerAccount), 1_000_000);
        USDG.approve(address(REGISTRY), 2_000_000);
        buyerId = REGISTRY.registerMachine(address(buyerAccount), vm.addr(BUYER_SESSION_PK), bytes32(0), pol);
        vm.stopPrank();
        vm.startPrank(vm.addr(PROVIDER_OWNER_PK));
        USDG.approve(address(REGISTRY), 2_000_000);
        providerId = REGISTRY.registerMachine(address(providerAccount), vm.addr(PROVIDER_SESSION_PK), bytes32(0), pol);
        vm.stopPrank();

        hireRegistry = new HireRegistry(safe, address(REGISTRY));
        escrow = new HireEscrow(address(USDG), address(REGISTRY), address(hireRegistry), makeAddr("arbiter"));
        vm.startPrank(safe);
        hireRegistry.setAllowed(buyerId, true);
        hireRegistry.setAllowed(providerId, true);
        vm.stopPrank();

        vm.startPrank(vm.addr(PROVIDER_OWNER_PK));
        hireRegistry.setWitnessKey(providerId, vm.addr(WITNESS_PK));
        offerId = hireRegistry.createOffer(providerId, keccak256("data.report"), PRICE, 2 hours, 1);
        vm.stopPrank();

        vm.startPrank(vm.addr(BUYER_OWNER_PK));
        buyerAccount.execute(address(USDG), 0, abi.encodeCall(IERC20.approve, (address(escrow), 300_000)));
        escrow.setBuyerDailyCap(buyerId, 200_000);
        vm.stopPrank();
    }

    modifier onlyFork() {
        if (!forked) {
            vm.skip(true);
            return;
        }
        _;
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

    function _hire(uint256 n) internal returns (bytes32) {
        HireEscrow.HireIntent memory i = HireEscrow.HireIntent(
            offerId, buyerId, PRICE, keccak256("spec"), EXPECTED, n, uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _sign(
            BUYER_SESSION_PK,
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
        return escrow.hireBySignedIntent(i, sig);
    }

    function _deliver(bytes32 jobId, bytes32 h) internal {
        escrow.deliver(jobId, h, _sign(WITNESS_PK, keccak256(abi.encode(escrow.DELIVERY_TYPEHASH(), jobId, h))));
    }

    /// H3 and H4 on the real registry and USDG.
    function test_fork_hireAndRelease() public onlyFork {
        uint256 buyerBefore = USDG.balanceOf(address(buyerAccount));
        bytes32 jobId = _hire(1);
        assertEq(USDG.balanceOf(address(escrow)), PRICE);
        assertEq(USDG.balanceOf(address(buyerAccount)), buyerBefore - PRICE);
        _deliver(jobId, EXPECTED);
        assertEq(USDG.balanceOf(address(providerAccount)), PRICE);
        assertEq(USDG.balanceOf(address(escrow)), 0);
    }

    /// H5.
    function test_fork_refundAfterTimeout() public onlyFork {
        uint256 buyerBefore = USDG.balanceOf(address(buyerAccount));
        bytes32 jobId = _hire(1);
        vm.warp(block.timestamp + 3 hours + 1);
        escrow.refundOnTimeout(jobId);
        assertEq(USDG.balanceOf(address(buyerAccount)), buyerBefore);
    }

    /// H7 and H8, with the real registry freeze and fleet freeze.
    function test_fork_freezeBlocksHireAndDeliverNotRefund() public onlyFork {
        bytes32 jobId = _hire(1);
        vm.prank(vm.addr(PROVIDER_OWNER_PK));
        REGISTRY.freezeMachine(providerId);
        bytes memory sig = _sign(WITNESS_PK, keccak256(abi.encode(escrow.DELIVERY_TYPEHASH(), jobId, EXPECTED)));
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.MachineFrozen.selector, providerId));
        escrow.deliver(jobId, EXPECTED, sig);
        vm.warp(block.timestamp + 3 hours + 1);
        escrow.refundOnTimeout(jobId);

        vm.prank(vm.addr(BUYER_OWNER_PK));
        REGISTRY.freezeFleet();
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.MachineFrozen.selector, buyerId));
        this.hireExternal(2);
    }

    /// H12: the escrow daily cap holds on the real chain.
    function test_fork_dailyCap() public onlyFork {
        _hire(1);
        _hire(2);
        vm.expectRevert();
        this.hireExternal(3);
    }

    /// H12, next-day part: a cap that refuses a hire today lets the same hire through after the UTC day changes.
    function test_fork_dailyCapRecoversNextDay() public onlyFork {
        bytes32 firstJob = _hire(1);
        _hire(2);
        uint256 today = block.timestamp / 1 days;
        assertEq(escrow.hiredOnDay(buyerId, today), 200_000);
        vm.expectRevert(abi.encodeWithSelector(HireEscrow.DailyCapExceeded.selector, 200_000, PRICE, 200_000));
        this.hireExternal(3);

        // Refund does not give the cap back on the same day (F9).
        vm.warp(block.timestamp + 3 hours + 1);
        escrow.refundOnTimeout(firstJob);
        vm.expectRevert();
        this.hireExternal(3);

        // First second of the next UTC day: same cap, the hire goes through.
        vm.warp((today + 1) * 1 days);
        _hire(3);
        assertEq(escrow.hiredOnDay(buyerId, today + 1), PRICE);
        assertEq(escrow.hiredOnDay(buyerId, today), 200_000);
    }

    /// The operator cancels the allowance: hiring stops, the money already locked is not affected.
    function test_fork_allowanceRevokedStopsHire() public onlyFork {
        vm.prank(vm.addr(BUYER_OWNER_PK));
        buyerAccount.execute(address(USDG), 0, abi.encodeCall(IERC20.approve, (address(escrow), 0)));
        vm.expectRevert();
        this.hireExternal(1);
    }

    function hireExternal(uint256 n) external {
        _hire(n);
    }

    /// H9: with 10 USDG locked in 0.50 USDG jobs, the next hire is refused (`EscrowFull`); a refund frees room.
    ///     On the same day one buyer is stopped by the daily cap first, so the test spans two days.
    function test_fork_escrowTotalCap() public onlyFork {
        uint256 price = 500_000; // 0.50 USDG: the per-job maximum
        vm.prank(vm.addr(PROVIDER_OWNER_PK));
        bytes32 bigOffer = hireRegistry.createOffer(providerId, keccak256("data.report.big"), price, 2 hours, 1);
        deal(address(USDG), address(buyerAccount), 11_000_000);
        vm.startPrank(vm.addr(BUYER_OWNER_PK));
        buyerAccount.execute(address(USDG), 0, abi.encodeCall(IERC20.approve, (address(escrow), 11_000_000)));
        escrow.setBuyerDailyCap(buyerId, 10_000_000);
        vm.stopPrank();

        // The daily cap cannot be set above 10 USDG, so one buyer reaches the escrow total over two days:
        // 5 USDG on the first day, the jobs stay locked (nobody refunds), 5 USDG more on the next day.
        bytes32 firstJob;
        for (uint256 n = 1; n <= 10; n++) {
            bytes32 jobId = _hireOffer(bigOffer, price, n);
            if (n == 1) firstJob = jobId;
        }
        vm.warp(block.timestamp + 1 days);
        for (uint256 n = 11; n <= 20; n++) {
            _hireOffer(bigOffer, price, n);
        }
        assertEq(escrow.activeTotal(), 10_000_000);
        assertEq(USDG.balanceOf(address(escrow)), 10_000_000);

        vm.expectRevert(abi.encodeWithSelector(HireEscrow.EscrowFull.selector, 10_000_000, price));
        this.hireOfferExternal(bigOffer, price, 21);

        // Money already locked is untouched, and a refund frees room for the next hire.
        vm.warp(block.timestamp + 3 hours + 1);
        escrow.refundOnTimeout(firstJob);
        assertEq(escrow.activeTotal(), 9_500_000);
        _hireOffer(bigOffer, price, 22);
        assertEq(escrow.activeTotal(), 10_000_000);
    }

    function _hireOffer(bytes32 offer, uint256 price, uint256 n) internal returns (bytes32) {
        HireEscrow.HireIntent memory i = HireEscrow.HireIntent(
            offer, buyerId, price, keccak256("spec"), EXPECTED, n, uint64(block.timestamp + 1 hours)
        );
        bytes memory sig = _sign(
            BUYER_SESSION_PK,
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
        return escrow.hireBySignedIntent(i, sig);
    }

    function hireOfferExternal(bytes32 offer, uint256 price, uint256 n) external {
        _hireOffer(offer, price, n);
    }
}
