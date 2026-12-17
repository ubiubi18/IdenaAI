import {getNonceAndEpoch, type RpcClient} from './asyncUtils';
import {getSendMessageTransactionPayload} from './utils';
import {hexToUint8Array, toHexString} from 'idena-sdk-js-lite';
import Decimal from 'decimal.js';

export type PreparedMessage = {
    contentHex: string;
    uploads: {cid: string; txHash?: string; submitting?: boolean}[];
};
type PendingMessage = PreparedMessage & {version: 2; submitting?: boolean; txHash?: string};
type PendingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type SendOptions = {
    key: string;
    storage: PendingStorage;
    from: string;
    contract: string;
    method: string;
    rpcClient: RpcClient;
    prepare: () => Promise<PreparedMessage>;
    confirmFee: (maxFee: string, remainingUploads: number) => Promise<boolean>;
    assertBeforeSubmission?: () => void;
};

const inFlight = new Map<string, Promise<string>>();
const isTxHash = (value: unknown): value is string => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);
const uncertainMessage = 'A previous transaction submission has an unknown outcome. Check its status before sending again; the prepared message is saved.';
const isDefiniteRejection = (error: any) => Number.isInteger(error?.code) || [
    'invalid_social_contract_call', 'social_contract_caller_mismatch',
    'unsupported_rpc_method', 'invalid_rpc_params', 'rpc_payload_too_large',
].includes(error?.message);

export async function stageMessageFile(rpcClient: RpcClient, bytes: Uint8Array): Promise<string> {
    const response = await rpcClient('ipfs_add', [toHexString(bytes), true], true);
    if (response?.error || typeof response?.result !== 'string' || !response.result) {
        throw new Error(response?.error?.message || 'Could not prepare the encrypted IPFS file.');
    }
    return response.result;
}

function readPending(storage: PendingStorage, key: string): PendingMessage | null {
    const value = storage.getItem(key);
    if (!value) return null;
    const record = JSON.parse(value) as PendingMessage;
    if (record.version !== 2 || typeof record.contentHex !== 'string' ||
        !/^0x01(?:00|01|02)(?:[0-9a-f]{2})+$/i.test(record.contentHex) || record.contentHex.length > 2 + 2 * 1024 * 1024 || !Array.isArray(record.uploads) || record.uploads.length > 2 ||
        !record.uploads.every(upload => typeof upload.cid === 'string' && upload.cid.length > 0 && upload.cid.length <= 256 &&
            (upload.txHash === undefined || isTxHash(upload.txHash)) && (upload.submitting === undefined || typeof upload.submitting === 'boolean')) ||
        (record.txHash !== undefined && !isTxHash(record.txHash)) || (record.submitting !== undefined && typeof record.submitting !== 'boolean')) {
        throw new Error('The saved pending message is invalid. No transaction was submitted.');
    }
    return record;
}

// Keep the desktop preflight and fee cap while adopting contract v7's raw content argument.
async function prepareRpcMessageCall(from: string, contract: string, method: string, contentHex: string, rpcClient: RpcClient) {
    const {txAmount, args} = getSendMessageTransactionPayload(method, hexToUint8Array(contentHex));
    const call = {from, contract, method, amount: txAmount.toNumber(), args, maxFee: '10'};
    const response = await rpcClient('contract_estimateCall', [call], true);
    if (response?.error || response?.result?.success !== true) {
        throw new Error(response?.error?.message || response?.result?.error || 'The node could not validate the message transaction.');
    }
    const {gasCost, txFee} = response.result;
    if (gasCost == null || txFee == null) throw new Error('The node did not return a message fee estimate.');
    const cost = new Decimal(gasCost);
    const fee = new Decimal(txFee);
    if (!cost.isFinite() || cost.isNegative() || !fee.isFinite() || fee.isNegative()) {
        throw new Error('The node returned an invalid message fee estimate.');
    }
    const maxFee = cost.add(fee).mul('1.2');
    if (maxFee.greaterThan(20)) throw new Error('The message exceeds the desktop fee limit of 20 IDNA.');
    return {...call, maxFee: maxFee.toFixed()};
}

async function sendPending({key, storage, from, contract, method, rpcClient, prepare, confirmFee, assertBeforeSubmission}: SendOptions): Promise<string> {
    const save = (record: PendingMessage) => {
        try {
            storage.setItem(key, JSON.stringify(record));
        } catch {
            throw new Error('Could not save the pending message. No further transactions were submitted.');
        }
    };
    let pending = readPending(storage, key);
    if (!pending) {
        pending = {version: 2, ...await prepare()};
        // Save the exact wire content and upload references for a bounded retry.
        // Private/clear content keeps text and IPFS keys inside its encrypted envelope.
        save(pending);
    }
    if (pending.txHash) return pending.txHash;
    if (pending.submitting || pending.uploads.some(upload => upload.submitting && !upload.txHash)) {
        throw new Error(uncertainMessage);
    }

    // Exercise both desktop gates and the real contract before paying for storage.
    const approvedCall = await prepareRpcMessageCall(from, contract, method, pending.contentHex, rpcClient);
    if (!await confirmFee(approvedCall.maxFee, pending.uploads.filter(upload => !upload.txHash).length)) {
        throw new Error('Cancelled. Your draft and prepared message are saved.');
    }
    for (const upload of pending.uploads) {
        if (upload.txHash) continue;
        const {nonce, epoch} = await getNonceAndEpoch(rpcClient, from);
        assertBeforeSubmission?.();
        upload.submitting = true;
        save(pending);
        let response;
        try {
            response = await rpcClient('dna_storeToIpfs', [{cid: upload.cid, nonce, epoch}], true);
        } catch {
            throw new Error(uncertainMessage);
        }
        if (response?.error) {
            // Desktop transport failures cannot prove that the node rejected it.
            if (!isDefiniteRejection(response.error)) throw new Error(uncertainMessage);
            upload.submitting = false;
            save(pending);
            throw new Error(response.error.message || 'IPFS storage was rejected.');
        }
        if (!isTxHash(response?.result)) throw new Error(uncertainMessage);
        upload.txHash = response.result;
        upload.submitting = false;
        save(pending);
    }

    // Storage may have changed the nonce or network fees; refresh the estimate.
    const call = await prepareRpcMessageCall(from, contract, method, pending.contentHex, rpcClient);
    if (new Decimal(call.maxFee).greaterThan(approvedCall.maxFee)) {
        throw new Error('The fee increased. Please review the new estimate and retry; completed storage is saved.');
    }
    call.maxFee = approvedCall.maxFee;
    assertBeforeSubmission?.();
    pending.submitting = true;
    save(pending);
    let response;
    try {
        response = await rpcClient('contract_call', [call], true);
    } catch {
        throw new Error(uncertainMessage);
    }
    if (response?.error) {
        if (!isDefiniteRejection(response.error)) throw new Error(uncertainMessage);
        pending.submitting = false;
        save(pending);
        throw new Error(response.error.message || 'The message transaction was rejected.');
    }
    if (!isTxHash(response?.result)) throw new Error(uncertainMessage);
    pending.txHash = response.result;
    pending.submitting = false;
    save(pending);
    return pending.txHash!;
}

export function sendPendingMessage(options: SendOptions): Promise<string> {
    const existing = inFlight.get(options.key);
    if (existing) return existing;
    const result = sendPending(options).finally(() => inFlight.delete(options.key));
    inFlight.set(options.key, result);
    return result;
}
