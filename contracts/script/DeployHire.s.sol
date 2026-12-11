// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script, console} from "forge-std/Script.sol";
import {HireRegistry} from "../src/HireRegistry.sol";
import {HireEscrow} from "../src/HireEscrow.sol";
import {RobinhoodMainnet} from "./RobinhoodMainnet.sol";

/**
 * @title DeployHire
 * @notice Deploys `HireRegistry` and `HireEscrow` (HEPH v2.1a) against the canonical mainnet
 *         contracts. Nothing is allowed after the deploy: the admin must add machines to the
 *         allowlist through the Safe, and operators must set witness keys, caps and allowances.
 *
 *         The admin (owner of the registry) and the arbiter must be contracts (the Safe), different
 *         from the deployer. A guard rejects the zero address, a plain account, the deployer, the
 *         public development key, a wrong chain, and a missing canonical contract.
 *
 *         HIRE_ADMIN=<safe> HIRE_ARBITER=<safe> forge script script/DeployHire.s.sol \
 *           --rpc-url robinhood_mainnet --account <keystore> --sender <address> --broadcast
 *
 *         Run it first without `--broadcast` against a fork. Deploy only after the lead has
 *         approved the specification (docs/plans/contracts/08-hire-escrow-spec.md).
 */
contract DeployHire is Script {
    error AdminNotContract(address admin);
    error ArbiterNotContract(address arbiter);
    error RoleIsDeployer(address account);
    error WiringMismatch();

    function run() external returns (HireRegistry hireRegistry, HireEscrow escrow) {
        return deploy(msg.sender, vm.envAddress("HIRE_ADMIN"), vm.envAddress("HIRE_ARBITER"));
    }

    function deploy(address deployer, address admin, address arbiter)
        public
        returns (HireRegistry hireRegistry, HireEscrow escrow)
    {
        RobinhoodMainnet.requireChain();
        RobinhoodMainnet.requireRealKey(deployer);
        RobinhoodMainnet.requireRealKey(admin);
        RobinhoodMainnet.requireRealKey(arbiter);
        RobinhoodMainnet.requireContracts();
        if (admin == deployer) revert RoleIsDeployer(admin);
        if (arbiter == deployer) revert RoleIsDeployer(arbiter);
        if (admin.code.length == 0) revert AdminNotContract(admin);
        if (arbiter.code.length == 0) revert ArbiterNotContract(arbiter);

        vm.startBroadcast(deployer);
        hireRegistry = new HireRegistry(admin, RobinhoodMainnet.REGISTRY);
        escrow = new HireEscrow(RobinhoodMainnet.USDG, RobinhoodMainnet.REGISTRY, address(hireRegistry), arbiter);
        vm.stopBroadcast();

        // Read back what was deployed and refuse a result that does not match what was asked.
        if (
            hireRegistry.owner() != admin || address(hireRegistry.machines()) != RobinhoodMainnet.REGISTRY
                || address(escrow.usdg()) != RobinhoodMainnet.USDG
                || address(escrow.machines()) != RobinhoodMainnet.REGISTRY
                || address(escrow.hireRegistry()) != address(hireRegistry) || escrow.arbiter() != arbiter
                || hireRegistry.paused()
        ) revert WiringMismatch();

        console.log("HireRegistry:", address(hireRegistry));
        console.log("HireEscrow:  ", address(escrow));
        console.log("Admin (Safe):", admin);
        console.log("Arbiter:     ", arbiter);
    }
}
