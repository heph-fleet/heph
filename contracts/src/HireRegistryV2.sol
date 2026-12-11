// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IMachineRegistry} from "./interfaces/IMachineRegistry.sol";
import {IHireRegistry} from "./interfaces/IHireRegistry.sol";

/**
 * @title HireRegistryV2
 * @notice Offers for jobs that one machine does for another (HEPH v2.1b, jobs the buyer confirms), the
 *         allowlist of machines that may take part, and the witness key of each provider.
 *
 *         The owner (a Safe) can only change the allowlist and stop new offers and new hires. It
 *         cannot touch funds or jobs: the escrow is a separate contract without an owner.
 *
 *         Everything starts closed: no machine is allowed, no witness key is set, no offer exists.
 *         The limits of the phase are constants and cannot be changed.
 */
contract HireRegistryV2 is IHireRegistry, Ownable2Step {
    /// @notice The most one job may cost: 0.50 USDG.
    uint256 public constant MAX_PRICE_PER_JOB = 500_000;
    uint32 public constant MIN_DURATION = 1 hours;
    uint32 public constant MAX_DURATION = 7 days;
    /// @notice The only proof mode of phase 2.1b: the provider reports, the buyer confirms or stays silent.
    uint8 public constant PROOF_BUYER_CONFIRM = 2;

    IMachineRegistry public immutable machines;

    mapping(bytes32 offerId => Offer) private _offers;
    mapping(bytes32 machineId => bool) public override allowed;
    mapping(bytes32 machineId => address) public override witnessKeyOf;
    mapping(bytes32 machineId => uint64) public offerCount;
    bool public override paused;

    event MachineAllowed(bytes32 indexed machineId, bool allowed);
    event Paused(bool paused);
    event WitnessKeyUpdated(bytes32 indexed machineId, address indexed key);
    event OfferCreated(
        bytes32 indexed offerId,
        bytes32 indexed providerMachineId,
        bytes32 jobType,
        uint256 priceUsdg,
        uint32 maxDurationSec
    );
    event OfferActiveChanged(bytes32 indexed offerId, bool active);

    error ZeroAddress();
    error NotMachineOperator();
    error InvalidWitnessKey();
    error NotAllowed();
    error NoWitnessKey();
    error IsPaused();
    error MachineIsFrozen();
    error PriceOutOfRange();
    error DurationOutOfRange();
    error UnsupportedProofMode();
    error UnknownOffer();
    error RenounceDisabled();

    constructor(address initialOwner, address machineRegistry) Ownable(initialOwner) {
        if (machineRegistry == address(0)) revert ZeroAddress();
        machines = IMachineRegistry(machineRegistry);
    }

    // --- Admin ---

    /// @notice Lets a registered machine take part, or removes it. Offers and hires check it each time.
    function setAllowed(bytes32 machineId, bool isAllowed) external onlyOwner {
        machines.getMachine(machineId); // reverts for a machine that is not registered
        allowed[machineId] = isAllowed;
        emit MachineAllowed(machineId, isAllowed);
    }

    /// @notice Stops new offers and new hires. Delivery, release, refund and dispute are not affected.
    function setPaused(bool isPaused) external onlyOwner {
        paused = isPaused;
        emit Paused(isPaused);
    }

    /// @dev The owner can only be handed over in two steps, never given up.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    // --- Provider operator ---

    /**
     * @notice Sets the address whose signature proves a delivery by this machine. It must differ
     *         from the operator, the signer (session key) and the account of the machine.
     */
    function setWitnessKey(bytes32 machineId, address key) external {
        IMachineRegistry.Machine memory machine = machines.getMachine(machineId);
        if (msg.sender != machine.operator) revert NotMachineOperator();
        if (key == address(0) || key == machine.operator || key == machine.signer || key == machine.account) {
            revert InvalidWitnessKey();
        }
        witnessKeyOf[machineId] = key;
        emit WitnessKeyUpdated(machineId, key);
    }

    function createOffer(
        bytes32 providerMachineId,
        bytes32 jobType,
        uint256 priceUsdg,
        uint32 maxDurationSec,
        uint8 proofMode
    ) external returns (bytes32 offerId) {
        if (paused) revert IsPaused();
        IMachineRegistry.Machine memory machine = machines.getMachine(providerMachineId);
        if (msg.sender != machine.operator) revert NotMachineOperator();
        if (!allowed[providerMachineId]) revert NotAllowed();
        if (witnessKeyOf[providerMachineId] == address(0)) revert NoWitnessKey();
        if (machines.isFrozen(providerMachineId)) revert MachineIsFrozen();
        if (priceUsdg == 0 || priceUsdg > MAX_PRICE_PER_JOB) revert PriceOutOfRange();
        if (maxDurationSec < MIN_DURATION || maxDurationSec > MAX_DURATION) revert DurationOutOfRange();
        if (proofMode != PROOF_BUYER_CONFIRM) revert UnsupportedProofMode();

        // The ID is derived here, so nobody can take a name before its owner.
        offerId = keccak256(abi.encode(providerMachineId, offerCount[providerMachineId]++));
        _offers[offerId] = Offer({
            providerMachineId: providerMachineId,
            jobType: jobType,
            priceUsdg: priceUsdg,
            maxDurationSec: maxDurationSec,
            proofMode: proofMode,
            active: true
        });
        emit OfferCreated(offerId, providerMachineId, jobType, priceUsdg, maxDurationSec);
    }

    /// @notice Stops or restarts hiring on an offer. Jobs already funded are not affected.
    function setActive(bytes32 offerId, bool isActive) external {
        Offer storage offer = _offers[offerId];
        if (offer.providerMachineId == bytes32(0)) revert UnknownOffer();
        if (msg.sender != machines.getMachine(offer.providerMachineId).operator) revert NotMachineOperator();
        offer.active = isActive;
        emit OfferActiveChanged(offerId, isActive);
    }

    function getOffer(bytes32 offerId) external view override returns (Offer memory) {
        return _offers[offerId];
    }
}
