// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

struct PassportState {
    bytes32 machineId;
    address operator;
    address smartAccount; // address on Robinhood Chain
    uint8 tier; // 0 Bronze, 1 Silver, 2 Gold
    bool machineFrozen;
    bool fleetFrozen;
    uint64 version; // strictly monotonically increasing version
    uint64 updatedAt; // block.timestamp on Robinhood Chain
}
