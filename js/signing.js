// EIP-712 signing helpers for HSP payment authorizations.
// prepare_payment returns a server-generated typed-data payload; the payer
// signs it locally — the private key never leaves this process and is never
// sent to HSP (same model as the reference HSP integrations).
//
// Two payload families exist in HSP:
//   protocol "eip3009" -> primaryType "TransferWithAuthorization" (EIP-3009)
//   protocol "permit2" -> primaryType "PermitTransferFrom" (Permit2)

const { ethers } = require('ethers');

const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};

const PERMIT2_TYPES = {
  PermitTransferFrom: [
    { name: 'permitted', type: 'TokenPermissions' },
    { name: 'spender', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
  TokenPermissions: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' },
  ],
};

function typesFor(primaryType) {
  if (primaryType === 'TransferWithAuthorization') return EIP3009_TYPES;
  if (primaryType === 'PermitTransferFrom') return PERMIT2_TYPES;
  return null;
}

/** Sign a prepare_payment payload with an ethers Wallet. */
async function signPayload(wallet, payload) {
  const types = payload.types || typesFor(payload.primaryType);
  if (!types) throw new Error(`Unsupported primaryType: ${payload.primaryType}`);
  // ethers v6: the EIP712Domain entry must not be inside `types`.
  const cleanTypes = { ...types };
  delete cleanTypes.EIP712Domain;
  return wallet.signTypedData(payload.domain, cleanTypes, payload.message);
}

/** Recover the signer of a payload signature (used by gateway-side verify). */
function verifyPayload(payload, signature) {
  const types = payload.types || typesFor(payload.primaryType);
  if (!types) throw new Error(`Unsupported primaryType: ${payload.primaryType}`);
  const cleanTypes = { ...types };
  delete cleanTypes.EIP712Domain;
  return ethers.verifyTypedData(payload.domain, cleanTypes, payload.message, signature);
}

module.exports = { signPayload, verifyPayload, EIP3009_TYPES, PERMIT2_TYPES, typesFor };
