// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MeterPolicy} from "../src/MeterPolicy.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

// Minimal forge-test harness (no forge-std dependency): plain asserts +
// the raw Vm cheatcode interface for time travel.
interface Vm {
    function warp(uint256 newTimestamp) external;
}

contract MeterPolicyTest {
    Vm internal constant vm = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);
    MeterPolicy internal policy;
    MockUSDC internal usdc;
    address internal payee = address(0xBEEF);
    uint256 internal constant PRICE = 500_000; // 0.50 USDC
    uint256 internal constant CAP = 2_000_000; // 2.00 USDC

    function setUp() public {
        policy = new MeterPolicy();
        usdc = new MockUSDC();
    }

    function assertTrue(bool c, string memory m) internal pure {
        require(c, m);
    }

    function assertEq(uint256 a, uint256 b, string memory m) internal pure {
        require(a == b, m);
    }

    function testRegisterAndCheck() public {
        uint256 id = policy.registerPolicy(payee, PRICE, CAP, 0);
        (bool ok, string memory reason) = policy.check(id, PRICE);
        assertTrue(ok, reason);
        (, , , uint256 spent, uint256 calls, , bool active) = policy.policies(id);
        assertEq(spent, 0, "spent starts 0");
        assertEq(calls, 0, "calls starts 0");
        assertTrue(active, "active after register");
    }

    function testPriceMismatchRejected() public {
        uint256 id = policy.registerPolicy(payee, PRICE, CAP, 0);
        (bool ok, ) = policy.check(id, PRICE + 1);
        assertTrue(!ok, "price mismatch must fail check");
    }

    function testCapEnforcedAndAutoRevoke() public {
        uint256 id = policy.registerPolicy(payee, PRICE, CAP, 0);
        bytes32 fakeTx = bytes32(uint256(1));
        for (uint256 i = 0; i < 4; i++) {
            policy.recordSpend(id, PRICE, fakeTx);
        }
        (, , , uint256 spent, uint256 calls, , bool active) = policy.policies(id);
        assertEq(spent, CAP, "spent reaches cap");
        assertEq(calls, 4, "4 calls recorded");
        assertTrue(!active, "auto-revoked at cap");
        (bool ok, ) = policy.check(id, PRICE);
        assertTrue(!ok, "revoked policy rejects further calls");
    }

    function testRecordSpendBeyondCapReverts() public {
        uint256 id = policy.registerPolicy(payee, PRICE, PRICE * 2, 0);
        policy.recordSpend(id, PRICE, bytes32(uint256(1)));
        // second spend fills the cap exactly -> allowed, then revoked
        policy.recordSpend(id, PRICE, bytes32(uint256(2)));
        // third spend must revert (policy inactive)
        try policy.recordSpend(id, PRICE, bytes32(uint256(3))) {
            revert("expected revert");
        } catch {}
    }

    function testExpiryRejects() public {
        vm.warp(1_700_000_000);
        uint64 expiry = uint64(block.timestamp + 100);
        uint256 id = policy.registerPolicy(payee, PRICE, CAP, expiry);
        (bool okNow, ) = policy.check(id, PRICE);
        assertTrue(okNow, "not yet expired must pass check");
        vm.warp(block.timestamp + 101);
        (bool ok, ) = policy.check(id, PRICE);
        assertTrue(!ok, "expired policy must fail check");
    }

    function testManualRevokeAndReactivate() public {
        uint256 id = policy.registerPolicy(payee, PRICE, CAP, 0);
        policy.revoke(id, "manual");
        (bool ok, ) = policy.check(id, PRICE);
        assertTrue(!ok, "revoked rejects");
        policy.reactivate(id);
        (bool ok2, ) = policy.check(id, PRICE);
        assertTrue(ok2, "reactivated accepts");
    }

    function testMockUsdcEip3009Domain() public view {
        bytes32 ds = usdc.DOMAIN_SEPARATOR();
        assertTrue(ds != bytes32(0), "domain separator set");
    }
}
