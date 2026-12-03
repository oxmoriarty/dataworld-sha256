// SPDX-License-Identifier: MIT
pragma solidity 0.8.34;

/// @title ProvenanceRegistry
/// @notice Records, per submitter, the first block time at which a 32-byte event hash was anchored.
/// @dev Immutable and minimal: no owner, pause, upgrade path, payable function, receive or fallback
///      function, or external call. Entries are keyed by `msg.sender`, so another account anchoring
///      the same hash first cannot block or alter an honest submitter's entry. A timestamp of 0
///      means "not anchored". The contract holds no ETH: every function is non-payable and there is
///      no receive or fallback function, so any transfer of value reverts.
contract ProvenanceRegistry {
    /// @notice The zero hash cannot be anchored.
    error ZeroHash();

    /// @notice `submitter` has already anchored `eventHash`; the first timestamp is never changed.
    error AlreadyAnchored(address submitter, bytes32 eventHash);

    /// @notice Emitted when `submitter` anchors `eventHash` at block time `timestamp`.
    event EventAnchored(address indexed submitter, bytes32 indexed eventHash, uint64 timestamp);

    mapping(address submitter => mapping(bytes32 eventHash => uint64 timestamp)) private anchors;

    /// @notice Anchors `eventHash` for the caller at the current block time.
    /// @param eventHash The 32-byte hash to anchor. Must not be zero and must not already be
    ///        anchored by the caller.
    function anchor(bytes32 eventHash) external {
        if (eventHash == bytes32(0)) revert ZeroHash();
        if (anchors[msg.sender][eventHash] != 0) revert AlreadyAnchored(msg.sender, eventHash);

        uint64 timestamp = uint64(block.timestamp);
        anchors[msg.sender][eventHash] = timestamp;

        emit EventAnchored(msg.sender, eventHash, timestamp);
    }

    /// @notice Returns whether `submitter` anchored `eventHash`, and the block time if so.
    /// @return exists True if the hash was anchored by `submitter`.
    /// @return timestamp The block time of the anchor, or 0 if not anchored.
    function getAnchor(
        address submitter,
        bytes32 eventHash
    ) external view returns (bool exists, uint64 timestamp) {
        timestamp = anchors[submitter][eventHash];
        exists = timestamp != 0;
    }
}
