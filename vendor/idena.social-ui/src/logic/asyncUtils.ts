import { create, toBinary } from "@bufbuild/protobuf";
import Decimal from "decimal.js";
import imageType from 'image-type';
import isSvg from 'is-svg';
import { decrypt, encrypt } from "eciesjs";
import { calculateMaxFee, cleanDisplayText, decodeBlockBodyTransactions, decryptAESGCM, dna2num, dnaBase, extractPubKeyAddressFromPrivateKey, extractSenderInfoFromRawTx, getCallTransaction, getMakePostTransactionPayload, getSendMessageTransactionPayload, hex2str, hexToDecimal, isValidLowerCaseAddress, likeEmoji, sanitizeStr, str2bytes } from "./utils";
import { normalizeWebAppUrl } from './webAppUrl';
import { CallContractAttachment, ProtoStoreToIpfsAttachmentSchema, contractArgumentFormat, hexToUint8Array, toHexString, Transaction, transactionType, type ContractArgumentFormatValue, type TransactionTypeValue } from "idena-sdk-js-lite";
import ErrorLoadingMedia from '../assets/error-loading-media.png';
import type { EventTransaction } from "../App.exports";
import { keccak256, sha3_256 } from "js-sha3";
import { getSocialContractByAddress, stripKnownSocialPostIdPrefix } from "./socialContracts";
import { cacheTip } from "./tipsStore";
import { cachePoster, isPosterMissingOrStale } from "./postersStore";
import { cachePost } from "./postsStore";
import { cacheMessage } from "./messagesStore";
import { getTopicFromChannelId } from './topics';
import { readDesktopBootstrap } from './desktopBootstrap';
import { ERROR_LOADING_MEDIA_FILE_NAME, getAvMediaType, getMediaKind, sniffMediaFormat, splitPostMedia, withoutMediaDetails } from "./media";
import { isAddressBanned } from './moderation';
import { recordBuiltTransaction } from './moderatorWitnesses';

export const breakingChanges = {
    v3: { timestamp: 1767578641 },
    v5: { timestamp: 1767946325, block: 10219188, postIdPrefix: 'preV5:' },
    v9: { timestamp: 1775551992, block: 10604687, postIdPrefix: 'preV9:' },
    v10: { timestamp: 1775992052, block: 10627018, postIdPrefix: 'preV10:' },
    v11: { timestamp: 1777976356, block: 10727655, postIdPrefix: 'preV11:' },
    v12: { timestamp: 1781956251, block: 10929805, postIdPrefix: 'preV12:' },
};

const getContractEra = (timestamp: number, contractAddress?: string) => {
    const contract = getSocialContractByAddress(contractAddress);

    if (contract?.id === 'v11') {
        return { preV3: false, preV5: false, preV9: false, preV10: false, preV11: false, preV12: true, postIdPrefix: contract.postIdPrefix };
    }
    if (contract?.id === 'v10') {
        return { preV3: false, preV5: false, preV9: false, preV10: false, preV11: true, preV12: true, postIdPrefix: contract.postIdPrefix };
    }
    if (contract?.id === 'v9') {
        return { preV3: false, preV5: false, preV9: false, preV10: true, preV11: true, preV12: true, postIdPrefix: contract.postIdPrefix };
    }
    if (contract?.id === 'v5') {
        return { preV3: false, preV5: false, preV9: true, preV10: true, preV11: true, preV12: true, postIdPrefix: contract.postIdPrefix };
    }
    if (contract?.id === 'v1') {
        return { preV3: timestamp < breakingChanges.v3.timestamp, preV5: true, preV9: true, preV10: true, preV11: true, preV12: true, postIdPrefix: contract.postIdPrefix };
    }

    const preV3 = timestamp < breakingChanges.v3.timestamp;
    const preV5 = timestamp < breakingChanges.v5.timestamp;
    const preV9 = timestamp < breakingChanges.v9.timestamp;
    const preV10 = timestamp < breakingChanges.v10.timestamp;
    const preV11 = timestamp < breakingChanges.v11.timestamp;
    const preV12 = timestamp < breakingChanges.v12.timestamp;
    const postIdPrefix = preV5
        ? breakingChanges.v5.postIdPrefix
        : preV9
            ? breakingChanges.v9.postIdPrefix
            : preV10
                ? breakingChanges.v10.postIdPrefix
                : preV11
                    ? breakingChanges.v11.postIdPrefix
                    : preV12
                        ? breakingChanges.v12.postIdPrefix
                        : '';

    return { preV3, preV5, preV9, preV10, preV11, preV12, postIdPrefix };
};

const prefixContractPostId = (postId: string, postIdPrefix: string) =>
    postIdPrefix ? postIdPrefix + stripKnownSocialPostIdPrefix(postId) : postId;

export const supportedImageTypes = ['image/apng', 'image/avif', 'image/gif', 'image/jpeg', 'image/png', 'image/svg+xml', 'image/webp'];
export const supportedVideoTypes = ['audio/mpeg', 'audio/mp4', 'audio/ogg', 'video/mp4', 'video/webm', 'video/ogg'];
export const MAX_POST_MEDIA_BYTES_RPC = 900_000;
export const MAX_POST_MEDIA_BYTES_IDENA_APP = 1024 * 5;

const PLACEHOLDER_IPFS_URL = 'ipfs://bafybeigdyrzt5z4jj7f26dx3e6nqoeqcn2xyv4lrfjltx3dyx47n56lcfi';
const PLACEHOLDER_IPFS_CID_BYTES = new Uint8Array(34).fill(1);
const supportedVideoAndSoundTypes = ['video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/webm'];
export const mediaInputAccept = [...supportedImageTypes, ...supportedVideoAndSoundTypes, '.mp4', '.webm', '.mp3', '.m4a', '.ogg', '.oga', '.opus'].join(',');

export const identityStateConversion: Record<number, string> = {
    0: 'Undefined',
    1: 'Invite',
    2: 'Candidate',
    3: 'Verified',
    4: 'Suspended',
    5: 'Killed',
    6: 'Zombie',
    7: 'Newbie',
    8: 'Human',
};

export type Post = {
    timestamp: number,
    postId: string,
    poster: string,
    posterDetails_atTimeOfPost: { stake: number, state: string, age: number },
    channelId: string,
    channelPostId: string,
    message: string,
    messageResolved: boolean,
    // As the contract emits them: each media and each type joined with commas (see splitPostMedia).
    media: string,
    mediaType?: string,
    mediaResolved: boolean,
    mediaItems?: MediaItem[],
    txHash: string,
    replyToPostId: string,
    postLevel: 'Post' | 'Reply' | 'Comment',
    isLike: boolean,
    // A post cached before posts could hold several media keeps its one media here instead of mediaItems.
    image?: File,
    video?: File,
    audio?: File,
    cid?: string,
    contractAddress?: string,
    orphaned: boolean,
};
// cid is empty for media stored in the post itself.
export type MediaItem = { file: File, cid: string };
export type Message = {
    timestamp: number,
    txHash: string,
    messageId: string,
    sender: string,
    participants: string[], // includes sender
    conversationKey: string,
    channelId: string,
    message: string,
    messageResolved: boolean,
    media: string,
    mediaType?: string,
    mediaResolved: boolean,
    replyToMessageId: string,
    image?: File,
    video?: File,
    audio?: File,
    cid?: string,
    tags: string[],
    textPassword: string,
    mediaPassword: string,
    sendersDetails_atTimeOfMessage:  { stake: number, state: string, age: number },
    isLike: boolean,
    orphaned: boolean,
};

export type Poster = { address: string, stake: string, age: number, pubkey: string, state: string, name?: string, bio?: string, picture?: File | null, robohash1?: File, robohash5?: File, fetchedAt?: number };
export type Tip = { postId: string, txHash: string, timestamp: number, tipper: string, tipperDetails_atTimeOfTip: { stake: number, state: string, age: number }, amount: number, burnAmount: number };
export type PostTips = { postId: string, totalAmount: number, tips: string[] };

export type NodeDetails = { idenaNodeUrl: string, idenaNodeApiKey: string };

export const getRpcClient = (nodeDetails: NodeDetails, setNodeAvailable: React.Dispatch<React.SetStateAction<boolean>>) =>
    async (method: string, params: any[], skipStateUpdate?: boolean) => {
        try {
            const response = await fetch(nodeDetails.idenaNodeUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    'method': method,
                    'params': params,
                    'id': 1,
                    'key': nodeDetails.idenaNodeApiKey
                }),
            });
            if (!response.ok) {
                throw new Error(`Response status: ${response.status}`);
            }

            !skipStateUpdate && setNodeAvailable(true);

            try {
                return await response.json();
            } catch (error) {
                console.error(error);
                return {};
            }
        } catch (error: unknown) {
            !skipStateUpdate && setNodeAvailable(false);
            console.error(error);
            return { error };
        }
    };
export type RpcClient = ReturnType<typeof getRpcClient>;


type GetMaxFeeData = {
        from: string,
        to?: string,
        type: TransactionTypeValue,
        amount: number,
        payload: any,
};
export const getMaxFee = async (rpcClient: RpcClient, data: GetMaxFeeData) => {
    try {
        const params: any = data;
        if (data.payload) params.payload = toHexString(data.payload);
        params.useProto = true;

        const { result: getMaxFeeResult } = await rpcClient('bcn_getRawTx', [params]);

        const tx = new Transaction().fromBytes(hexToUint8Array(getMaxFeeResult));

        return tx.maxFee!.toString(10);
    } catch (error) {
        console.error(error);
        return (0).toString();
    }
};

const dnaWeiToFloatString = (amount?: string) =>
    new Decimal(amount || '0').div(new Decimal(dnaBase)).toFixed(5);

const buildPostArgsValue = (
    inputPost: string,
    media: string[],
    mediaType: string[],
    replyToPostId?: string | null,
    channelId?: string | null,
) => JSON.stringify({
    message: inputPost,
    ...(replyToPostId && { replyToPostId }),
    ...(channelId && { channelId }),
    ...(media.length && { media }),
    ...(mediaType.length && { mediaType }),
});

const estimateStoreToIpfsMaxFee = async (
    rpcClient: RpcClient,
    address: string,
    size: number,
) => {
    const payload = toBinary(
        ProtoStoreToIpfsAttachmentSchema,
        create(ProtoStoreToIpfsAttachmentSchema, {
            cid: PLACEHOLDER_IPFS_CID_BYTES,
            size,
        }),
    );

    return getMaxFee(rpcClient, {
        from: address,
        type: transactionType.StoreToIpfsTx,
        amount: 0,
        payload,
    });
};

export type RpcPostCostEstimate = {
    textStoredToIpfs: boolean,
    imageStoredToIpfs: boolean,
    textStoreMaxFeeDna: string,
    imageStoreMaxFeeDna: string,
    contractCallMaxFeeDna: string,
    totalMaxFeeDna: string,
};

export const estimateRpcPostCost = async (
    rpcClient: RpcClient,
    address: string,
    contractAddress: string,
    makePostMethod: string,
    inputText: string,
    mediaFile?: File,
    replyToPostId?: string | null,
    channelId?: string | null,
): Promise<RpcPostCostEstimate> => {
    const textBytes = str2bytes(inputText);
    const textStoredToIpfs = textBytes.length > 0;
    const imageStoredToIpfs = !!mediaFile;

    const messageForContract = textStoredToIpfs ? PLACEHOLDER_IPFS_URL : inputText;
    const mediaForContract = mediaFile ? [PLACEHOLDER_IPFS_URL] : [];
    const mediaTypeForContract = mediaFile ? [mediaFile.type] : [];

    const argsValue = buildPostArgsValue(
        messageForContract,
        mediaForContract,
        mediaTypeForContract,
        replyToPostId,
        channelId,
    );

    const args = [
        {
            format: contractArgumentFormat.String,
            index: 0,
            value: argsValue,
        },
    ];

    const payload = new CallContractAttachment();
    payload.setArgs(args);
    payload.method = makePostMethod;

    const callMaxFeeResult = await getMaxFee(rpcClient, {
        from: address,
        to: contractAddress,
        type: transactionType.CallContractTx,
        amount: 0.00001,
        payload,
    });

    const { maxFeeDecimal: contractCallMaxFeeDna } = calculateMaxFee(
        callMaxFeeResult,
        messageForContract.length + JSON.stringify(mediaForContract).length,
    );

    const textStoreMaxFee = textStoredToIpfs
        ? await estimateStoreToIpfsMaxFee(rpcClient, address, textBytes.length)
        : '0';
    const imageStoreMaxFee = mediaFile
        ? await estimateStoreToIpfsMaxFee(rpcClient, address, mediaFile.size)
        : '0';

    const totalMaxFeeDna = new Decimal(contractCallMaxFeeDna)
        .add(dnaWeiToFloatString(textStoreMaxFee))
        .add(dnaWeiToFloatString(imageStoreMaxFee))
        .toFixed(5);

    return {
        textStoredToIpfs,
        imageStoredToIpfs,
        textStoreMaxFeeDna: dnaWeiToFloatString(textStoreMaxFee),
        imageStoreMaxFeeDna: dnaWeiToFloatString(imageStoreMaxFee),
        contractCallMaxFeeDna,
        totalMaxFeeDna,
    };
};

// The indexer (api.idena.io) counts requests per IP in fixed 30 s windows and answers 429 once over its limit, or 503 when its
// own request queue is full; neither comes with a Retry-After. So all indexer requests share this queue: at most
// INDEXER_MAX_IN_FLIGHT at a time, and a 429/503 pauses all of them, not just the one retrying, for a growing delay (the last
// spans a whole window). A request still refused after that fails with IndexerRateLimitedError.
// 6 matches the browser's per-host connection limit (the indexer only speaks HTTP/1.1): more would only wait in the browser's
// own queue, where the pause can no longer hold them back.
const INDEXER_MAX_IN_FLIGHT = 6;
const INDEXER_RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];
const MODERATION_INDEXER_REQUEST_TIMEOUT_MS = 30_000;

export class IndexerRateLimitedError extends Error {}

let indexerInFlight = 0;
const indexerWaiting: (() => void)[] = [];
let indexerPausedUntil = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const readBoundedIndexerJson = async (response: Response, maxBytes: number) => {
    if (Number(response.headers.get('content-length')) > maxBytes || !response.body) {
        throw new Error('Indexer response exceeds moderation limit');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytesRead = 0;
    let json = '';
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytesRead += value.byteLength;
            if (bytesRead > maxBytes) {
                void reader.cancel().catch(() => {});
                throw new Error('Indexer response exceeds moderation limit');
            }
            json += decoder.decode(value, { stream: true });
        }
        json += decoder.decode();
    } finally {
        reader.releaseLock();
    }
    return JSON.parse(json);
};

const fetchIndexerApi = async (url: string, maxResponseBytes?: number) => {
    if (indexerInFlight < INDEXER_MAX_IN_FLIGHT) {
        indexerInFlight++;
    } else {
        // A finishing request hands its slot straight to the next waiting one, so the count stays as is.
        await new Promise<void>((resolve) => indexerWaiting.push(resolve));
    }

    try {
        for (let attempt = 0; ; attempt++) {
            while (indexerPausedUntil > Date.now()) {
                await sleep(indexerPausedUntil - Date.now());
            }

            const controller = maxResponseBytes ? new AbortController() : undefined;
            const timeout = controller ? setTimeout(() => controller.abort(), MODERATION_INDEXER_REQUEST_TIMEOUT_MS) : undefined;
            try {
                const response = await fetch(url, controller ? { signal: controller.signal } : undefined);

                if (response.status === 429 || response.status === 503) {
                    if (attempt === INDEXER_RETRY_DELAYS_MS.length) {
                        throw new IndexerRateLimitedError(`Response status: ${response.status}`);
                    }
                    indexerPausedUntil = Math.max(indexerPausedUntil, Date.now() + INDEXER_RETRY_DELAYS_MS[attempt]);
                    continue;
                }

                if (!response.ok) {
                    throw new Error(`Response status: ${response.status}`);
                }

                return maxResponseBytes
                    ? await readBoundedIndexerJson(response, maxResponseBytes)
                    : await response.json();
            } finally {
                clearTimeout(timeout);
            }
        }
    } finally {
        const next = indexerWaiting.shift();
        if (next) {
            next();
        } else {
            indexerInFlight--;
        }
    }
};

export const getPastTxsWithIdenaIndexerApi = async (indexerApiUrl: string, contractAddress: string, limit: number, continuationToken?: string) => {
    try {
        const params = new URLSearchParams({
            limit: limit.toString(),
            ...(continuationToken && { continuationToken }),
        });

        const path = `api/Contract/${contractAddress}/BalanceUpdates`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getLastBlockWithIdenaIndexerApi = async (indexerApiUrl: string) => {
    try {
        const path = `api/Block/Last`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getBlockAtWithIdenaIndexerApi = async (indexerApiUrl: string, blockHeight: number) => {
    try {
        const path = `api/Block/${blockHeight}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getblockTxsWithIdenaIndexerApi = async (indexerApiUrl: string, blockHeight: number) => {
    try {
        const limit = 100;
        let continuationToken = '';

        let transactions: any[] = [];

        do {
            const params = new URLSearchParams({
                limit: limit.toString(),
                ...(continuationToken && { continuationToken }),
            });

            const path = `api/Block/${blockHeight}/Txs`;

            const responseBody = await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`);

            transactions = responseBody.result ? [ ...transactions, ...responseBody.result ] : transactions;

            continuationToken = responseBody.continuationToken ?? '';

        } while (continuationToken);

        return { result: transactions };
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getTxEventsWithIdenaIndexerApi = async (indexerApiUrl: string, txHash: string, limit: number, maxResponseBytes?: number) => {
    try {
        const params = new URLSearchParams({
            limit: limit.toString(),
        });

        const path = `api/Transaction/${txHash}/Events`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`, maxResponseBytes);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getAddressTxsWithIdenaIndexerApi = async (indexerApiUrl: string, address: string, limit: number, continuationToken?: string, maxResponseBytes?: number) => {
    try {
        const params = new URLSearchParams({
            limit: limit.toString(),
            ...(continuationToken && { continuationToken }),
        });

        const path = `api/Address/${address}/Txs`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`, maxResponseBytes);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getRawTxWithIdenaIndexerApi = async (indexerApiUrl: string, txHash: string) => {
    try {
        const path = `api/Transaction/${txHash}/Raw`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getTxWithIdenaIndexerApi = async (indexerApiUrl: string, txHash: string) => {
    try {
        const path = `api/Transaction/${txHash}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getAddressWithIndexerApi = async (indexerApiUrl: string, posterAddress: string) => {
    try {
        const path = `api/Address/${posterAddress}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getIdentityWithIndexerApi = async (indexerApiUrl: string, posterAddress: string) => {
    try {
        const path = `api/Identity/${posterAddress}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getIdentityAgeWithIndexerApi = async (indexerApiUrl: string, posterAddress: string) => {
    try {
        const path = `api/Identity/${posterAddress}/Age`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getChildPostIds = (parentId: string, postsTreeRef: Record<string, string>) => {
    const childPostIds = [];
    let childPostId;
    let index = 0;

    do {
        childPostId = postsTreeRef[`${parentId}-${index}`];
        childPostId && (childPostIds.push(childPostId));
        index++;
    } while (childPostId);

    return childPostIds;
};

type GetTransactionDetailsRpcInput = { txHash: string, timestamp: number, blockHeight?: number, contractAddress?: string };
export const getTransactionDetailsRpc = async (
    transactions: GetTransactionDetailsRpcInput[],
    contractAddress: string,
    methods: string[],
    rpcClient: RpcClient,
) => {
    const transactionReceipts = await Promise.all(transactions.map((transaction) => rpcClient('bcn_txReceipt', [transaction.txHash])));

    const filteredReceipts = transactionReceipts.filter((receipt) =>
        (receipt.error && (() => { throw 'rpc unavailable'; })()) ||
        receipt.result &&
        receipt.result.success === true &&
        receipt.result.contract === contractAddress.toLowerCase() &&
        methods.includes(receipt.result.method)
    );

    const reducedTxs = transactions.reduce((acc, curr) => ({ ...acc, [curr.txHash]: curr }), {}) as Record<string, GetTransactionDetailsRpcInput>;
    const transactionDetails = filteredReceipts.map(receipt => ({ eventArgs: receipt.result.events?.[0]?.args, eventArgs2nd: receipt.result.events?.[1]?.args, method: receipt.result.method, contractAddress, ...reducedTxs[receipt.result.txHash] }));

    return transactionDetails;
};

type GetTransactionDetailsIndexerApiInput = { txHash: string, timestamp: number, blockHeight?: number, contractAddress?: string };
export const getTransactionDetailsIndexerApi = async (
    transactions: GetTransactionDetailsIndexerApiInput[],
    inputIdenaIndexerApiUrl: string,
) => {
    const transactionReceipts = await Promise.all(transactions.map((transaction) => getTxEventsWithIdenaIndexerApi(inputIdenaIndexerApiUrl, transaction.txHash, 10)));

    const filteredReceipts = transactionReceipts.map((tx, index) => ({ ...tx, txHash: transactions[index].txHash })).filter((receipt) =>
        (receipt.error && (() => { throw 'indexer api unavailable'; })()) ||
        receipt.result
    );

    const reducedTxs = transactions.reduce((acc, curr) => ({ ...acc, [curr.txHash]: curr }), {}) as Record<string, GetTransactionDetailsIndexerApiInput>;
    const transactionDetails = filteredReceipts.map(receipt => ({ eventArgs: receipt.result?.[0]?.data, eventArgs2nd: receipt.result?.[1]?.data, method: receipt.result?.[0]?.eventName, ...reducedTxs[receipt.txHash] }));

    return transactionDetails;
};

export const getNewPost = async (
    transaction: EventTransaction,
    thisChannelId: string,
    discussPrefix: string,
    postsRef: React.RefObject<Record<string, Post>>,
    cacheEnabled = true,
) => {
    const { txHash, eventArgs, eventArgs2nd, timestamp, contractAddress } = transaction;
    const { preV3, preV9, postIdPrefix } = getContractEra(timestamp, contractAddress);

    if (!preV9 && !eventArgs2nd?.length) {
        return { continued: true };
    }

    const poster = eventArgs[0];
    const channelId = hex2str(eventArgs[2]);
    const message = sanitizeStr(hex2str(eventArgs[3]));
    const media = hex2str(eventArgs[6]);
    const mediaType = hex2str(eventArgs[7]);

    const postChannelRegex = new RegExp(String.raw`${discussPrefix}[\d]+$`, 'i');
    const isDiscussionComment = postChannelRegex.test(channelId);
    const isTopicPost = !!getTopicFromChannelId(channelId);

    if (channelId !== thisChannelId && !isDiscussionComment && !isTopicPost) {
        return { continued: true };
    }

    if (!message && !(media && mediaType)) {
        return { continued: true };
    }

    let postIdRaw;
    try {
        postIdRaw = hexToDecimal(eventArgs[1]);
    } catch (error) {
        return { continued: true };
    }

    const postId = prefixContractPostId(postIdRaw, postIdPrefix);
    if (postsRef.current[postId]) {
        return { continued: 'already-captured' };
    }

    let replyToPostIdRaw = '';
    try {
        replyToPostIdRaw = preV3 ? hexToDecimal(hex2str(eventArgs[4])) : hex2str(eventArgs[4]);
    } catch (error) {
        return { continued: true };
    }

    let replyToPostId = '';

    if (replyToPostIdRaw) {
        replyToPostId = replyToPostIdRaw;

        replyToPostId = prefixContractPostId(replyToPostId, postIdPrefix);
    }

    if (isTopicPost && replyToPostId) {
        return { continued: true };
    }

    if (replyToPostId) {
        const replyToPost = postsRef.current[replyToPostId];
        const newReplyExistsAndRespectsTime = replyToPost?.timestamp ? timestamp > replyToPost.timestamp : null;

        if (newReplyExistsAndRespectsTime === false) {
            return { continued: true };
        }

        if (replyToPost?.isLike) {
            return { continued: true };
        }
    }

    let posterDetails_atTimeOfPost;
    try {
        posterDetails_atTimeOfPost = !preV9 ? {
            stake: eventArgs2nd[1] === '0x' ? 0 : Number(dna2num(parseInt(eventArgs2nd[1], 16)).toFixed(0)),
            state: identityStateConversion[Number(hexToDecimal(eventArgs2nd[2]))],
            age: Number(hexToDecimal(eventArgs2nd[3])),
        } : {
            stake: NaN,
            state: 'Unknown',
            age: NaN,
        };
    } catch (error) {
        return { continued: true };
    }

    const postLevel = isDiscussionComment ? 'Comment' : replyToPostId ? 'Reply' : 'Post';
    const channelPostId = isDiscussionComment ? getPostIdFromChannelId(timestamp, channelId, discussPrefix, contractAddress) : '';

    const isLike = message === likeEmoji && !!replyToPostId;

    const newPost = {
        timestamp,
        postId,
        poster,
        posterDetails_atTimeOfPost,
        channelId,
        channelPostId,
        txHash,
        replyToPostId,
        contractAddress,
        postLevel,
        isLike,
        message,
        messageResolved: false,
        media,
        mediaType,
        mediaResolved: false,
        orphaned: false,
    } as Post;

    if (cacheEnabled) await cachePost(newPost);

    return { newPost };
};

export type MessagePromise = Promise<{ id: string, message: string }>;
export const getMessage = async (id: string, message: string, rpcClient: RpcClient, textPassword?: string): MessagePromise => {
    if (message.startsWith('ipfs://')) {
        const cid = message.split('ipfs://')[1];
        const { result: getCidResult } = await rpcClient('ipfs_get', [cid], true);

        if (!getCidResult) {
            message = 'Issue loading message from IPFS';
            return { id, message };
        }

        if (textPassword) {
            // @ts-ignore: Uint8Array.fromBase64 not recognized yet
            const keyData = Uint8Array.fromBase64(textPassword);
            message = sanitizeStr(hex2str(await decryptAESGCM(getCidResult, keyData)));
        } else {
            message = sanitizeStr(hex2str(getCidResult));
        }
    }

    return { id, message };
};

type MediaFiles = { image: File | undefined, video: File | undefined, audio: File | undefined };

export type MediaPromise = Promise<MediaFiles & { id: string, cid: string }>;
export const getMedia = async (id: string, media: string, mediaType: string | undefined, rpcClient: RpcClient, mediaPassword?: string): MediaPromise => {
    let cid = '';
    let bytes: Uint8Array;

    if (media.startsWith('ipfs://')) {
        cid = media.split('ipfs://')[1];
        const { result: getCidResult } = await rpcClient('ipfs_get', [cid], true);

        if (!getCidResult) {
            return { id, image: await getErrorLoadingMediaFile(), video: undefined, audio: undefined, cid };
        }

        if (mediaPassword) {
            // @ts-ignore: Uint8Array.fromBase64 not recognized yet
            const keyData = Uint8Array.fromBase64(mediaPassword);
            bytes = hexToUint8Array(await decryptAESGCM(getCidResult, keyData));
        } else {
            bytes = hexToUint8Array(getCidResult);
        }
    } else {
        // @ts-ignore: Uint8Array.fromBase64 not recognized yet
        bytes = Uint8Array.fromBase64(media);
    }

    return { id, ...await getMediaFromBytes(bytes, mediaType ?? ''), cid };
};

export type PostMediaPromise = Promise<{ id: string, mediaItems: MediaItem[] }>;
export const getPostMedia = async (id: string, media: string, mediaType: string | undefined, rpcClient: RpcClient): PostMediaPromise => {
    const mediaItems = await Promise.all(splitPostMedia(media, mediaType).map(async (item) => {
        try {
            const resolved = await getMedia(id, item.media, item.mediaType, rpcClient);
            return { file: getMediaFile(resolved) ?? await getErrorLoadingMediaFile(), cid: resolved.cid };
        } catch {
            // e.g. inline media that isn't base64
            return { file: await getErrorLoadingMediaFile(), cid: item.media.startsWith('ipfs://') ? item.media.split('ipfs://')[1] : '' };
        }
    }));

    return { id, mediaItems };
};

const getMediaFromBytes = async (bytes: Uint8Array, mediaType: string): Promise<MediaFiles> => {
    const media: MediaFiles = { image: undefined, video: undefined, audio: undefined };
    const bytesCopy = new Uint8Array(bytes);

    const imageType = await getImageTypeFromBuffer(bytes);

    if (imageType && supportedImageTypes.includes(imageType)) {
        const file = new File([bytesCopy], '', { type: imageType });

        media.image = await isValidImageFileCheck(file) ? file : await getErrorLoadingMediaFile();
        return media;
    }

    const avType = !imageType && getAvMediaType(sniffMediaFormat(bytes), getMediaKind(mediaType) === 'audio');

    if (avType) {
        media[getMediaKind(avType) === 'video' ? 'video' : 'audio'] = new File([bytesCopy], '', { type: avType });
        return media;
    }

    media.image = await getErrorLoadingMediaFile();
    return media;
};

const getImageTypeFromBuffer = async (bytes: Uint8Array) => {
    const imageTypeResult = await imageType(bytes);

    if (imageTypeResult) {
        return imageTypeResult.mime;
    }

    if (getAvMediaType(sniffMediaFormat(bytes), false)) {
        return;
    }

    const svgString = new TextDecoder().decode(bytes);
    const isSvgResult = isSvg(svgString);

    if (isSvgResult) {
        return 'image/svg+xml';
    }

    return;
};

const isValidImageUrlCheck = (url: string, wait = 10000): Promise<boolean> => {
    return new Promise((resolve) => {
        const img = new Image();

        const process = (validImageUrl: boolean) => {
            clearTimeout(timer);

            img.onload = null;
            img.onerror = null;

            resolve(validImageUrl);
        };

        const timer = setTimeout(() => {
            img.onload = null;
            img.onerror = null;
            // removing src aborts the in-flight image request
            img.removeAttribute('src');
            process(false);
        }, wait);

        img.onload = () => process(true);

        img.onerror = () => process(false);

        img.src = url;
    });
};

const isValidImageFileCheck = async (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    const validImage = await isValidImageUrlCheck(objectUrl);
    URL.revokeObjectURL(objectUrl);

    return validImage;
};

const hasVideoTrackCheck = (file: File, wait = 5000): Promise<boolean | undefined> => {
    return new Promise((resolve) => {
        const video = document.createElement('video');
        const objectUrl = URL.createObjectURL(file);

        const process = (hasVideoTrack: boolean | undefined) => {
            clearTimeout(timer);

            video.onloadedmetadata = null;
            video.onerror = null;
            video.removeAttribute('src');
            video.load();
            URL.revokeObjectURL(objectUrl);

            resolve(hasVideoTrack);
        };

        const timer = setTimeout(() => process(undefined), wait);

        video.onloadedmetadata = () => process(video.videoWidth > 0);

        video.onerror = () => process(undefined);

        video.muted = true;
        video.preload = 'metadata';
        video.src = objectUrl;
    });
};

export const prepareMediaAttachment = async (file: File, keepBytes: boolean): Promise<{ file: File } | { error: string }> => {
    const pickedBytes = new Uint8Array(await file.arrayBuffer());

    const imageType = await getImageTypeFromBuffer(pickedBytes);
    const format = sniffMediaFormat(pickedBytes);

    if (imageType && !supportedImageTypes.includes(imageType)) {
        return { error: 'Image format not supported. Use JPEG, PNG, GIF, WebP, AVIF or SVG.' };
    }

    if (!imageType && !getAvMediaType(format, false)) {
        return { error: 'Media format not supported. Videos can be MP4 or WebM, sounds MP3, M4A, Ogg or WebM.' };
    }

    const bytes = keepBytes ? pickedBytes : withoutMediaDetails(pickedBytes);

    if (!bytes) {
        return { error: 'This file cannot be read, so its details (place, camera, date) cannot be removed.' };
    }

    if (imageType) {
        const image = new File([bytes], file.name, { type: imageType });

        if (!await isValidImageFileCheck(image)) {
            return { error: 'This image cannot be read.' };
        }

        return { file: image };
    }

    let isAudio = true;

    if (format === 'mp4' || format === 'webm') {
        const hasVideoTrack = await hasVideoTrackCheck(file);
        isAudio = hasVideoTrack === undefined ? file.type.startsWith('audio/') : !hasVideoTrack;
    }

    return { file: new File([bytes], file.name, { type: getAvMediaType(format, isAudio)! }) };
};

export const getErrorLoadingMediaFile = async () => {
    const response = await fetch(ErrorLoadingMedia);
    const blob = await response.blob();
    const errorLoadingMediaFile = new File([blob], ERROR_LOADING_MEDIA_FILE_NAME, { type: 'image/png' });

    return errorLoadingMediaFile;
};

export const getMediaFile = (item?: Partial<MediaFiles>) => item?.image ?? item?.video ?? item?.audio;

export const hasRetryableMediaError = (item?: Pick<Message, 'media' | 'image'>) =>
    !!item?.media?.startsWith('ipfs://') && item.image?.name === ERROR_LOADING_MEDIA_FILE_NAME;

export const getPostMediaItems = (post?: Post): MediaItem[] => {
    if (post?.mediaItems) {
        return post.mediaItems;
    }

    const file = getMediaFile(post);

    return file ? [{ file, cid: post?.cid ?? '' }] : [];
};

// Media from IPFS that didn't load. Retry fetches all of the post's media again.
export const hasRetryablePostMediaError = (post?: Post) =>
    getPostMediaItems(post).some((item) => !!item.cid && item.file.name === ERROR_LOADING_MEDIA_FILE_NAME);

export const processTip = async (
    transaction: EventTransaction,
    tipsRef: React.RefObject<Record<string, Tip>>,
    cacheEnabled = true,
) => {
    const { txHash, eventArgs, eventArgs2nd, timestamp, contractAddress } = transaction;

    if (tipsRef.current[txHash]) {
        return { continued: 'already-captured' };
    }

    const { preV9, preV11, postIdPrefix } = getContractEra(timestamp, contractAddress);

    const tipper = eventArgs[0];

    const postIdEventArg = preV9 ? eventArgs[1] : eventArgs[2];

    let postIdRaw;
    try {
        postIdRaw = hexToDecimal(postIdEventArg);
    } catch (error) {
        return { continued: true };
    }

    const postId = prefixContractPostId(postIdRaw, postIdPrefix);
    const amountEventArg = preV9 ? eventArgs[2] : eventArgs[3];
    const amount = parseInt(amountEventArg, 16);

    const sentAmountEventArg = preV11 ? eventArgs[3] : eventArgs[4];
    const sentAmount = parseInt(sentAmountEventArg, 16);

    const burnAmount = sentAmount - amount;

    let tipperDetails_atTimeOfTip;
    try {
        tipperDetails_atTimeOfTip = !preV9 ? {
            stake: eventArgs2nd[1] === '0x' ? 0 : Number(dna2num(parseInt(eventArgs2nd[1], 16)).toFixed(0)),
            state: identityStateConversion[Number(hexToDecimal(eventArgs2nd[2]))],
            age: Number(hexToDecimal(eventArgs2nd[3])),
        } : {
            stake: NaN,
            state: 'Unknown',
            age: NaN,
        };
    } catch (error) {
        return { continued: true };
    }

    const newTip = {
        postId,
        txHash,
        timestamp,
        tipper,
        tipperDetails_atTimeOfTip,
        amount,
        burnAmount,
    };

    if (cacheEnabled) await cacheTip(newTip);

    return { newTip };
};

export const getPlaceholderPoster = (address: string): Poster => ({ address, stake: '0', age: 0, pubkey: '', state: 'Undefined', fetchedAt: 0 });

const postersInFlight: Record<string, Promise<Poster | undefined>> = {};
export const getPosterPromise = (
    address: string,
    postersRef: React.RefObject<Record<string, Poster>>,
    useIndexer: boolean,
    rpcClient?: RpcClient,
    indexerApiUrlRef?: React.RefObject<string>,
    cacheEnabled = true,
) => {
    const inFlight = postersInFlight[address];
    if (inFlight) return inFlight;

    const poster = postersRef.current[address];
    if (isPosterMissingOrStale(poster) && (useIndexer || rpcClient)) {
        const posterPromise = ((useIndexer ? getPosterWithIndexerApi(indexerApiUrlRef!.current, address, rpcClient) : getPosterWithRpc(rpcClient!, address)) as Promise<Poster | undefined>)
            .then((newPoster) => {
                if (!newPoster) return postersRef.current[address];
                postersRef.current = { ...postersRef.current, [address]: newPoster };
                if (cacheEnabled) cachePoster(newPoster);
                return newPoster;
            })
            .finally(() => { delete postersInFlight[address]; });
        postersInFlight[address] = posterPromise;
        return posterPromise;
    }
    return poster;
};

export const getPosterWithRpc = async (rpcClient: RpcClient, posterAddress: string, skipStateUpdate?: boolean): Promise<Poster | undefined> => {
    const { result: getDnaIdentityResult, error: getDnaIdentityError } = await rpcClient('dna_identity', [posterAddress], skipStateUpdate);

    if (!skipStateUpdate && getDnaIdentityError) {
        throw 'rpc unavailable';
    }

    if (!getDnaIdentityResult) {
        return;
    }

    const { address, stake, age, pubkey, state } = getDnaIdentityResult;

    const [ robohash1, robohash5, profile ] = await Promise.all([getRobohash(address, '1'), getRobohash(address, '5'), getProfileWithRpc(rpcClient, address)]);

    return { address, stake, age, pubkey, state, ...profile, robohash1, robohash5, fetchedAt: Date.now() };
};

export const getPoster = getPosterWithRpc;

export const getPosterWithIndexerApi = async (indexerApiUrl: string, posterAddress: string, rpcClient?: RpcClient): Promise<Poster | undefined> => {
    const [addressResult, identityResult, ageResult] = await Promise.all([
        getAddressWithIndexerApi(indexerApiUrl, posterAddress),
        getIdentityWithIndexerApi(indexerApiUrl, posterAddress),
        getIdentityAgeWithIndexerApi(indexerApiUrl, posterAddress),
    ]);

    if ([addressResult, identityResult, ageResult].some(({ error }) => error instanceof IndexerRateLimitedError)) return;
    if (addressResult.error) {
        return;
    }

    const { address, stake } = addressResult.result;
    const { state } = identityResult.error ? { state: 'Not validated' } : identityResult.result;
    const age = ageResult.error ? 0 : ageResult.result;
    const pubkey = await getPubKeyWithIdenaIndexerApi(indexerApiUrl, posterAddress) ?? '';

    const [ robohash1, robohash5, profile ] = await Promise.all([getRobohash(address, '1'), getRobohash(address, '5'), rpcClient ? getProfileWithRpc(rpcClient, address) : undefined]);

    return { address, stake, age, pubkey, state, ...profile, robohash1, robohash5, fetchedAt: Date.now() };
};

// idena-profile contract (github.com/truongfelix/idena-profile), mainnet. Maps keyed by address: 'a:' name, 'b:' bio,
// 'p:' picture ("ipfs://<cid>").
export const PROFILE_CONTRACT_ADDRESS = '0xd558483330925f169bbe692d8ea15b2faa83c17f';
const PROFILE_NAME_REGEX = /^[a-z0-9_]{3,20}$/;
const PROFILE_BIO_MAX_LENGTH = 160;
const PROFILE_BIO_MAX_LINE_BREAKS = 4;
const PROFILE_PICTURE_MAX_BYTES = 32 * 1024;
const PROFILE_PICTURE_MAX_SIDE = 256;
const PROFILE_LOOKUP_LIMIT = 4;
let activeProfileLookups = 0;
const waitingProfileLookups: Array<() => void> = [];

const withProfileLookupSlot = async <T>(read: () => Promise<T>): Promise<T> => {
    if (activeProfileLookups < PROFILE_LOOKUP_LIMIT) {
        activeProfileLookups++;
    } else {
        await new Promise<void>((resolve) => waitingProfileLookups.push(resolve));
    }

    try {
        return await read();
    } finally {
        const next = waitingProfileLookups.shift();
        if (next) next();
        else activeProfileLookups--;
    }
};

// Returns '' when unset ("data is nil") and on a failed read; the poster TTL retries it later.
export const readProfileMapWithRpc = async (rpcClient: RpcClient, map: string, address: string) => {
    const key = toHexString(new TextEncoder().encode(address.toLowerCase()), true);
    const { result } = await rpcClient('contract_readMap', [PROFILE_CONTRACT_ADDRESS, map, key, 'string'], true);

    return typeof result === 'string' ? result : '';
};

export const getProfileWithRpc = (rpcClient: RpcClient, address: string) => withProfileLookupSlot(async () => {
    const [ name, bio, pictureUrl ] = await Promise.all([
        readProfileMapWithRpc(rpcClient, 'a:', address),
        readProfileMapWithRpc(rpcClient, 'b:', address),
        readProfileMapWithRpc(rpcClient, 'p:', address),
    ]);
    // A banned account's picture isn't downloaded: null, as for no picture. After the ban, the poster TTL fetches it.
    const picture = isAddressBanned(address) ? null : await getProfilePictureWithRpc(rpcClient, pictureUrl, address);

    return { name: PROFILE_NAME_REGEX.test(name) ? name : '', bio: cleanBio(bio), picture };
});

// The idena-profile apps store a still WebP of 256x256 at most 32 KB and refuse to show a larger one. Returns null
// for no picture, a failed fetch, or one that breaks those rules; the poster TTL retries it later.
export const getProfilePictureWithRpc = async (rpcClient: RpcClient, pictureUrl: string, address: string) => {
    if (!/^ipfs:\/\/[a-zA-Z0-9]{10,120}$/.test(pictureUrl)) return null;

    const pictureRpcMethod = readDesktopBootstrap().embeddedMode === 'desktop-onchain'
        ? 'ipfs_getProfilePicture'
        : 'ipfs_get';
    const { result } = await rpcClient(pictureRpcMethod, [pictureUrl.slice('ipfs://'.length)], true);
    if (typeof result !== 'string' || result.length > 2 + 2 * PROFILE_PICTURE_MAX_BYTES) return null;

    try {
        const bytes = hexToUint8Array(result);
        const size = getStillWebpSize(bytes);
        if (!size || size.width > PROFILE_PICTURE_MAX_SIDE || size.height > PROFILE_PICTURE_MAX_SIDE) return null;

        return new File([new Uint8Array(bytes)], `picture-${address}`, { type: 'image/webp' });
    } catch {
        return null;
    }
};

// Reads a WebP's size from its header without decoding it: a tiny WebP can declare a huge canvas, and decoding that
// can exhaust the browser's memory. Returns undefined for anything that isn't a still WebP.
const getStillWebpSize = (bytes: Uint8Array) => {
    const fourCC = (start: number) => String.fromCharCode(...bytes.subarray(start, start + 4));
    if (bytes.length < 30 || fourCC(0) !== 'RIFF' || fourCC(8) !== 'WEBP') return;

    switch (fourCC(12)) {
    case 'VP8X': // extended: 24-bit canvas width - 1 and height - 1; flag 0x02 = animated
        if (bytes[20] & 0x02) return;
        return { width: 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16), height: 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16) };
    case 'VP8L': { // lossless: signature 0x2f, then 14-bit width - 1 and height - 1
        if (bytes[20] !== 0x2f) return;
        const bits = bytes[21] | bytes[22] << 8 | bytes[23] << 16 | bytes[24] << 24;
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    case 'VP8 ': // lossy: start code 9d 01 2a, then 14-bit width and height
        if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return;
        return { width: (bytes[26] | bytes[27] << 8) & 0x3fff, height: (bytes[28] | bytes[29] << 8) & 0x3fff };
    }
};

// The contract caps bios at 160 characters; capping again guards against a misbehaving node. Line breaks past the
// first 4 become spaces, so a bio of short lines can't push the profile page down.
const cleanBio = (bio: string) => {
    let lineBreaks = 0;
    return cleanDisplayText(bio.slice(0, PROFILE_BIO_MAX_LENGTH)).trim()
        .replace(/\r?\n/g, (lineBreak) => ++lineBreaks <= PROFILE_BIO_MAX_LINE_BREAKS ? lineBreak : ' ');
};

export const getRobohash = async (address: string, setNumber: string) => {
    try {
        const profilePicResponse = await fetch(`https://robohash.org/${address}?set=set${setNumber}`);

        if (!profilePicResponse.ok) {
            return undefined;
        }

        const blob = await profilePicResponse.blob();

        return new File([blob], `robohash${setNumber}-${address}`, { type: blob.type });
    } catch {
        return undefined;
    }
};

export const processMessage = async (
    message: EventTransaction,
    encryptedPrivateKey: string,
    password: string,
    postersAddress: string,
    messagesRef: React.RefObject<Record<string, Message>>,
    thisChannelId: string,
    postersRef: React.RefObject<Record<string, Poster>>,
    rpcClientRef: React.RefObject<RpcClient | undefined>,
    postersPromised: string[],
    findPostsWithRef: React.RefObject<string>,
    indexerApiUrlRef: React.RefObject<string>,
    desktopDecryptMessage?: (payload: {
        txHash: string;
        messageHash: string;
        senderCiphertext: string;
        recipientCiphertext: string;
        ciphertexts: string[];
    }) => Promise<{
        plaintext: string;
        role: 'sender' | 'recipient' | 'both';
        ciphertextIndexes?: number[];
    }>,
    cacheEnabled = true,
) => {
    const { txHash, eventArgs, eventArgs2nd, timestamp } = message;

    if (!eventArgs2nd?.length) {
        return { continued: true };
    }

    const sender = eventArgs[0];

    let newMessageId;
    try {
        newMessageId = hexToDecimal(eventArgs[1]);
    } catch (error) {
        return { continued: true };
    }

    const messageEventRaw = hex2str(eventArgs[2]);

    if (!messageEventRaw) {
        return { continued: true };
    }

    const messageEventHash = hex2str(eventArgs[3]);
    if (!messageEventHash) {
        return { continued: true };
    }

    const encrypted = hex2str(eventArgs[4]);
    if (encrypted !== 'true') {
        return { continued: true };
    }

    const messageEvent = messageEventRaw.split(',');

    if (
        messageEvent.length < 2 ||
        messageEvent.length > 16 ||
        messageEvent.some(ciphertext => !ciphertext)
    ) {
        return { continued: true };
    }

    const iAmSender = sender === postersAddress.toLowerCase();
    let messageDecoded: string | undefined;
    let decryptSuccesses: number[] = [];

    if (desktopDecryptMessage) {
        try {
            const result = await desktopDecryptMessage({
                txHash,
                messageHash: messageEventHash,
                senderCiphertext: messageEvent[0],
                recipientCiphertext: messageEvent[1],
                ciphertexts: messageEvent,
            });

            messageDecoded = result.plaintext;

            if (
                Array.isArray(result.ciphertextIndexes) &&
                result.ciphertextIndexes.length > 0 &&
                result.ciphertextIndexes.every(index =>
                    Number.isInteger(index) && index >= 0 && index < messageEvent.length
                ) &&
                new Set(result.ciphertextIndexes).size === result.ciphertextIndexes.length
            ) {
                decryptSuccesses = [...result.ciphertextIndexes].sort((a, b) => a - b);
            } else if (messageEvent.length === 2) {
                decryptSuccesses = result.role === 'both'
                    ? [0, 1]
                    : [result.role === 'sender' ? 0 : 1];
            } else {
                return { continued: true };
            }
        } catch {
            return { continued: true };
        }
    } else {
        const keyData = new Uint8Array(sha3_256.array(password));
        const myPrivateKey = await decryptAESGCM(encryptedPrivateKey, keyData);
        const myPrivateKeyBytes = hexToUint8Array(myPrivateKey);

        for (let index = 0; index < messageEvent.length; index++) {
            try {
                // @ts-ignore: Uint8Array.fromBase64 not recognized yet
                const encryptedMessage = Uint8Array.fromBase64(messageEvent[index]);
                const decryptedMessage = await decrypt(myPrivateKeyBytes, encryptedMessage);
                const decodedMessage = new TextDecoder().decode(decryptedMessage);

                if (keccak256(decodedMessage) !== messageEventHash) {
                    return { continued: true };
                }

                decryptSuccesses.push(index);
                if (decryptSuccesses.length > 1 && messageEvent.length > 2) {
                    return { continued: true };
                }
                messageDecoded = decodedMessage;
            } catch {
                if (index === 0 && iAmSender) {
                    return { continued: true };
                }
            }
        }
    }

    if (!decryptSuccesses.length || !messageDecoded) {
        return { continued: true };
    }

    let decodedPayload: unknown;
    try {
        decodedPayload = JSON.parse(messageDecoded);
    } catch {
        return { continued: true };
    }

    if (!Array.isArray(decodedPayload)) {
        return { continued: true };
    }

    const [ participantsRaw, channelId, inputText, textPassword, replyToMessageId, mediaArray, mediaTypeArray, mediaPassword, tags ] = decodedPayload;

    if (
        !Array.isArray(participantsRaw) ||
        !participantsRaw.every((item) => typeof item === 'string') ||
        typeof channelId !== 'string' ||
        typeof inputText !== 'string' ||
        typeof textPassword !== 'string' ||
        typeof replyToMessageId !== 'string' ||
        !Array.isArray(mediaArray) ||
        !Array.isArray(mediaTypeArray) ||
        typeof mediaPassword !== 'string' ||
        !Array.isArray(tags)
    ) {
        return { continued: true };
    }

    const media = mediaArray[0] ?? '';
    const mediaType = mediaTypeArray[0] ?? '';

    const sanitizedInputText = sanitizeStr(inputText);

    if (!sanitizedInputText && !(media && mediaType)) {
        return { continued: true };
    }

    if (messagesRef.current[newMessageId]) {
        return { continued: 'already-captured' };
    }

    if (channelId !== thisChannelId) {
        return { continued: true };
    }

    if (
        replyToMessageId &&
        (!/^\d+$/.test(replyToMessageId) || parseInt(replyToMessageId) >= parseInt(newMessageId))
    ) {
        return { continued: true };
    }

    if (replyToMessageId && messagesRef.current[replyToMessageId]?.isLike) {
        return { continued: true };
    }

    if (participantsRaw.length !== messageEvent.length) {
        return { continued: true };
    }

    if (participantsRaw[0] !== sender) {
        return { continued: true };
    }

    if (participantsRaw.length > 2 && new Set(participantsRaw).size !== participantsRaw.length) {
        return { continued: true };
    }

    for (let index = 0; index < participantsRaw.length; index++) {
        const participant = participantsRaw[index];

        if (!isValidLowerCaseAddress(participant)) {
            return { continued: true };
        }
    }

    const selfParticipants = participantsRaw.filter((participant: string) => participant === postersAddress.toLowerCase());
    if (selfParticipants.length !== decryptSuccesses.length) {
        return { continued: true };
    }

    for (let index = 0; index < decryptSuccesses.length; index++) {
        const jindex = decryptSuccesses[index];

        if (participantsRaw[jindex] !== postersAddress.toLowerCase()) {
            return { continued: true };
        }
    }

    const participants = participantsRaw.map((item: string) => item.toLowerCase()).sort();
    const conversationKey = keccak256(participants.join('-'));

    let sendersDetails_atTimeOfMessage;
    try {
        sendersDetails_atTimeOfMessage = {
            stake: eventArgs2nd[1] === '0x' ? 0 : Number(dna2num(parseInt(eventArgs2nd[1], 16)).toFixed(0)),
            state: identityStateConversion[Number(hexToDecimal(eventArgs2nd[2]))],
            age: Number(hexToDecimal(eventArgs2nd[3])),
        };
    } catch (error) {
        return { continued: true };
    }

    const isLike = sanitizedInputText === likeEmoji && !!replyToMessageId;

    const newMessage = {
        timestamp,
        txHash,
        messageId: newMessageId,
        message: sanitizedInputText,
        messageResolved: false,
        media,
        mediaType,
        mediaResolved: false,
        sender,
        participants,
        conversationKey,
        channelId,
        replyToMessageId,
        tags,
        textPassword,
        mediaPassword,
        sendersDetails_atTimeOfMessage,
        isLike,
        orphaned: false,
    } as Message;

    if (cacheEnabled && !desktopDecryptMessage) {
        await cacheMessage(newMessage, postersAddress, encryptedPrivateKey, password);
    }

    const messagePromise = newMessage.message.startsWith('ipfs://')
        ? getMessage(newMessage.messageId, newMessage.message, rpcClientRef.current!, newMessage.textPassword)
        : Promise.resolve({ id: newMessage.messageId, message: newMessage.message });
    void postersRef;
    void postersPromised;
    void findPostsWithRef;
    void indexerApiUrlRef;
    return { newMessage, messagePromise };
};

export const saveReplyPostId = (
    newReplyPostId: string,
    replyToPostId: string,
    replyToPost: Post | Message,
    isRecurseForward: boolean,
    replyPostsTreeRef: Record<string, string>,
    forwardOrphanedReplyPostsTreeRef: Record<string, string>,
    backwardOrphanedReplyPostsTreeRef: Record<string, string>,
    newReplyPosts: Record<string, string>,
    newForwardOrphanedReplyPosts: Record<string, string>,
    newBackwardOrphanedReplyPosts: Record<string, string>,
) => {
    if (replyToPostId) {
        if (!replyToPost || replyToPost.orphaned) {
            if (isRecurseForward) {
                const childPostIds = getChildPostIds(replyToPostId, forwardOrphanedReplyPostsTreeRef);
                newForwardOrphanedReplyPosts[`${replyToPostId}-${childPostIds.length}`] = newReplyPostId;
            } else {
                const childPostIds = getChildPostIds(replyToPostId, backwardOrphanedReplyPostsTreeRef);
                newBackwardOrphanedReplyPosts[`${replyToPostId}-${childPostIds.length}`] = newReplyPostId;
            }
        } else {
            const childPostIds = getChildPostIds(replyToPostId, replyPostsTreeRef);
            newReplyPosts[`${replyToPostId}-${childPostIds.length}`] = newReplyPostId;
        }
    }
};

export const deOrphanReplyPosts = (
    parentId: string,
    parentPost: Post | Message,
    forwardOrphanedReplyPostsTreeRef: Record<string, string>,
    backwardOrphanedReplyPostsTreeRef: Record<string, string>,
    postsRef: Record<string, Post> | Record<string, Message>,
    newForwardOrphanedReplyPosts: Record<string, string>,
    newBackwardOrphanedReplyPosts: Record<string, string>,
    newDeOrphanedReplyPosts: Record<string, string>,
    newPosts: Record<string, Post> | Record<string, Message>,
) => {
    const newForwardDeOrphanedIds = getChildPostIds(parentId, forwardOrphanedReplyPostsTreeRef).map((deOrphanedId, index) => ({ recurseForward: true, oldKey: `${parentId}-${index}`, deOrphanedId }));
    const newBackwardDeOrphanedIds = getChildPostIds(parentId, backwardOrphanedReplyPostsTreeRef).map((deOrphanedId, index) => ({ recurseForward: false, oldKey: `${parentId}-${index}`, deOrphanedId }));

    const childDetailsOrdered = [ ...newForwardDeOrphanedIds.reverse(), ...newBackwardDeOrphanedIds ];

    for (let index = 0; index < childDetailsOrdered.length; index++) {
        const newKey = `${parentId}-${index}`;
        const childDetails = childDetailsOrdered[index];

        if (childDetails.recurseForward) {
            newForwardOrphanedReplyPosts[childDetails.oldKey] = '';
        } else {
            newBackwardOrphanedReplyPosts[childDetails.oldKey] = '';
        }

        if (parentPost.isLike) {
            newPosts[childDetails.deOrphanedId] = undefined as unknown as (Post | Message);
            continue;
        }

        newDeOrphanedReplyPosts[newKey] = childDetails.deOrphanedId;
        newPosts[childDetails.deOrphanedId] = { ...postsRef[childDetails.deOrphanedId], orphaned: false };
    }
};

export const getBlockHeightFromTxHash = async (txHash: string, rpcClient: RpcClient) => {
    const { result: getTransactionResult, error: getTransactionError } = await rpcClient('bcn_transaction', [txHash]);

    if (getTransactionError) {
        throw 'rpc unavailable';
    }

    const { result: getBlockByHashResult, error: getBlockByHashError } = await rpcClient('bcn_block', [getTransactionResult.blockHash]);

    if (getBlockByHashError) {
        throw 'rpc unavailable';
    }

    return getBlockByHashResult.height;
};

export const copyPostTx = async (
    postersAddress: string,
    contractAddress: string,
    makePostMethod: string,
    inputPost: string,
    media: string[],
    mediaType: string[],
    replyToPostId: string | null,
    channelId: string | null,
    rpcClient: RpcClient,
) => {
    const { txAmount, payload } = getMakePostTransactionPayload(makePostMethod, inputPost, replyToPostId, channelId, media, mediaType);
    const inputPostLength = inputPost.length + JSON.stringify(media).length;
    const maxFeeResult = await getMaxFee(rpcClient, { from: postersAddress, to: contractAddress, type: transactionType.CallContractTx, amount: txAmount.toNumber(), payload });
    const { maxFeeDna } = calculateMaxFee(maxFeeResult, inputPostLength);
    const { nonce, epoch } = await getNonceAndEpoch(rpcClient, postersAddress);
    const txHex = getCallTransaction(contractAddress, txAmount, nonce, epoch, maxFeeDna, payload);

    try {
        await navigator.clipboard.writeText(txHex);
        return { success: true };
    } catch (err) {
        console.error('Failed to copy: ', err);
        return { success: false };
    }
};

export const submitPost = async (
    postersAddress: string,
    contractAddress: string,
    makePostMethod: string,
    inputPost: string,
    media: string[],
    mediaType: string[],
    replyToPostId: string | null,
    channelId: string | null,
    makePostsWith: string,
    rpcClient: RpcClient,
    callbackUrl: string,
    webAppUrl: string,
) => {
    const { txAmount, args, payload } = getMakePostTransactionPayload(makePostMethod, inputPost, replyToPostId, channelId, media, mediaType);
    const inputPostLength = inputPost.length + JSON.stringify(media).length;

    return makeCallTransaction(
        postersAddress,
        contractAddress,
        makePostMethod,
        makePostsWith,
        rpcClient,
        callbackUrl,
        webAppUrl,
        txAmount,
        args,
        payload,
        inputPostLength,
    );
};

export const submitSendTip = async (
    postersAddress: string,
    contractAddress: string,
    sendTipMethod: string,
    postId: string,
    amount: string,
    makePostsWith: string,
    rpcClient: RpcClient,
    callbackUrl: string,
    webAppUrl: string,
) => {
    const txAmount = new Decimal(amount);
    const args = [
        {
            format: contractArgumentFormat.String,
            index: 0,
            value: JSON.stringify({ postId, tipAmount: amount }),
        }
    ];
    const payload = new CallContractAttachment();
    payload.setArgs(args);
    payload.method = sendTipMethod;

    return makeCallTransaction(
        postersAddress,
        contractAddress,
        sendTipMethod,
        makePostsWith,
        rpcClient,
        callbackUrl,
        webAppUrl,
        txAmount,
        args,
        payload,
    );
};

export const copyMessageTx = async (
    postersAddress: string,
    contractAddress: string,
    sendMessageMethod: string,
    inputMessage: string[],
    inputMessageHash: string,
    rpcClient: RpcClient,
) => {
    const { txAmount, payload } = getSendMessageTransactionPayload(sendMessageMethod, inputMessage, inputMessageHash);
    const inputMessageLength = JSON.stringify(inputMessage).length + inputMessageHash.length;
    const maxFeeResult = await getMaxFee(rpcClient, { from: postersAddress, to: contractAddress, type: transactionType.CallContractTx, amount: txAmount.toNumber(), payload });
    const { maxFeeDna } = calculateMaxFee(maxFeeResult, inputMessageLength);
    const { nonce, epoch } = await getNonceAndEpoch(rpcClient, postersAddress);
    const txHex = getCallTransaction(contractAddress, txAmount, nonce, epoch, maxFeeDna, payload);

    try {
        await navigator.clipboard.writeText(txHex);
        return { success: true };
    } catch (err) {
        console.error('Failed to copy: ', err);
        return { success: false };
    }
};

export const prepareRpcMessageCall = async (
    postersAddress: string,
    contractAddress: string,
    sendMessageMethod: string,
    inputMessage: string[],
    inputMessageHash: string,
    rpcClient: RpcClient,
) => {
    const {txAmount, args} = getSendMessageTransactionPayload(sendMessageMethod, inputMessage, inputMessageHash);
    const call = {
        from: postersAddress, contract: contractAddress, method: sendMessageMethod,
        amount: txAmount.toNumber(), args, maxFee: '10',
    };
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
    const feeLimit = 20;
    if (maxFee.greaterThan(feeLimit)) throw new Error(`The message exceeds the desktop fee limit of ${feeLimit} IDNA.`);
    return {...call, maxFee: maxFee.toFixed()};
};

export const submitMessage = async (
    postersAddress: string,
    contractAddress: string,
    sendMessageMethod: string,
    inputMessage: string[],
    inputMessageHash: string,
    makePostsWith: string,
    rpcClient: RpcClient,
    callbackUrl: string,
    webAppUrl: string,
) => {
    if (makePostsWith === 'rpc') {
        const call = await prepareRpcMessageCall(postersAddress, contractAddress, sendMessageMethod, inputMessage, inputMessageHash, rpcClient);
        const response = await rpcClient('contract_call', [call]);
        if (response?.error || typeof response?.result !== 'string' || !/^0x[0-9a-f]{64}$/i.test(response.result)) {
            throw new Error(response?.error?.message || 'The node did not accept the message transaction.');
        }
        return response.result as string;
    }
    const { txAmount, args, payload } = getSendMessageTransactionPayload(sendMessageMethod, inputMessage, inputMessageHash);
    const inputMessageLength = JSON.stringify(inputMessage).length + inputMessageHash.length;

    return makeCallTransaction(
        postersAddress,
        contractAddress,
        sendMessageMethod,
        makePostsWith,
        rpcClient,
        callbackUrl,
        webAppUrl,
        txAmount,
        args,
        payload,
        inputMessageLength,
    );

};

type CallContractArg = {
    format: ContractArgumentFormatValue;
    index: number;
    value: string;
};

type CallReceiptAction = { success?: boolean, error?: string, inputAction?: { gasLimit?: number }, subActionResults?: CallReceiptAction[] };
type CallReceipt = { success: boolean, error?: string, txFee: string, gasCost: string, gasUsed?: number, actionResult?: CallReceiptAction };

// The errors of a dry run: the call's own, then its actions', a promise's callback included (a refused callback only
// shows in its action result).
const getCallReceiptErrors = (receipt: CallReceipt) => {
    const errors: string[] = [];

    const walk = (action?: CallReceiptAction) => {
        if (!action) return;
        if (action.success === false && action.error) errors.push(action.error);
        action.subActionResults?.forEach(walk);
    };

    walk(receipt.actionResult);

    if (!receipt.success && receipt.error) {
        errors.unshift(receipt.error);
    }

    return [...new Set(errors)];
};

// WASM gas per unit of gas (idena-go's costs.GasToWasmGas).
const WASM_GAS_PER_GAS = 100;

// The node's dry run of a contract call: about the fee it takes, and the max fee to send it with, in iDNA, as
// idena-desktop and idena-mobile work them out. The node sets the call's gas limit from its max fee, and each promise
// the call makes (makePost's getIdentity) reserves gas out of it, given back after, so the max fee covers that gas
// too; then twice it all, as the gas price may change before the call is in a block. Only the fee used is taken.
// Throws with the contract's or the node's reason.
export const estimateContractCall = async (rpcClient: RpcClient, params: { from: string, contract: string, method: string, amount: number, args: CallContractArg[] }) => {
    const { result: receipt, error } = await rpcClient('contract_estimateCall', [params]) as { result?: CallReceipt, error?: { message?: string } };

    if (error || !receipt) {
        throw new Error(error?.message || 'The node could not estimate the call.');
    }

    const errors = getCallReceiptErrors(receipt);

    if (!receipt.success || errors.length) {
        throw new Error(errors[0] || 'The contract refused the call.');
    }

    const gasCost = new Decimal(receipt.gasCost);
    const fee = new Decimal(receipt.txFee).add(gasCost);
    const gasUsed = new Decimal(receipt.gasUsed ?? 0);
    const reservedWasmGas = (receipt.actionResult?.subActionResults ?? []).reduce((sum, action) => sum.add(action?.inputAction?.gasLimit ?? 0), new Decimal(0));
    const reservedGas = reservedWasmGas.div(WASM_GAS_PER_GAS).ceil();
    const reserved = gasUsed.gt(0) ? gasCost.mul(reservedGas).div(gasUsed) : new Decimal(0);

    return { fee, maxFee: fee.add(reserved).mul(2).toDecimalPlaces(6, Decimal.ROUND_UP) };
};

// Sends a contract call: with the node's key (RPC), or through the Idena App. With RPC, an error is why the dry run
// refused the call, which then isn't sent.
export const makeCallTransaction = async (
    from: string,
    to: string,
    method: string,
    makePostsWith: string,
    rpcClient: RpcClient,
    callbackUrl: string,
    webAppUrl: string,
    txAmount: Decimal,
    args: CallContractArg[],
    payload: CallContractAttachment,
    inputPostLength = 0,
): Promise<{ error?: string }> => {
    const appUrl = makePostsWith === 'idena-app' ? normalizeWebAppUrl(webAppUrl) : null;
    if (makePostsWith === 'idena-app' && !appUrl) throw new Error('Invalid Idena Web App URL');
    if (makePostsWith === 'rpc') {
        const amount = txAmount.toNumber();
        let maxFee: Decimal;

        try {
            ({ maxFee } = await estimateContractCall(rpcClient, { from, contract: to, method, amount, args }));
        } catch (error) {
            return { error: error instanceof Error ? error.message : String(error) };
        }

        const response = await rpcClient('contract_call', [
            {
                from,
                contract: to,
                method,
                amount,
                args,
                maxFee: maxFee.toFixed(),
            }
        ]);
        return response.error ? { error: response.error.message || String(response.error) } : {};
    }

    // The Idena App's transaction is usually built with the restricted node, which has no dry run.
    const maxFeeResult = await getMaxFee(rpcClient, {
        from,
        to,
        type: transactionType.CallContractTx,
        amount: txAmount.toNumber(),
        payload,
    });

    const { maxFeeDna } = calculateMaxFee(maxFeeResult, inputPostLength);

    if (makePostsWith === 'idena-app') {
        const { nonce, epoch } = await getNonceAndEpoch(rpcClient, from);

        const txHex = getCallTransaction(to, txAmount, nonce, epoch, maxFeeDna, payload);
        // Signed and mined, it proves this browser's user owns the address (moderator verification).
        recordBuiltTransaction(from, txHex);

        const dnaLink = new URL(`${appUrl}/dna/raw`);
        dnaLink.searchParams.set('tx', txHex);
        dnaLink.searchParams.set('callback_format', 'html');
        dnaLink.searchParams.set('callback_url', `${callbackUrl}?method=${method}`);
        window.open(dnaLink.toString(), '_blank', 'noopener');
    }

    return {};
};

export const getNonceAndEpoch = async (rpcClient: RpcClient, address: string) => {
    const responses = await Promise.all([rpcClient('dna_getBalance', [address]), rpcClient('dna_epoch', [])]);

    const { result: getBalanceResult } = responses[0];
    const { result: epochResult } = responses[1];

    return { nonce: getBalanceResult.mempoolNonce + 1, epoch: epochResult.epoch as number };
};

export const storeFileToIpfs = async (rpcClient: RpcClient, bytes: Uint8Array, address: string) => {
    const fileHexData = toHexString(bytes);

    const { result: cid } = await rpcClient('ipfs_add', [fileHexData, true], true);

    if (!cid) {
        return;
    };

    const { nonce, epoch } = await getNonceAndEpoch(rpcClient, address);
    const { result: storeToIpfsResult } = await rpcClient('dna_storeToIpfs', [{ cid, nonce, epoch }]);

    if (!storeToIpfsResult) return;

    return `ipfs://${cid}`;
};

export const getPostIdFromChannelId = (timestamp: number, channelId: string, discussPrefix: string, contractAddress?: string) => {
    const { postIdPrefix } = getContractEra(timestamp, contractAddress);
    const discussionPostIdRaw = channelId.split(discussPrefix)[1];
    return prefixContractPostId(discussionPostIdRaw, postIdPrefix);
};

export const getNewPostLatestActivity = (
    isRecurseForward: boolean,
    newPost: Post,
    postsRef: React.RefObject<Record<string, Post>>,
    postLatestActivityRef: React.RefObject<Record<string, number>>,
) => {
    const newPostLatestActivity: Record<string, number> = {};

    if (isRecurseForward) {
        let loopPost: Post | undefined = newPost;

        while (loopPost) {
            newPostLatestActivity[loopPost!.postId] = newPost!.timestamp;

            const replyToPostId: string = loopPost!.replyToPostId;
            const postLevel = loopPost!.postLevel;

            if (replyToPostId) {
                loopPost = postsRef.current[replyToPostId];
            } else if (postLevel === 'Comment') {
                const discussionPostId = loopPost!.channelPostId as string;
                loopPost = postsRef.current[discussionPostId];
            } else {
                loopPost = undefined;
            }
        }
    } else {
        let newTimestamp = postLatestActivityRef.current[newPost!.postId] ?? newPost!.timestamp;
        postLatestActivityRef.current[newPost!.postId] = newTimestamp;

        const replyToPostId = newPost!.replyToPostId;
        const postLevel = newPost!.postLevel;

        if (replyToPostId) {
            newTimestamp = (postLatestActivityRef.current[replyToPostId] ?? 0) > newTimestamp ? postLatestActivityRef.current[replyToPostId] : newTimestamp;
            newPostLatestActivity[replyToPostId] = newTimestamp;
        } else if (postLevel === 'Comment') {
            const discussionPostId = newPost!.channelPostId;
            newTimestamp = (postLatestActivityRef.current[discussionPostId] ?? 0) > newTimestamp ? postLatestActivityRef.current[discussionPostId] : newTimestamp;
            newPostLatestActivity[discussionPostId] = newTimestamp;
        }
    }

    return newPostLatestActivity;
};

export const resolveNewTextForPosts = async (
    textPromises: MessagePromise[],
    postsRef: React.RefObject<Record<string, Post>>,
    cacheEnabled = true,
) => {
    const texts = await Promise.all(textPromises);
    for (let index = 0; index < texts.length; index++) {
        const { id, ...messagesPropsWithoutId } = texts[index];
        const updatedPost = { ...postsRef!.current[id], ...messagesPropsWithoutId, messageResolved: true };
        if (cacheEnabled) await cachePost(updatedPost as Post);
        postsRef!.current = { ...postsRef!.current, [id]: updatedPost };
    }
};

export const resolveNewTextForMessages = async (
    textPromises: MessagePromise[],
    postersAddress: string,
    encryptedPrivateKey: string,
    password: string,
    messagesRef: React.RefObject<Record<string, Message>>,
    cacheEnabled = true,
) => {
    const texts = await Promise.all(textPromises);
    for (let index = 0; index < texts.length; index++) {
        const { id, ...messagesPropsWithoutId } = texts[index];
        const updatedMessage = { ...messagesRef!.current[id], ...messagesPropsWithoutId, messageResolved: true };
        if (cacheEnabled) await cacheMessage(updatedMessage, postersAddress, encryptedPrivateKey, password);
        messagesRef!.current = { ...messagesRef!.current, [id]: updatedMessage };
    }
};

export const resolveNewMediaForPosts = async (
    mediaPromises: PostMediaPromise[],
    postsRef: React.RefObject<Record<string, Post>>,
    cacheEnabled = true,
) => {
    const media = await Promise.all(mediaPromises);
    for (let index = 0; index < media.length; index++) {
        const { id, mediaItems } = media[index];
        // The fields of a post cached before posts could hold several media go: mediaItems replaces them.
        const updatedPost: Post = { ...postsRef!.current[id], image: undefined, video: undefined, audio: undefined, cid: undefined, mediaItems, mediaResolved: true };
        if (cacheEnabled) await cachePost(updatedPost);
        postsRef!.current = { ...postsRef!.current, [id]: updatedPost };
    }
};

export const resolveNewMediaForMessages = async (
    mediaPromises: MediaPromise[],
    postersAddress: string,
    encryptedPrivateKey: string,
    password: string,
    messagesRef: React.RefObject<Record<string, Message>>,
    cacheEnabled = true,
) => {
    const media = await Promise.all(mediaPromises);
    for (let index = 0; index < media.length; index++) {
        const { id, ...messagesPropsWithoutId } = media[index];
        const updatedMessage = { ...messagesRef!.current[id], ...messagesPropsWithoutId, mediaResolved: true };
        if (cacheEnabled) await cacheMessage(updatedMessage, postersAddress, encryptedPrivateKey, password);
        messagesRef!.current = { ...messagesRef!.current, [id]: updatedMessage };
    }
};

export const getPubKeyWithIdenaIndexerApi = async (indexerApiUrl: string, address: string) => {
    let pubKey = '';
    const limit = 100;
    let continuationToken = '';
    let txHash;

    outerLoop: do {
        const { result: getAddressTxsResult, error: getAddressTxsError, continuationToken: continuationTokenCurrent } = await getAddressTxsWithIdenaIndexerApi(indexerApiUrl, address, limit, continuationToken);

        if (!getAddressTxsError && getAddressTxsResult?.length) {
            for (let index = 0; index < getAddressTxsResult.length; index++) {
                const tx = getAddressTxsResult[index];
                if (tx.from.toLowerCase() === address.toLowerCase()) {
                    txHash = tx.hash;
                    break outerLoop;
                }
            }
        } else {
            break;
        }

        continuationToken = continuationTokenCurrent ?? '';

    } while (continuationToken);

    if (txHash) {
        const { result: getRawTxResult, error: getRawTxError } = await getRawTxWithIdenaIndexerApi(indexerApiUrl, txHash);

        if (!getRawTxError && getRawTxResult) {
            try {
                pubKey = extractSenderInfoFromRawTx(getRawTxResult).pubKey ?? '';
            } catch (error) {
                // do nothing
            }
        }
    }

    return pubKey;
};

export const getPubKeyWithRpc = async (rpcClient: RpcClient, address: string) => {
    let pubKey = '';
    const count = 100;
    let token;
    let txHash;
    let blockHash;

    outerLoop: do {
        const { result: getTransactionsResult, error: getTransactionsError } = await rpcClient('bcn_transactions', [{ address, count, ...(token && { token }) }], true);

        if (!getTransactionsError && getTransactionsResult.transactions?.length) {
            for (let index = 0; index < getTransactionsResult.transactions.length; index++) {
                const tx = getTransactionsResult.transactions[index];
                if (tx.from.toLowerCase() === address.toLowerCase()) {
                    txHash = tx.hash;
                    blockHash = tx.blockHash;
                    break outerLoop;
                }
            }
        } else {
            break;
        }

        token = getTransactionsResult.token;

    } while (token);

    let ipfsCid;
    let txIndex;
    let blockBodyData;

    if (txHash && blockHash) {
        const { result: getBlockResult, error: getBlockError } = await rpcClient('bcn_block', [blockHash], true);

        if (!getBlockError && getBlockResult) {
            ipfsCid = getBlockResult.ipfsCid;
            txIndex = getBlockResult.transactions.findIndex((item: string) => item === txHash);
        }

        if (ipfsCid && txIndex > -1) {
            ({ result: blockBodyData } = await rpcClient('ipfs_get', [ipfsCid], true));
        }

        if (blockBodyData) {
            const transaction = decodeBlockBodyTransactions(blockBodyData)[txIndex];
            const senderInfo = transaction ? extractSenderInfoFromRawTx(transaction.toHex()) : undefined;
            pubKey = senderInfo?.pubKey ?? '';
        }
    }

    return pubKey;
};

// Keep the v12.4 public API spelling while preserving compatibility with the
// existing IdenaAI callers that use the historical PubKey form.
export const getPubkeyWithIdenaIndexerApi = getPubKeyWithIdenaIndexerApi;
export const getPubkeyWithRpc = getPubKeyWithRpc;
export const encryptRecipientsMessage = async (
    postersAddress: string,
    recipients: string[],
    inputText: string,
    textPassword: string,
    media: string[],
    mediaType: string[],
    mediaPassword: string,
    encryptedPrivateKey: string,
    password: string,
    postersRef: React.RefObject<Record<string, Poster>>,
    replyToMessageId?: string,
) => {
    // [participants, channelId, message, textPassword (AES-GCM encryption), replyToMessageId, media, mediaType, mediaPassword (AES-GCM encryption), tags]
    const rawMessage = JSON.stringify([[postersAddress.toLowerCase(), ...recipients], '', inputText, textPassword, replyToMessageId ?? '', media, mediaType, mediaPassword, []]);
    const rawMessageHash = keccak256(rawMessage);

    const { encryptedMessage, encodedMessage } = await encryptTextWithPrivateKey(rawMessage, encryptedPrivateKey, password);

    const message = [encryptedMessage];

    for (let index = 0; index < recipients.length; index++) {
        const recipient = recipients[index];
        const recipientDetails = postersRef.current[recipient];

        const recipientEncryptedMessage = await encrypt(hexToUint8Array(recipientDetails.pubkey), encodedMessage);
        // @ts-ignore: Uint8Array.toBase64 not recognized yet
        const recipientSerializedEncryptedMessage = recipientEncryptedMessage.toBase64();

        message.push(recipientSerializedEncryptedMessage);
    }

    return { message, rawMessageHash };
};

export const encryptTextWithPrivateKey = async (text: string, encryptedPrivateKey: string, password: string) => {
    const encodedMessage = new TextEncoder().encode(text);
    const keyData = new Uint8Array(sha3_256.array(password));
    const myPrivateKey = await decryptAESGCM(encryptedPrivateKey, keyData);
    const { pubKey: myPubkey } = extractPubKeyAddressFromPrivateKey(myPrivateKey);
    const myEncryptedMessage = await encrypt(hexToUint8Array(myPubkey), encodedMessage);
    // @ts-ignore: Uint8Array.toBase64 not recognized yet
    return { encryptedMessage: myEncryptedMessage.toBase64(), encodedMessage };
};

export const decryptTextWithPrivateKey = async (text: string, encryptedPrivateKey: string, password: string) => {
    const keyData = new Uint8Array(sha3_256.array(password));
    const myPrivateKey = await decryptAESGCM(encryptedPrivateKey, keyData);
    const myPrivateKeyBytes = hexToUint8Array(myPrivateKey);
    // @ts-ignore: Uint8Array.fromBase64 not recognized yet
    const encryptedMessage = Uint8Array.fromBase64(text);
    const myMessageDecrypted = await decrypt(myPrivateKeyBytes, encryptedMessage);
    return (new TextDecoder()).decode(myMessageDecrypted);
};
