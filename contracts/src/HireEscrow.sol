// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IMachineRegistry} from "./interfaces/IMachineRegistry.sol";
import {IHireRegistry} from "./interfaces/IHireRegistry.sol";

/**
 * @title HireEscrow
 * @notice Holds USDG for a job that one machine (the provider) does for another (the buyer),
 *         HEPH v2.1a, digital jobs only. The money moves to the provider only when the provider
 *         delivers a result whose hash equals the hash the buyer agreed to, signed by the
 *         provider's witness key. Otherwise it goes back to the buyer, or into a dispute.
 *
 *         The contract has no owner and no upgrade path. The phase limits are constants. Money
 *         leaves a job only to the buyer's account or the provider's account recorded in the
 *         machine registry when the job was funded, and only once.
 *
 *         The buyer's machine hires by signing a `HireIntent` with its session key. Anyone may
 *         send it. The money is pulled from the buyer's account with an allowance that the
 *         operator gave to this contract, within a daily cap that the operator set here.
 *
 *         A freeze stops hiring for a frozen buyer or provider, and delivering for a frozen provider.
 *         It never stops a refund after the timeout, and a frozen buyer cannot hold back the
 *         payment of a correct delivery, so money cannot be locked or kept by freezing.
 */
contract HireEscrow is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum JobState {
        NONE,
        FUNDED,
        DELIVERED,
        RELEASED,
        REFUNDED,
        DISPUTED,
        RESOLVED
    }

    struct Job {
        JobState state;
        uint32 maxDurationSec;
        uint64 fundedAt;
        uint64 deliveredAt;
        uint64 disputedAt;
        bytes32 offerId;
        bytes32 buyerMachineId;
        bytes32 providerMachineId;
        address buyerAccount; // refunds go here, read from the registry when funded
        address providerAccount; // payouts go here, read from the registry when funded
        uint256 priceUsdg;
        bytes32 jobSpecHash;
        bytes32 expectedResultHash; // agreed by the buyer when hiring
        bytes32 resultHash; // set when the provider delivers
    }

    struct HireIntent {
        bytes32 offerId;
        bytes32 buyerMachineId;
        uint256 priceUsdg; // the price the buyer agreed to
        bytes32 jobSpecHash;
        bytes32 expectedResultHash;
        uint256 nonce;
        uint64 deadline;
    }

    /// @notice The most one job may cost: 0.50 USDG.
    uint256 public constant MAX_PRICE_PER_JOB = 500_000;
    /// @notice The most that may sit in jobs that are funded, delivered or disputed: 10 USDG.
    uint256 public constant MAX_ACTIVE_ESCROW = 10_000_000;
    /// @notice Added to the job's duration before a refund may be collected.
    uint64 public constant GRACE = 1 hours;
    /// @notice After a delivery that was not released, the buyer may dispute within this time.
    uint64 public constant DISPUTE_WINDOW = 24 hours;
    /// @notice A dispute nobody resolved within this time goes back to the buyer.
    uint64 public constant RESOLUTION_WINDOW = 14 days;
    uint16 public constant BPS = 10_000;

    bytes32 public constant HIRE_INTENT_TYPEHASH = keccak256(
        "HireIntent(bytes32 offerId,bytes32 buyerMachineId,uint256 priceUsdg,bytes32 jobSpecHash,bytes32 expectedResultHash,uint256 nonce,uint64 deadline)"
    );
    bytes32 public constant DELIVERY_TYPEHASH = keccak256("Delivery(bytes32 jobId,bytes32 resultHash)");

    IERC20 public immutable usdg;
    IMachineRegistry public immutable machines;
    IHireRegistry public immutable hireRegistry;
    /// @notice Splits a disputed job between buyer and provider; it cannot send money anywhere else.
    address public immutable arbiter;

    mapping(bytes32 jobId => Job) private _jobs;
    /// @notice USDG that a buyer machine has hired for on a UTC day (`block.timestamp / 1 days`).
    mapping(bytes32 buyerMachineId => mapping(uint256 day => uint256)) public hiredOnDay;
    /// @notice The most a buyer machine may hire for per UTC day; zero means closed.
    mapping(bytes32 buyerMachineId => uint256) public buyerDailyCap;
    mapping(bytes32 buyerMachineId => mapping(uint256 nonce => bool)) public usedNonce;
    /// @notice The sum of the price of every job that is funded, delivered or disputed.
    uint256 public activeTotal;

    event JobFunded(
        bytes32 indexed jobId,
        bytes32 indexed buyerMachineId,
        bytes32 indexed providerMachineId,
        bytes32 offerId,
        uint256 priceUsdg,
        bytes32 jobSpecHash,
        bytes32 expectedResultHash,
        uint64 fundedAt
    );
    event JobDelivered(
        bytes32 indexed jobId,
        bytes32 indexed buyerMachineId,
        bytes32 indexed providerMachineId,
        bytes32 resultHash,
        bool matchesExpected
    );
    event JobReleased(
        bytes32 indexed jobId,
        bytes32 indexed buyerMachineId,
        bytes32 indexed providerMachineId,
        address providerAccount,
        uint256 amount
    );
    event JobRefunded(
        bytes32 indexed jobId,
        bytes32 indexed buyerMachineId,
        bytes32 indexed providerMachineId,
        address buyerAccount,
        uint256 amount
    );
    event JobDisputed(
        bytes32 indexed jobId, bytes32 indexed buyerMachineId, bytes32 indexed providerMachineId, bytes32 reasonHash
    );
    event JobResolved(
        bytes32 indexed jobId,
        bytes32 indexed buyerMachineId,
        bytes32 indexed providerMachineId,
        uint16 providerBps,
        uint256 toProvider,
        uint256 toBuyer
    );
    event BuyerDailyCapUpdated(bytes32 indexed buyerMachineId, uint256 cap);
    event NonceInvalidated(bytes32 indexed buyerMachineId, uint256 nonce);

    error ZeroAddress();
    error IsPaused();
    error IntentExpired();
    error NonceUsed();
    error UnknownOffer();
    error OfferInactive();
    error PriceMismatch();
    error PriceTooHigh();
    error EscrowFull(uint256 active, uint256 price);
    error NotAllowed(bytes32 machineId);
    error MachineFrozen(bytes32 machineId);
    error SelfHire();
    error InvalidSignature();
    error SessionKeyNotActive();
    error DailyCapExceeded(uint256 hiredToday, uint256 price, uint256 cap);
    error WrongState(JobState state);
    error DeliveryTooLate();
    error InvalidWitnessSignature();
    error TooEarly(uint256 readyAt);
    error DisputeWindowClosed();
    error NotBuyer();
    error NotArbiter();
    error NotMachineOperator();
    error InvalidBps();
    error CapTooHigh();
    error UnexpectedTransferAmount();

    constructor(address usdgToken, address machineRegistry, address hireRegistry_, address arbiter_)
        EIP712("HephHireEscrow", "1")
    {
        if (
            usdgToken == address(0) || machineRegistry == address(0) || hireRegistry_ == address(0)
                || arbiter_ == address(0)
        ) {
            revert ZeroAddress();
        }
        usdg = IERC20(usdgToken);
        machines = IMachineRegistry(machineRegistry);
        hireRegistry = IHireRegistry(hireRegistry_);
        arbiter = arbiter_;
    }

    // --- Buyer operator ---

    /**
     * @notice Sets the most a buyer machine may hire for per UTC day. Zero closes it. The operator
     *         of the machine, or its account, may call it.
     */
    function setBuyerDailyCap(bytes32 buyerMachineId, uint256 cap) external {
        IMachineRegistry.Machine memory machine = machines.getMachine(buyerMachineId);
        if (msg.sender != machine.operator && msg.sender != machine.account) revert NotMachineOperator();
        if (cap > MAX_ACTIVE_ESCROW) revert CapTooHigh();
        buyerDailyCap[buyerMachineId] = cap;
        emit BuyerDailyCapUpdated(buyerMachineId, cap);
    }

    /**
     * @notice Cancels a signed intent that was not sent yet, so it can never be used. The operator
     *         of the machine, or its account, may call it.
     */
    function invalidateNonce(bytes32 buyerMachineId, uint256 nonce) external {
        IMachineRegistry.Machine memory machine = machines.getMachine(buyerMachineId);
        if (msg.sender != machine.operator && msg.sender != machine.account) revert NotMachineOperator();
        usedNonce[buyerMachineId][nonce] = true;
        emit NonceInvalidated(buyerMachineId, nonce);
    }

    // --- Hire ---

    /**
     * @notice Locks the price of an offer for the buyer machine that signed the intent. Anyone may
     *         send it; the signature carries the buyer's decision.
     * @dev The buyer's operator must have approved this contract for the price (the allowance is
     *      the hard limit of what this contract can ever pull) and set a daily cap.
     */
    function hireBySignedIntent(HireIntent calldata intent, bytes calldata signature)
        external
        nonReentrant
        returns (bytes32 jobId)
    {
        if (hireRegistry.paused()) revert IsPaused();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > intent.deadline) revert IntentExpired();
        if (usedNonce[intent.buyerMachineId][intent.nonce]) revert NonceUsed();
        usedNonce[intent.buyerMachineId][intent.nonce] = true;

        IHireRegistry.Offer memory offer = _checkOffer(intent);
        IMachineRegistry.Machine memory buyer = _checkParty(intent.buyerMachineId);
        IMachineRegistry.Machine memory provider = _checkParty(offer.providerMachineId);
        _checkSignature(intent, buyer, signature);
        _useDailyCap(intent.buyerMachineId, offer.priceUsdg);

        jobId = _openJob(intent, offer, buyer.account, provider.account);
        uint256 balanceBefore = usdg.balanceOf(address(this));
        usdg.safeTransferFrom(buyer.account, address(this), offer.priceUsdg);
        // A token that takes a fee, or pays less than asked, would leave the escrow short of what it owes.
        if (usdg.balanceOf(address(this)) - balanceBefore != offer.priceUsdg) revert UnexpectedTransferAmount();
    }

    // --- Deliver and settle ---

    /**
     * @notice The provider's result. `witnessSig` is the provider's witness key signing
     *         `Delivery(jobId, resultHash)`. Anyone may send it. When the hash equals the one the
     *         buyer agreed to, the money goes to the provider at once. A freeze of the buyer does
     *         not hold it back: otherwise a buyer could freeze itself, keep the result, and take a
     *         refund after the window. A delivery whose hash differs is not paid; it waits for a
     *         dispute or for the refund after the dispute window.
     */
    function deliver(bytes32 jobId, bytes32 resultHash, bytes calldata witnessSig) external nonReentrant {
        Job storage job = _jobs[jobId];
        if (job.state != JobState.FUNDED) revert WrongState(job.state);
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > uint256(job.fundedAt) + job.maxDurationSec) revert DeliveryTooLate();
        if (_frozen(job.providerMachineId)) revert MachineFrozen(job.providerMachineId);

        address key = hireRegistry.witnessKeyOf(job.providerMachineId);
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(DELIVERY_TYPEHASH, jobId, resultHash)));
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, witnessSig);
        if (key == address(0) || err != ECDSA.RecoverError.NoError || signer != key) revert InvalidWitnessSignature();

        job.resultHash = resultHash;
        // forge-lint: disable-next-line(unsafe-typecast)
        job.deliveredAt = uint64(block.timestamp);
        job.state = JobState.DELIVERED;
        bool matches = resultHash == job.expectedResultHash;
        emit JobDelivered(jobId, job.buyerMachineId, job.providerMachineId, resultHash, matches);

        if (matches) _release(jobId, job);
    }

    /**
     * @notice Returns the money to the buyer once the time has passed: after the duration and the
     *         grace if nothing was delivered, after the dispute window if the delivery was not
     *         released, after the resolution window if a dispute was not resolved. Anyone may
     *         call it, and a freeze does not stop it.
     */
    function refundOnTimeout(bytes32 jobId) external nonReentrant {
        Job storage job = _jobs[jobId];
        uint256 readyAt;
        if (job.state == JobState.FUNDED) {
            readyAt = uint256(job.fundedAt) + job.maxDurationSec + GRACE;
        } else if (job.state == JobState.DELIVERED) {
            readyAt = uint256(job.deliveredAt) + DISPUTE_WINDOW;
        } else if (job.state == JobState.DISPUTED) {
            readyAt = uint256(job.disputedAt) + RESOLUTION_WINDOW;
        } else {
            revert WrongState(job.state);
        }
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp <= readyAt) revert TooEarly(readyAt);

        job.state = JobState.REFUNDED;
        activeTotal -= job.priceUsdg;
        emit JobRefunded(jobId, job.buyerMachineId, job.providerMachineId, job.buyerAccount, job.priceUsdg);
        usdg.safeTransfer(job.buyerAccount, job.priceUsdg);
    }

    /// @notice The buyer's operator contests a delivery whose hash did not match.
    function dispute(bytes32 jobId, bytes32 reasonHash) external nonReentrant {
        Job storage job = _jobs[jobId];
        if (job.state != JobState.DELIVERED) revert WrongState(job.state);
        if (msg.sender != machines.getMachine(job.buyerMachineId).operator && msg.sender != job.buyerAccount) {
            revert NotBuyer();
        }
        if (_frozen(job.buyerMachineId)) revert MachineFrozen(job.buyerMachineId);
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > uint256(job.deliveredAt) + DISPUTE_WINDOW) revert DisputeWindowClosed();

        job.state = JobState.DISPUTED;
        // forge-lint: disable-next-line(unsafe-typecast)
        job.disputedAt = uint64(block.timestamp);
        emit JobDisputed(jobId, job.buyerMachineId, job.providerMachineId, reasonHash);
    }

    /// @notice The arbiter splits a disputed job between provider and buyer, nothing else.
    function resolve(bytes32 jobId, uint16 providerBps) external nonReentrant {
        if (msg.sender != arbiter) revert NotArbiter();
        if (providerBps > BPS) revert InvalidBps();
        Job storage job = _jobs[jobId];
        if (job.state != JobState.DISPUTED) revert WrongState(job.state);

        uint256 toProvider = (job.priceUsdg * providerBps) / BPS;
        uint256 toBuyer = job.priceUsdg - toProvider;
        job.state = JobState.RESOLVED;
        activeTotal -= job.priceUsdg;
        emit JobResolved(jobId, job.buyerMachineId, job.providerMachineId, providerBps, toProvider, toBuyer);
        if (toProvider > 0) usdg.safeTransfer(job.providerAccount, toProvider);
        if (toBuyer > 0) usdg.safeTransfer(job.buyerAccount, toBuyer);
    }

    // --- Views ---

    function getJob(bytes32 jobId) external view returns (Job memory) {
        return _jobs[jobId];
    }

    // --- Internal ---

    function _checkOffer(HireIntent calldata intent) private view returns (IHireRegistry.Offer memory offer) {
        offer = hireRegistry.getOffer(intent.offerId);
        if (offer.providerMachineId == bytes32(0)) revert UnknownOffer();
        if (!offer.active) revert OfferInactive();
        if (intent.priceUsdg != offer.priceUsdg) revert PriceMismatch();
        if (offer.priceUsdg > MAX_PRICE_PER_JOB) revert PriceTooHigh();
        if (activeTotal + offer.priceUsdg > MAX_ACTIVE_ESCROW) revert EscrowFull(activeTotal, offer.priceUsdg);
        if (intent.buyerMachineId == offer.providerMachineId) revert SelfHire();
    }

    function _useDailyCap(bytes32 buyerMachineId, uint256 price) private {
        // forge-lint: disable-next-line(block-timestamp)
        uint256 day = block.timestamp / 1 days;
        uint256 hiredToday = hiredOnDay[buyerMachineId][day];
        uint256 cap = buyerDailyCap[buyerMachineId];
        if (hiredToday + price > cap) revert DailyCapExceeded(hiredToday, price, cap);
        hiredOnDay[buyerMachineId][day] = hiredToday + price;
    }

    function _openJob(
        HireIntent calldata intent,
        IHireRegistry.Offer memory offer,
        address buyerAccount,
        address providerAccount
    ) private returns (bytes32 jobId) {
        jobId = keccak256(abi.encode(intent.offerId, intent.buyerMachineId, intent.nonce));
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 now64 = uint64(block.timestamp);
        Job storage job = _jobs[jobId];
        job.state = JobState.FUNDED;
        job.maxDurationSec = offer.maxDurationSec;
        job.fundedAt = now64;
        job.offerId = intent.offerId;
        job.buyerMachineId = intent.buyerMachineId;
        job.providerMachineId = offer.providerMachineId;
        job.buyerAccount = buyerAccount;
        job.providerAccount = providerAccount;
        job.priceUsdg = offer.priceUsdg;
        job.jobSpecHash = intent.jobSpecHash;
        job.expectedResultHash = intent.expectedResultHash;
        activeTotal += offer.priceUsdg;

        emit JobFunded(
            jobId,
            intent.buyerMachineId,
            offer.providerMachineId,
            intent.offerId,
            offer.priceUsdg,
            intent.jobSpecHash,
            intent.expectedResultHash,
            now64
        );
    }

    function _release(bytes32 jobId, Job storage job) private {
        job.state = JobState.RELEASED;
        activeTotal -= job.priceUsdg;
        emit JobReleased(jobId, job.buyerMachineId, job.providerMachineId, job.providerAccount, job.priceUsdg);
        usdg.safeTransfer(job.providerAccount, job.priceUsdg);
    }

    /// @dev The machine must be allowed in this phase and not frozen (a machine freeze or its operator's fleet freeze).
    function _checkParty(bytes32 machineId) private view returns (IMachineRegistry.Machine memory machine) {
        if (!hireRegistry.allowed(machineId)) revert NotAllowed(machineId);
        if (_frozen(machineId)) revert MachineFrozen(machineId);
        machine = machines.getMachine(machineId);
    }

    /// @dev A machine that cannot be read counts as frozen, so a failure closes instead of opening.
    function _frozen(bytes32 machineId) private view returns (bool) {
        try machines.isFrozen(machineId) returns (bool isFrozen) {
            return isFrozen;
        } catch {
            return true;
        }
    }

    /**
     * @dev The intent must be signed by the signer the registry holds for the machine, and that key
     *      must still be the live session key of the machine's account. When the operator revokes
     *      the session key in the account, hiring stops even though the registry still lists it.
     */
    function _checkSignature(
        HireIntent calldata intent,
        IMachineRegistry.Machine memory buyer,
        bytes calldata signature
    ) private view {
        bytes32 digest = _hashTypedDataV4(
            keccak256(
                abi.encode(
                    HIRE_INTENT_TYPEHASH,
                    intent.offerId,
                    intent.buyerMachineId,
                    intent.priceUsdg,
                    intent.jobSpecHash,
                    intent.expectedResultHash,
                    intent.nonce,
                    intent.deadline
                )
            )
        );
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err != ECDSA.RecoverError.NoError || signer != buyer.signer) revert InvalidSignature();

        if (_readAddress(buyer.account, "sessionKey()") != signer) revert SessionKeyNotActive();
        uint256 validUntil = _readUint(buyer.account, "sessionKeyValidUntil()");
        uint256 validAfter = _readUint(buyer.account, "sessionKeyValidAfter()");
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > validUntil || block.timestamp <= validAfter) revert SessionKeyNotActive();
    }

    function _readAddress(address target, string memory signature) private view returns (address) {
        return address(uint160(_readUint(target, signature)));
    }

    /// @dev Reads one word from an account. An account that does not answer is not accepted.
    function _readUint(address target, string memory signature) private view returns (uint256) {
        (bool ok, bytes memory data) = target.staticcall(abi.encodeWithSignature(signature));
        if (!ok || data.length != 32) revert SessionKeyNotActive();
        return abi.decode(data, (uint256));
    }
}
