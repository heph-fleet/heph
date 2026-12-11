// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

/**
 * @notice Canonical Robinhood Chain mainnet addresses and guards for the account V2 scripts.
 *         They mirror `shared/contracts/addresses.ts` and `shared/config/offrouter.ts`; a fork
 *         test checks them against the chain.
 */
library RobinhoodMainnet {
    uint256 internal constant CHAIN_ID = 4663;

    address internal constant ENTRY_POINT = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address internal constant REGISTRY = 0x45A173603b6b71B307Ccf709Bd0fB0723F715b31;
    address internal constant PAYMASTER = 0xa1739BC3CAd77BE357b687c6328801a884180973;
    address internal constant SENTINEL = 0xCCe3E5F1b86dFEd753a7dD9F5D98214524AD4C14;
    /// @dev Pinned recipient of OffRouter transfers.
    address internal constant OFFROUTER_TREASURY = 0x83729882916358BA0136999eD05F64F63E7CE0bb;

    /// @dev The first account of the public development mnemonic.
    address internal constant ANVIL_DEFAULT = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;

    error WrongChain(uint256 chainId);
    error PublicDevelopmentKey();
    error NoCodeAt(address target);

    function requireChain() internal view {
        if (block.chainid != CHAIN_ID) revert WrongChain(block.chainid);
    }

    function requireRealKey(address account) internal pure {
        if (account == address(0) || account == ANVIL_DEFAULT) revert PublicDevelopmentKey();
    }

    function requireContracts() internal view {
        address[5] memory targets = [ENTRY_POINT, USDG, REGISTRY, PAYMASTER, SENTINEL];
        for (uint256 i = 0; i < targets.length; i++) {
            if (targets[i].code.length == 0) revert NoCodeAt(targets[i]);
        }
    }
}
