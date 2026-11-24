// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {BurnVault} from "../src/BurnVault.sol";
import {CreatorFeeSplitter} from "../src/CreatorFeeSplitter.sol";
import {HephStake} from "../src/HephStake.sol";
import {SurplusSweeper} from "../src/SurplusSweeper.sol";

/**
 * @title DeployExtensions
 * @notice Foundry deployment script for the HEPH extension & tokenomics modules:
 *         - BurnVault ($HEPH token burning)
 *         - CreatorFeeSplitter (30% Burn / 70% Creator Treasury)
 *         - HephStake (Operator Staking Tier Gold & Slashing)
 *         - SurplusSweeper (Automated USDG revenue sweeping)
 *         - Konfigurasi relasi MachineRegistry.setStakeContract()
 */
contract DeployExtensions is Script {
    struct ExtensionParams {
        address deployer;
        address registry;
        address usdg;
        address hephToken;
        address creatorTreasury;
        address slashingAuthority;
    }

    function run()
        external
        returns (BurnVault burnVault, CreatorFeeSplitter feeSplitter, HephStake stakeContract, SurplusSweeper sweeper)
    {
        address deployer = msg.sender;

        ExtensionParams memory params = ExtensionParams({
            deployer: deployer,
            registry: vm.envOr("REGISTRY_ADDRESS", address(0x1111111111111111111111111111111111111111)),
            usdg: vm.envOr("USDG_ADDRESS", address(0x2222222222222222222222222222222222222222)),
            hephToken: vm.envOr("HEPH_TOKEN_ADDRESS", address(0x3333333333333333333333333333333333333333)),
            creatorTreasury: vm.envOr("CREATOR_TREASURY", deployer),
            slashingAuthority: vm.envOr("SLASHING_AUTHORITY", deployer)
        });

        // --- Mainnet guard: reject zero addresses and insecure configurations ---
        // Chains other than local Anvil (31337) and testnet (46630): reject dummy/zero.
        // Note: this script partially duplicates DeployHephEcosystem (RUN-002 uses
        // Ecosystem as the canonical path). Do not run both on mainnet
        // without syncing the SSOT addresses first.
        if (block.chainid != 31337 && block.chainid != 46630) {
            if (
                params.registry == address(0x1111111111111111111111111111111111111111)
                    || params.usdg == address(0x2222222222222222222222222222222222222222)
                    || params.hephToken == address(0x3333333333333333333333333333333333333333)
            ) {
                revert("Mainnet guard: REGISTRY_ADDRESS / USDG_ADDRESS / HEPH_TOKEN_ADDRESS are still dummy.");
            }
            if (params.registry == address(0) || params.usdg == address(0) || params.hephToken == address(0)) {
                revert("Mainnet guard: zero address detected. Fill in all official env addresses.");
            }
            if (params.creatorTreasury == deployer) {
                revert("Mainnet guard: CREATOR_TREASURY must not be the deployer EOA. Use a Safe multisig.");
            }
        }

        vm.startBroadcast();
        console.log("=== Starting HEPH Extensions & Tokenomics Deployment ===");
        console.log("Deployer:", params.deployer);

        // 1. Deploy BurnVault
        burnVault = new BurnVault(params.hephToken, params.deployer);
        console.log("BurnVault deployed at:", address(burnVault));

        // 2. Deploy CreatorFeeSplitter
        feeSplitter = new CreatorFeeSplitter(address(burnVault), params.creatorTreasury);
        console.log("CreatorFeeSplitter deployed at:", address(feeSplitter));

        // 3. Deploy HephStake
        stakeContract = new HephStake(params.hephToken, address(burnVault), params.slashingAuthority, params.deployer);
        console.log("HephStake deployed at:", address(stakeContract));

        // 4. Deploy SurplusSweeper
        sweeper = new SurplusSweeper(params.registry, params.usdg);
        console.log("SurplusSweeper deployed at:", address(sweeper));

        // 5. Connect HephStake to MachineRegistry if the deployer owns the registry
        try MachineRegistry(params.registry).setStakeContract(address(stakeContract)) {
            console.log("MachineRegistry stakeContract set successfully to:", address(stakeContract));
        } catch {
            console.log("Info: setStakeContract skipped (not the owner or a mock registry)");
        }

        vm.stopBroadcast();
        console.log("=== Extensions Deployment Complete ===");
    }
}
