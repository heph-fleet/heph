// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IMachineRegistry} from "./interfaces/IMachineRegistry.sol";

interface IHephStake {
    function hasMinStakeGold(address operator) external view returns (bool);
}

/**
 * @title MachineRegistry
 * @notice Source of truth for on-chain machine identity in the HEPH ecosystem.
 *         Stores the machine -> operator mapping, session key (signer), hardware attestation hash,
 *         Talos Policy spending limits, and freeze status (kill switch).
 * @dev The contract does not hold custody of machine funds.
 */
contract MachineRegistry is IMachineRegistry, Ownable {
    using ECDSA for bytes32;
    using MessageHashUtils for bytes32;
    using SafeERC20 for IERC20;

    // --- State Variables ---
    mapping(bytes32 => Machine) private _machines;
    mapping(bytes32 => SpendPolicy) private _policies;
    mapping(bytes32 => string) private _agentUris;

    mapping(address => bytes32) public override machineIdOf;
    mapping(address => address) public guardianOf;
    mapping(address => bool) public fleetFrozenOf;

    mapping(bytes32 => mapping(address => bool)) public override isAssetAllowed;
    mapping(bytes32 => mapping(uint64 => uint256)) public override dailySpent;

    address public hook;
    address public attestor;
    address public stakeContract;

    address public usdg;
    address public treasury;
    address public burnVault;
    uint256 public override registrationFee;

    constructor(address initialOwner) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
    }

    // --- Admin Configuration ---

    function setHook(address newHook) external onlyOwner {
        if (newHook == address(0)) revert ZeroAddress();
        address oldHook = hook;
        hook = newHook;
        emit HookUpdated(oldHook, newHook);
    }

    function setAttestor(address newAttestor) external onlyOwner {
        if (newAttestor == address(0)) revert ZeroAddress();
        address oldAttestor = attestor;
        attestor = newAttestor;
        emit AttestorUpdated(oldAttestor, newAttestor);
    }

    // forge-lint: disable-next-line(missing-zero-check)
    function setStakeContract(address newStakeContract) external onlyOwner {
        address oldStakeContract = stakeContract;
        stakeContract = newStakeContract;
        emit StakeContractUpdated(oldStakeContract, newStakeContract);
    }

    /**
     * @notice Configures the machine registration fee parameters ($2 USDG) and the fee split (GAP-CTR-01).
     * @param _usdg Address of the USDG token contract.
     * @param _treasury Address of the protocol treasury (receives 80%).
     * @param _burnVault Address of BurnVault (receives 20% for buyback & burn).
     * @param _fee Registration fee in token decimal units (e.g. 2 * 1e6).
     */
    function setRegistrationConfig(address _usdg, address _treasury, address _burnVault, uint256 _fee)
        external
        override
        onlyOwner
    {
        if (_fee > 0 && (_usdg == address(0) || _treasury == address(0))) revert ZeroAddress();
        usdg = _usdg;
        treasury = _treasury;
        burnVault = _burnVault;
        registrationFee = _fee;
        emit RegistrationConfigUpdated(_usdg, _treasury, _burnVault, _fee);
    }

    // --- Machine Registration & Management ---

    function registerMachine(address account, address signer, bytes32 attestationHash, SpendPolicy calldata policy)
        external
        override
        returns (bytes32 machineId)
    {
        return _registerMachine(account, signer, attestationHash, "", policy);
    }

    function registerMachineWithAgent(
        address account,
        address signer,
        bytes32 attestationHash,
        string calldata agentUri,
        SpendPolicy calldata policy
    ) external override returns (bytes32 machineId) {
        return _registerMachine(account, signer, attestationHash, agentUri, policy);
    }

    function _registerMachine(
        address account,
        address signer,
        bytes32 attestationHash,
        string memory agentUri,
        SpendPolicy calldata policy
    ) internal returns (bytes32 machineId) {
        if (account == address(0) || signer == address(0)) revert ZeroAddress();
        if (machineIdOf[account] != bytes32(0)) revert AccountAlreadyRegistered();

        // Fail-closed Talos Spend Policy validation (GAS-CTR-01)
        if (policy.enabled) {
            if (policy.dailyUsdgOutCap == 0 || policy.maxUsdgOutPerSwap == 0) revert InvalidSpendPolicy();
            if (policy.maxUsdgOutPerSwap > policy.dailyUsdgOutCap) revert InvalidSpendPolicy();
        }

        // $2 USDG machine registration fee charge (GAP-CTR-01)
        if (registrationFee > 0 && usdg != address(0)) {
            _collectRegistrationFee();
        }

        machineId = keccak256(abi.encode(msg.sender, account));

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 currentTime = uint64(block.timestamp);

        _machines[machineId] = Machine({
            account: account,
            operator: msg.sender,
            signer: signer,
            attestationHash: attestationHash,
            registeredAt: currentTime,
            lastActiveAt: 0,
            lastViolationAt: 0,
            attestationValid: false,
            frozen: false
        });

        _policies[machineId] = policy;
        machineIdOf[account] = machineId;

        if (bytes(agentUri).length > 0) {
            _agentUris[machineId] = agentUri;
            emit AgentRegistered(machineId, msg.sender, account, agentUri);
        }

        emit MachineRegistered(machineId, msg.sender, account, signer, attestationHash);
        emit PolicyUpdated(machineId, policy.maxUsdgOutPerSwap, policy.dailyUsdgOutCap, policy.enabled);
    }

    function setAgentUri(bytes32 machineId, string calldata newUri) external override {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        if (m.operator != msg.sender) revert NotOperator();

        _agentUris[machineId] = newUri;
        emit AgentUriUpdated(machineId, newUri);
    }

    function getAgent(bytes32 machineId)
        external
        view
        override
        returns (address account, address owner, string memory agentUri)
    {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        return (m.account, m.operator, _agentUris[machineId]);
    }

    function verifyAgentSignature(bytes32 machineId, bytes32 digest, bytes calldata signature)
        external
        view
        override
        returns (bool valid)
    {
        Machine storage m = _machines[machineId];
        if (m.account == address(0) || m.frozen || fleetFrozenOf[m.operator]) {
            return false;
        }

        bytes32 ethSigned = digest.toEthSignedMessageHash();
        (address recovered, ECDSA.RecoverError err,) = ethSigned.tryRecover(signature);
        if (err != ECDSA.RecoverError.NoError) {
            return false;
        }
        return recovered == m.signer;
    }

    function setSigner(bytes32 machineId, address newSigner) external override {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        if (m.operator != msg.sender) revert NotOperator();
        if (newSigner == address(0)) revert InvalidSigner();

        address oldSigner = m.signer;
        m.signer = newSigner;
        emit SignerUpdated(machineId, oldSigner, newSigner);
    }

    function setPolicy(bytes32 machineId, SpendPolicy calldata policy) external override {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        if (m.operator != msg.sender) revert NotOperator();

        if (policy.enabled) {
            if (policy.dailyUsdgOutCap == 0 || policy.maxUsdgOutPerSwap == 0) revert InvalidSpendPolicy();
            if (policy.maxUsdgOutPerSwap > policy.dailyUsdgOutCap) revert InvalidSpendPolicy();
        }

        _policies[machineId] = policy;
        emit PolicyUpdated(machineId, policy.maxUsdgOutPerSwap, policy.dailyUsdgOutCap, policy.enabled);
    }

    function setAssetAllowed(bytes32 machineId, address asset, bool allowed) external override {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        if (m.operator != msg.sender) revert NotOperator();
        if (asset == address(0)) revert ZeroAddress();

        isAssetAllowed[machineId][asset] = allowed;
        emit AssetAllowlistUpdated(machineId, asset, allowed);
    }

    function setGuardian(address guardian) external override {
        guardianOf[msg.sender] = guardian;
        emit GuardianUpdated(msg.sender, guardian);
    }

    // --- Freeze / Kill Switch ---

    function freezeMachine(bytes32 machineId) external override {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();

        address op = m.operator;
        if (msg.sender != op && msg.sender != guardianOf[op]) revert NotGuardianOrOperator();

        m.frozen = true;
        emit MachineFrozen(machineId, msg.sender);
    }

    function unfreezeMachine(bytes32 machineId) external override {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        if (msg.sender != m.operator) revert NotOperator();

        m.frozen = false;
        emit MachineUnfrozen(machineId, msg.sender);
    }

    function freezeFleet() external override {
        fleetFrozenOf[msg.sender] = true;
        emit FleetFrozen(msg.sender, msg.sender);
    }

    function freezeFleet(address operator) external override {
        if (msg.sender != operator && msg.sender != guardianOf[operator]) revert NotGuardianOrOperator();
        fleetFrozenOf[operator] = true;
        emit FleetFrozen(operator, msg.sender);
    }

    function unfreezeFleet() external override {
        fleetFrozenOf[msg.sender] = false;
        emit FleetUnfrozen(msg.sender, msg.sender);
    }

    // --- Attestation & Reputation ---

    function setAttestation(bytes32 machineId, bytes32 attestationHash, bool valid) external override {
        if (msg.sender != attestor && msg.sender != owner()) revert NotAttestor();
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();

        m.attestationHash = attestationHash;
        m.attestationValid = valid;
        emit AttestationUpdated(machineId, attestationHash, valid);
    }

    function reportViolation(bytes32 machineId, bytes32 evidenceHash) external override {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();

        address op = m.operator;
        if (msg.sender != op && msg.sender != guardianOf[op] && msg.sender != attestor && msg.sender != owner()) {
            revert NotGuardianOrOperator();
        }

        // forge-lint: disable-next-line(unsafe-typecast)
        m.lastViolationAt = uint64(block.timestamp);
        emit ViolationReported(machineId, evidenceHash, msg.sender);
    }

    // --- Hook Interaction ---

    function consumeSpend(bytes32 machineId, uint256 usdgOut) external override returns (Tier tier) {
        if (msg.sender != hook) revert NotHook();

        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        if (m.frozen) revert MachineIsFrozen();
        if (fleetFrozenOf[m.operator]) revert FleetIsFrozen();

        SpendPolicy storage policy = _policies[machineId];
        if (!policy.enabled) revert PolicyDisabled();
        if (policy.maxUsdgOutPerSwap > 0 && usdgOut > policy.maxUsdgOutPerSwap) revert PerSwapCapExceeded();

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 day = uint64(block.timestamp / 1 days);
        uint256 currentSpent = dailySpent[machineId][day];
        uint256 newSpent = currentSpent + usdgOut;

        // Fail-closed enforcement of the Talos Policy daily limit (GAS-CTR-01)
        if (newSpent > policy.dailyUsdgOutCap) revert DailyCapExceeded();

        dailySpent[machineId][day] = newSpent;
        // forge-lint: disable-next-line(unsafe-typecast)
        m.lastActiveAt = uint64(block.timestamp);

        emit SpendConsumed(machineId, day, usdgOut, newSpent);
        return tierOf(machineId);
    }

    /**
     * @dev Pulls the machine registration fee from msg.sender and distributes it:
     *      80% to the Treasury, 20% to BurnVault (GAP-CTR-01).
     */
    function _collectRegistrationFee() internal {
        IERC20(usdg).safeTransferFrom(msg.sender, address(this), registrationFee);
        if (burnVault != address(0)) {
            uint256 burnAmount = (registrationFee * 2000) / 10000; // 20%
            uint256 treasuryAmount = registrationFee - burnAmount; // 80%
            IERC20(usdg).safeTransfer(burnVault, burnAmount);
            IERC20(usdg).safeTransfer(treasury, treasuryAmount);
        } else {
            IERC20(usdg).safeTransfer(treasury, registrationFee);
        }
    }

    // --- View Functions ---

    function getMachine(bytes32 machineId) external view override returns (Machine memory) {
        Machine memory m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        return m;
    }

    function getPolicy(bytes32 machineId) external view override returns (SpendPolicy memory) {
        if (_machines[machineId].account == address(0)) revert MachineNotFound();
        return _policies[machineId];
    }

    function isFrozen(bytes32 machineId) external view override returns (bool) {
        Machine memory m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();
        return m.frozen || fleetFrozenOf[m.operator];
    }

    function tierOf(bytes32 machineId) public view override returns (Tier) {
        Machine storage m = _machines[machineId];
        if (m.account == address(0)) revert MachineNotFound();

        // 1. Gold Tier: valid hardware attestation, active >= 90 days, no violations in 90 days, and the operator has a stake
        // forge-lint: disable-next-line(block-timestamp)
        if (
            m.attestationValid && 
                // forge-lint: disable-next-line(block-timestamp)
                (block.timestamp - m.registeredAt) >= 90 days && 
                // forge-lint: disable-next-line(block-timestamp)
                (m.lastViolationAt == 0 || (block.timestamp - m.lastViolationAt) >= 90 days)
                && _hasMinStakeGold(m.operator)
        ) {
            return Tier.Gold;
        }

        // 2. Silver Tier: valid hardware attestation OR (active >= 30 days with no violations in 30 days)
        // forge-lint: disable-next-line(block-timestamp)
        if (
            // forge-lint: disable-next-line(block-timestamp)
            (m.attestationValid || (block.timestamp - m.registeredAt) >= 30 days)
                && (m.lastViolationAt == 0 || (block.timestamp - m.lastViolationAt) >= 30 days)
        ) {
            return Tier.Silver;
        }

        // 3. Bronze Tier: new machine / basic attestation
        return Tier.Bronze;
    }

    function _hasMinStakeGold(address operator) internal view returns (bool) {
        if (stakeContract == address(0)) {
            return false;
        }
        try IHephStake(stakeContract).hasMinStakeGold(operator) returns (bool hasStake) {
            return hasStake;
        } catch {
            return false;
        }
    }
}
