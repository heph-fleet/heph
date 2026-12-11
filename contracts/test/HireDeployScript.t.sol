// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Test} from "forge-std/Test.sol";
import {DeployHire} from "../script/DeployHire.s.sol";
import {RobinhoodMainnet} from "../script/RobinhoodMainnet.sol";
import {HireRegistry} from "../src/HireRegistry.sol";
import {HireEscrow} from "../src/HireEscrow.sol";

/// @dev The deploy script and its mainnet guard. The guards that need a chain id run on a local
///      fork of mainnet (`FORK_RPC`); the rest run anywhere. Nothing is broadcast.
contract HireDeployScriptTest is Test {
    DeployHire script;
    address deployer = makeAddr("deployer");
    address safe = makeAddr("safe");
    address arbiterSafe = makeAddr("arbiterSafe");

    function setUp() public {
        script = new DeployHire();
    }

    /// @dev Switching to a fork drops contracts made before it, so the script is made again.
    function _fork() internal returns (bool) {
        string memory rpc = vm.envOr("FORK_RPC", string(""));
        if (bytes(rpc).length == 0) return false;
        vm.createSelectFork(rpc);
        script = new DeployHire();
        vm.etch(safe, hex"00");
        vm.etch(arbiterSafe, hex"00");
        return true;
    }

    function test_rejectsWrongChain() public {
        vm.chainId(31337);
        vm.expectRevert(abi.encodeWithSelector(RobinhoodMainnet.WrongChain.selector, 31337));
        script.deploy(deployer, safe, arbiterSafe);
    }

    function test_rejectsAnvilKeyAndZero() public {
        if (!_fork()) return vm.skip(true);
        vm.expectRevert(RobinhoodMainnet.PublicDevelopmentKey.selector);
        script.deploy(RobinhoodMainnet.ANVIL_DEFAULT, safe, arbiterSafe);
        vm.expectRevert(RobinhoodMainnet.PublicDevelopmentKey.selector);
        script.deploy(deployer, address(0), arbiterSafe);
        vm.expectRevert(RobinhoodMainnet.PublicDevelopmentKey.selector);
        script.deploy(deployer, safe, address(0));
    }

    function test_rejectsPlainAccountsAndDeployer() public {
        if (!_fork()) return vm.skip(true);
        address eoa = makeAddr("eoa");
        vm.expectRevert(abi.encodeWithSelector(DeployHire.AdminNotContract.selector, eoa));
        script.deploy(deployer, eoa, arbiterSafe);
        vm.expectRevert(abi.encodeWithSelector(DeployHire.ArbiterNotContract.selector, eoa));
        script.deploy(deployer, safe, eoa);
        vm.etch(deployer, hex"00");
        vm.expectRevert(abi.encodeWithSelector(DeployHire.RoleIsDeployer.selector, deployer));
        script.deploy(deployer, deployer, arbiterSafe);
        vm.expectRevert(abi.encodeWithSelector(DeployHire.RoleIsDeployer.selector, deployer));
        script.deploy(deployer, safe, deployer);
    }

    function test_deploysClosedAndWired() public {
        if (!_fork()) return vm.skip(true);
        (HireRegistry registry, HireEscrow escrow) = script.deploy(deployer, safe, arbiterSafe);
        assertEq(registry.owner(), safe);
        assertEq(escrow.arbiter(), arbiterSafe);
        assertEq(address(escrow.usdg()), RobinhoodMainnet.USDG);
        assertEq(address(escrow.machines()), RobinhoodMainnet.REGISTRY);
        assertEq(address(escrow.hireRegistry()), address(registry));
        // Closed by default: nobody is allowed, nothing is paused, no caps are open.
        assertFalse(registry.allowed(bytes32(uint256(1))));
        assertFalse(registry.paused());
        assertEq(escrow.activeTotal(), 0);
        assertEq(escrow.buyerDailyCap(bytes32(uint256(1))), 0);
        // The constants of the phase.
        assertEq(escrow.MAX_PRICE_PER_JOB(), 500_000);
        assertEq(escrow.MAX_ACTIVE_ESCROW(), 10_000_000);
    }
}
