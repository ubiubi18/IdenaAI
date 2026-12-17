/* eslint-disable import/no-relative-packages -- Build entry for pinned vendored source. */
// Bundled by sync-idena-social-ui.js from the pinned upstream implementation.
// Only the main process supplies an identity private key to these functions.
export {
  decodePrivateMessage,
  encodePrivateMessage,
  decodePublicMessage,
  encodePublicMessage,
} from '../vendor/idena.social-ui/src/logic/messageFormat.ts'
export {readRpcTxPayload} from '../vendor/idena.social-ui/src/logic/contract.ts'
