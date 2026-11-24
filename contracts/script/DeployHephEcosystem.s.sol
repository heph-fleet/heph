// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {MachineRegistry} from "../src/MachineRegistry.sol";
import {HephAccountFactory} from "../src/HephAccountFactory.sol";
import {HephPaymaster} from "../src/HephPaymaster.sol";
import {HephRouter} from "../src/HephRouter.sol";
import {HephHook} from "../src/HephHook.sol";
import {BurnVault} from "../src/BurnVault.sol";
import {CreatorFeeSplitter} from "../src/CreatorFeeSplitter.sol";
import {HephStake} from "../src/HephStake.sol";
import {SurplusSweeper} from "../src/SurplusSweeper.sol";
import {FleetSubscription} from "../src/FleetSubscription.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-hooks-public/src/utils/HookMiner.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/**
 * @title DeployHephEcosystem
 * @notice Canonical Foundry deployment script for all on-chain contracts of the HEPH ecosystem.
 *         Deploys the 10 core and extension contracts, links on-chain relationships,
 *         and extracts the broadcast artifacts for syncing shared contracts.
 */
contract DeployHephEcosystem is Script {
    // Standard CREATE2 Deployer Proxy address used by Foundry when executing broadcast scripts
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    // Default Sender bawaan Foundry
    address internal constant DEFAULT_FOUNDRY_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    struct DeploymentAddresses {
        address deployer;
        address entryPoint;
        address poolManager;
        address usdg;
        address treasury;
        address hephToken;
        address slashingAuthority;
    }

    struct EcosystemContracts {
        BurnVault burnVault;
        CreatorFeeSplitter feeSplitter;
        MachineRegistry registry;
        HephAccountFactory accountFactory;
        HephPaymaster paymaster;
        HephStake stakeContract;
        SurplusSweeper sweeper;
        FleetSubscription subscription;
        HephHook hook;
        HephRouter router;
    }

    function run() external returns (EcosystemContracts memory eco) {
        // Determine the deployer address with tiered resolution
        address deployer = vm.envOr("DEPLOYER_ADDRESS", msg.sender);
        if (deployer == address(0) || deployer == DEFAULT_FOUNDRY_SENDER) {
            if (msg.sender != address(0) && msg.sender != DEFAULT_FOUNDRY_SENDER) {
                deployer = msg.sender;
            } else if (tx.origin != address(0) && tx.origin != DEFAULT_FOUNDRY_SENDER) {
                deployer = tx.origin;
            }
        }

        // Safety Guard: if deploying to a public testnet/mainnet (not local Anvil 31337)
        // and the deployer is still the Foundry DefaultSender, fail so ownerless contracts are not deployed.
        if (block.chainid != 31337 && deployer == DEFAULT_FOUNDRY_SENDER) {
            console.log("CRITICAL ERROR: Broadcaster address detected as DefaultSender (0x1804...).");
            console.log("When using the keystore '--account <name>', also pass the parameter:");
            console.log("  --sender <your_wallet_address>");
            console.log("or set the environment variable 'DEPLOYER_ADDRESS=<your_wallet_address>'");
            revert("Broadcaster mismatch: pass --sender <address> or set DEPLOYER_ADDRESS");
        }

        DeploymentAddresses memory addrs = DeploymentAddresses({
            deployer: deployer,
            entryPoint: vm.envOr("ENTRY_POINT", address(0x0000000071727De22E5E9d8BAf0edAc6f37da032)),
            poolManager: vm.envOr("POOL_MANAGER", address(0x1111111111111111111111111111111111111111)),
            usdg: vm.envOr("USDG_ADDRESS", address(0x2222222222222222222222222222222222222222)),
            treasury: vm.envOr("TREASURY_ADDRESS", deployer),
            hephToken: vm.envOr("HEPH_TOKEN_ADDRESS", address(0x3333333333333333333333333333333333333333)),
            slashingAuthority: vm.envOr("SLASHING_AUTHORITY", deployer)
        });

        // --- Mainnet guard: reject zero addresses and insecure configurations ---
        // Chains other than local Anvil (31337) and testnet (46630) are treated
        // as public chains: dummy/mock addresses, a deployer EOA treasury,
        // and a DefaultSender broadcaster are strictly forbidden.
        if (block.chainid != 31337 && block.chainid != 46630) {
            if (
                addrs.poolManager == address(0x1111111111111111111111111111111111111111)
                    || addrs.usdg == address(0x2222222222222222222222222222222222222222)
                    || addrs.hephToken == address(0x3333333333333333333333333333333333333333)
            ) {
                revert(
                    "Mainnet guard: POOL_MANAGER / USDG_ADDRESS / HEPH_TOKEN_ADDRESS are still dummy. Fill in the official addresses."
                );
            }
            if (addrs.poolManager == address(0) || addrs.usdg == address(0) || addrs.hephToken == address(0)) {
                revert("Mainnet guard: zero address detected. Fill in all official env addresses.");
            }
            if (addrs.usdg.code.length == 0) {
                revert("Mainnet guard: USDG_ADDRESS has no active bytecode on this chain.");
            }
            if (addrs.hephToken.code.length == 0) {
                revert("Mainnet guard: HEPH_TOKEN_ADDRESS has no active bytecode on this chain.");
            }
            uint8 hephDec;
            try IERC20Metadata(addrs.hephToken).decimals() returns (uint8 d) {
                hephDec = d;
            } catch {
                revert("Mainnet guard: HEPH_TOKEN_ADDRESS failed to read decimals().");
            }
            if (hephDec != 18) {
                revert("Mainnet guard: the Pons V2 $HEPH token must have exactly 18 decimals.");
            }
            if (addrs.treasury == deployer) {
                revert("Mainnet guard: TREASURY_ADDRESS must not be the deployer EOA. Use a Safe multisig.");
            }
            if (addrs.treasury == address(0)) {
                revert("Mainnet guard: TREASURY_ADDRESS is zero. Fill in the official treasury multisig.");
            }
        }

        // Start the broadcast with the confirmed deployer address
        vm.startBroadcast(addrs.deployer);
        console.log("=== Starting Canonical HEPH Ecosystem Deployment ===");
        console.log("Deployer:", addrs.deployer);
        console.log("Chain ID:", block.chainid);
        console.log("USDG:", addrs.usdg);
        console.log("Treasury:", addrs.treasury);

        // 1. Deploy BurnVault & Fee Splitter
        eco.burnVault = new BurnVault(addrs.hephToken, addrs.deployer);
        console.log("BurnVault deployed at:", address(eco.burnVault));

        eco.feeSplitter = new CreatorFeeSplitter(address(eco.burnVault), addrs.treasury);
        console.log("CreatorFeeSplitter deployed at:", address(eco.feeSplitter));

        // 2. Deploy MachineRegistry & Account Abstraction
        eco.registry = new MachineRegistry(addrs.deployer);
        console.log("MachineRegistry deployed at:", address(eco.registry));

        eco.accountFactory = new HephAccountFactory(addrs.entryPoint);
        console.log("HephAccountFactory deployed at:", address(eco.accountFactory));

        eco.paymaster =
            new HephPaymaster(addrs.entryPoint, address(eco.registry), addrs.usdg, addrs.treasury, addrs.deployer);
        console.log("HephPaymaster deployed at:", address(eco.paymaster));

        // 3. Deploy Staking, Sweeper, & Subscription
        eco.stakeContract =
            new HephStake(addrs.hephToken, address(eco.burnVault), addrs.slashingAuthority, addrs.deployer);
        console.log("HephStake deployed at:", address(eco.stakeContract));

        eco.sweeper = new SurplusSweeper(address(eco.registry), addrs.usdg);
        console.log("SurplusSweeper deployed at:", address(eco.sweeper));

        eco.subscription = new FleetSubscription(addrs.usdg, address(eco.burnVault), addrs.treasury);
        console.log("FleetSubscription deployed at:", address(eco.subscription));

        // 4. Precompute Router address & Mine Hook CREATE2 Salt
        // Next transactions from the deployer: 1 call to CREATE2_DEPLOYER (hook), then 1 CREATE deploy (router)
        uint256 currentNonce = vm.getNonce(addrs.deployer);
        address routerAddress = vm.computeCreateAddress(addrs.deployer, currentNonce + 1);
        console.log("Precomputed HephRouter address at nonce", currentNonce + 1, ":", routerAddress);

        uint160 hookFlags = uint160(
            Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_SWAP_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG
                | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
        );
        bytes memory constructorArgs = abi.encode(
            IPoolManager(addrs.poolManager),
            routerAddress,
            address(eco.registry),
            addrs.usdg,
            addrs.treasury,
            address(eco.burnVault)
        );

        // Guard CREATE2 Deployer Proxy (IMM-07)
        if (CREATE2_DEPLOYER.code.length == 0) {
            console.log("CRITICAL ERROR: Arachnid CREATE2 Deployer Proxy (0x4e59b4...) does not exist on this chain.");
            console.log("Deploy the proxy first using a standard keyless transaction.");
            revert("CREATE2 Deployer proxy missing on active chain");
        }

        console.log("Mining hook address with the CREATE2 proxy:", CREATE2_DEPLOYER);
        (, bytes32 salt) = HookMiner.find(CREATE2_DEPLOYER, hookFlags, type(HephHook).creationCode, constructorArgs);

        eco.hook = new HephHook{salt: salt}(
            IPoolManager(addrs.poolManager),
            routerAddress,
            address(eco.registry),
            addrs.usdg,
            addrs.treasury,
            address(eco.burnVault)
        );
        console.log("HephHook deployed at (mined flags 0x0AC0):", address(eco.hook));

        eco.router = new HephRouter(addrs.poolManager, address(eco.registry), address(eco.hook), addrs.usdg);
        require(address(eco.router) == routerAddress, "Router address mismatch");
        console.log("HephRouter deployed at:", address(eco.router));

        // 5. On-Chain Ecosystem Wiring
        eco.registry.setHook(address(eco.hook));
        console.log("Registry hook configured to:", address(eco.hook));

        eco.registry.setStakeContract(address(eco.stakeContract));
        console.log("Registry stakeContract configured to:", address(eco.stakeContract));

        // Set registration fee $2 USDG split 80/20 (GAP-CTR-01)
        eco.registry.setRegistrationConfig(addrs.usdg, addrs.treasury, address(eco.burnVault), 2 * 1e6);
        console.log("Registry registration fee set to $2 USDG (80% Treasury, 20% BurnVault)");

        // 6. Transfer Ownership to the Safe Multisig Treasury (IMM-01)
        if (addrs.treasury != addrs.deployer && addrs.treasury != address(0)) {
            eco.registry.transferOwnership(addrs.treasury);
            console.log("Registry ownership transferred to Treasury Multisig:", addrs.treasury);

            eco.burnVault.transferOwnership(addrs.treasury);
            console.log("BurnVault ownership transferred to Treasury Multisig:", addrs.treasury);

            eco.paymaster.transferOwnership(addrs.treasury);
            console.log("HephPaymaster ownership transferred to Treasury Multisig:", addrs.treasury);

            eco.stakeContract.transferOwnership(addrs.treasury);
            console.log("HephStake ownership transferred to Treasury Multisig:", addrs.treasury);
        }

        vm.stopBroadcast();
        console.log("=== HEPH Ecosystem Deployment 100% Complete ===");
    }
}
