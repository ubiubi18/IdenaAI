import { useEffect, useReducer, useRef, useState } from 'react';
import Modal from 'react-modal';
import { sendPendingMessage, stageMessageFile, type PreparedMessage } from './logic/pendingMessages';
import { hexToUint8Array } from 'idena-sdk-js-lite';
import { keccak256, sha3_256 } from 'js-sha3';
import { encrypt } from 'eciesjs';
import { type MediaItem, type Message, type Post, type Poster, type PostTips, type Tip, breakingChanges, copyMessageTx, copyPostTx, deOrphanReplyPosts, getBlockAtWithIdenaIndexerApi, getLastBlockWithIdenaIndexerApi, getNewPostLatestActivity, getNewPost, getPastTxsWithIdenaIndexerApi, getPubKeyWithIdenaIndexerApi, getPubKeyWithRpc, getRpcClient, getblockTxsWithIdenaIndexerApi, hasRetryableMediaError, hasRetryablePostMediaError, processMessage, processTip, resolveNewTextForPosts, resolveNewMediaForPosts, resolveNewTextForMessages, resolveNewMediaForMessages, saveReplyPostId, storeFileToIpfs, submitMessage, submitPost, submitSendTip, prepareMediaAttachment, IndexerRateLimitedError, getTxEventsWithIdenaIndexerApi, getMedia, getPostMedia, getMessage, getPosterPromise, getTxWithIdenaIndexerApi, type PostMediaPromise, type RpcClient } from './logic/asyncUtils';
import { decryptAESGCM, encryptAESGCM, extractPubKeyAddressFromPrivateKey, filterIndexerApiBalanceUpdates, filterTransactionsByCutoffTimestamp, getNextContract, getPostActivities, getPostActivityKey, getInlineMediaBytes, getTextAndMediaForPost, getTimestampFromIndexerApi, isObjectEmpty, isValidLowerCaseAddress, str2bytes } from './logic/utils';
import { createDesktopMessageCryptoClient, createDesktopRpcClient, installDesktopBootstrapListener, isEmbeddedDesktopFrame, readDesktopBootstrap, type DesktopBootstrap } from './logic/desktopBootstrap';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { defaultProfileActivity, type BrowserStateHistorySettings, type Conversation, type EventTransaction, type ModerationRequest, type MouseEventLocal, type PostActivityItem, type PostFinderTransaction, type PostMediaAttachment, type ProfileActivity, type TransactionCached } from './App.exports';
import { AppContext, type AppContextValue } from './AppContext';
import ModalLikesTipsComponent from './components/ModalLikesTipsComponent';
import ModalSendTipComponent from './components/ModalSendTipComponent';
import ModalAddMediaComponent from './components/ModalAddMediaComponent';
import ModalRpcMakePostComponent from './components/ModalRpcMakePostComponent';
import ModalExpandImageComponent from './components/ModalExpandImageComponent';
import MenuComponent from './components/MenuComponent';
import { CloseIcon } from './components/icons';
import { getSocialContractById, normalizeSocialChannelIdForContract, normalizeSocialPostIdForContract, SOCIAL_CONTRACTS, SOCIAL_CONTRACT_CURRENT, type SocialContractId } from './logic/socialContracts';
import ModalRpcSendMessageComponent from './components/ModalRpcSendMessageComponent';
import ModalSubmitPubKeyComponent from './components/ModalSubmitPubKeyComponent';
import ModalEditProfileComponent from './components/ModalEditProfileComponent';
import { sendProfileCall, type PreparedProfileCall } from './logic/profileEdit';
import DesktopNavigation from './components/DesktopNavigation';
import { getDirectDeliverySendError, parseDirectDelivery } from './logic/directDelivery';
import ScanBlocksComponent from './components/ScanBlocksComponent';
import ScrollToTopButtonComponent from './components/ScrollToTopButtonComponent';
import { getMediaKind, getMediaNoun, MAX_POST_MEDIA_ITEMS } from './logic/media';
import { estimatePostCost, type PostCost } from './logic/postCost';
import { loadPostsCache } from './logic/postsStore';
import { loadTipsCache } from './logic/tipsStore';
import { loadMessagesCache } from './logic/messagesStore';
import { loadPostersCache } from './logic/postersStore';
import { cachePostActivity } from './logic/postActivityStore';
import { cacheMessageReadStatus } from './logic/messageReadStatusStore';
import { persistentCacheEnabled } from './logic/contentCachePolicy';
import { defaultWebAppUrl, normalizeWebAppUrl } from './logic/webAppUrl';
import { cacheIgnore, loadIgnoresCache, type IgnoreItem } from './logic/ignoreStore';
import { addBlocksCapturedRange, clearBlocksCapturedRange, getBlocksCapturedRange, getBlocksCapturedRangeOverlapping } from './logic/blocksCapturedStore';
import { BLOCKS_CAPTURED_RANGE_STORE, getDb, IGNORES_STORE, MESSAGES_STORE, POSTERS_STORE, POSTS_STORE, TIPS_STORE } from './logic/db';
import { getModeratorRole, getPostHiddenStatus, getVouchesGiven, moderationConfig, type ModeratorRole } from './logic/moderation';
import { sendModerationCall, type PreparedModerationCall } from './logic/moderationActions';
import { checkWitnesses, forgetOtherVerification, readWitnessVerification } from './logic/moderatorVerification';
import { loadModeration, pruneConfirmedTransactions, refreshModerationEpoch, syncModeration, syncModerationReports } from './logic/moderationSync';
import { countNewReportGroups } from './logic/moderationReports';
import ModalModerationComponent from './components/ModalModerationComponent';
import ModalVerifyModeratorComponent from './components/ModalVerifyModeratorComponent';

const socialBaseUrl = new URL('./', window.location.href);
const officialIndexerApiUrl = 'https://api.idena.io';

const initialDesktopBootstrap = readDesktopBootstrap();
const defaultNodeUrl = 'http://localhost:9119';
const defaultNodeApiKey = '';
const initIndexerApiUrl = officialIndexerApiUrl;
const contractAddressCurrent = SOCIAL_CONTRACT_CURRENT.address;
const contractAddress5 = getSocialContractById('v11').address;
const contractAddress4 = getSocialContractById('v10').address;
const contractAddress3 = getSocialContractById('v9').address;
const contractAddress2 = getSocialContractById('v5').address;
const contractAddress1 = getSocialContractById('v1').address;
const firstBlock = 10135627;
const makePostMethod = 'makePost';
const sendTipMethod = 'sendTip';
const sendMessageMethod = 'sendMessage';
const allMethods = [makePostMethod, sendTipMethod, sendMessageMethod];
const thisChannelId = '';
const discussPrefix = 'discuss:';
const messagePrefix = 'message:';
const zeroAddress = '0x0000000000000000000000000000000000000000';
const callbackUrl = new URL('confirm-tx.html', socialBaseUrl).toString();
const termsOfServiceUrl = new URL('terms-of-service.html', socialBaseUrl).toString();
const attributionsUrl = new URL('attributions.html', socialBaseUrl).toString();

const POLLING_INTERVAL = 10000;
const SCANNING_INTERVAL = 10;
const SCANNING_INTERVAL_MESSAGES = 1000;
const SCAN_PAST_POSTS_TTL = 1 * 60;
const INDEXER_API_ITEMS_LIMIT = 20;
const SET_NEW_POSTS_ADDED_DELAY = 20;
const SUBMITTING_POST_INTERVAL = 2000;
const MODERATION_RETRY_MS = 10_000;
const MAX_POST_MEDIA_BYTES = 900_000;
const MAX_POST_MEDIA_BYTES_WEBAPP = 1024 * 5;
const contentCacheScopeKey = 'idena.social.content-cache-scope.v1';
const MAX_PICKED_MEDIA_BYTES = 10_000_000;

const toIndexerApiError = (error: unknown) => error instanceof IndexerRateLimitedError ? 'indexer api rate limited' : 'indexer api unavailable';

const getMediaTooLargeMessage = (file: File) =>
    `900 KB is the maximum size. This ${getMediaNoun(file.type)} is ${Math.ceil(file.size / 1000)} KB.`;

const clearContentCaches = async () => {
    const db = await getDb();
    if (!db) return false;
    const stores = [POSTS_STORE, TIPS_STORE, POSTERS_STORE, IGNORES_STORE, MESSAGES_STORE, BLOCKS_CAPTURED_RANGE_STORE] as const;
    const tx = db.transaction(stores, 'readwrite');
    await Promise.all(stores.map(store => tx.objectStore(store).clear()));
    await tx.done;
    return true;
};

const readLocalStorage = (key: string) => {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
};

const writeLocalStorage = (key: string, value: string) => {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // The desktop iframe intentionally stays sandboxed. Storage may be
        // unavailable there; bootstrap state is enough for embedded mode.
    }
};

const sensitiveBrowserStorageKeys = [
    'nodeKey',
    'saveEncryptedKey',
    'encryptedPrivateKey',
    'savePassword',
    'password',
];

const resettableBrowserStorageKeys = [
    'nodeUrl',
    'makePostsWith',
    'postersAddress',
    'findPostsWith',
    'findPastPostsWith',
    'indexerApiUrl',
    'webAppUrl',
    'theme',
    ...sensitiveBrowserStorageKeys,
];

sensitiveBrowserStorageKeys.forEach(key => {
    try {
        window.localStorage.removeItem(key);
        window.sessionStorage.removeItem(key);
    } catch {
        // Storage may be unavailable inside the sandboxed desktop frame.
    }
});

const initSettings = {
    nodeUrl: initialDesktopBootstrap.nodeUrl || readLocalStorage('nodeUrl') || defaultNodeUrl,
    nodeKey: defaultNodeApiKey,
    sendingTxs: initialDesktopBootstrap.embeddedMode === 'desktop-onchain' ? 'rpc' : readLocalStorage('makePostsWith') || 'rpc',
    webAppUrl: initialDesktopBootstrap.embeddedMode === 'desktop-onchain' ? defaultWebAppUrl : normalizeWebAppUrl(readLocalStorage('webAppUrl') || '') || defaultWebAppUrl,
    postersAddress: readLocalStorage('postersAddress') || zeroAddress,
    findingPastPosts: initialDesktopBootstrap.findingPastPosts || readLocalStorage('findPostsWith') || readLocalStorage('findPastPostsWith') || 'rpc',
    indexerApiUrl: initialDesktopBootstrap.indexerApiUrl || readLocalStorage('indexerApiUrl') || initIndexerApiUrl,
    encryptedPrivateKey: '',
    password: '',
};

const DEBUG = false;

if (!DEBUG) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
}

const modalClassNames = {
    overlay: 'fixed inset-0 z-50 bg-[rgba(91,112,131,0.4)]',
    content: 'absolute inset-0 overflow-y-auto overscroll-contain scrollbar-thin bg-canvas outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[90vh] sm:max-w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl',
};

type FlashNotice = {
    type: 'error' | 'warning' | 'success';
    text: string;
};

Modal.setAppElement('#root');

function App() {
    const [desktopBootstrap, setDesktopBootstrap] = useState<DesktopBootstrap>(initialDesktopBootstrap);
    const [desktopBootstrapReady, setDesktopBootstrapReady] = useState<boolean>(
        !isEmbeddedDesktopFrame() || Object.keys(initialDesktopBootstrap).length > 0,
    );
    const isDesktopOnchainMode = desktopBootstrap.embeddedMode === 'desktop-onchain';
    const hostMessageCryptoEnabled = isDesktopOnchainMode && desktopBootstrap.messageCrypto === 'host-v1';

    const location = useLocation();
    const navigate = useNavigate();

    const { key: locationKey, pathname } = location;

    const [nodeAvailable, setNodeAvailable] = useState<boolean>(true);
    const nodeAvailableRef = useRef(nodeAvailable);
    const rpcClientRef = useRef(undefined as undefined | RpcClient);
    const rpcInitRef = useRef<{ generation: number, timer: ReturnType<typeof setTimeout> | null }>({ generation: 0, timer: null });
    const messageCryptoClientRef = useRef(undefined as undefined | ReturnType<typeof createDesktopMessageCryptoClient>);
    const decryptMessageWithDesktopHost = async (payload: {
        txHash: string;
        messageHash: string;
        senderCiphertext: string;
        recipientCiphertext: string;
        ciphertexts: string[];
    }) => {
        const response = await messageCryptoClientRef.current?.({
            operation: 'decrypt-message',
            address: postersAddressRef.current,
            ...payload,
        });

        if (!response?.result?.plaintext || !response.result.role) {
            throw new Error(response?.error?.message || 'Desktop message decryption unavailable');
        }

        return {
            plaintext: response.result.plaintext,
            role: response.result.role,
            ciphertextIndexes: response.result.ciphertextIndexes,
        };
    };
    const [viewOnlyNode, setViewOnlyNode] = useState<boolean>(false);
    const [nodeKeyAddress, setNodeKeyAddress] = useState('');
    const [inputNodeApplied, setInputNodeApplied] = useState<boolean>(desktopBootstrapReady);
    const [inputPostersAddress, setInputPostersAddress] = useState<string>(initSettings.postersAddress);
    const [inputPostersAddressApplied, setInputPostersAddressApplied] = useState<boolean>(true);
    const [inputNodeUrl, setInputNodeUrl] = useState<string>(initSettings.nodeUrl);
    const [inputNodeKey, setInputNodeKey] = useState<string>(initSettings.nodeKey);
    const [appliedNodeUrl, setAppliedNodeUrl] = useState<string>(initSettings.nodeUrl);
    const [postersAddress, setPostersAddress] = useState<string>(initSettings.postersAddress);
    const postersAddressRef = useRef<string>(postersAddress);
    const [postersAddressInvalid, setPostersAddressInvalid] = useState<boolean>(false);
    const postersAddressInvalidRef = useRef<boolean>(postersAddressInvalid);
    const [inputSendingTxs, setInputSendingTxs] = useState<string>(initSettings.sendingTxs);
    const [webAppUrl, setWebAppUrl] = useState<string>(initSettings.webAppUrl);
    const [inputCredentialsApplied, setInputCredentialsApplied] = useState<boolean>(true);
    const [credentialsInvalid, setCredentialsInvalid] = useState<string>('Invalid key or password');
    const [messageSettingsInvalid, setMessageSettingsInvalid] = useState<boolean>(true);
    const [encryptedPrivateKey, setEncryptedPrivateKey] = useState<string>(initSettings.encryptedPrivateKey);
    const [password, setPassword] = useState<string>(initSettings.password);
    const [advancedContractControlsOpen, setAdvancedContractControlsOpen] = useState<boolean>(false);
    const [legacyContractRiskAccepted, setLegacyContractRiskAccepted] = useState<boolean>(false);
    const [inputSocialContractId, setInputSocialContractId] = useState<SocialContractId>(SOCIAL_CONTRACT_CURRENT.id);
    const [activeSocialContractId, setActiveSocialContractId] = useState<SocialContractId>(SOCIAL_CONTRACT_CURRENT.id);
    const activeSocialContract = getSocialContractById(activeSocialContractId);
    const activeContractAddress = activeSocialContract.address;
    // v13 cache entries lack chain/reorg provenance and can mis-tag historical
    // contract transactions. Keep persisted content out of the IdenaAI bundle.
    const [latestPosts, setLatestPosts] = useState<string[]>([]);
    const [latestActivity, setLatestActivity] = useState<string[]>([]);
    const postsRef = useRef({} as Record<string, Post>);
    const postersRef = useRef({} as Record<string, Poster>);
    const [initialBlock, setInitialBlock] = useState<number>(0);
    const [initialBlockTimestamp, setInitialBlockTimestamp] = useState<number>(0);
    const [pastBlockCaptured, setPastBlockCaptured] = useState<number>(0);
    const pastBlockCapturedRef = useRef(pastBlockCaptured);
    const partialPastBlockCapturedRef = useRef({ lastBlockHeight: 0, lastValidTxHash: '' });
    const [currentBlockCaptured, setCurrentBlockCaptured] = useState<number>(0);
    const currentBlockCapturedRef = useRef(currentBlockCaptured);
    const [scanningPastBlocks, setScanningPastBlocks] = useState<boolean>(false);
    const scanningPastBlocksRef = useRef(scanningPastBlocks);
    const [inputFindingPastPosts, setInputFindingPastPosts] = useState<string>(initSettings.findingPastPosts);
    const inputFindingPastPostsRef = useRef(inputFindingPastPosts);
    const [noMorePastBlocks, setNoMorePastBlocks] = useState<boolean>(false);
    const [indexerApiUrl, setIdenaIndexerApiUrl] = useState<string>(initSettings.indexerApiUrl);
    const indexerApiUrlRef = useRef(indexerApiUrl);
    const [indexerApiUrlInvalid, setIdenaIndexerApiUrlInvalid] = useState<boolean>(false);
    const indexerApiUrlInvalidRef = useRef(indexerApiUrlInvalid);
    const [inputIdenaIndexerApiUrl, setInputIdenaIndexerApiUrl] = useState<string>(initSettings.indexerApiUrl);
    const [inputIdenaIndexerApiUrlApplied, setInputIdenaIndexerApiUrlApplied] = useState<boolean>(true);
    const replyPostsTreeRef = useRef({} as Record<string, string>);
    const deOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const forwardOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const backwardOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const continuationTokenRef = useRef(undefined as undefined | string);
    const pastContractAddressRef = useRef(contractAddressCurrent);
    const [submitting, setSubmitting] = useState<boolean>(false);
    const [submittingPost, setSubmittingPost] = useState<string>('');
    const [submittingLike, setSubmittingLike] = useState<string>('');
    const [submittingTip, setSubmittingTip] = useState<string>('');
    const [submittingMessage, setSubmittingMessage] = useState<string>('');
    const messageSendInFlightRef = useRef(false);
    const [inputPostDisabled, setInputPostDisabled] = useState<boolean>(false);
    const browserStateHistoryRef = useRef<Record<string, BrowserStateHistorySettings>>({});
    const postMediaAttachmentsRef = useRef<Record<string, PostMediaAttachment[] | undefined>>({});
    const copyTxHandlerEnabledRef = useRef<boolean>(true);
    const tipsRef = useRef<Record<string, Tip>>({});
    const postTipsRef = useRef<Record<string, PostTips>>({});
    const [idenaWalletBalance, setIdenaWalletBalance] = useState<string>('0');
    const postLatestActivityRef = useRef({} as Record<string, number>);
    const latestMessagesForwardQueueRef = useRef([] as (EventTransaction | TransactionCached)[]);
    const latestMessagesBackwardQueueRef = useRef([] as (EventTransaction | TransactionCached)[]);
    const [latestConversationActivity, setLatestConversationActivity] = useState<string[]>([]);
    const conversationsRef = useRef<Record<string, Conversation>>({});
    const messagesRef = useRef<Record<string, Message>>({});
    const profileActivityRef = useRef<Record<string, ProfileActivity>>({});
    const postActivityRef = useRef<Map<string, PostActivityItem>>(new Map());
    const activityOwnerRef = useRef(postersAddress.toLowerCase());
    const [unreadPostActivities, setUnreadPostActivities] = useState(0);
    const unreadPostActivityThisVisitRef = useRef<Set<string>>(new Set());
    const messageReadStatusRef = useRef<Map<string, boolean>>(new Map());
    const [unreadMessages, setUnreadMessages] = useState(0);
    const unreadMessagesThisVisitRef = useRef<Map<string, string>>(new Map());
    const prevPathnameRef = useRef(pathname);

    // indexeddb cache of posts, posters, tips, messages
    const [cacheLoaded, setCacheLoaded] = useState<boolean>(false);
    const cachedPostsRef = useRef<Record<string, Post>>({});
    const cachedTipsRef = useRef<Record<string, Tip>>({});
    const cachedIgnoresRef = useRef<Record<string, IgnoreItem>>({});
    const [messagesCacheLoaded, setMessagesCacheLoaded] = useState<boolean>(false);
    const cachedMessagesRef = useRef<Record<string, Message>>({});
    const cacheReadyRef = useRef(false);
    const scanGenerationRef = useRef(0);
    const canUseCache = () => persistentCacheEnabled && cacheReadyRef.current;

    // modals
    const [modalOpen, setModalOpen] = useState<string>('');
    const [messageFeeQuote, setMessageFeeQuote] = useState<{maxFee: string, remainingUploads: number} | null>(null);
    const messageFeeResolveRef = useRef<((accepted: boolean) => void) | null>(null);
    const finishMessageFeeConfirmation = (accepted: boolean) => {
        messageFeeResolveRef.current?.(accepted);
        messageFeeResolveRef.current = null;
        setMessageFeeQuote(null);
        setModalOpen('');
    };
    const confirmMessageFee = (maxFee: string, remainingUploads: number) => new Promise<boolean>(resolve => {
        messageFeeResolveRef.current = resolve;
        setMessageFeeQuote({maxFee, remainingUploads});
        setModalOpen('messageFee');
    });
    const modalLikePostsRef = useRef<Array<Post | Message>>([]);
    const modalTipsRef = useRef<Tip[]>([]);
    const modalSendTipRef = useRef<{ location: string, postId: string }>(undefined);
    const modalAddMediaRef = useRef<string>('');
    const modalRpcMakePostRef = useRef<{ location: string, replyToPostId?: string, channelId?: string }>({ location: '' });
    const modalRpcSendMessageRef = useRef<{ location: string, recipients: string[], replyToMessageId?: string }>({ location: '', recipients: [] });
    const modalExpandImageRef = useRef<{ items: MediaItem[], index: number }>({ items: [], index: 0 });
    const modalSubmitPubKeyRef = useRef<{ address: string }>({ address: '' });
    const modalModerationRef = useRef<ModerationRequest>({ kind: 'moderate', address: '' });
    const modalLockedRef = useRef(false);
    const closeModal = () => {
        if (modalLockedRef.current) return;
        if (modalOpen === 'messageFee') finishMessageFeeConfirmation(false);
        else setModalOpen('');
    };
    const revealedPostIdsRef = useRef<Set<string>>(new Set());
    const witnessVerifiedRef = useRef(false);
    const moderatorRoleRef = useRef<ModeratorRole | undefined>(undefined);
    const [mainComposerCostEstimate, setMainComposerCostEstimate] = useState<PostCost | null>(null);
    const [mainComposerCostEstimateError, setMainComposerCostEstimateError] = useState<string>('');
    const [mainComposerCostEstimateLoading, setMainComposerCostEstimateLoading] = useState<boolean>(false);
    const [flashNotice, setFlashNotice] = useState<FlashNotice | null>(null);
    const flashNoticeTimeoutRef = useRef<number | undefined>(undefined);
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

    const clearFlashNotice = () => {
        if (flashNoticeTimeoutRef.current) {
            window.clearTimeout(flashNoticeTimeoutRef.current);
            flashNoticeTimeoutRef.current = undefined;
        }
        setFlashNotice(null);
    };

    const showFlashNotice = (type: FlashNotice['type'], text: string) => {
        if (flashNoticeTimeoutRef.current) {
            window.clearTimeout(flashNoticeTimeoutRef.current);
        }

        setFlashNotice({ type, text });
        flashNoticeTimeoutRef.current = window.setTimeout(() => {
            setFlashNotice(null);
            flashNoticeTimeoutRef.current = undefined;
        }, 8000);
    };

    const isSameAddress = (left?: string, right?: string) =>
        (left || '').toLowerCase() === (right || '').toLowerCase();

    const postTargetsActiveContract = (post?: Post) => {
        if (!post) {
            return true;
        }
        if (post.contractAddress) {
            return isSameAddress(post.contractAddress, activeContractAddress);
        }
        return isSameAddress(activeContractAddress, contractAddressCurrent) &&
            post.timestamp > breakingChanges.v12.timestamp;
    };

    const normalizePostIdForActiveContract = (postId?: string | null) =>
        normalizeSocialPostIdForContract(postId, activeContractAddress);

    const normalizeChannelIdForActiveContract = (channelId?: string | null) =>
        normalizeSocialChannelIdForContract(channelId, activeContractAddress);

    const handleApplySocialContract = () => {
        const nextContract = getSocialContractById(inputSocialContractId);

        if (nextContract.legacy && !legacyContractRiskAccepted) {
            showFlashNotice('warning', 'Tick the legacy contract acknowledgement before switching contract target.');
            return;
        }

        if (nextContract.id !== activeSocialContractId) {
            cacheReadyRef.current = false;
            scanGenerationRef.current++;
        }
        setActiveSocialContractId(nextContract.id);
        setMainComposerCostEstimate(null);
        setMainComposerCostEstimateError('');
        currentBlockCapturedRef.current = 0;
        setCurrentBlockCaptured(0);
        showFlashNotice(
            nextContract.legacy ? 'warning' : 'success',
            `idena.social calls now target ${nextContract.label}.`
        );
    };

    useEffect(() => {
        return installDesktopBootstrapListener((nextBootstrap) => {
            setDesktopBootstrap(nextBootstrap);
            setDesktopBootstrapReady(true);
        });
    }, []);

    useEffect(() => {
        return () => {
            if (flashNoticeTimeoutRef.current) {
                window.clearTimeout(flashNoticeTimeoutRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (!desktopBootstrapReady || !isDesktopOnchainMode) {
            return;
        }

        setInputNodeUrl(desktopBootstrap.nodeUrl || defaultNodeUrl);
        setInputNodeKey(defaultNodeApiKey);
        setInputSendingTxs('rpc');
        setInputFindingPastPosts(desktopBootstrap.findingPastPosts || 'rpc');
        setInputIdenaIndexerApiUrl(desktopBootstrap.indexerApiUrl || officialIndexerApiUrl);
        setInputIdenaIndexerApiUrlApplied(true);
        setInputNodeApplied(true);
    }, [desktopBootstrap, desktopBootstrapReady, isDesktopOnchainMode]);

    useEffect(() => {
        messageCryptoClientRef.current = hostMessageCryptoEnabled
            ? createDesktopMessageCryptoClient()
            : undefined;
    }, [hostMessageCryptoEnabled]);

    useEffect(() => {
        if (!hostMessageCryptoEnabled || !isValidLowerCaseAddress(postersAddress.toLowerCase())) {
            return;
        }

        let cancelled = false;
        (async () => {
            const response = await messageCryptoClientRef.current?.({
                operation: 'status',
                address: postersAddress,
            });
            if (!cancelled) {
                setCredentialsInvalid(response?.result?.available ? '' : response?.error?.message || 'Desktop messaging unavailable');
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [hostMessageCryptoEnabled, postersAddress]);

    // miscellaneous
    const [, forceUpdate] = useReducer(x => x + 1, 0);


    const setBrowserStateHistorySettings = (pageDomSetting: Partial<BrowserStateHistorySettings>, rerender?: boolean) => {
        browserStateHistoryRef.current = {
            ...browserStateHistoryRef.current,
            [locationKey]: {
                ...browserStateHistoryRef.current[locationKey] ?? {},
                ...pageDomSetting,
            }
        };

        rerender && forceUpdate();
    };

    const addPostActivity = async (activity: PostActivityItem, owner: string) => {
        if (owner.toLowerCase() !== postersAddressRef.current.toLowerCase()) return false;
        const key = getPostActivityKey(activity);
        if (postActivityRef.current.has(key)) return false;
        postActivityRef.current.set(key, activity);
        await cachePostActivity(activity, owner);
        return true;
    };

    const addUnreadMessage = async (messageId: string, owner: string) => {
        if (owner.toLowerCase() !== postersAddressRef.current.toLowerCase()) return false;
        if (messageReadStatusRef.current.has(messageId)) return false;
        messageReadStatusRef.current.set(messageId, false);
        await cacheMessageReadStatus(messageId, false, owner);
        return true;
    };

    useEffect(() => {
        const owner = postersAddress.toLowerCase();
        if (activityOwnerRef.current === owner) return;
        activityOwnerRef.current = owner;
        postActivityRef.current.clear();
        messageReadStatusRef.current.clear();
        unreadPostActivityThisVisitRef.current.clear();
        unreadMessagesThisVisitRef.current.clear();
        setUnreadPostActivities(0);
        setUnreadMessages(0);
    }, [postersAddress]);

    useEffect(() => {
        if (prevPathnameRef.current === '/postactivity' && pathname !== '/postactivity') {
            setUnreadPostActivities(count => Math.max(0, count - unreadPostActivityThisVisitRef.current.size));
            unreadPostActivityThisVisitRef.current.clear();
        }
        let readMessages = 0;
        unreadMessagesThisVisitRef.current.forEach((readOnPathname, messageId) => {
            if (readOnPathname !== pathname) {
                unreadMessagesThisVisitRef.current.delete(messageId);
                readMessages++;
            }
        });
        if (readMessages) setUnreadMessages(count => Math.max(0, count - readMessages));
        prevPathnameRef.current = pathname;
    }, [pathname]);

    const setRpcClient = (idenaNodeUrl: string, idenaNodeApiKey: string, setNodeAvailable: React.Dispatch<React.SetStateAction<boolean>>) => {
        const changingNode = appliedNodeUrl !== idenaNodeUrl;
        if (changingNode) {
            cacheReadyRef.current = false;
            scanGenerationRef.current++;
            setCacheLoaded(false);
            setMessagesCacheLoaded(false);
            postsRef.current = {};
            postersRef.current = {};
            tipsRef.current = {};
            postTipsRef.current = {};
            messagesRef.current = {};
            conversationsRef.current = {};
            latestMessagesForwardQueueRef.current = [];
            latestMessagesBackwardQueueRef.current = [];
            profileActivityRef.current = {};
            postActivityRef.current = new Map();
            messageReadStatusRef.current = new Map();
            unreadPostActivityThisVisitRef.current.clear();
            unreadMessagesThisVisitRef.current.clear();
            setUnreadPostActivities(0);
            setUnreadMessages(0);
            setLatestPosts([]);
            setLatestActivity([]);
            setLatestConversationActivity([]);
            currentBlockCapturedRef.current = 0;
            pastBlockCapturedRef.current = 0;
            partialPastBlockCapturedRef.current = { lastBlockHeight: 0, lastValidTxHash: '' };
            continuationTokenRef.current = undefined;
            pastContractAddressRef.current = contractAddressCurrent;
            setCurrentBlockCaptured(0);
            setPastBlockCaptured(0);
            setInitialBlock(0);
            setInitialBlockTimestamp(0);
            setScanningPastBlocks(false);
        }
        setAppliedNodeUrl(idenaNodeUrl);
        const generation = ++rpcInitRef.current.generation;
        if (rpcInitRef.current.timer) {
            clearTimeout(rpcInitRef.current.timer);
            rpcInitRef.current.timer = null;
        }
        const client = isDesktopOnchainMode
            ? createDesktopRpcClient(setNodeAvailable)
            : getRpcClient({ idenaNodeUrl, idenaNodeApiKey }, setNodeAvailable);
        rpcClientRef.current = client;
        let warnedSync = false;

        const initialize = async () => {
            const { result: syncingResult } = await client('bcn_syncing', []);
            if (generation !== rpcInitRef.current.generation) return;

            if (!syncingResult) {
                showFlashNotice('error', 'Your node has an issue. Please check the RPC URL or API key.');
                return;
            }
            if (syncingResult.syncing) {
                if (!warnedSync) {
                    showFlashNotice('warning', 'Your node is still syncing. Messaging will become available after synchronization.');
                    warnedSync = true;
                }
                rpcInitRef.current.timer = setTimeout(initialize, 3000);
                return;
            }

            writeLocalStorage('nodeUrl', idenaNodeUrl);

            if (!initialBlock || changingNode) {
                const { result: getLastBlockResult } = inputFindingPastPosts === 'indexer-api'
                    ? await getLastBlockWithIdenaIndexerApi(indexerApiUrl)
                    : await client('bcn_lastBlock', []);
                if (generation !== rpcInitRef.current.generation) return;
                const initialBlockTimestamp = inputFindingPastPosts === 'indexer-api'
                    ? getTimestampFromIndexerApi(getLastBlockResult?.timestamp)
                    : getLastBlockResult?.timestamp;
                setInitialBlock(getLastBlockResult?.height ?? 0);
                setInitialBlockTimestamp(initialBlockTimestamp ?? 0);
                setScanningPastBlocks(true);
            }

            const { result: getCoinbaseAddrResult } = await client('dna_getCoinbaseAddr', [], true);
            if (generation !== rpcInitRef.current.generation) return;

            if (getCoinbaseAddrResult) {
                setViewOnlyNode(false);
                setNodeKeyAddress(String(getCoinbaseAddrResult));
            } else {
                setViewOnlyNode(true);
                setNodeKeyAddress('');
            }

            if (inputSendingTxs === 'rpc') {
                setPostersAddress(getCoinbaseAddrResult || '');
            }

        };
        void initialize();
    };

    useEffect(() => () => {
        ++rpcInitRef.current.generation;
        if (rpcInitRef.current.timer) clearTimeout(rpcInitRef.current.timer);
    }, []);

    useEffect(() => {
        if (inputNodeApplied) {
            setRpcClient(inputNodeUrl, inputNodeKey, setNodeAvailable);
        }
    }, [inputNodeApplied, inputNodeUrl, inputNodeKey, isDesktopOnchainMode]);

    useEffect(() => {
        let cancelled = false;
        let moderationRetryTimer: ReturnType<typeof setTimeout> | undefined;
        cacheReadyRef.current = false;
        setCacheLoaded(false);
        setMessagesCacheLoaded(false);
        cachedPostsRef.current = {};
        cachedTipsRef.current = {};
        cachedIgnoresRef.current = {};
        cachedMessagesRef.current = {};

        if (!desktopBootstrapReady) return;

        const finishAfterModerationSync = async () => {
            if (!moderationConfig) {
                if (!cancelled) setCacheLoaded(true);
                return;
            }
            let moderationLoaded = false;
            const attempt = async () => {
                if (cancelled) return;
                try {
                    if (!moderationLoaded) {
                        await loadModeration();
                        moderationLoaded = true;
                    }
                    if (!rpcClientRef.current) throw new Error('RPC client unavailable');
                    const [{ error }] = await Promise.all([
                        syncModeration(indexerApiUrlRef.current),
                        refreshModerationEpoch(rpcClientRef.current),
                    ]);
                    if (error) throw error;
                    if (!cancelled) {
                        forceUpdate();
                        setCacheLoaded(true);
                    }
                } catch (error) {
                    console.error('Moderation synchronization failed', error);
                    if (!cancelled) moderationRetryTimer = setTimeout(attempt, MODERATION_RETRY_MS);
                }
            };
            await attempt();
        };

        if (!persistentCacheEnabled) {
            setMessagesCacheLoaded(true);
            void finishAfterModerationSync();
            return () => { cancelled = true; clearTimeout(moderationRetryTimer); };
        }

        (async () => {
            const scope = `${appliedNodeUrl.trim().toLowerCase()}|${contractAddressCurrent.toLowerCase()}`;
            if (readLocalStorage(contentCacheScopeKey) !== scope) {
                if (!await clearContentCaches()) {
                    if (!cancelled) void finishAfterModerationSync();
                    return;
                }
                writeLocalStorage(contentCacheScopeKey, scope);
            }
            const [cachedPosts, cachedTips, cachedPosters, cachedIgnores] = await Promise.all([
                loadPostsCache(), loadTipsCache(), loadPostersCache(), loadIgnoresCache(),
            ]);
            if (!cancelled) {
                cachedPostsRef.current = cachedPosts;
                cachedTipsRef.current = cachedTips;
                postersRef.current = { ...postersRef.current, ...cachedPosters };
                cachedIgnoresRef.current = cachedIgnores;
                cacheReadyRef.current = true;
                void finishAfterModerationSync();
            }
        })().catch(() => {
            if (!cancelled) void finishAfterModerationSync();
        });

        return () => { cancelled = true; clearTimeout(moderationRetryTimer); };
    }, [appliedNodeUrl, activeSocialContractId, desktopBootstrapReady, persistentCacheEnabled]);

    // Revealed hidden posts don't stay open: navigating away hides them again.
    useEffect(() => {
        revealedPostIdsRef.current = new Set();
    }, [pathname]);

    // A proof made for another address doesn't carry over.
    useEffect(() => {
        forgetOtherVerification(postersAddress);
        witnessVerifiedRef.current = false;
    }, [postersAddress]);

    useEffect(() => {
        if (!cacheLoaded) return;
        if (!canUseCache() || hostMessageCryptoEnabled) {
            cachedMessagesRef.current = {};
            setMessagesCacheLoaded(true);
            return;
        }

        if (nodeAvailable && !credentialsInvalid && !(inputSendingTxs === 'rpc' && viewOnlyNode)) {
            loadMessagesCache(postersAddress, encryptedPrivateKey, password).then((cachedMessages) => {
                cachedMessagesRef.current = { ...cachedMessagesRef.current, ...cachedMessages };
                setMessagesCacheLoaded(true);
            });
        }
    }, [postersAddress, nodeAvailable, inputSendingTxs, credentialsInvalid, viewOnlyNode, encryptedPrivateKey, password, hostMessageCryptoEnabled, cacheLoaded, persistentCacheEnabled]);

    useEffect(() => {
        if (inputPostersAddressApplied && inputSendingTxs === 'idena-app') {
            setPostersAddress(inputPostersAddress);
            writeLocalStorage('postersAddress', inputPostersAddress);

            if (inputPostersAddress === zeroAddress) {
                setPostersAddressInvalid(true);
            } else {
                (async function() {
                    const { result: getBalanceResult } = await rpcClientRef.current!('dna_getBalance', [inputPostersAddress]);

                    if (!getBalanceResult) {
                        setPostersAddressInvalid(true);
                    } else {
                        if (Number(getBalanceResult.balance) === 0) {
                            showFlashNotice('warning', 'Your address has no iDNA. Posting will fail until it is funded.');
                        }
                        setIdenaWalletBalance(getBalanceResult.balance);
                        setPostersAddressInvalid(false);
                    }
                })();
            }
        }
    }, [inputPostersAddressApplied]);

    useEffect(() => {
        if (inputIdenaIndexerApiUrlApplied && inputFindingPastPosts === 'indexer-api') {
            setIdenaIndexerApiUrl(inputIdenaIndexerApiUrl);
            writeLocalStorage('indexerApiUrl', inputIdenaIndexerApiUrl);

            (async function() {
                const { result, error } = await getPastTxsWithIdenaIndexerApi(inputIdenaIndexerApiUrl, contractAddressCurrent, 1);

                if (!error && result?.length === 1 && result?.[0]?.contractAddress === contractAddressCurrent) {
                    setIdenaIndexerApiUrlInvalid(false);
                } else {
                    setIdenaIndexerApiUrlInvalid(true);
                }
            })();
        }
    }, [inputIdenaIndexerApiUrlApplied]);

    useEffect(() => {
        if (
            !nodeAvailable ||
            !!credentialsInvalid ||
            inputSendingTxs === 'rpc' && viewOnlyNode
        ) {
            setMessageSettingsInvalid(true);
        } else {
            setMessageSettingsInvalid(false);
        }
    }, [nodeAvailable, inputSendingTxs, credentialsInvalid, viewOnlyNode]);

    useEffect(() => {
        nodeAvailableRef.current = nodeAvailable;
    }, [nodeAvailable]);

    useEffect(() => {
        currentBlockCapturedRef.current = currentBlockCaptured;
    }, [currentBlockCaptured]);

    useEffect(() => {
        scanningPastBlocksRef.current = scanningPastBlocks;
    }, [scanningPastBlocks]);

    useEffect(() => {
        pastBlockCapturedRef.current = pastBlockCaptured;
    }, [pastBlockCaptured]);

    useEffect(() => {
        inputFindingPastPostsRef.current = inputFindingPastPosts;
    }, [inputFindingPastPosts]);

    useEffect(() => {
        indexerApiUrlRef.current = indexerApiUrl;
    }, [indexerApiUrl]);

    useEffect(() => {
        indexerApiUrlInvalidRef.current = indexerApiUrlInvalid;
    }, [indexerApiUrlInvalid]);

    useEffect(() => {
        postersAddressRef.current = postersAddress;
    }, [postersAddress]);

    useEffect(() => {
        postersAddressInvalidRef.current = postersAddressInvalid;
    }, [postersAddressInvalid]);

    type RecurseForward = () => Promise<void>;
    useEffect(() => {
        let recurseForwardIntervalId: NodeJS.Timeout | undefined;

        if (inputNodeApplied && initialBlock && nodeAvailable && cacheLoaded) {
            if (isDesktopOnchainMode) {
                setCurrentBlockCaptured(initialBlock);
                return undefined;
            }
            let cancelled = false;
            (async function recurseForward() {
                if (!cancelled && nodeAvailableRef.current) {
                    const recurseDirection = 'forward';
                    const contentSource = inputFindingPastPostsRef.current === 'rpc' ? 'rpc' : 'indexer-api';
                    const pendingBlock = currentBlockCapturedRef.current ? currentBlockCapturedRef.current + 1 : initialBlock;
                    const contractAddress = activeContractAddress;
                    recurseForwardIntervalId = setTimeout(postScannerFactory(recurseDirection, contentSource, recurseForward, setCurrentBlockCaptured, currentBlockCapturedRef, contractAddress, pendingBlock), POLLING_INTERVAL);
                }
            } as RecurseForward)();

            return () => {
                cancelled = true;
                if (recurseForwardIntervalId) clearTimeout(recurseForwardIntervalId);
            };
        } else {
            recurseForwardIntervalId && clearTimeout(recurseForwardIntervalId);
        }
    }, [inputNodeApplied, initialBlock, nodeAvailable, cacheLoaded, activeContractAddress, isDesktopOnchainMode]);

    type RecurseBackward = (time: number) => Promise<void>;
    useEffect(() => {
        let recurseBackwardIntervalId: NodeJS.Timeout | undefined;

        if (inputNodeApplied && scanningPastBlocks && initialBlock && initialBlockTimestamp && nodeAvailable && cacheLoaded) {
            const timeNow = Math.floor(Date.now() / 1000);
            const ttl = timeNow + SCAN_PAST_POSTS_TTL;
            let cancelled = false;

            (async function recurseBackward(time: number) {
                if (cancelled) return;
                if (scanningPastBlocksRef.current && nodeAvailableRef.current && time < ttl) {
                    const recurseDirection = 'backward';
                    const contentSource = inputFindingPastPostsRef.current === 'rpc' ? 'rpc' : 'indexer-api';
                    const contractAddress = pastContractAddressRef!.current;
                    const pendingBlock = pastBlockCapturedRef.current ? (partialPastBlockCapturedRef.current?.lastBlockHeight || pastBlockCapturedRef.current - 1) : initialBlock;
                    recurseBackwardIntervalId = setTimeout(postScannerFactory(recurseDirection, contentSource, recurseBackward, setPastBlockCaptured, pastBlockCapturedRef, contractAddress, pendingBlock), SCANNING_INTERVAL);
                } else {
                    setScanningPastBlocks(false);
                }
            } as RecurseBackward)(timeNow);

            return () => {
                cancelled = true;
                if (recurseBackwardIntervalId) clearTimeout(recurseBackwardIntervalId);
            };
        } else {
            recurseBackwardIntervalId && clearInterval(recurseBackwardIntervalId);
        }
    }, [inputNodeApplied, scanningPastBlocks, initialBlock, initialBlockTimestamp, nodeAvailable, cacheLoaded]);

    // Keep hidden content out of the media fetch queue. When a ban is lifted,
    // fetch unresolved content in bounded batches without restarting a scan.
    const resolvingUnhiddenPostsRef = useRef(false);
    const resolveUnhiddenPostsAgainRef = useRef(false);
    const resolveUnhiddenPosts = async () => {
        if (resolvingUnhiddenPostsRef.current) {
            resolveUnhiddenPostsAgainRef.current = true;
            return;
        }
        resolvingUnhiddenPostsRef.current = true;
        try {
            do {
                resolveUnhiddenPostsAgainRef.current = false;
                const unresolvedPosts = Object.values(postsRef.current).filter((post) =>
                    post?.postId && !getPostHiddenStatus(post) && ((post.message && !post.messageResolved) || (post.media && !post.mediaResolved)));

                for (let start = 0; start < unresolvedPosts.length; start += INDEXER_API_ITEMS_LIMIT) {
                    const batch = unresolvedPosts.slice(start, start + INDEXER_API_ITEMS_LIMIT);
                    const settledTexts = await Promise.allSettled(batch.filter((post) => post.message && !post.messageResolved).map((post) => getMessage(post.postId, post.message, rpcClientRef.current!)));
                    const settledMedia = await Promise.allSettled(batch.filter((post) => post.media && !post.mediaResolved).map((post) => getPostMedia(post.postId, post.media, post.mediaType, rpcClientRef.current!)));
                    await resolveNewTextForPosts(settledTexts.flatMap((result) => result.status === 'fulfilled' ? [Promise.resolve(result.value)] : []), postsRef, canUseCache());
                    await resolveNewMediaForPosts(settledMedia.flatMap((result) => result.status === 'fulfilled' ? [Promise.resolve(result.value)] : []), postsRef, canUseCache());
                    forceUpdate();
                }
            } while (resolveUnhiddenPostsAgainRef.current);
        } finally {
            resolvingUnhiddenPostsRef.current = false;
        }
    };

    useEffect(() => {
        const address = postersAddress.toLowerCase();
        if (!moderationConfig || !cacheLoaded || !rpcClientRef.current || address === zeroAddress) return;
        const result = getPosterPromise(address, postersRef, inputFindingPastPostsRef.current === 'indexer-api', rpcClientRef.current, indexerApiUrlRef, canUseCache());
        if (result instanceof Promise) void result.then(() => forceUpdate());
    }, [postersAddress, cacheLoaded]);

    useEffect(() => {
        if (!moderationConfig || !cacheLoaded) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            try {
                if (!rpcClientRef.current) throw new Error('RPC client unavailable');
                const [{ changed, error }, epochChanged] = await Promise.all([
                    syncModeration(indexerApiUrlRef.current),
                    refreshModerationEpoch(rpcClientRef.current),
                ]);
                if (error) throw error;
                const pruned = pruneConfirmedTransactions();
                if (!cancelled && (changed || epochChanged || pruned)) {
                    forceUpdate();
                    void resolveUnhiddenPosts();
                }
                if (!cancelled && await syncModerationReports(indexerApiUrlRef.current, postersAddressRef.current, !!moderatorRoleRef.current)) {
                    forceUpdate();
                }
                if (!cancelled && moderatorRoleRef.current && !witnessVerifiedRef.current && !isDesktopOnchainMode &&
                    await checkWitnesses(indexerApiUrlRef.current, postersAddressRef.current)) {
                    witnessVerifiedRef.current = true;
                    forceUpdate();
                }
            } catch (error) {
                console.error('Moderation polling failed', error);
            } finally {
                if (!cancelled) timer = setTimeout(poll, POLLING_INTERVAL);
            }
        };
        void poll();
        return () => { cancelled = true; clearTimeout(timer); };
    }, [cacheLoaded, isDesktopOnchainMode]);

    const handleInputSendingTxsToggle = (event: React.ChangeEvent<HTMLInputElement>) => {
        if (isDesktopOnchainMode) return;
        setInputSendingTxs(event.target.value);

        writeLocalStorage('makePostsWith', event.target.value);

        if (event.target.value === 'rpc') {
            setInputPostersAddress('');
            setPostersAddressInvalid(false);
            setRpcClient(inputNodeUrl, inputNodeKey, setNodeAvailable);
        }

        if (event.target.value === 'idena-app') {
            if (postersAddress) {
                setInputPostersAddress(postersAddress);
                setPostersAddressInvalid(false);
                writeLocalStorage('postersAddress', postersAddress);
            } else {
                setInputPostersAddress(zeroAddress);
                setPostersAddress(zeroAddress);
                setPostersAddressInvalid(true);
            }
        }
    };

    const handleInputFindingPastPostsToggle = (event: React.ChangeEvent<HTMLInputElement>) => {
        setInputFindingPastPosts(event.target.value);
        writeLocalStorage('findPostsWith', event.target.value);

        if (event.target.value === 'rpc') {
            setIdenaIndexerApiUrl('');
            setIdenaIndexerApiUrlInvalid(false);
        }

        if (event.target.value === 'indexer-api') {
            if (indexerApiUrl) {
                setIdenaIndexerApiUrl(indexerApiUrl);
                setPostersAddressInvalid(false);
                writeLocalStorage('indexerApiUrl', indexerApiUrl);
            } else {
                setInputIdenaIndexerApiUrl(initIndexerApiUrl);
                setIdenaIndexerApiUrl(initIndexerApiUrl);
            }

            clearBlocksCapturedRange().then(() => navigate(0));
        }
    };

    const postScannerFactory = (
        recurseDirection: string,
        contentSource: string,
        recurse: RecurseForward | RecurseBackward,
        setBlockCaptured: React.Dispatch<React.SetStateAction<number>>,
        blockCapturedRef: React.RefObject<number>,
        contractAddress: string,
        pendingBlock?: number,
    ) => {
        const scanGeneration = scanGenerationRef.current;
        const isRecurseForward = recurseDirection === 'forward';
        const isContentSourceRpc = contentSource === 'rpc';

        const isRecurseForwardWithRpcOnly = isRecurseForward && isContentSourceRpc;
        const isRecurseForwardWithIndexerApi = isRecurseForward && !isContentSourceRpc;
        const isRecurseBackwardWithRpcOnly = !isRecurseForward && isContentSourceRpc;
        const isRecurseBackwardWithIndexerApi = !isRecurseForward && !isContentSourceRpc;

        // The ref is updated for immediate effect, the state is updated for the rerender.
        const setBlockCapturedRefState = (block: number) => {
            blockCapturedRef.current = block;
            setBlockCaptured(block);
        };

        return async function postFinder() {
            if (scanGeneration !== scanGenerationRef.current) return;
            const address = postersAddressRef.current;
            // The backward indexer scan advances its page cursor before fetching the page's details: kept to rewind it if they fail.
            const pageCursor = isRecurseBackwardWithIndexerApi ? { contract: pastContractAddressRef.current, continuationToken: continuationTokenRef.current } : undefined;

            try {

                let transactions: (PostFinderTransaction & { contractAddress?: string })[] = [];

                let cachedEndBlockHeight;

                if (isRecurseForwardWithRpcOnly || isRecurseBackwardWithRpcOnly) {
                    const cachedRange = canUseCache() && isRecurseBackwardWithRpcOnly && await getBlocksCapturedRange(pendingBlock!);
                    if (cachedRange) {
                        cachedEndBlockHeight = cachedRange.end_block_height;
                        transactions = cachedRange.transactions
                            .map(transaction => {
                                const [ txHash, timestampStr ] = transaction.split('-');
                                return { txHash, timestamp: parseInt(timestampStr) };
                            })
                            .filter((item) => item.timestamp < initialBlockTimestamp);
                    } else if (canUseCache() && isRecurseBackwardWithRpcOnly && pendingBlock === initialBlock) {
                        // Note that recurse forward starts at the initial block. We also start recurse backward at initial block for the opportunity to capture a cached range (if existing).
                        throw 'no transactions';
                    } else {
                        const { result: getBlockByHeightResult, error } = await rpcClientRef.current!('bcn_blockAt', [pendingBlock!]);

                        if (error) {
                            throw 'rpc unavailable';
                        }

                        if (getBlockByHeightResult === null) {
                            throw 'no block';
                        }

                        if (getBlockByHeightResult.transactions === null) {
                            setBlockCapturedRefState(pendingBlock!);

                            if (isRecurseBackwardWithRpcOnly) {
                                if (getBlockByHeightResult.timestamp < breakingChanges.v5.timestamp) {
                                    pastContractAddressRef!.current = contractAddress1;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v9.timestamp) {
                                    pastContractAddressRef!.current = contractAddress2;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v10.timestamp) {
                                    pastContractAddressRef!.current = contractAddress3;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v11.timestamp) {
                                    pastContractAddressRef!.current = contractAddress4;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v12.timestamp) {
                                    pastContractAddressRef!.current = contractAddress5;
                                }
                            }
                            throw 'no transactions';
                        }

                        if (typeof getBlockByHeightResult.timestamp !== 'number') throw 'rpc unavailable';
                        transactions = getBlockByHeightResult.transactions.map((txHash: string) => ({ txHash, timestamp: getBlockByHeightResult.timestamp as number, blockHeight: getBlockByHeightResult.height, contractAddress }));
                    }
                } else if (isRecurseForwardWithIndexerApi) {
                    const { result: getBlockByHeightResult, error: getBlockByHeightError } = await getBlockAtWithIdenaIndexerApi(indexerApiUrl, pendingBlock!);

                    if (getBlockByHeightError && getBlockByHeightError?.message !== 'no data found') {
                        throw toIndexerApiError(getBlockByHeightError);
                    }

                    if (getBlockByHeightError?.message === 'no data found') {
                        throw 'no block';
                    }

                    if (getBlockByHeightResult.txCount === 0) {
                        setBlockCapturedRefState(pendingBlock!);
                        throw 'no transactions';
                    }

                    const { result: getblockTxsResult, error: getblockTxsError } = await getblockTxsWithIdenaIndexerApi(indexerApiUrl, pendingBlock!);

                    if (getblockTxsError) {
                        throw toIndexerApiError(getblockTxsError);
                    }

                    transactions = getblockTxsResult
                        ?.filter((transaction: any) => transaction.type === 'CallContract' && allMethods.includes(transaction.txReceipt?.method) && transaction.to === contractAddress && transaction.txReceipt?.success === true)
                        .map((transaction: any) => {
                            const timestamp = getTimestampFromIndexerApi(transaction.timestamp);
                            if (typeof timestamp !== 'number') throw 'indexer api unavailable';
                            return { txHash: transaction.hash, timestamp, blockHeight: pendingBlock, contractAddress };
                        })
                    ?? [];
                } else if (isRecurseBackwardWithIndexerApi) {
                    if (continuationTokenRef!.current === 'finished processing') {
                        throw 'no more transactions';
                    }

                    const lastBlockHeight = partialPastBlockCapturedRef.current?.lastBlockHeight;
                    const cachedRange = canUseCache() && lastBlockHeight ? await getBlocksCapturedRangeOverlapping(partialPastBlockCapturedRef.current?.lastBlockHeight) : undefined;
                    let cachedRangeInvalidated = false;

                    if (cachedRange) {
                        const txIndexStart = cachedRange.transactions.findIndex((item) => item.startsWith(partialPastBlockCapturedRef.current.lastValidTxHash));
                        const txsRemaining = txIndexStart >= 0 ? cachedRange.transactions.slice(txIndexStart + 1) : [];

                        if (txsRemaining.length < INDEXER_API_ITEMS_LIMIT) {
                            cachedRangeInvalidated = true;
                        } else {
                            const continuationDetails = cachedRange.indexer_api_continuation_details!;

                            const rawTransactions = [ ...txsRemaining, ...continuationDetails.nextBlockTransactions ];

                            transactions = rawTransactions
                                .map((item: string) => {
                                    const [ txHash, timestampStr ] = item.split('-');
                                    return { txHash, timestamp: parseInt(timestampStr), contractAddress: continuationDetails.contract };
                                })
                                .filter((item) => item.timestamp < initialBlockTimestamp);

                            pastContractAddressRef!.current = continuationDetails.contract;
                            continuationTokenRef!.current = continuationDetails.continuationToken;
                        }
                    }

                    if (!cachedRange || cachedRangeInvalidated) {
                        const queriedContractAddress = pastContractAddressRef!.current;
                        const { result, continuationToken, error } = await getPastTxsWithIdenaIndexerApi(indexerApiUrl, queriedContractAddress, INDEXER_API_ITEMS_LIMIT, continuationTokenRef!.current);

                        if (error) {
                            throw toIndexerApiError(error);
                        }

                        const filteredBalanceUpdates = result
                            ? filterIndexerApiBalanceUpdates(result, allMethods).filter((transaction): transaction is PostFinderTransaction => typeof transaction.timestamp === 'number')
                            : [];

                        transactions = filterTransactionsByCutoffTimestamp(
                            pastContractAddressRef!.current,
                            filteredBalanceUpdates,
                            [
                                { contract: contractAddressCurrent, timestamp: initialBlockTimestamp },
                                { contract: contractAddress5, timestamp: breakingChanges.v12.timestamp },
                                { contract: contractAddress4, timestamp: breakingChanges.v11.timestamp },
                                { contract: contractAddress3, timestamp: breakingChanges.v10.timestamp },
                                { contract: contractAddress2, timestamp: breakingChanges.v9.timestamp },
                                { contract: contractAddress1, timestamp: breakingChanges.v5.timestamp },
                            ],
                        ).filter((transaction): transaction is PostFinderTransaction => typeof transaction.timestamp === 'number')
                            .map((transaction) => ({ ...transaction, contractAddress: queriedContractAddress }));

                        if (continuationToken) {
                            continuationTokenRef!.current = continuationToken;
                        } else {
                            const nextContract = getNextContract(
                                pastContractAddressRef!.current,
                                [
                                    contractAddressCurrent,
                                    contractAddress5,
                                    contractAddress4,
                                    contractAddress3,
                                    contractAddress2,
                                    contractAddress1,
                                ]
                            );

                            if (nextContract) {
                                pastContractAddressRef!.current = nextContract;
                                continuationTokenRef!.current = undefined;
                            } else {
                                continuationTokenRef!.current = 'finished processing';
                            }
                        }
                    }

                } else {
                    throw 'this should not happen';
                }

                const transactionsWithDetailsPromises = [];

                for (let index = 0; index < transactions.length; index++) {
                    const transaction = transactions[index];

                    if (canUseCache() && cachedIgnoresRef.current[transaction.txHash]) {
                        continue;
                    } else if (canUseCache() && cachedPostsRef.current[transaction.txHash]) {
                        const cachedItem = cachedPostsRef.current[transaction.txHash];
                        const item = {
                            txHash: cachedItem.txHash,
                            timestamp: cachedItem.timestamp,
                            method: makePostMethod,
                            blockHeight: transaction.blockHeight,
                            cachedItem,
                        };
                        transactionsWithDetailsPromises.push(item);
                    } else if (canUseCache() && cachedTipsRef.current[transaction.txHash]) {
                        const cachedItem = cachedTipsRef.current[transaction.txHash];
                        const item = {
                            txHash: cachedItem.txHash,
                            timestamp: cachedItem.timestamp,
                            method: sendTipMethod,
                            blockHeight: transaction.blockHeight,
                            cachedItem,
                        };
                        transactionsWithDetailsPromises.push(item);
                    } else if (canUseCache() && cachedMessagesRef.current[transaction.txHash]) {
                        const cachedItem = cachedMessagesRef.current[transaction.txHash];
                        const item = {
                            txHash: cachedItem.txHash,
                            timestamp: cachedItem.timestamp,
                            method: sendMessageMethod,
                            blockHeight: transaction.blockHeight,
                            cachedItem,
                        };
                        transactionsWithDetailsPromises.push(item);
                    } else if (isContentSourceRpc) {
                        const promisedItem = rpcClientRef.current!('bcn_txReceipt', [transaction.txHash]).then(receipt => {
                            const conditional = (receipt.error && (() => { throw 'rpc unavailable'; })()) ||
                                receipt.result &&
                                receipt.result.success === true &&
                                receipt.result.contract === contractAddress.toLowerCase() &&
                                allMethods.includes(receipt.result.method);
                            if (!conditional) {
                                return;
                            }
                            return {
                                eventArgs: receipt.result.events?.[0]?.args,
                                eventArgs2nd: receipt.result.events?.[1]?.args,
                                method: receipt.result.method,
                                txHash: transaction.txHash,
                                timestamp: transaction.timestamp,
                                blockHeight: transaction.blockHeight,
                                contractAddress: transaction.contractAddress ?? contractAddress,
                            };
                        });
                        transactionsWithDetailsPromises.push(promisedItem);
                    } else {
                        const promisedItem = getTxEventsWithIdenaIndexerApi(indexerApiUrl, transaction.txHash, 10).then(receipt => {
                            const conditional = (receipt.error && (() => { throw toIndexerApiError(receipt.error); })()) || receipt.result;
                            if (!conditional) {
                                return;
                            }
                            return {
                                eventArgs: receipt.result?.[0]?.data,
                                eventArgs2nd: receipt.result?.[1]?.data,
                                method: receipt.result?.[0]?.eventName,
                                txHash: transaction.txHash,
                                timestamp: transaction.timestamp,
                                blockHeight: transaction.blockHeight,
                                contractAddress: transaction.contractAddress ?? contractAddress,
                            };
                        });
                        transactionsWithDetailsPromises.push(promisedItem);
                    }
                }

                const transactionsWithDetails: (EventTransaction | TransactionCached)[] = (await Promise.all(transactionsWithDetailsPromises)).filter(item => !!item);
                if (scanGeneration !== scanGenerationRef.current) return;

                const newLatestPosts: string[] = [];

                const posterPromises = [];
                const messagePromises = [];
                const mediaPromises: PostMediaPromise[] = [];

                let transactionsAccepted: (EventTransaction | TransactionCached)[] = [];

                for (let index = 0; index < transactionsWithDetails.length; index++) {
                    const transaction = transactionsWithDetails[index];
                    const cachedTx = (transaction as TransactionCached).cachedItem;

                    if ([sendTipMethod].includes(transaction.method)) {

                        const { newTip, continued } = cachedTx ? { newTip: (cachedTx as Tip) } : await processTip(transaction as EventTransaction, tipsRef, canUseCache());

                        if (continued) {
                            if (continued === 'already-captured') {
                                transactionsAccepted = [ ...transactionsAccepted, transaction ];
                            } else {
                                if (canUseCache()) await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                            }
                            continue;
                        }

                        transactionsAccepted = [ ...transactionsAccepted, transaction ];

                        const posterPromise = getPosterPromise(
                            newTip!.tipper,
                            postersRef,
                            inputFindingPastPostsRef.current === 'indexer-api',
                            rpcClientRef.current!,
                            indexerApiUrlRef,
                            canUseCache(),
                        );

                        const existingPostTips = postTipsRef.current[newTip!.postId];

                        const updatedPostTips: PostTips = {
                            postId: newTip!.postId,
                            totalAmount: (existingPostTips?.totalAmount ?? 0) + newTip!.amount,
                            tips: isRecurseForward ? [ newTip!.txHash, ...(existingPostTips?.tips ?? []) ] : [ ...(existingPostTips?.tips ?? []), newTip!.txHash ],
                        };

                        tipsRef.current = { ...tipsRef.current, [newTip!.txHash]: newTip! };
                        postTipsRef.current = { ...postTipsRef.current, [newTip!.postId]: updatedPostTips! };

                        posterPromise && posterPromises.push(posterPromise);

                        // transient Post representation of a Tip
                        const newPost = {
                            postId: newTip!.txHash,
                            replyToPostId: newTip!.postId,
                            timestamp: newTip!.timestamp,
                            contractAddress: 'contractAddress' in transaction ? transaction.contractAddress : contractAddress,
                        } as Post;

                        const newPostLatestActivity = getNewPostLatestActivity(
                            isRecurseForward,
                            newPost!,
                            postsRef,
                            postLatestActivityRef,
                        );

                        postLatestActivityRef.current = { ...postLatestActivityRef.current, ...newPostLatestActivity };

                        const profileActivity = { ...(profileActivityRef.current[newTip!.tipper] ?? defaultProfileActivity) };
                        profileActivity.tips = isRecurseForward ? [`${newTip!.postId}|${newTip!.txHash}`, ...profileActivity.tips] : [...profileActivity.tips, `${newTip!.postId}|${newTip!.txHash}`];
                        profileActivityRef.current[newTip!.tipper] = profileActivity;

                        if (postsRef.current[newTip!.postId!]?.poster === postersAddress.toLowerCase()) {
                            const activity: PostActivityItem = { timestamp: newTip!.timestamp, postId: newTip!.postId, type: 'tip', read: !isRecurseForward, tipTxHash: newTip!.txHash };
                            if (await addPostActivity(activity, postersAddress) && isRecurseForward) setUnreadPostActivities(count => count + 1);
                        }

                        continue;
                    }

                    if ([sendMessageMethod].includes(transaction.method)) {
                        if (transaction.timestamp > breakingChanges.v12.timestamp) {
                            if (isRecurseForward) {
                                latestMessagesForwardQueueRef.current = [ ...latestMessagesForwardQueueRef.current, transaction ];
                            } else {
                                latestMessagesBackwardQueueRef.current = [ ...latestMessagesBackwardQueueRef.current, transaction ];
                            }
                        } else {
                            if (canUseCache()) await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                        }

                        transactionsAccepted = [ ...transactionsAccepted, transaction ];

                        continue;
                    }

                    const {
                        newPost,
                        continued,
                    } = cachedTx ? { newPost: (cachedTx as Post) } : await getNewPost(
                        transaction as EventTransaction,
                        thisChannelId,
                        discussPrefix,
                        postsRef,
                        canUseCache(),
                    );

                    if (continued) {
                        if (continued === 'already-captured') {
                            transactionsAccepted = [ ...transactionsAccepted, transaction ];
                        } else {
                            if (canUseCache()) await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                        }
                        continue;
                    }

                    transactionsAccepted = [ ...transactionsAccepted, transaction ];

                    // Hidden posts' text and media aren't fetched, so viewers' browsers don't download or keep them.
                    const postHidden = !!getPostHiddenStatus(newPost!);
                    const messagePromise = !postHidden && newPost!.message && !newPost!.messageResolved && getMessage(newPost!.postId, newPost!.message, rpcClientRef.current!);
                    const mediaPromise = !postHidden && newPost!.media && !newPost!.mediaResolved && getPostMedia(newPost!.postId, newPost!.media, newPost!.mediaType, rpcClientRef.current!);

                    const posterPromise = getPosterPromise(
                        newPost!.poster,
                        postersRef,
                        inputFindingPastPostsRef.current === 'indexer-api',
                        rpcClientRef.current!,
                        indexerApiUrlRef,
                        canUseCache(),
                    );

                    posterPromise && posterPromises.push(posterPromise);
                    messagePromise && messagePromises.push(messagePromise);
                    mediaPromise && mediaPromises.push(mediaPromise);

                    if (newPost!.postLevel === 'Post') {
                        newLatestPosts.push(newPost!.postId);
                    }

                    if (!postHidden || newPost!.postLevel === 'Post') {
                        const newPostLatestActivity = getNewPostLatestActivity(
                            isRecurseForward,
                            newPost!,
                            postsRef,
                            postLatestActivityRef,
                        );

                        postLatestActivityRef.current = { ...postLatestActivityRef.current, ...newPostLatestActivity };
                    }

                    const newPosts = { [newPost!.postId]: newPost as Post };

                    const newReplyPosts: Record<string, string> = {};
                    const newForwardOrphanedReplyPosts: Record<string, string> = {};
                    const newBackwardOrphanedReplyPosts: Record<string, string> = {};
                    const newDeOrphanedReplyPosts: Record<string, string> = {};

                    const updatedDeorphanedPosts: Record<string, Post> = {};

                    if (newPost!.postLevel === 'Comment') {
                        const discussionPostId = newPost!.channelPostId;
                        const discussionPost = postsRef.current[discussionPostId];
                        const orphaned = !discussionPost || discussionPost.orphaned;

                        const channelId = discussPrefix + discussionPostId;
                        postsRef.current = { ...postsRef.current, [channelId]: { orphaned } as Post };

                        const replyToPost = postsRef.current[channelId];

                        saveReplyPostId(
                            newPost!.postId,
                            channelId,
                            replyToPost,
                            isRecurseForward,
                            replyPostsTreeRef.current,
                            forwardOrphanedReplyPostsTreeRef.current,
                            backwardOrphanedReplyPostsTreeRef.current,
                            newReplyPosts,
                            newForwardOrphanedReplyPosts,
                            newBackwardOrphanedReplyPosts,
                        );

                        if (!isObjectEmpty(newForwardOrphanedReplyPosts) || !isObjectEmpty(newBackwardOrphanedReplyPosts)) {
                            newPost!.orphaned = true;
                        }
                    } else {
                        const replyToPost = postsRef.current[newPost!.replyToPostId];

                        saveReplyPostId(
                            newPost!.postId,
                            newPost!.replyToPostId,
                            replyToPost,
                            isRecurseForward,
                            replyPostsTreeRef.current,
                            forwardOrphanedReplyPostsTreeRef.current,
                            backwardOrphanedReplyPostsTreeRef.current,
                            newReplyPosts,
                            newForwardOrphanedReplyPosts,
                            newBackwardOrphanedReplyPosts,
                        );

                        if (!isObjectEmpty(newForwardOrphanedReplyPosts) || !isObjectEmpty(newBackwardOrphanedReplyPosts)) {
                            newPost!.orphaned = true;
                        }

                        deOrphanReplyPosts(
                            newPost!.postId,
                            newPost!,
                            forwardOrphanedReplyPostsTreeRef.current,
                            backwardOrphanedReplyPostsTreeRef.current,
                            postsRef.current,
                            newForwardOrphanedReplyPosts,
                            newBackwardOrphanedReplyPosts,
                            newDeOrphanedReplyPosts,
                            updatedDeorphanedPosts,
                        );

                        deOrphanReplyPosts(
                            discussPrefix + newPost!.postId,
                            newPost!,
                            forwardOrphanedReplyPostsTreeRef.current,
                            backwardOrphanedReplyPostsTreeRef.current,
                            postsRef.current,
                            newForwardOrphanedReplyPosts,
                            newBackwardOrphanedReplyPosts,
                            newDeOrphanedReplyPosts,
                            updatedDeorphanedPosts,
                        );
                    }

                    postsRef.current = { ...postsRef.current, ...updatedDeorphanedPosts, ...newPosts };
                    replyPostsTreeRef.current = { ...replyPostsTreeRef.current, ...newReplyPosts };
                    deOrphanedReplyPostsTreeRef.current = { ...deOrphanedReplyPostsTreeRef.current, ...newDeOrphanedReplyPosts };
                    forwardOrphanedReplyPostsTreeRef.current = { ...forwardOrphanedReplyPostsTreeRef.current, ...newForwardOrphanedReplyPosts };
                    backwardOrphanedReplyPostsTreeRef.current = { ...backwardOrphanedReplyPostsTreeRef.current, ...newBackwardOrphanedReplyPosts };

                    const profileActivity = { ...(profileActivityRef.current[newPost!.poster] ?? defaultProfileActivity) };
                    if (newPost!.isLike) {
                        profileActivity.likes = isRecurseForward ? [newPost!.postId, ...profileActivity.likes] : [...profileActivity.likes, newPost!.postId];
                    }
                    if (newPost!.postLevel === 'Comment' && !newPost!.isLike) {
                        profileActivity.comments = isRecurseForward ? [newPost!.postId, ...profileActivity.comments] : [...profileActivity.comments, newPost!.postId];
                    }
                    if (newPost!.postLevel === 'Reply' && !newPost!.isLike) {
                        profileActivity.replies = isRecurseForward ? [newPost!.postId, ...profileActivity.replies] : [...profileActivity.replies, newPost!.postId];
                    }
                    if (newPost!.postLevel === 'Post' && !newPost!.isLike) {
                        profileActivity.posts = isRecurseForward ? [newPost!.postId, ...profileActivity.posts] : [...profileActivity.posts, newPost!.postId];
                    }
                    if (newPost!.media) {
                        profileActivity.media = isRecurseForward ? [newPost!.postId, ...profileActivity.media] : [...profileActivity.media, newPost!.postId];
                    }
                    profileActivityRef.current[newPost!.poster] = profileActivity;


                    let newPostActivities: PostActivityItem[] = [];

                    if (newPost!.poster === address.toLowerCase()) {
                        const postTips = postTipsRef.current[newPost!.postId];

                        if (postTips) {
                            const tips = postTips.tips;

                            for (let index = 0; index < tips.length; index++) {
                                const tip = tipsRef.current[tips[index]];
                                newPostActivities = [ ...newPostActivities, { timestamp: tip.timestamp, postId: tip.postId, type: 'tip', read: false, tipTxHash: tip.txHash } ];
                            }
                        }
                    }

                    if (!newPost!.orphaned) {
                        newPostActivities = [ ...newPostActivities, ...getPostActivities(newPost!, address, postsRef) ];
                    }

                    const updatedDeorphanedPostsArray = Object.keys(updatedDeorphanedPosts);
                    for (let index = 0; index < updatedDeorphanedPostsArray.length; index++) {
                        const post = updatedDeorphanedPosts[updatedDeorphanedPostsArray[index]];
                        newPostActivities = post ? [ ...newPostActivities, ...getPostActivities(post, address, postsRef) ] : newPostActivities;
                    }

                    for (const activity of newPostActivities) {
                        if (await addPostActivity({ ...activity, read: !isRecurseForward }, postersAddress) && isRecurseForward) {
                            setUnreadPostActivities(count => count + 1);
                        }
                    }
                }

                await Promise.all(posterPromises);
                await resolveNewTextForPosts(messagePromises, postsRef, canUseCache());
                await resolveNewMediaForPosts(mediaPromises, postsRef, canUseCache());
                if (scanGeneration !== scanGenerationRef.current) return;

                setLatestPosts((currentLatestPosts) => {
                    const latestPostsUpdated = isRecurseForward ? [...newLatestPosts!, ...currentLatestPosts] : [...currentLatestPosts, ...newLatestPosts!];

                    setLatestActivity(() => {
                        const latestActivityUpdated = latestPostsUpdated
                            .map((postId) => ({ postId, timestamp: postLatestActivityRef.current[postId] }))
                            .sort((a, b) => b.timestamp - a.timestamp)
                            .map((post) => post.postId);

                        return latestActivityUpdated;
                    });

                    return latestPostsUpdated;
                });

                const lastValidTransaction = transactionsAccepted[transactionsAccepted.length - 1];
                let lastBlockHeight;

                if (isRecurseForward || isRecurseBackwardWithRpcOnly) {
                    lastBlockHeight = cachedEndBlockHeight ?? pendingBlock!;
                    partialPastBlockCapturedRef.current = { lastBlockHeight: 0, lastValidTxHash: '' };
                    setBlockCapturedRefState(lastBlockHeight);
                }

                if (isRecurseBackwardWithIndexerApi && lastValidTransaction) {
                    const { result: getTxResult, error: getTxError } = await getTxWithIdenaIndexerApi(indexerApiUrl, lastValidTransaction.txHash);

                    if (!getTxError && getTxResult) {
                        lastBlockHeight = getTxResult.blockHeight;
                    } else {
                        throw toIndexerApiError(getTxError);
                    }

                    partialPastBlockCapturedRef.current = { lastBlockHeight, lastValidTxHash: lastValidTransaction.txHash };
                    setBlockCapturedRefState(lastBlockHeight);
                }

                if (!isRecurseForward && lastBlockHeight) {
                    let endBlock = lastBlockHeight;
                    let filteredTransactionsAccepted = transactionsAccepted;
                    let filteredTransactionsNextBlock: (EventTransaction | TransactionCached)[] = [];

                    if (isRecurseBackwardWithIndexerApi && lastValidTransaction) {
                        endBlock++;
                        filteredTransactionsAccepted = filteredTransactionsAccepted.filter((transaction) => transaction.timestamp > lastValidTransaction.timestamp);
                        const nextBlockTxsLength = transactionsAccepted.length - filteredTransactionsAccepted.length;
                        filteredTransactionsNextBlock = nextBlockTxsLength ? transactionsAccepted.slice(-nextBlockTxsLength) : [];
                    }

                    const firstBlockCaptured = initialBlock - 1;
                    if (endBlock <= firstBlockCaptured) {
                        const filterFn = (tx: EventTransaction | TransactionCached) => `${tx.txHash}-${tx.timestamp}}`;
                        const transactionTxHashArray = filteredTransactionsAccepted.map(filterFn);
                        const nextBlockTransactionTxHashArray = filteredTransactionsNextBlock.map(filterFn);
                        const indexerApiContinuationDetails = isRecurseBackwardWithIndexerApi ? { nextBlockTransactions: nextBlockTransactionTxHashArray, contract: pastContractAddressRef.current, continuationToken: continuationTokenRef.current } : undefined;
                        if (canUseCache()) await addBlocksCapturedRange(firstBlockCaptured, endBlock, transactionTxHashArray, indexerApiContinuationDetails);
                    }
                }

                if (!isRecurseForward && lastBlockHeight && lastBlockHeight <= firstBlock) {
                    throw 'no more transactions';
                }

                if (isRecurseForward) {
                    const transactionTxHashArray = transactionsAccepted.map((transaction) => `${transaction.txHash}-${transaction.timestamp}`);
                    if (canUseCache()) await addBlocksCapturedRange(pendingBlock!, pendingBlock! - 1, transactionTxHashArray);
                    (recurse as RecurseForward)();
                } else {
                    (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                }
            } catch(error) {
                if (scanGeneration !== scanGenerationRef.current) return;
                console.error(error);
                if (pageCursor && (error === 'indexer api rate limited' || error === 'indexer api unavailable')) {
                    // Refetch the same page next time instead of skipping it (already captured items are recognised).
                    pastContractAddressRef.current = pageCursor.contract;
                    continuationTokenRef.current = pageCursor.continuationToken;
                }
                if (error === 'no block') {
                    if (isRecurseForward) {
                        (recurse as RecurseForward)();
                    } else {
                        (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                    }
                } else if (error === 'no transactions') {
                    if (isRecurseForward) {
                        if (canUseCache()) await addBlocksCapturedRange(pendingBlock!, pendingBlock! - 1, []);
                        (recurse as RecurseForward)();
                    } else {
                        (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                    }
                } else if (!isRecurseForward && error === 'no more transactions') {
                    setNoMorePastBlocks(true);
                    setScanningPastBlocks(false);
                } else if (error === 'rpc unavailable') {
                    setScanningPastBlocks(false);
                    setNodeAvailable(false);
                } else if (error === 'indexer api rate limited') {
                    // Still refused after fetchIndexerApi's retries: carry on, the next step waits out the indexer pause. The
                    // backward scan has used up its time by then, so its TTL check ends it the normal way.
                    if (isRecurseForward) {
                        (recurse as RecurseForward)();
                    } else {
                        (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                    }
                } else if (error === 'indexer api unavailable') {
                    setScanningPastBlocks(false);
                    setIdenaIndexerApiUrlInvalid(true);
                } else {
                    setScanningPastBlocks(false);
                }
            }
        };
    };

    type RecurseForwardMessages = () => Promise<void>;
    useEffect(() => {
        const canProcessMessages = !credentialsInvalid;

        let recurseForwardIntervalId: NodeJS.Timeout | undefined;

        if (inputNodeApplied && initialBlock && nodeAvailable && canProcessMessages) {
            let cancelled = false;
            (async function recurseForwardMessages() {
                if (!cancelled && nodeAvailableRef.current) {
                    const recurseDirection = 'forward';
                    recurseForwardIntervalId = setTimeout(messagesProcessorFactory(recurseDirection, recurseForwardMessages, latestMessagesForwardQueueRef), POLLING_INTERVAL);
                }
            } as RecurseForwardMessages)();

            return () => {
                cancelled = true;
                if (recurseForwardIntervalId) clearTimeout(recurseForwardIntervalId);
            };
        } else {
            recurseForwardIntervalId && clearInterval(recurseForwardIntervalId);
        }
    }, [inputNodeApplied, initialBlock, nodeAvailable, credentialsInvalid]);

    type RecurseBackwardMessages = () => Promise<void>;
    useEffect(() => {
        const canProcessMessages = !credentialsInvalid;

        let recurseBackwardIntervalId: NodeJS.Timeout | undefined;

        if (inputNodeApplied && initialBlock && nodeAvailable && canProcessMessages && messagesCacheLoaded) {
            let cancelled = false;
            (async function recurseBackwardMessages() {
                if (!cancelled && nodeAvailableRef.current && (scanningPastBlocks || latestMessagesBackwardQueueRef.current.length)) {
                    const recurseDirection = 'backward';
                    recurseBackwardIntervalId = setTimeout(messagesProcessorFactory(recurseDirection, recurseBackwardMessages, latestMessagesBackwardQueueRef), SCANNING_INTERVAL_MESSAGES);
                }
            } as RecurseBackwardMessages)();

            return () => {
                cancelled = true;
                if (recurseBackwardIntervalId) clearTimeout(recurseBackwardIntervalId);
            };
        } else {
            recurseBackwardIntervalId && clearInterval(recurseBackwardIntervalId);
        }
    }, [inputNodeApplied, initialBlock, nodeAvailable, credentialsInvalid, scanningPastBlocks, messagesCacheLoaded]);

    const messagesProcessorFactory = (
        recurseDirection: string,
        recurse: RecurseForwardMessages | RecurseBackwardMessages,
        latestMessagesQueueRef: React.RefObject<(EventTransaction | TransactionCached)[]>,
    ) => {
        const scanGeneration = scanGenerationRef.current;
        const isRecurseForward = recurseDirection === 'forward';

        return async function messageProcessor() {
            if (scanGeneration !== scanGenerationRef.current) return;

            try {
                const posterPromises = [];
                const messagePromises = [];
                const mediaPromises = [];
                const newMessages = [];

                while (latestMessagesQueueRef.current.length) {
                    const firstMessage = latestMessagesQueueRef.current.shift()!;
                    const cachedTx = (firstMessage as TransactionCached).cachedItem;

                    const { newMessage, continued, messagePromise: processedMessagePromise } = cachedTx ? { newMessage: (cachedTx as Message), messagePromise: undefined } : await processMessage(
                        firstMessage as EventTransaction,
                        encryptedPrivateKey,
                        password,
                        postersAddress,
                        messagesRef,
                        thisChannelId,
                        postersRef,
                        rpcClientRef,
                        [],
                        inputFindingPastPostsRef,
                        indexerApiUrlRef,
                        hostMessageCryptoEnabled ? decryptMessageWithDesktopHost : undefined,
                        canUseCache(),
                    );

                    if (continued) {
                        if (continued === 'already-captured') {
                            // transactionsAccepted.push(firstMessage);
                        } else {
                            if (canUseCache()) await cacheIgnore({ txHash: firstMessage!.txHash, method: firstMessage!.method, reason: 'non-compliance' });
                        }
                        continue;
                    }

                    const messagePromise = newMessage!.message && !newMessage!.messageResolved && (processedMessagePromise ?? getMessage(newMessage!.messageId, newMessage!.message, rpcClientRef.current!, newMessage!.textPassword));
                    const mediaPromise = newMessage!.media && !newMessage!.mediaResolved && getMedia(newMessage!.messageId, newMessage!.media, newMessage!.mediaType, rpcClientRef.current!, newMessage!.mediaPassword);

                    const allParticipants = [ newMessage!.sender, ...newMessage!.participants ];

                    for (let index = 0; index < allParticipants.length; index++) {
                        const participant = allParticipants[index];

                        const posterPromise = getPosterPromise(
                            participant,
                            postersRef,
                            inputFindingPastPostsRef.current === 'indexer-api',
                            rpcClientRef.current!,
                            indexerApiUrlRef,
                            canUseCache(),
                        );
                        posterPromises.push(posterPromise);
                    }

                    const newReplyPosts: Record<string, string> = {};
                    const newForwardOrphanedReplyPosts: Record<string, string> = {};
                    const newBackwardOrphanedReplyPosts: Record<string, string> = {};
                    const newDeOrphanedReplyPosts: Record<string, string> = {};
                    const updatedMessages: Record<string, Message> = {};

                    if (newMessage!.isLike) {
                        const replyToMessage = messagesRef.current[newMessage!.replyToMessageId];

                        saveReplyPostId(
                            newMessage!.messageId,
                            messagePrefix + newMessage!.replyToMessageId,
                            replyToMessage,
                            isRecurseForward,
                            replyPostsTreeRef.current,
                            forwardOrphanedReplyPostsTreeRef.current,
                            backwardOrphanedReplyPostsTreeRef.current,
                            newReplyPosts,
                            newForwardOrphanedReplyPosts,
                            newBackwardOrphanedReplyPosts,
                        );

                        if (!isObjectEmpty(newForwardOrphanedReplyPosts) || !isObjectEmpty(newBackwardOrphanedReplyPosts)) {
                            newMessage!.orphaned = true;
                        }
                    }

                    deOrphanReplyPosts(
                        messagePrefix + newMessage!.messageId,
                        newMessage!,
                        forwardOrphanedReplyPostsTreeRef.current,
                        backwardOrphanedReplyPostsTreeRef.current,
                        messagesRef.current,
                        newForwardOrphanedReplyPosts,
                        newBackwardOrphanedReplyPosts,
                        newDeOrphanedReplyPosts,
                        updatedMessages,
                    );

                    messagePromise && messagePromises.push(messagePromise);
                    mediaPromise && mediaPromises.push(mediaPromise);

                    replyPostsTreeRef.current = { ...replyPostsTreeRef.current, ...newReplyPosts };
                    deOrphanedReplyPostsTreeRef.current = { ...deOrphanedReplyPostsTreeRef.current, ...newDeOrphanedReplyPosts };
                    messagesRef.current = { ...messagesRef.current, ...updatedMessages, [newMessage!.messageId]: newMessage! };
                    forwardOrphanedReplyPostsTreeRef.current = { ...forwardOrphanedReplyPostsTreeRef.current, ...newForwardOrphanedReplyPosts };
                    backwardOrphanedReplyPostsTreeRef.current = { ...backwardOrphanedReplyPostsTreeRef.current, ...newBackwardOrphanedReplyPosts };
                    newMessages.push(newMessage);
                }

                await Promise.all(posterPromises);
                await resolveNewTextForMessages(messagePromises, postersAddress, encryptedPrivateKey, password, messagesRef, canUseCache());
                await resolveNewMediaForMessages(mediaPromises, postersAddress, encryptedPrivateKey, password, messagesRef, canUseCache());
                if (scanGeneration !== scanGenerationRef.current) return;

                const conversationKeys: string[] = [];

                for (let index = 0; index < newMessages.length; index++) {
                    const newMessage = newMessages[index]!;

                    const participants = newMessage.participants;
                    for (let index = 0; index < participants.length; index++) {
                        const participantAddress = participants[index];
                        const participant = postersRef.current[participantAddress];
                        if (participant && !participant.pubkey) {
                            const pubkey = inputFindingPastPostsRef.current === 'indexer-api'
                                ? await getPubKeyWithIdenaIndexerApi(indexerApiUrlRef.current, participantAddress)
                                : await getPubKeyWithRpc(rpcClientRef.current!, participantAddress);
                            postersRef.current = { ...postersRef.current, [participantAddress]: { ...participant, pubkey: pubkey ?? '' } };
                        }
                    }

                    const conversationKey = newMessage.conversationKey;

                    const messages = isRecurseForward ? [ newMessage.messageId, ...(conversationsRef.current[conversationKey]?.messages ?? []) ] : [ ...(conversationsRef.current[conversationKey]?.messages ?? []), newMessage!.messageId ];
                    const conversation = { participants, messages };
                    conversationsRef.current = { ...conversationsRef.current, [conversationKey]: conversation };

                    conversationKeys.push(conversationKey);
                    if (isRecurseForward && newMessage.sender !== postersAddress.toLowerCase() && !newMessage.isLike) {
                        if (await addUnreadMessage(newMessage.messageId, postersAddress)) setUnreadMessages(count => count + 1);
                    }
                }

                setLatestConversationActivity((currentValue) => {
                    let newLatestConversationActivity = [...currentValue];
                    if (isRecurseForward) {
                        for (let index = 0; index < conversationKeys.length; index++) {
                            const conversationKey = conversationKeys[index];
                            const currentValueExcluding = newLatestConversationActivity.filter(item => item !== conversationKey);
                            newLatestConversationActivity = [ conversationKey, ...currentValueExcluding ];
                        }
                    } else {
                        for (let index = 0; index < conversationKeys.length; index++) {
                            const conversationKey = conversationKeys[index];
                            const conversationKeyExists = newLatestConversationActivity.includes(conversationKey);
                            newLatestConversationActivity = conversationKeyExists ? newLatestConversationActivity : [...newLatestConversationActivity, conversationKey];
                        }
                    }

                    return newLatestConversationActivity;
                });

            } catch (error) {
                console.error(error);
            } finally {
                if (scanGeneration === scanGenerationRef.current) recurse();
            }
        };
    };


    useEffect(() => {
        let intervalSubmittingPost: NodeJS.Timeout;
        if (submittingPost || submittingLike || submittingTip) {
            intervalSubmittingPost = setTimeout(() => {
                setSubmittingPost('');
                setSubmittingLike('');
                setSubmittingTip('');
            }, SUBMITTING_POST_INTERVAL);
        }
        return () => clearInterval(intervalSubmittingPost);
    }, [submittingPost, submittingLike, submittingTip]);

    useEffect(() => {
        setSubmitting(!!submittingPost || !!submittingLike || !!submittingTip || !!submittingMessage);
        setInputPostDisabled(!!submittingPost || !!submittingLike || !!submittingTip || !!submittingMessage || (inputSendingTxs === 'rpc' && viewOnlyNode) || postersAddressInvalid);
    }, [submittingPost, submittingLike, submittingTip, submittingMessage, inputSendingTxs, viewOnlyNode, postersAddressInvalid]);

    const setPostMediaAttachmentHandler = async (attachmentId: string, pickedFile: File, ipfsUrl?: string) => {
        if (!ipfsUrl && pickedFile.size > MAX_PICKED_MEDIA_BYTES) {
            showFlashNotice('warning', getMediaTooLargeMessage(pickedFile));
            return;
        }

        const prepared = await prepareMediaAttachment(pickedFile, !!ipfsUrl);

        if ('error' in prepared) {
            showFlashNotice('warning', prepared.error);
            return;
        }

        const { file } = prepared;
        const attachments = postMediaAttachmentsRef.current[attachmentId] ?? [];

        if (attachments.length >= (attachmentId.startsWith('post-') ? MAX_POST_MEDIA_ITEMS : 1)) {
            showFlashNotice('warning', `A post holds up to ${MAX_POST_MEDIA_ITEMS} media; a message holds one.`);
            return;
        }

        if (inputSendingTxs === 'rpc' && file.size > MAX_POST_MEDIA_BYTES) {
            showFlashNotice('warning', getMediaTooLargeMessage(file));
            return;
        }

        if (inputSendingTxs === 'idena-app' && !ipfsUrl && getInlineMediaBytes(attachments) + file.size > MAX_POST_MEDIA_BYTES_WEBAPP) {
            showFlashNotice('warning', `5KB${attachments.length ? ' in total' : ''} is the maximum media size when using the Idena App. Use RPC for media of up to 900 KB each.`);
            return;
        }

        // Sounds go after the pictures and videos, as posts show them, so a post's media are posted in the order shown.
        const soundsStart = attachments.findIndex((attachment) => getMediaKind(attachment.file.type) === 'audio');
        const insertAt = getMediaKind(file.type) === 'audio' || soundsStart === -1 ? attachments.length : soundsStart;

        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [attachmentId]: [...attachments.slice(0, insertAt), { file, ipfsUrl }, ...attachments.slice(insertAt)] };
    };

    const copyPostTxHandler = async (location: string, replyToPostId?: string, channelId?: string) => {
        if (!nodeAvailable) {
            showFlashNotice('error', 'Node unavailable, cannot copy.');
            return;
        }

        const copyTxTextElement = document.getElementById(`post-copytx-${location}`) as HTMLElement;
        const savedInnerText = copyTxTextElement!.innerText;

        if (copyTxHandlerEnabledRef.current) {
            copyTxHandlerEnabledRef.current = false;
            copyTxTextElement!.innerText = 'Copying';

            const postTextareaElement = document.getElementById(`post-input-${location}`) as HTMLTextAreaElement;
            const postMediaAttachments = postMediaAttachmentsRef.current[`post-${location}`] ?? [];

            const { inputText, media, mediaType } = await getTextAndMediaForPost(postTextareaElement, postMediaAttachments);

            if (!inputText && !postMediaAttachments.length) {
                showFlashNotice('warning', 'No text or media provided.');
                copyTxTextElement!.innerText = savedInnerText;
                copyTxHandlerEnabledRef.current = true;
                return;
            }

            copyPostTx(
                postersAddress,
                activeContractAddress,
                makePostMethod,
                inputText,
                media,
                mediaType,
                normalizePostIdForActiveContract(replyToPostId),
                normalizeChannelIdForActiveContract(channelId),
                rpcClientRef.current!,
            ).then((res) => {

                if (res?.success) {
                    copyTxTextElement!.innerText = 'Copied ✅';
                } else {
                    copyTxTextElement!.innerText = 'Copied ❌';
                }

                setTimeout(() => {
                    copyTxTextElement!.innerText = savedInnerText;
                    copyTxHandlerEnabledRef.current = true;
                }, 1000);
            });
        }
    };

    // Why a post made with RPC can't send its media as chosen: stored on IPFS, or in the post itself.
    const getRpcPostMediaError = (postMediaAttachments: PostMediaAttachment[], storeMediaIpfs?: boolean) => {
        const tooLargeAttachment = postMediaAttachments.find((attachment) => !attachment.ipfsUrl && attachment.file.size > MAX_POST_MEDIA_BYTES);

        if (storeMediaIpfs && tooLargeAttachment) {
            return getMediaTooLargeMessage(tooLargeAttachment.file);
        }

        if (!storeMediaIpfs && getInlineMediaBytes(postMediaAttachments) > MAX_POST_MEDIA_BYTES_WEBAPP) {
            return `5KB${postMediaAttachments.length > 1 ? ' in total' : ''} is the maximum media size when storing on the blockchain. Store media on IPFS instead.`;
        }
    };

    // What submitPostHandler would send for this composer, estimated without sending anything (RPC only).
    const estimatePostCostHandler = async (location: string, replyToPostId: string | undefined, channelId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => {
        if (!rpcClientRef.current || inputSendingTxs !== 'rpc') {
            throw new Error('RPC is unavailable for estimating the post.');
        }
        const text = (document.getElementById(`post-input-${location}`) as HTMLTextAreaElement | null)?.value ?? '';
        const postMediaAttachments = postMediaAttachmentsRef.current[`post-${location}`] ?? [];

        if (!text && !postMediaAttachments.length) {
            throw new Error('No text or media provided.');
        }

        const mediaError = getRpcPostMediaError(postMediaAttachments, storeMediaIpfs);

        if (mediaError) {
            throw new Error(mediaError);
        }

        return estimatePostCost(rpcClientRef.current!, {
            from: postersAddress,
            contract: activeContractAddress,
            method: makePostMethod,
            text,
            storeText: storeTextIpfs,
            attachments: postMediaAttachments,
            storeMedia: storeMediaIpfs,
            replyToPostId: normalizePostIdForActiveContract(replyToPostId),
            channelId: normalizeChannelIdForActiveContract(channelId),
        });
    };

    // With RPC, the node's dry run can refuse a call before anything is sent.
    const reportIfNotSent = (what: string, result: { error?: unknown }) => {
        if (!result.error) return false;
        const error = result.error;
        const detail = typeof error === 'string' ? error : error instanceof Error ? error.message
            : typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message
                : String(error);
        showFlashNotice('error', `${what} was not sent: ${detail}`);
        return true;
    };

    const submitPostHandler = async (location: string, replyToPostId?: string, channelId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => {
        if (!nodeAvailable) {
            showFlashNotice('error', 'Node unavailable, cannot post.');
            return;
        }

        const postTextareaElement = document.getElementById(`post-input-${location}`) as HTMLTextAreaElement;
        const postMediaAttachments = postMediaAttachmentsRef.current[`post-${location}`] ?? [];

        const { inputText: textareaText, media, mediaType } = await getTextAndMediaForPost(postTextareaElement, postMediaAttachments);
        let inputText = textareaText;

        if (!inputText && !postMediaAttachments.length) {
            showFlashNotice('warning', 'No text or media provided.');
            return;
        }

        const mediaError = inputSendingTxs === 'rpc' ? getRpcPostMediaError(postMediaAttachments, storeMediaIpfs) : undefined;

        if (mediaError) {
            showFlashNotice('warning', mediaError);
            return;
        }

        if (inputSendingTxs === 'rpc' && storeTextIpfs && inputText) {
            const fileBytes = str2bytes(inputText);
            const cidAddress = await storeFileToIpfs(rpcClientRef.current!, fileBytes, postersAddressRef.current);

            if (!cidAddress) {
                showFlashNotice('error', 'Failed to store the post text on IPFS. You may have insufficient iDNA.');
                return;
            }

            inputText = cidAddress;
        }

        if (inputSendingTxs === 'rpc' && storeMediaIpfs) {
            // One storeToIpfs transaction per media; media[index] is its attachment's.
            for (let index = 0; index < postMediaAttachments.length; index++) {
                const { file, ipfsUrl } = postMediaAttachments[index];

                if (ipfsUrl) {
                    continue;
                }

                const fileBytes = new Uint8Array(await file.arrayBuffer());

                const cidAddress = await storeFileToIpfs(rpcClientRef.current!, fileBytes, postersAddressRef.current);

                if (!cidAddress) {
                    showFlashNotice('error', 'Failed to store media on IPFS. You may have insufficient iDNA.');
                    return;
                }

                media[index] = cidAddress;
            }
        }

        setSubmittingPost(location);

        try {
            const result = await submitPost(postersAddress, activeContractAddress, makePostMethod, inputText, media, mediaType, normalizePostIdForActiveContract(replyToPostId), normalizeChannelIdForActiveContract(channelId), inputSendingTxs, rpcClientRef.current!, callbackUrl, webAppUrl);
            if (reportIfNotSent('Post', result)) {
                setSubmittingPost('');
                return;
            }
            if (postTextareaElement.value === textareaText) postTextareaElement.value = '';
            if (postMediaAttachmentsRef.current[`post-${location}`] === postMediaAttachments) {
                postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [`post-${location}`]: undefined };
            }
            setMainComposerCostEstimate(null);
            setMainComposerCostEstimateError('');
        } catch (error) {
            setSubmittingPost('');
            showFlashNotice('error', `Post was not sent: ${error instanceof Error ? error.message : String(error)}`);
        }
    };

    const submitLikeHandler = async (emoji: string, location: string, replyToPostId?: string, channelId?: string) => {
        if (!nodeAvailable) {
            showFlashNotice('error', 'Node unavailable, cannot like.');
            return;
        }

        setSubmittingLike(location);

        try {
            if (reportIfNotSent('Like', await submitPost(postersAddress, activeContractAddress, makePostMethod, emoji, [], [], normalizePostIdForActiveContract(replyToPostId), normalizeChannelIdForActiveContract(channelId), inputSendingTxs, rpcClientRef.current!, callbackUrl, webAppUrl))) setSubmittingLike('');
        } catch (error) {
            setSubmittingLike('');
            showFlashNotice('error', `Like was not sent: ${error instanceof Error ? error.message : String(error)}`);
        }
    };

    const submitSendTipHandler = async (location: string, tipToPostId: string, tipAmount: string) => {
        if (!nodeAvailable) {
            showFlashNotice('error', 'Node unavailable, cannot tip.');
            return;
        }

        setSubmittingTip(location);

        try {
            if (reportIfNotSent('Tip', await submitSendTip(postersAddress, activeContractAddress, sendTipMethod, normalizePostIdForActiveContract(tipToPostId) || '', tipAmount, inputSendingTxs, rpcClientRef.current!, callbackUrl, webAppUrl))) setSubmittingTip('');
        } catch (error) {
            setSubmittingTip('');
            showFlashNotice('error', `Tip was not sent: ${error instanceof Error ? error.message : String(error)}`);
        }
    };

    const encryptDirectMessage = async (rawMessage: string, recipientPublicKey: string) => {
        if (hostMessageCryptoEnabled) {
            const response = await messageCryptoClientRef.current?.({
                operation: 'encrypt-message',
                address: postersAddress,
                recipientPublicKey,
                plaintext: rawMessage,
            });

            if (!response?.result?.senderCiphertext || !response.result.recipientCiphertext) {
                throw new Error(response?.error?.message || 'Desktop message encryption unavailable');
            }

            return [response.result.senderCiphertext, response.result.recipientCiphertext];
        }

        const encodedMessage = new TextEncoder().encode(rawMessage);
        const keyData = new Uint8Array(sha3_256.array(password));
        const myPrivateKey = await decryptAESGCM(encryptedPrivateKey, keyData);
        const { pubKey: myPubKey } = extractPubKeyAddressFromPrivateKey(myPrivateKey);
        const myEncryptedMessage = await encrypt(hexToUint8Array(myPubKey), encodedMessage);
        const recipientEncryptedMessage = await encrypt(hexToUint8Array(recipientPublicKey), encodedMessage);

        // @ts-ignore: Uint8Array.toBase64 not recognized yet
        return [myEncryptedMessage.toBase64(), recipientEncryptedMessage.toBase64()];
    };

    const encryptMessageForRecipients = async (rawMessage: string, recipients: string[]) => {
        if (!recipients.length || recipients.length > 15) {
            throw new Error('Messages require between 1 and 15 recipients');
        }

        const message: string[] = [];

        for (const recipient of recipients) {
            const recipientDetails = postersRef.current[recipient.toLowerCase()];

            if (!recipientDetails?.pubkey) {
                throw new Error(`Recipient public key unavailable for ${recipient}`);
            }

            const [senderCiphertext, recipientCiphertext] = await encryptDirectMessage(
                rawMessage,
                recipientDetails.pubkey,
            );

            if (!message.length) {
                message.push(senderCiphertext);
            }
            message.push(recipientCiphertext);
        }

        return message;
    };

    const copyMessageTxHandler = async (location: string, recipients: string[], replyToMessageId?: string) => {
        if (!nodeAvailable) {
            showFlashNotice('error', 'Node unavailable, cannot copy.');
            return;
        }

        if (messageSettingsInvalid) {
            showFlashNotice('error', 'Messaging encryption is unavailable. Open Settings for details.');
            return;
        }

        const messageTextareaElement = document.getElementById(`message-input-${location}`) as HTMLTextAreaElement;
        const postMediaAttachments = postMediaAttachmentsRef.current['message-' + location] ?? [];
        const originalText = messageTextareaElement.value;
        const directDelivery = parseDirectDelivery(originalText);
        const deliveryError = getDirectDeliverySendError(originalText, postersAddress, postersAddressRef.current, recipients, postMediaAttachments.length > 0);
        if (deliveryError) {
            showFlashNotice('error', deliveryError);
            return;
        }

        const copyTxTextElement = document.getElementById(`message-copytx-${location}`) as HTMLElement;
        const savedInnerText = copyTxTextElement!.innerText;
        if (!copyTxHandlerEnabledRef.current) return;
        copyTxHandlerEnabledRef.current = false;
        copyTxTextElement.innerText = 'Copying';
        try {
            const { inputText, media, mediaType } = await getTextAndMediaForPost(messageTextareaElement, postMediaAttachments);
            if (!inputText && !postMediaAttachments.length) {
                showFlashNotice('warning', 'No text or media provided.');
                return;
            }

            const textPassword = '';
            const mediaPassword = '';
            // [participants, channelId, message, textPassword (AES-GCM encryption), replyToMessageId, media, mediaType, mediaPassword (AES-GCM encryption), tags]
            const rawMessage = JSON.stringify([[postersAddress.toLowerCase(), ...recipients], '', inputText, textPassword, replyToMessageId ?? '', media, mediaType, mediaPassword, []]);
            const rawMessageHash = keccak256(rawMessage);
            const message = await encryptMessageForRecipients(rawMessage, recipients);

            if (directDelivery) {
                const currentError = getDirectDeliverySendError(messageTextareaElement.value, postersAddress, postersAddressRef.current, recipients, (postMediaAttachmentsRef.current['message-' + location]?.length ?? 0) > 0);
                if (messageTextareaElement.value !== originalText || currentError) {
                    showFlashNotice('error', currentError || 'Flip delivery draft changed while preparing the transaction.');
                    return;
                }
            }

            const result = await copyMessageTx(
                postersAddress,
                contractAddressCurrent,
                sendMessageMethod,
                message,
                rawMessageHash,
                rpcClientRef.current!,
            );
            copyTxTextElement.innerText = result?.success ? 'Copied ✅' : 'Copied ❌';
        } catch (error) {
            copyTxTextElement.innerText = 'Copied ❌';
            showFlashNotice('error', `Message transaction could not be copied: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setTimeout(() => {
                copyTxTextElement.innerText = savedInnerText;
                copyTxHandlerEnabledRef.current = true;
            }, 1000);
        }
    };

    const submitMessageHandler = async (location: string, recipients: string[], replyToMessageId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => {
        if (messageSendInFlightRef.current) return;
        if (!nodeAvailable) {
            showFlashNotice('error', 'Node unavailable, cannot message.');
            return;
        }
        if (messageSettingsInvalid) {
            showFlashNotice('error', 'Messaging encryption is unavailable. Open Settings for details.');
            return;
        }
        const messageTextareaElement = document.getElementById(`message-input-${location}`) as HTMLTextAreaElement;
        // A message holds one media even though post composers may hold several.
        const postMediaAttachments = postMediaAttachmentsRef.current[`message-${location}`] ?? [];
        const postMediaAttachment = postMediaAttachments[0];
        const originalText = messageTextareaElement.value;
        const initial = await getTextAndMediaForPost(messageTextareaElement, postMediaAttachments);
        if (!initial.inputText && !postMediaAttachment) {
            showFlashNotice('error', 'No text or media provided.');
            return;
        }
        const deliveryError = getDirectDeliverySendError(initial.inputText, postersAddress, postersAddressRef.current, recipients, !!postMediaAttachment);
        if (deliveryError) {
            showFlashNotice('error', deliveryError);
            return;
        }
        const directDelivery = parseDirectDelivery(initial.inputText);
        const assertCurrentDirectDelivery = () => {
            if (!directDelivery) return;
            if (messageTextareaElement.value !== originalText) throw new Error('Flip delivery draft changed during submission.');
            const currentError = getDirectDeliverySendError(
                messageTextareaElement.value,
                postersAddress,
                postersAddressRef.current,
                recipients,
                (postMediaAttachmentsRef.current[`message-${location}`]?.length ?? 0) > 0,
            );
            if (currentError) throw new Error(currentError);
        };
        if (recipients.length < 1 || recipients.length > 15 || recipients.some(recipient => !postersRef.current[recipient.toLowerCase()]?.pubkey)) {
            showFlashNotice('error', 'Recipient public keys are unavailable. No storage transaction was submitted.');
            return;
        }
        const key = 'idena.social.pending-dm.v1.' + keccak256(JSON.stringify([
            postersAddress.toLowerCase(), contractAddressCurrent.toLowerCase(), sendMessageMethod,
            recipients.map(recipient => recipient.toLowerCase()), replyToMessageId || '',
            initial.inputText, initial.media, initial.mediaType, postMediaAttachment?.ipfsUrl || '',
            !!storeTextIpfs, !!storeMediaIpfs,
        ]));
        messageSendInFlightRef.current = true;
        setSubmittingMessage(location);
        try {
            const prepare = async (): Promise<PreparedMessage> => {
                assertCurrentDirectDelivery();
                let {inputText, media, mediaType} = initial;
                let textPassword = '';
                let mediaPassword = '';
                const uploads: PreparedMessage['uploads'] = [];
                if (inputSendingTxs === 'rpc' && storeTextIpfs && inputText) {
                    const rawSecretKey = crypto.getRandomValues(new Uint8Array(32));
                    // @ts-ignore: Uint8Array.toBase64 not recognized yet
                    textPassword = rawSecretKey.toBase64();
                    const combined = await encryptAESGCM(str2bytes(inputText), rawSecretKey);
                    const cid = await stageMessageFile(rpcClientRef.current!, combined);
                    uploads.push({cid});
                    inputText = `ipfs://${cid}`;
                }
                if (inputSendingTxs === 'rpc' && postMediaAttachment && !postMediaAttachment.ipfsUrl) {
                    if (storeMediaIpfs) {
                        if (postMediaAttachment.file.size > MAX_POST_MEDIA_BYTES) throw new Error('900 KB is the maximum media size.');
                        const rawSecretKey = crypto.getRandomValues(new Uint8Array(32));
                        // @ts-ignore: Uint8Array.toBase64 not recognized yet
                        mediaPassword = rawSecretKey.toBase64();
                        const combined = await encryptAESGCM(new Uint8Array(await postMediaAttachment.file.arrayBuffer()), rawSecretKey);
                        const cid = await stageMessageFile(rpcClientRef.current!, combined);
                        uploads.push({cid});
                        media = [`ipfs://${cid}`];
                        mediaType = [postMediaAttachment.file.type];
                    } else if (postMediaAttachment.file.size > MAX_POST_MEDIA_BYTES_WEBAPP) {
                        throw new Error('5 KB is the maximum media size on the blockchain. Store the media on IPFS instead.');
                    }
                }
                if (postMediaAttachment?.ipfsUrl) {
                    media = [postMediaAttachment.ipfsUrl];
                    mediaType = [postMediaAttachment.file.type];
                }
                const rawMessage = JSON.stringify([[postersAddress.toLowerCase(), ...recipients], '', inputText, textPassword, replyToMessageId || '', media, mediaType, mediaPassword, []]);
                const prepared = {message: await encryptMessageForRecipients(rawMessage, recipients), messageHash: keccak256(rawMessage), uploads};
                assertCurrentDirectDelivery();
                return prepared;
            };
            if (inputSendingTxs === 'rpc') {
                await sendPendingMessage({
                    key, storage: window.localStorage, from: postersAddress, contract: contractAddressCurrent,
                    method: sendMessageMethod, rpcClient: rpcClientRef.current!, prepare,
                    confirmFee: async (maxFee, remainingUploads) => {
                        const approved = await confirmMessageFee(maxFee, remainingUploads);
                        if (approved) assertCurrentDirectDelivery();
                        return approved;
                    },
                    assertBeforeSubmission: assertCurrentDirectDelivery,
                });
            } else {
                const prepared = await prepare();
                assertCurrentDirectDelivery();
                const result = await submitMessage(postersAddress, contractAddressCurrent, sendMessageMethod, prepared.message, prepared.messageHash, inputSendingTxs, rpcClientRef.current!, callbackUrl, webAppUrl);
                if (typeof result === 'object' && result && reportIfNotSent('Message', result)) return;
            }
            if (messageTextareaElement.value === originalText) messageTextareaElement.value = '';
            if (postMediaAttachmentsRef.current[`message-${location}`] === postMediaAttachments) {
                postMediaAttachmentsRef.current = {...postMediaAttachmentsRef.current, [`message-${location}`]: undefined};
            }
            if (inputSendingTxs === 'rpc') {
                // A saved success hash still prevents duplication if cleanup fails.
                try { window.localStorage.removeItem(key); } catch { /* Keep the receipt. */ }
            }
        } catch (error) {
            showFlashNotice('error', `Message submission stopped: ${error instanceof Error ? error.message : 'unknown error'}`);
        } finally {
            setSubmittingMessage('');
            messageSendInFlightRef.current = false;
        }
    };

    const submitMessageLikeHandler = async (emoji: string, _location: string, recipients: string[], replyToMessageId: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot like!');
            return;
        }

        if (messageSettingsInvalid) {
            alert('Messaging encryption is unavailable. Open Settings for details.');
            return;
        }

        // Message reactions use the same host-mediated encryption path as
        // regular messages so embedded mode never exposes the node key to the
        // renderer.
        const rawMessage = JSON.stringify([[postersAddress.toLowerCase(), ...recipients], '', emoji, '', replyToMessageId, [], [], '', []]);
        const rawMessageHash = keccak256(rawMessage);

        let message: string[];
        try {
            message = await encryptMessageForRecipients(rawMessage, recipients);
        } catch (error) {
            alert(`Unable to encrypt message reaction: ${error instanceof Error ? error.message : 'unknown error'}`);
            return;
        }

        setSubmittingLike(replyToMessageId);

        try {
            const result = await submitMessage(postersAddress, contractAddressCurrent, sendMessageMethod, message, rawMessageHash, inputSendingTxs, rpcClientRef.current!, callbackUrl, webAppUrl);
            if (typeof result === 'object' && reportIfNotSent('Message reaction', result)) setSubmittingLike('');
        } catch (error) {
            setSubmittingLike('');
            showFlashNotice('error', `Message reaction was not sent: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
    };

    const handleOpenLikesModal = (e: MouseEventLocal, likeItems: Array<Post | Message>) => {
        e.stopPropagation();
        modalLikePostsRef.current = [ ...likeItems ];
        setModalOpen('likes');
    };

    const handleOpenTipsModal = (e: MouseEventLocal, txHashArray: string[]) => {
        e.stopPropagation();
        const tips = txHashArray.map(txHash => tipsRef.current[txHash]);
        modalTipsRef.current = [ ...tips ];
        setModalOpen('tips');
    };

    const handleOpenSendTipModal = (e: MouseEventLocal, location: string, tipToPost: Post) => {
        e.stopPropagation();

        const isBreakingChangeDisabled = !postTargetsActiveContract(tipToPost);

        if (inputPostDisabled || submitting || isBreakingChangeDisabled) {
            return;
        }

        (async function() {
            const { result: getBalanceResult } = await rpcClientRef.current!('dna_getBalance', [postersAddress]);
            if (!getBalanceResult) {
                return;
            }
            setIdenaWalletBalance(getBalanceResult.balance);
        })();

        modalSendTipRef.current = { location, postId: tipToPost.postId };
        setModalOpen('sendTip');
    };

    const handleOpenAddMediaModal = (e: MouseEventLocal, location: string, source: string) => {
        e.stopPropagation();

        if (source === 'post') {
            const replyToPost = location !== 'main' && postsRef.current[location];
            const isBreakingChangeDisabled = replyToPost && !postTargetsActiveContract(replyToPost);

            if (isBreakingChangeDisabled) {
                return;
            }
        }

        if (source === 'message') {
            if (messageSettingsInvalid) {
                return;
            }
        }

        if (inputPostDisabled || submitting) {
            return;
        }

        modalAddMediaRef.current = `${source}-${location}`;
        setModalOpen('addMedia');
    };

    const handleOpenRpcMakePostModal = (e: MouseEventLocal, location: string, replyToPostId?: string, channelId?: string) => {
        e.stopPropagation();

        if (!nodeAvailable) {
            showFlashNotice('error', 'Node unavailable, cannot post.');
            return;
        }

        const replyToPost = location !== 'main' && postsRef.current[location];
        const isBreakingChangeDisabled = replyToPost && !postTargetsActiveContract(replyToPost);

        if (inputPostDisabled || submitting || isBreakingChangeDisabled) {
            return;
        }

        modalRpcMakePostRef.current = { location, replyToPostId, channelId };
        setModalOpen('rpcMakePost');
    };

    const handleOpenRpcSendMessageModal = (location: string, recipients: string[], replyToMessageId?: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot message!');
            return;
        }

        if (messageSettingsInvalid) {
            return;
        }

        modalRpcSendMessageRef.current = { location, recipients, replyToMessageId };
        setModalOpen('rpcSendMessage');
    };

    // items are all of a post's media; the modal pages through its pictures, starting at items[index].
    const handleExpandImageModal = (e: MouseEventLocal, items: MediaItem[], index: number) => {
        e.stopPropagation();
        modalExpandImageRef.current = { items, index };
        setModalOpen('expandImage');
    };

    const handleSubmitPubkeyModal = (e: MouseEventLocal, address: string) => {
        e.stopPropagation();
        modalSubmitPubKeyRef.current = { address };
        setModalOpen('submitPubKey');
    };

    const handleOpenEditProfileModal = (e: MouseEventLocal) => {
        e.stopPropagation();
        if (rpcClientRef.current && !inputPostDisabled) setModalOpen('editProfile');
    };

    const handleOpenModerationSheet = (e: MouseEventLocal | undefined, request: ModerationRequest) => {
        e?.stopPropagation();
        modalModerationRef.current = request;
        setModalOpen('moderation');
    };

    const sendModerationCallHandler = (prepared: PreparedModerationCall) => {
        return sendModerationCall(rpcClientRef.current!, postersAddress, prepared, inputSendingTxs, callbackUrl, webAppUrl);
    };

    const moderationChangedHandler = () => {
        forceUpdate();
        resolveUnhiddenPosts();
    };

    const handleOpenVerifyModal = () => {
        setModalOpen('verifyModerator');
    };

    const revealPostHandler = async (postId: string) => {
        if (!moderatorVerified) {
            handleOpenVerifyModal();
            return;
        }

        revealedPostIdsRef.current = new Set(revealedPostIdsRef.current).add(postId);
        forceUpdate();

        const post = postsRef.current[postId];
        if (!post) return;

        try {
            const [text, media] = await Promise.all([
                post.message && !post.messageResolved ? getMessage(post.postId, post.message, rpcClientRef.current!) : undefined,
                post.media && !post.mediaResolved ? getPostMedia(post.postId, post.media, post.mediaType, rpcClientRef.current!) : undefined,
            ]);
            if (!text && !media) return;

            postsRef.current = {
                ...postsRef.current,
                [postId]: {
                    ...postsRef.current[postId],
                    ...(text && { message: text.message, messageResolved: true }),
                    ...(media && { mediaItems: media.mediaItems, mediaResolved: true }),
                },
            };
            forceUpdate();
        } catch (error) {
            console.error(error);
        }
    };

    const concealPostHandler = (postId: string) => {
        const revealed = new Set(revealedPostIdsRef.current);
        revealed.delete(postId);
        revealedPostIdsRef.current = revealed;
        forceUpdate();
    };

    const reportsSeenHandler = () => {
        forceUpdate();
    };

    const getProfileActivityPostIds = (address: string) => {
        const profileActivity = profileActivityRef.current[address] ?? defaultProfileActivity;
        return [...profileActivity.posts, ...profileActivity.replies, ...profileActivity.comments];
    };

    const sendProfileCallHandler = (prepared: PreparedProfileCall) => {
        if (isDesktopOnchainMode && !prepared.amount.isZero()) {
            return Promise.resolve({ error: 'Profile edits requiring a vouched-member payment are unavailable in desktop mode.' });
        }
        return sendProfileCall(rpcClientRef.current!, postersAddress, prepared, inputSendingTxs, callbackUrl, webAppUrl);
    };

    const profileUpdatedHandler = async () => {
        const address = postersAddress.toLowerCase();
        const poster = postersRef.current[address];
        if (poster) postersRef.current = { ...postersRef.current, [address]: { ...poster, fetchedAt: 0 } };
        await getPosterPromise(address, postersRef, inputFindingPastPostsRef.current === 'indexer-api', rpcClientRef.current, indexerApiUrlRef, canUseCache());
        forceUpdate();
    };

    const retryPostMediaHandler = async (postId: string) => {
        const post = postsRef.current[postId];

        if (!post || !rpcClientRef.current || !hasRetryablePostMediaError(post)) {
            return false;
        }

        await resolveNewMediaForPosts([getPostMedia(postId, post.media, post.mediaType, rpcClientRef.current)], postsRef, canUseCache());
        forceUpdate();

        return !hasRetryablePostMediaError(postsRef.current[postId]);
    };

    const retryMessageMediaHandler = async (messageId: string) => {
        const message = messagesRef.current[messageId];
        if (!message || !rpcClientRef.current || !hasRetryableMediaError(message)) return false;
        await resolveNewMediaForMessages(
            [getMedia(messageId, message.media, message.mediaType, rpcClientRef.current, message.mediaPassword)],
            postersAddress,
            encryptedPrivateKey,
            password,
            messagesRef,
            canUseCache(),
        );
        forceUpdate();
        return !hasRetryableMediaError(messagesRef.current[messageId]);
    };

    // A post holds up to MAX_POST_MEDIA_ITEMS media, a message one.
    const getFreeMediaSlots = (attachmentId: string) =>
        (attachmentId.startsWith('post-') ? MAX_POST_MEDIA_ITEMS : 1) - (postMediaAttachmentsRef.current[attachmentId]?.length ?? 0);

    const addMediaHandler = async (attachmentId: string, files: File[], ipfsUrl?: string) => {
        const freeSlots = Math.max(getFreeMediaSlots(attachmentId), 0);

        if (files.length > freeSlots) {
            alert(`A post holds up to ${MAX_POST_MEDIA_ITEMS} media${freeSlots ? `, so only the first ${freeSlots} selected will be added` : ''}.`);
        }

        for (const file of files.slice(0, freeSlots)) {
            await setPostMediaAttachmentHandler(attachmentId, file, ipfsUrl);
        }

        forceUpdate();
    };

    const handleSetInputCredentialsApplied = async (newValue: boolean) => {
        setInputCredentialsApplied(newValue);

        if (!newValue) {
            return;
        }

        if (hostMessageCryptoEnabled) {
            const response = await messageCryptoClientRef.current?.({
                operation: 'status',
                address: postersAddress,
            });
            setCredentialsInvalid(response?.result?.available ? '' : response?.error?.message || 'Desktop messaging unavailable');
            return;
        }

        if (encryptedPrivateKey.length !== 120) {
            setCredentialsInvalid('Key must be 120 chars');
            return;
        }

        if (!password.length) {
            setCredentialsInvalid('Password missing');
            return;
        }

        try {
            const keyData = new Uint8Array(sha3_256.array(password));
            const privateKey = await decryptAESGCM(encryptedPrivateKey, keyData);
            const { address: calculatedAddress } = extractPubKeyAddressFromPrivateKey(privateKey);

            if (calculatedAddress !== postersAddress.toLowerCase()) {
                setCredentialsInvalid('Key corresponds to wrong address');
                return;
            }

            setCredentialsInvalid('');

        } catch (error) {
            setCredentialsInvalid('Invalid key or password');
            return;
        }
    };

    const restoreDefaultSettings = () => {
        try {
            resettableBrowserStorageKeys.forEach((key) => {
                window.localStorage.removeItem(key);
                window.sessionStorage.removeItem(key);
            });
        } catch {
            // The sandboxed desktop frame may not expose browser storage.
        }

        // Reloading re-applies either the clean web defaults or the authoritative
        // desktop bootstrap, without ever moving node or identity secrets into
        // this renderer.
        window.location.reload();
    };

    const moderatorAddress = postersAddress.toLowerCase();
    const moderatorRole = getModeratorRole(moderatorAddress, postersRef.current[moderatorAddress]?.stake);
    const moderatorVerified = !!moderatorRole && (
        (inputSendingTxs === 'idena-app' && !credentialsInvalid) ||
        (inputSendingTxs === 'rpc' && !viewOnlyNode && nodeKeyAddress.toLowerCase() === moderatorAddress) ||
        (!isDesktopOnchainMode && !!readWitnessVerification(moderatorAddress))
    );
    const showModeration = !!moderatorRole || (!!moderationConfig && getVouchesGiven(moderatorAddress).length > 0);
    const newReportGroups = moderatorRole ? countNewReportGroups(moderatorAddress, postsRef.current) : 0;
    useEffect(() => { moderatorRoleRef.current = moderatorRole; }, [moderatorRole]);

    const appContextValue: AppContextValue = {
        postersAddress, postsRef, postersRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef,
        rpcClientRef, findPostsWithRef: inputFindingPastPostsRef, indexerApiUrlRef,
        moderatorRole, moderatorVerified, revealedPostIdsRef, handleOpenModerationSheet,
        handleOpenVerifyModal, revealPostHandler, concealPostHandler,
        getProfileActivityPostIds, reportsSeenHandler,
    };

    const mainContent = (
        <main
            className={`mx-auto flex h-full w-full ${isDesktopOnchainMode ? 'max-w-none flex-col px-4 py-3' : 'max-w-[1880px] flex-row justify-center gap-4 px-4 py-3'}`}
            style={isDesktopOnchainMode ? { width: '100%', maxWidth: '100%' } : undefined}
        >
            {!isDesktopOnchainMode && (
                <div className="hidden lg:flex flex-none justify-end">
                    <div className="w-[280px] min-w-[280px] ml-2 mr-1 flex flex-col">
                        <div className="text-[28px] mb-3">
                            <Link to="/">idena.social</Link>
                        </div>
                        <MenuComponent postersAddress={postersAddress} unreadPostActivities={unreadPostActivities} unreadMessages={unreadMessages} showModeration={showModeration} newReportGroups={newReportGroups} variant="sidebar" />
                        <div className="mb-4" />
                        <div className="mb-4 text-[14px]">
                            <div className="flex flex-col">
                                <div className="flex flex-row mb-2 gap-1">
                                    <p className="w-13 flex-none text-right">Rpc url:</p>
                                    <input className="flex-1 py-0.5 px-1 outline-1 text-[11px] placeholder:text-ink-muted" disabled={inputNodeApplied} value={inputNodeUrl} onChange={e => setInputNodeUrl(e.target.value)} />
                                </div>
                                <div className="flex flex-row mb-1 gap-1">
                                    <p className="w-13 flex-none text-right">Api key:</p>
                                    <input className="flex-1 py-0.5 px-1 outline-1 text-[11px] placeholder:text-ink-muted" disabled={inputNodeApplied} value={inputNodeKey} onChange={e => setInputNodeKey(e.target.value)} />
                                </div>
                                {!nodeAvailable && <p className="ml-14 text-[11px] text-danger">Node Unavailable. Please try again.</p>}
                            </div>
                            <div className="flex flex-row">
                                <button className={`h-7 w-16 ml-14 mt-1 inset-ring inset-ring-line hover:bg-surface-hover cursor-pointer ${inputNodeApplied ? 'bg-surface' : 'bg-line'}`} onClick={() => setInputNodeApplied(!inputNodeApplied)}>{inputNodeApplied ? 'Change' : 'Apply!'}</button>
                                {!inputNodeApplied && <p className="w-18 ml-1.5 mt-1 text-ink-muted text-[11px]/3.5">Apply changes to take effect</p>}
                            </div>
                            {isDesktopOnchainMode && (
                                <p className="ml-14 mt-1 text-[11px] text-ink-muted">
                            Embedded in idena-desktop. Uses your current node settings and defaults to on-chain RPC only.
                                </p>
                            )}
                        </div>
                        <hr className="mb-3 text-ink-muted" />
                        <div className="flex flex-col mb-6">
                            <p>Make posts with:</p>
                            <div className="flex flex-row gap-2">
                                <input id="useRpc" type="radio" name="useRpc" value="rpc" checked={inputSendingTxs === 'rpc'} onChange={handleInputSendingTxsToggle} />
                                <label htmlFor="useRpc" className="flex-none text-right">RPC</label>
                            </div>
                            {inputSendingTxs === 'rpc' && viewOnlyNode && <p className="ml-4.5 text-[11px] text-danger">Your RPC is View-Only. Posting, liking, and tipping are disabled until the node exposes a writable account.</p>}
                            {!isDesktopOnchainMode && (
                                <div className="flex flex-row gap-2">
                                    <input id="notUseRpc" type="radio" name="useRpc" value="idena-app" checked={inputSendingTxs === 'idena-app'} onChange={handleInputSendingTxsToggle} />
                                    <label htmlFor="notUseRpc" className="flex-none text-right">Use Idena App</label>
                                </div>
                            )}
                            {!isDesktopOnchainMode && inputSendingTxs === 'idena-app' && (
                                <div className="flex flex-col ml-5 text-[14px]">
                                    <p className="mb-1">Your Idena Address:</p>
                                    <input className="flex-1 mb-1 py-0.5 px-1 outline-1 text-[11px] placeholder:text-ink-muted" disabled={inputPostersAddressApplied} value={inputPostersAddress} onChange={e => setInputPostersAddress(e.target.value)} />
                                    {postersAddressInvalid && <p className="text-[11px] text-danger">Invalid address. (Posting, liking, tipping is disabled)</p>}
                                    <div className="flex flex-row">
                                        <button className={`h-7 w-16 mt-1 inset-ring inset-ring-line hover:bg-surface-hover cursor-pointer ${inputPostersAddressApplied ? 'bg-surface' : 'bg-line'}`} onClick={() => setInputPostersAddressApplied(!inputPostersAddressApplied)}>{inputPostersAddressApplied ? 'Change' : 'Apply'}</button>
                                        {!inputPostersAddressApplied && <p className="w-18 ml-1.5 mt-1 text-ink-muted text-[11px]/3.5">Apply changes to take effect</p>}
                                    </div>
                                </div>
                            )}
                        </div>
                        <hr className="mb-3 text-ink-muted" />
                        <div className="flex flex-col mb-6">
                            <p>Find posts with:</p>
                            <div className="flex flex-row gap-2">
                                <input id="findPastPostsWith" type="radio" name="inputFindingPastPosts" value="rpc" checked={inputFindingPastPosts === 'rpc'} onChange={handleInputFindingPastPostsToggle} />
                                <label htmlFor="findPastPostsWith" className="flex-none text-right">RPC</label>
                            </div>
                            <div className="flex flex-row gap-2">
                                <input id="notUseFindPastBlocksWithTxsApi" type="radio" name="inputFindingPastPosts" value="indexer-api" checked={inputFindingPastPosts === 'indexer-api'} onChange={handleInputFindingPastPostsToggle} />
                                <label htmlFor="notUseFindPastBlocksWithTxsApi" className="flex-none text-right">Use official Idena indexer fallback</label>
                                <span
                                    className="mt-[1px] text-[11px] text-ink-muted hover:cursor-help"
                                    title="This option only helps read older history. It calls the official Idena indexer at https://api.idena.io when your own node RPC does not return enough past posts. Posting, liking, tipping and media uploads still use your own node RPC."
                                >
                            ⓘ
                                </span>
                            </div>
                            {isDesktopOnchainMode && inputFindingPastPosts === 'indexer-api' && (
                                <div className="flex flex-col ml-5 text-[14px]">
                                    <p className="text-[11px] text-ink-muted">
                                Official fallback reader:
                                    </p>
                                    <input
                                        className="flex-1 mb-1 py-0.5 px-1 outline-1 text-[11px] placeholder:text-ink-muted"
                                        disabled={true}
                                        value={officialIndexerApiUrl}
                                        readOnly={true}
                                    />
                                    <p className="text-[11px] text-ink-muted">
                                Read-only fallback for older posts. Posting still uses your node RPC.
                                    </p>
                                </div>
                            )}
                            {!isDesktopOnchainMode && inputFindingPastPosts === 'indexer-api' && (
                                <div className="flex flex-col ml-5 text-[14px]">
                                    <div className="flex flex-row gap-1">
                                        <p className="mb-1 w-13 flex-none text-right">Api Url:</p>
                                        <input className="flex-1 mb-1 py-0.5 px-1 outline-1 text-[11px] placeholder:text-ink-muted" disabled={inputIdenaIndexerApiUrlApplied} value={inputIdenaIndexerApiUrl} onChange={e => setInputIdenaIndexerApiUrl(e.target.value)} />
                                    </div>
                                    {indexerApiUrlInvalid && <p className="ml-14 text-[11px] text-danger">Invalid Api Url.</p>}
                                    <div className="flex flex-row">
                                        <button className={`h-7 w-16 mt-1 inset-ring inset-ring-line hover:bg-surface-hover cursor-pointer ${inputIdenaIndexerApiUrlApplied ? 'bg-surface' : 'bg-line'}`} onClick={() => setInputIdenaIndexerApiUrlApplied(!inputIdenaIndexerApiUrlApplied)}>{inputIdenaIndexerApiUrlApplied ? 'Change' : 'Apply'}</button>
                                        {!inputIdenaIndexerApiUrlApplied && <p className="w-18 ml-1.5 mt-1 text-ink-muted text-[11px]/3.5">Apply changes to take effect</p>}
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="mb-3 text-ink-muted">
                            <hr />
                            <div className="flex flex-row gap-1">
                                <p className="my-1 text-[14px]"><a className="hover:underline" href={termsOfServiceUrl} target="_blank" rel="noopener noreferrer">Terms of Service</a></p>
                                <p className="text-[14px]/7">|</p>
                                <p className="my-1 text-[14px]"><a className="hover:underline" href={attributionsUrl} target="_blank" rel="noopener noreferrer">Attributions</a></p>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            <div className="min-w-0 flex-1">
                <div
                    className={`mx-auto w-full ${isDesktopOnchainMode ? 'max-w-[1480px]' : 'max-w-[1080px]'}`}
                    style={isDesktopOnchainMode ? { width: '100%', maxWidth: '1480px' } : undefined}
                >
                    {isDesktopOnchainMode && (
                        <DesktopNavigation messagesReady={hostMessageCryptoEnabled && !messageSettingsInvalid} unreadPostActivities={unreadPostActivities} unreadMessages={unreadMessages} showModeration={showModeration} newReportGroups={newReportGroups} />
                    )}
                    {!isDesktopOnchainMode && (
                        <div className="lg:hidden mb-3">
                            <div className="text-[26px] mb-1">
                                <Link to="/">idena.social</Link>
                            </div>
                            <div className="flex flex-row gap-3">
                                <div className="min-w-8">
                                    <button type="button" aria-label="Toggle menu" aria-expanded={mobileMenuOpen} className="rounded-full px-3 py-2 hover:bg-surface-hover" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>Menu</button>
                                </div>
                                <div className="flex flex-row gap-1 whitespace-nowrap">
                                    <p className="my-1 text-[14px]"><a className="hover:underline" href={termsOfServiceUrl} target="_blank" rel="noopener noreferrer">Terms of Service</a></p>
                                    <p className="text-[14px]/7">|</p>
                                    <p className="my-1 text-[14px]"><a className="hover:underline" href={attributionsUrl} target="_blank" rel="noopener noreferrer">Attributions</a></p>
                                </div>
                            </div>
                            {mobileMenuOpen && (
                                <div className="mt-2 mb-4">
                                    <MenuComponent postersAddress={postersAddress} unreadPostActivities={unreadPostActivities} unreadMessages={unreadMessages} showModeration={showModeration} newReportGroups={newReportGroups} variant="sidebar" />
                                </div>
                            )}
                        </div>
                    )}
                    {flashNotice && (
                        <div
                            className={`mb-3 flex items-start justify-between gap-3 rounded-md border px-4 py-3 text-[14px] ${
                                flashNotice.type === 'error'
                                    ? 'border-red-400/40 bg-red-500/10 text-danger'
                                    : flashNotice.type === 'success'
                                        ? 'border-green-400/40 bg-green-500/10 text-tip'
                                        : 'border-amber-400/40 bg-amber-500/10 text-amber-800'
                            }`}
                            role="status"
                            aria-live="polite"
                        >
                            <p>{flashNotice.text}</p>
                            <button
                                className="cursor-pointer text-[12px] font-semibold uppercase tracking-wide text-inherit opacity-80 hover:opacity-100"
                                onClick={clearFlashNotice}
                            >
                        Dismiss
                            </button>
                        </div>
                    )}
                    <div className={`mb-3 rounded-md border px-4 py-3 text-[13px] ${activeSocialContract.legacy ? 'border-amber-400/40 bg-amber-500/10 text-amber-800' : 'border-line bg-surface text-ink'}`}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <p>
                                <strong>Contract target:</strong> {activeSocialContract.label}
                            </p>
                            <a
                                className="text-accent hover:underline"
                                href={`https://scan.idena.io/contract/${activeSocialContract.address}`}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                        scan
                            </a>
                            <button
                                className="rounded-sm bg-surface px-2 py-1 text-[12px] hover:bg-surface-hover"
                                onClick={() => setAdvancedContractControlsOpen(!advancedContractControlsOpen)}
                            >
                                {advancedContractControlsOpen ? 'Hide advanced contract target' : 'Advanced contract target'}
                            </button>
                        </div>
                        {activeSocialContract.legacy && (
                            <p className="mt-2 text-[12px]">
                        Legacy target is active. Posts, likes, tips, copied transactions, and fee estimates go to this old contract until you switch back to the current contract.
                            </p>
                        )}
                        {advancedContractControlsOpen && (
                            <div className="mt-3 border-t border-line pt-3">
                                <p className="text-[12px] text-ink-muted">
                            Use this only when you deliberately want to call an old idena.social contract. Old contracts can have different behavior and may not be where normal users expect new posts.
                                </p>
                                <label className="mt-2 flex items-start gap-2 text-[12px]">
                                    <input
                                        className="mt-0.5"
                                        type="checkbox"
                                        checked={legacyContractRiskAccepted}
                                        onChange={(event) => setLegacyContractRiskAccepted(event.target.checked)}
                                    />
                                    <span>I understand this can send on-chain calls to a legacy contract.</span>
                                </label>
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <select
                                        className="min-w-[260px] rounded-sm border border-line-strong bg-surface px-2 py-1 text-[12px] text-ink"
                                        value={inputSocialContractId}
                                        onChange={(event) => setInputSocialContractId(event.target.value as SocialContractId)}
                                    >
                                        {SOCIAL_CONTRACTS.map((contract) => (
                                            <option key={contract.id} value={contract.id}>
                                                {contract.label} - {contract.address}
                                            </option>
                                        ))}
                                    </select>
                                    <button
                                        className="rounded-sm bg-surface px-3 py-1 text-[12px] hover:bg-surface-hover"
                                        onClick={handleApplySocialContract}
                                    >
                                Apply contract target
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                    {!cacheLoaded && pathname !== '/settings' ? (
                        <p className="px-4 py-6 text-[14px] text-ink-muted" role="status">Synchronizing moderation history before showing social content. Retrying if the indexer is unavailable.</p>
                    ) : <Outlet
                        context={{
                            inputNodeApplied,
                            inputNodeUrl,
                            setInputNodeUrl,
                            nodeAvailable,
                            inputNodeKey,
                            setInputNodeKey,
                            setInputNodeApplied,
                            inputSendingTxs,
                            webAppUrl,
                            setWebAppUrl,
                            handleInputSendingTxsToggle,
                            viewOnlyNode,
                            inputPostersAddressApplied,
                            inputPostersAddress,
                            setInputPostersAddress,
                            postersAddressInvalid,
                            setInputPostersAddressApplied,
                            inputFindingPastPosts,
                            handleInputFindingPastPostsToggle,
                            inputIdenaIndexerApiUrlApplied,
                            inputIdenaIndexerApiUrl,
                            setInputIdenaIndexerApiUrl,
                            indexerApiUrlInvalid,
                            setInputIdenaIndexerApiUrlApplied,
                            embeddedDesktopOnchainMode: isDesktopOnchainMode,
                            hostMessageCryptoEnabled,
                            officialIndexerApiUrl,
                            currentBlockCaptured,
                            latestPosts,
                            latestActivity,
                            postLatestActivityRef,
                            postsRef,
                            postersRef,
                            replyPostsTreeRef,
                            deOrphanedReplyPostsTreeRef,
                            discussPrefix,
                            messagePrefix,
                            scanningPastBlocks,
                            setScanningPastBlocks,
                            noMorePastBlocks,
                            pastBlockCaptured,
                            SET_NEW_POSTS_ADDED_DELAY,
                            inputPostDisabled,
                            copyPostTxHandler,
                            submitPostHandler,
                            submitLikeHandler,
                            copyMessageTxHandler,
                            submitMessageHandler,
                            submitMessageLikeHandler,
                            submittingPost,
                            submittingLike,
                            submittingTip,
                            submittingMessage,
                            browserStateHistoryRef,
                            setBrowserStateHistorySettings,
                            handleOpenLikesModal,
                            handleOpenTipsModal,
                            handleOpenSendTipModal,
                            handleOpenAddMediaModal,
                            handleOpenRpcMakePostModal,
                            handleOpenRpcSendMessageModal,
                            handleOpenEditProfileModal,
                            retryPostMediaHandler,
                            retryMessageMediaHandler,
                            handleExpandImageModal,
                            handleSubmitPubkeyModal,
                            tipsRef,
                            postTipsRef,
                            setPostMediaAttachmentHandler,
                            postMediaAttachmentsRef,
                            makePostsWith: inputSendingTxs,
                            estimatePostCostHandler,
                            mainComposerCostEstimate,
                            setMainComposerCostEstimate,
                            mainComposerCostEstimateError,
                            setMainComposerCostEstimateError,
                            mainComposerCostEstimateLoading,
                            setMainComposerCostEstimateLoading,
                            desktopBootstrap,
                            activeSocialContract,
                            activeContractAddress,
                            rpcClientRef,
                            encryptedPrivateKey,
                            setEncryptedPrivateKey,
                            password,
                            setPassword,
                            inputCredentialsApplied,
                            credentialsInvalid,
                            handleSetInputCredentialsApplied,
                            restoreDefaultSettings,
                            zeroAddress,
                            latestConversationActivity,
                            postersAddress,
                            conversationsRef,
                            messagesRef,
                            messageSettingsInvalid,
                            findPostsWithRef: inputFindingPastPostsRef,
                            indexerApiUrlRef,
                            profileActivityRef,
                            postActivityRef,
                            unreadPostActivityThisVisitRef,
                            messageReadStatusRef,
                            unreadMessagesThisVisitRef,
                        }}
                    />}
                    {cacheLoaded && pathname !== '/settings' && (
                        <div className="mb-5">
                            <ScanBlocksComponent
                                currentBlockCaptured={currentBlockCaptured}
                                scanningPastBlocks={scanningPastBlocks}
                                setScanningPastBlocks={setScanningPastBlocks}
                                noMorePastBlocks={noMorePastBlocks}
                                pastBlockCaptured={pastBlockCaptured}
                                nodeAvailable={nodeAvailable}
                                variant="row"
                            />
                        </div>
                    )}
                    {cacheLoaded && pathname !== '/settings' && (
                        <div className="sticky bottom-4 text-right">
                            <ScrollToTopButtonComponent />
                        </div>
                    )}
                </div>
            </div>
            <div onClick={(e) => e.stopPropagation()}>
                <Modal
                    isOpen={!!modalOpen} 
                    onRequestClose={closeModal}
                    overlayClassName={modalClassNames.overlay}
                    className={modalClassNames.content}
                >
                    <button type="button" aria-label="Close" title="Close" className="sticky top-2 z-10 mt-2 ml-2 -mb-11 flex size-9 cursor-pointer items-center justify-center rounded-full hover:bg-ink/10" onClick={closeModal}><CloseIcon className="size-5" /></button>
                    {modalOpen === 'messageFee'  && messageFeeQuote && (
                        <div className="w-full sm:w-[500px] px-3 text-center">
                            <p className="mb-2">Confirm message fee</p>
                            <p>Maximum message fee: {messageFeeQuote.maxFee} IDNA</p>
                            {messageFeeQuote.remainingUploads > 0 && <p className="mt-2">Plus storage fees for {messageFeeQuote.remainingUploads} encrypted {messageFeeQuote.remainingUploads === 1 ? 'file' : 'files'}.</p>}
                            <button className="my-3 px-3 py-1 bg-surface hover:bg-surface-hover cursor-pointer" onClick={() => finishMessageFeeConfirmation(true)}>Send message</button>
                        </div>
                    )}
                    {modalOpen === 'likes' && <ModalLikesTipsComponent heading={'Likes'} modalItemsRef={modalLikePostsRef} postersRef={postersRef} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'tips' && <ModalLikesTipsComponent heading={'Tips'} modalItemsRef={modalTipsRef} postersRef={postersRef} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'sendTip' && <ModalSendTipComponent modalSendTipRef={modalSendTipRef} idenaWalletBalance={idenaWalletBalance} submitSendTipHandler={submitSendTipHandler} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'addMedia' && <ModalAddMediaComponent modalAddMediaRef={modalAddMediaRef} freeSlots={getFreeMediaSlots(modalAddMediaRef.current)} addMediaHandler={addMediaHandler} rpcClient={rpcClientRef.current!} postersAddress={postersAddress} makePostsWith={inputSendingTxs} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'rpcMakePost' && <ModalRpcMakePostComponent modalRpcMakePostRef={modalRpcMakePostRef} estimatePostCostHandler={estimatePostCostHandler} submitPostHandler={submitPostHandler} postersAddress={postersAddress} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'rpcSendMessage' && <ModalRpcSendMessageComponent modalRpcSendMessageRef={modalRpcSendMessageRef} submitMessageHandler={submitMessageHandler} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'expandImage' && <ModalExpandImageComponent modalExpandImageRef={modalExpandImageRef} />}
                    {modalOpen === 'submitPubKey' && <ModalSubmitPubKeyComponent modalSubmitPubkeyRef={modalSubmitPubKeyRef} postersRef={postersRef} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'moderation' && rpcClientRef.current && <ModalModerationComponent
                        request={modalModerationRef.current}
                        rpcClient={rpcClientRef.current}
                        postersAddress={postersAddress}
                        makePostsWith={inputSendingTxs}
                        useIndexer={inputFindingPastPostsRef.current === 'indexer-api'}
                        indexerApiUrlRef={indexerApiUrlRef}
                        postersRef={postersRef}
                        postsRef={postsRef}
                        profileActivityPostIds={getProfileActivityPostIds}
                        moderatorRole={moderatorRole}
                        sendModerationCallHandler={sendModerationCallHandler}
                        moderationChangedHandler={moderationChangedHandler}
                        closeModal={closeModal}
                        lockModal={(locked) => { modalLockedRef.current = locked; }}
                    />}
                    {modalOpen === 'verifyModerator' && rpcClientRef.current && <ModalVerifyModeratorComponent
                        rpcClient={rpcClientRef.current}
                        postersAddress={postersAddress}
                        makePostsWith={inputSendingTxs}
                        webAppUrl={webAppUrl}
                        callbackUrl={callbackUrl}
                        indexerApiUrlRef={indexerApiUrlRef}
                        verifiedHandler={() => { witnessVerifiedRef.current = true; forceUpdate(); }}
                        closeModal={closeModal}
                    />}
                    {modalOpen === 'editProfile' && rpcClientRef.current && <ModalEditProfileComponent rpcClient={rpcClientRef.current} postersAddress={postersAddress} makePostsWith={inputSendingTxs} sendProfileCallHandler={sendProfileCallHandler} profileUpdatedHandler={profileUpdatedHandler} />}
                </Modal>
            </div>
        </main>
    );
    return <AppContext.Provider value={appContextValue}>{mainContent}</AppContext.Provider>;
};

export default App;
