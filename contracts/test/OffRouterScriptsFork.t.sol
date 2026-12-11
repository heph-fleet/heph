// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {HephAccountV2} from "../src/HephAccountV2.sol";
import {HephAccountFactoryV2} from "../src/HephAccountFactoryV2.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {SentinelGuardianModule} from "../src/SentinelGuardianModule.sol";
import {DeployAccountV2} from "../script/DeployAccountV2.s.sol";
import {SetupOffRouterMachine} from "../script/SetupOffRouterMachine.s.sol";
import {PayFromMachine} from "../script/PayFromMachine.s.sol";
import {ReturnOffRouterFunds} from "../script/ReturnOffRouterFunds.s.sol";
import {RobinhoodMainnet as Mainnet} from "../script/RobinhoodMainnet.sol";

/// @dev The scripts against the deployed mainnet contracts on a local fork. Skipped unless `FORK_RPC` is set.
contract OffRouterScriptsForkTest is Test {
    uint256 constant SESSION_PK = 0xB0B5;
    address operator = makeAddr("forkOperator");
    address relayer = makeAddr("forkRelayer");
    address session = vm.addr(SESSION_PK);
    IERC20 constant USDG = IERC20(Mainnet.USDG);

    bool forked;
    HephAccountFactoryV2 factory;
    SetupOffRouterMachine setup_;
    PayFromMachine payer;

    function setUp() public {
        string memory rpc = vm.envOr("FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;
        factory = new DeployAccountV2().deploy(operator);
        setup_ = new SetupOffRouterMachine();
        payer = new PayFromMachine();
        vm.rememberKey(SESSION_PK);
        vm.deal(operator, 1 ether);
        vm.deal(relayer, 1 ether);
        vm.prank(Mainnet.PAYMASTER);
        USDG.transfer(operator, 4_000_000);
    }

    modifier onlyFork() {
        if (!forked) {
            vm.skip(true);
            return;
        }
        _;
    }

    function testFork_SetupRegistersAndLimitsTheMachine() public onlyFork {
        HephAccountV2 account = setup_.run(address(factory), operator, session);
        bytes32 id = MachineRegistry(Mainnet.REGISTRY).machineIdOf(address(account));

        assertEq(account.owner(), operator);
        assertEq(account.sessionKey(), session);
        assertTrue(account.isRecipient(Mainnet.OFFROUTER_TREASURY));
        assertEq(account.perPaymentLimit(), 50_000);
        assertEq(account.dailyLimit(), 150_000);
        assertEq(account.sessionGasBudget(), 0.0001 ether);
        assertEq(USDG.balanceOf(address(account)), 200_000);
        assertEq(HephPaymaster(payable(Mainnet.PAYMASTER)).creditOf(address(account)), 500_000);
        assertEq(MachineRegistry(Mainnet.REGISTRY).guardianOf(operator), Mainnet.SENTINEL);
        assertTrue(SentinelGuardianModule(Mainnet.SENTINEL).isSentinelGuarded(id));
    }

    function testFork_SetupAgainCostsNothing() public onlyFork {
        HephAccountV2 first = setup_.run(address(factory), operator, session);
        uint256 left = USDG.balanceOf(operator);
        skip(1 days);
        HephAccountV2 second = setup_.run(address(factory), operator, session);
        assertEq(address(second), address(first));
        assertEq(USDG.balanceOf(operator), left);
    }

    function testFork_MachinePaysTheTreasuryAndNothingElse() public onlyFork {
        address account = address(setup_.run(address(factory), operator, session));
        uint256 before = USDG.balanceOf(Mainnet.OFFROUTER_TREASURY);
        payer.run(account, Mainnet.OFFROUTER_TREASURY, 50_000, session, relayer);
        assertEq(USDG.balanceOf(Mainnet.OFFROUTER_TREASURY), before + 50_000);

        vm.expectRevert();
        payer.run(account, operator, 1, session, relayer);
        vm.expectRevert();
        payer.run(account, Mainnet.OFFROUTER_TREASURY, 50_001, session, relayer);
    }

    function testFork_FrozenMachineCannotTopUp() public onlyFork {
        address account = address(setup_.run(address(factory), operator, session));
        MachineRegistry registry = MachineRegistry(Mainnet.REGISTRY);
        bytes32 id = registry.machineIdOf(account);
        vm.prank(operator);
        registry.freezeMachine(id);
        vm.expectRevert();
        payer.run(account, Mainnet.OFFROUTER_TREASURY, 1, session, relayer);
        assertEq(USDG.balanceOf(account), 200_000);
    }

    function testFork_GuardsRefuseUnsafeInputs() public onlyFork {
        vm.expectRevert(SetupOffRouterMachine.SessionKeyMustDiffer.selector);
        setup_.run(address(factory), operator, operator);
        vm.expectRevert(SetupOffRouterMachine.WrongFactory.selector);
        setup_.run(address(0xdead), operator, session);
        vm.expectRevert();
        setup_.run(address(factory), Mainnet.ANVIL_DEFAULT, session);
    }

    function testFork_OwnerGetsEverythingBack() public onlyFork {
        address account = address(setup_.run(address(factory), operator, session));
        HephPaymaster paymaster = HephPaymaster(payable(Mainnet.PAYMASTER));
        payer.run(account, Mainnet.OFFROUTER_TREASURY, 50_000, session, relayer);
        ReturnOffRouterFunds back = new ReturnOffRouterFunds();
        uint256 inWallet = USDG.balanceOf(operator);
        uint256 inAccount = USDG.balanceOf(account);
        uint256 credit = paymaster.creditOf(account);

        vm.expectRevert(abi.encodeWithSelector(ReturnOffRouterFunds.NotTheOwner.selector, operator));
        back.start(account, relayer);

        back.start(account, operator);
        assertEq(USDG.balanceOf(account), 0);
        assertEq(USDG.balanceOf(operator), inWallet + inAccount);
        assertEq(HephAccountV2(payable(account)).sessionKey(), address(0));
        assertEq(paymaster.creditOf(account), 0);

        // Asked directly: a script that reverts here would leave the test broadcasting.
        vm.prank(operator);
        vm.expectRevert(HephPaymaster.WithdrawalCooldownActive.selector);
        paymaster.executeWithdrawCredit(account, operator);
        skip(15 minutes);
        back.finish(account, operator);
        assertEq(USDG.balanceOf(operator), inWallet + inAccount + credit);

        back.start(account, operator);
        assertEq(USDG.balanceOf(operator), inWallet + inAccount + credit);
        vm.expectRevert();
        payer.run(account, Mainnet.OFFROUTER_TREASURY, 1, session, relayer);
    }

    function testFork_WrongChainIsRefused() public onlyFork {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(Mainnet.WrongChain.selector, uint256(1)));
        setup_.run(address(factory), operator, session);
    }
}
