// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MeterPolicy — on-chain anchor for AgentMeter spending policy.
/// @notice The buyer-side operator registers one policy per seller agent
/// (counterparty): a fixed per-call price, a total spend cap, and an expiry.
/// Every settled HSP payment is recorded here via `recordSpend`, which
/// enforces the cap on-chain and AUTO-REVOKES the policy the moment the cap
/// is exhausted or the policy expires — after that, no further spend can be
/// anchored, and the buyer agent's off-chain engine mirrors the same state
/// for pre-flight rejection before any mandate is even created.
///
/// Trust model: `recordSpend` is called by the operator (buyer agent) after
/// the HSP Gateway reports a finalized payment; the tx hash of the payment
/// is stored with each record so the on-chain anchor can be reconciled 1:1
/// against gateway receipts on the dashboard.
contract MeterPolicy {
    struct Policy {
        address payee; // seller agent address
        uint256 pricePerCall; // raw token units (6-dec USDC)
        uint256 capTotal; // raw token units; hard ceiling
        uint256 spent; // raw token units recorded so far
        uint256 calls; // number of settled calls recorded
        uint64 expiresAt; // unix time; 0 = no expiry
        bool active;
    }

    address public owner;
    uint256 public policyCount;
    mapping(uint256 => Policy) public policies;
    mapping(address => uint256) public policyOfPayee;

    event PolicyRegistered(uint256 indexed id, address indexed payee, uint256 pricePerCall, uint256 capTotal, uint64 expiresAt);
    event SpendRecorded(uint256 indexed id, address indexed payee, uint256 amount, uint256 spentTotal, uint256 calls, bytes32 paymentTxHash);
    event PolicyRevoked(uint256 indexed id, address indexed payee, string reason);
    event PolicyReactivated(uint256 indexed id, address indexed payee);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function registerPolicy(address payee, uint256 pricePerCall, uint256 capTotal, uint64 expiresAt)
        external
        onlyOwner
        returns (uint256 id)
    {
        require(payee != address(0), "payee zero");
        require(pricePerCall > 0, "price zero");
        require(capTotal >= pricePerCall, "cap < price");
        id = ++policyCount;
        policies[id] = Policy(payee, pricePerCall, capTotal, 0, 0, expiresAt, true);
        policyOfPayee[payee] = id;
        emit PolicyRegistered(id, payee, pricePerCall, capTotal, expiresAt);
    }

    /// @notice Pre-flight check used by the buyer agent before creating a
    /// mandate: would a call of `amount` be allowed under this policy?
    function check(uint256 id, uint256 amount) public view returns (bool ok, string memory reason) {
        Policy storage p = policies[id];
        if (!p.active) return (false, "revoked");
        if (p.expiresAt != 0 && block.timestamp > p.expiresAt) return (false, "expired");
        if (amount != p.pricePerCall) return (false, "price mismatch");
        if (p.spent + amount > p.capTotal) return (false, "cap exceeded");
        return (true, "");
    }

    /// @notice Anchor a settled payment. Enforces the same rules as `check`
    /// and auto-revokes when the cap is fully consumed.
    function recordSpend(uint256 id, uint256 amount, bytes32 paymentTxHash) external onlyOwner {
        (bool ok, string memory reason) = check(id, amount);
        require(ok, reason);
        Policy storage p = policies[id];
        p.spent += amount;
        p.calls += 1;
        emit SpendRecorded(id, p.payee, amount, p.spent, p.calls, paymentTxHash);
        if (p.spent >= p.capTotal) {
            p.active = false;
            emit PolicyRevoked(id, p.payee, "cap exhausted");
        }
    }

    function revoke(uint256 id, string calldata reason) external onlyOwner {
        Policy storage p = policies[id];
        require(p.active, "already revoked");
        p.active = false;
        emit PolicyRevoked(id, p.payee, reason);
    }

    function reactivate(uint256 id) external onlyOwner {
        Policy storage p = policies[id];
        require(!p.active, "already active");
        require(p.spent < p.capTotal, "cap exhausted");
        p.active = true;
        emit PolicyReactivated(id, p.payee);
    }
}
