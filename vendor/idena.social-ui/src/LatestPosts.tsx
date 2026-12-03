import { MAX_POST_MEDIA_BYTES_RPC, type MediaItem, type Post, type Poster, type PostTips } from './logic/asyncUtils';
import type { PostCost } from './logic/postCost';
import { Navigate, useLocation, useNavigate, useOutletContext, useParams } from 'react-router';
import PostComponent from './components/PostComponent';
import { type BrowserStateHistorySettings, type MouseEventLocal, type PostMediaAttachment } from './App.exports';
import { useEffect, useReducer, useRef, useState } from 'react';
import type { DesktopBootstrap } from './logic/desktopBootstrap';
import SortPostsByComponent from './components/SortPostsByComponent';
import MediaGalleryComponent from './components/MediaGalleryComponent';
import type { SocialContractOption } from './logic/socialContracts';
import { isRenderableTopLevelPost } from './logic/feedVisibility';
import PageHeaderComponent from './components/PageHeaderComponent';
import ComposerToolbarComponent from './components/ComposerToolbarComponent';
import { MAX_POST_MEDIA_ITEMS } from './logic/media';
import { withMovedMediaAttachment, withoutMediaAttachment } from './logic/utils';
import { useInfiniteScroll } from './logic/useInfiniteScroll';
import { getDisplayTopic, getTopicChannelId, getTopicFromChannelId, isValidTopicName } from './logic/topics';
import { createPostDisplayResolverFromRefs } from './logic/postDisplay';
import OwnBanNoticeComponent from './components/OwnBanNoticeComponent';
import { useAppContext } from './AppContext';

type LatestPostsProps = {
    currentBlockCaptured: number,
    nodeAvailable: boolean,
    latestPosts: string[],
    latestActivity: string[],
    postsRef: React.RefObject<Record<string, Post>>,
    postersRef: React.RefObject<Record<string, Poster>>,
    replyPostsTreeRef: React.RefObject<Record<string, string>>,
    deOrphanedReplyPostsTreeRef: React.RefObject<Record<string, string>>,
    discussPrefix: string,
    scanningPastBlocks: boolean,
    setScanningPastBlocks: React.Dispatch<React.SetStateAction<boolean>>,
    noMorePastBlocks: boolean,
    pastBlockCaptured: number,
    SET_NEW_POSTS_ADDED_DELAY: number,
    inputPostDisabled: boolean,
    submitting: boolean,
    copyPostTxHandler: (location: string, replyToPostId?: string | undefined, channelId?: string | undefined) => Promise<void>,
    submitPostHandler: (location: string, replyToPostId?: string | undefined, channelId?: string | undefined, storeTextIpfs?: boolean | undefined, storeMediaIpfs?: boolean | undefined) => Promise<void>,
    submitLikeHandler: (emoji: string, location: string, replyToPostId?: string | undefined, channelId?: string | undefined) => Promise<void>,
    submittingPost: string,
    submittingLike: string,
    submittingTip: string,
    browserStateHistoryRef: React.RefObject<Record<string, BrowserStateHistorySettings>>,
    setBrowserStateHistorySettings: (pageDomSetting: Partial<BrowserStateHistorySettings>, rerender?: boolean) => void,
    handleOpenLikesModal: (e: MouseEventLocal, likePosts: Post[]) => void,
    handleOpenTipsModal: (e: MouseEventLocal, likePosts: string[]) => void,
    handleOpenSendTipModal: (e: MouseEventLocal, location: string, tipToPost: Post) => void,
    handleOpenAddMediaModal: (e: MouseEventLocal, location: string, source: string) => void,
    handleOpenRpcMakePostModal: (e: MouseEventLocal, location: string, replyToPostId?: string, channelId?: string) => void,
    handleExpandImageModal: (e: MouseEventLocal, items: MediaItem[], index: number) => void,
    retryPostMediaHandler: (id: string) => Promise<boolean>,
    postTipsRef: React.RefObject<Record<string, PostTips>>,
    postMediaAttachmentsRef: React.RefObject<Record<string, PostMediaAttachment[] | undefined>>,
    makePostsWith: string,
    estimatePostCostHandler: (location: string, replyToPostId: string | undefined, channelId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => Promise<PostCost>,
    mainComposerCostEstimate: PostCost | null,
    setMainComposerCostEstimate: React.Dispatch<React.SetStateAction<PostCost | null>>,
    mainComposerCostEstimateError: string,
    setMainComposerCostEstimateError: React.Dispatch<React.SetStateAction<string>>,
    mainComposerCostEstimateLoading: boolean,
    setMainComposerCostEstimateLoading: React.Dispatch<React.SetStateAction<boolean>>,
    inputSendingTxs: string,
    embeddedDesktopOnchainMode?: boolean,
    desktopBootstrap?: DesktopBootstrap,
    activeSocialContract: SocialContractOption,
    activeContractAddress: string,
};

function HoverInfo({ label, widthClass = 'w-72' }: { label: string, widthClass?: string }) {
    const [open, setOpen] = useState(false);

    return (
        <span
            className="relative ml-1 inline-flex align-middle"
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
        >
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-stone-500 text-[10px] font-[700] text-ink-muted hover:cursor-help">i</span>
            <span
                className={`pointer-events-none absolute left-1/2 top-full z-50 mt-2 -translate-x-1/2 rounded-md border border-line bg-surface px-3 py-2 text-left text-[11px] leading-4 text-ink shadow-2xl ${widthClass}`}
                style={{ display: open ? 'block' : 'none' }}
            >
                {label}
            </span>
        </span>
    );
}

function LatestPosts() {
    const { postersAddress } = useAppContext();
    const location = useLocation();
    const navigate = useNavigate();
    const { topic: topicParam } = useParams();
    const topic = topicParam?.toLowerCase();
    const topicValid = !topic || isValidTopicName(topic);
    const composerLocation = topic ? `topic-${topic}` : 'main';
    const composerChannelId = topic ? getTopicChannelId(topic) : undefined;

    const { key: locationKey } = location;

    const {
        currentBlockCaptured,
        nodeAvailable,
        latestPosts,
        latestActivity,
        postsRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        postersRef,
        discussPrefix,
        SET_NEW_POSTS_ADDED_DELAY,
        inputPostDisabled,
        submitting,
        copyPostTxHandler,
        submitPostHandler,
        submitLikeHandler,
        submittingPost,
        submittingLike,
        submittingTip,
        browserStateHistoryRef,
        setBrowserStateHistorySettings,
        handleOpenLikesModal,
        handleOpenTipsModal,
        handleOpenSendTipModal,
        handleOpenAddMediaModal,
        handleOpenRpcMakePostModal,
        handleExpandImageModal,
        retryPostMediaHandler,
        postTipsRef,
        postMediaAttachmentsRef,
        makePostsWith,
        estimatePostCostHandler,
        mainComposerCostEstimate,
        setMainComposerCostEstimate,
        mainComposerCostEstimateError,
        setMainComposerCostEstimateError,
        mainComposerCostEstimateLoading,
        setMainComposerCostEstimateLoading,
        inputSendingTxs,
        embeddedDesktopOnchainMode,
        desktopBootstrap,
        activeSocialContract,
        activeContractAddress,
    } = useOutletContext() as LatestPostsProps;

    const [, forceUpdate] = useReducer(x => x + 1, 0);
    const [mainDraftText, setMainDraftText] = useState('');
    const lastAppliedPrefillRef = useRef('');
    const previousComposerLocationRef = useRef(composerLocation);
    const proposalMode = desktopBootstrap?.proposalMode === true;
    const proposalPublishingEnabled = proposalMode
        ? desktopBootstrap?.proposalPublishingEnabled !== false
        : true;
    const proposalTag = desktopBootstrap?.proposalTag || '#IdenaDAO';
    const normalizedProposalTag = proposalTag.trim().toLowerCase();
    const proposalComposerPlaceholder = desktopBootstrap?.composerPlaceholder
        || 'Draft your governance proposal here.';
    const proposalComposerHint = desktopBootstrap?.composerHint
        || `Only posts containing ${proposalTag} are surfaced in this governance view.`;
    const proposalPrefillText = desktopBootstrap?.composerPrefillText || '';
    const mainComposerDisabled = inputPostDisabled || (proposalMode && !proposalPublishingEnabled);

    if (!browserStateHistoryRef.current[locationKey]?.sortPostsBy) {
        setBrowserStateHistorySettings({ sortPostsBy: 'latest-posts' });
    }

    const sortPostsBy = browserStateHistoryRef.current[locationKey].sortPostsBy;
    const sortedPostIds = sortPostsBy === 'latest-posts' ? latestPosts : latestActivity;
    const resolveDisplay = createPostDisplayResolverFromRefs(postsRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef);
    const mainPostMediaAttachments = postMediaAttachmentsRef.current[`post-${composerLocation}`] ?? [];
    const attachmentFingerprint = mainPostMediaAttachments.map(({ file, ipfsUrl }) => `${file.name}:${file.size}:${file.lastModified}:${ipfsUrl ?? ''}`).join('|');
    const mainFeeTooltipText = mainComposerCostEstimate
        ? `Estimated total from your node: ${mainComposerCostEstimate.total.toString()} iDNA. Maximum balance needed for the transactions: ${mainComposerCostEstimate.most.toString()} iDNA. Only the fees used are charged.`
        : 'Start typing or attach media to request a cost estimate from your own node RPC.';
    const renderablePostIds = sortedPostIds.filter((postId) =>
        isRenderableTopLevelPost(postsRef.current[postId]) && resolveDisplay(postId) !== 'removed' &&
        (!topic || (topicValid && getTopicFromChannelId(postsRef.current[postId]?.channelId ?? '') === topic))
    );
    const visiblePostIds = proposalMode
        ? renderablePostIds.filter((postId) => {
            const post = postsRef.current[postId];
            return !post?.replyToPostId && !!post?.message?.toLowerCase().includes(normalizedProposalTag);
        })
        : renderablePostIds;

    const { visibleItems: pagedPostIds, hasMore, sentinelRef } = useInfiniteScroll(
        visiblePostIds,
        `${locationKey}-${sortPostsBy}-${proposalMode}-${topic ?? ''}`,
    );

    useEffect(() => {
        if (previousComposerLocationRef.current === composerLocation) return;
        previousComposerLocationRef.current = composerLocation;
        setMainDraftText('');
        setMainComposerCostEstimate(null);
        setMainComposerCostEstimateError('');
    }, [composerLocation, setMainComposerCostEstimate, setMainComposerCostEstimateError]);

    useEffect(() => {
        if (!proposalMode) {
            lastAppliedPrefillRef.current = '';
            return;
        }

        if (lastAppliedPrefillRef.current === proposalPrefillText) {
            return;
        }

        const previousPrefill = lastAppliedPrefillRef.current;
        lastAppliedPrefillRef.current = proposalPrefillText;

        setMainDraftText((currentValue) => {
            if (!currentValue.trim() || currentValue === previousPrefill) {
                return proposalPrefillText;
            }

            return currentValue;
        });
    }, [proposalMode, proposalPrefillText]);

    useEffect(() => {
        if (submittingPost !== composerLocation) {
            return undefined;
        }

        const clearDraftTimer = window.setTimeout(() => {
            setMainDraftText('');
            setMainComposerCostEstimate(null);
            setMainComposerCostEstimateError('');
        }, 0);

        return () => window.clearTimeout(clearDraftTimer);
    }, [
        setMainComposerCostEstimate,
        setMainComposerCostEstimateError,
        submittingPost,
        composerLocation,
    ]);

    useEffect(() => {
        let canceled = false;
        const runEstimate = async () => {
            setMainComposerCostEstimateError('');

            if (inputSendingTxs !== 'rpc' || mainComposerDisabled) {
                setMainComposerCostEstimate(null);
                setMainComposerCostEstimateLoading(false);
                return;
            }

            if (!mainDraftText && mainPostMediaAttachments.length === 0) {
                setMainComposerCostEstimate(null);
                setMainComposerCostEstimateLoading(false);
                return;
            }

            setMainComposerCostEstimateLoading(true);

            try {
                const estimate = await estimatePostCostHandler(composerLocation, undefined, composerChannelId, true, true);
                if (!canceled) {
                    setMainComposerCostEstimate(estimate);
                }
            } catch {
                if (!canceled) {
                    setMainComposerCostEstimate(null);
                    setMainComposerCostEstimateError('Fee estimate unavailable right now.');
                }
            } finally {
                if (!canceled) {
                    setMainComposerCostEstimateLoading(false);
                }
            }
        };

        const timeoutId = setTimeout(runEstimate, 350);

        return () => {
            canceled = true;
            clearTimeout(timeoutId);
        };
    }, [
        estimatePostCostHandler,
        inputSendingTxs,
        mainComposerDisabled,
        mainDraftText,
        attachmentFingerprint,
        composerLocation,
        composerChannelId,
        setMainComposerCostEstimate,
        setMainComposerCostEstimateError,
        setMainComposerCostEstimateLoading,
    ]);
    const removeMediaHandler = (e: MouseEventLocal, location: string, index?: number) => {
        e?.stopPropagation();

        postMediaAttachmentsRef.current = withoutMediaAttachment(postMediaAttachmentsRef.current, `post-${location}`, index);
        forceUpdate();
    };

    const reorderMediaHandler = (location: string, from: number, to: number) => {
        postMediaAttachmentsRef.current = withMovedMediaAttachment(postMediaAttachmentsRef.current, `post-${location}`, from, to);
        forceUpdate();
    };

    if (topicParam && topicParam !== topic) {
        return <Navigate to={`/topics/${topic}`} replace />;
    }

    if (!topicValid) {
        return <p className="px-8 py-6 text-center text-[15px] text-ink-muted">Invalid topic name. Use 3 to 21 lowercase letters, digits or underscores.</p>;
    }

    return (<>
        {topic && <PageHeaderComponent title={getDisplayTopic(topic)} subtitle={`${visiblePostIds.length} ${visiblePostIds.length === 1 ? 'post' : 'posts'}`} onBack={() => navigate(-1)} />}
        <div
            className={`mt-3 mb-6 ${embeddedDesktopOnchainMode ? 'mx-auto w-full max-w-[1360px]' : 'w-full'}`}
            style={embeddedDesktopOnchainMode ? { width: '100%', maxWidth: '1360px' } : undefined}
        >
            {proposalMode && (
                <div className="mb-3 rounded-md border border-accent/30 bg-blue-500/10 px-4 py-3 text-[13px] text-ink">
                    <p className="font-[700]">IdenaDAO proposal mode</p>
                    <p className="mt-1 text-ink-muted">{proposalComposerHint}</p>
                    {!proposalPublishingEnabled && (
                        <p className="mt-2 text-amber-700">
                            Validation is required before this governance composer can publish a new proposal.
                        </p>
                    )}
                </div>
            )}
            <OwnBanNoticeComponent postersAddress={postersAddress} className="mx-4" />
            <textarea
                key={composerLocation}
                id={`post-input-${composerLocation}`}
                rows={4}
                className={`block w-full resize-none bg-transparent outline-none text-xl/6 py-3 px-4 placeholder:text-ink-muted scrollbar-thin ${embeddedDesktopOnchainMode ? 'h-[120px] overflow-y-auto' : 'field-sizing-content min-h-[104px] max-h-[520px]'}`}
                placeholder={proposalMode ? proposalComposerPlaceholder : topic ? `Post in ${getDisplayTopic(topic)}` : 'Write your post here...'}
                disabled={mainComposerDisabled}
                value={mainDraftText}
                onChange={(event) => setMainDraftText(event.target.value)}
            />
            {mainPostMediaAttachments.length > 0 && <div className="mx-4 my-1">
                <MediaGalleryComponent
                    files={mainPostMediaAttachments.map((attachment) => attachment.file)}
                    singleClassName="max-h-[640px] w-auto max-w-full rounded-sm"
                    gridClassName="w-full"
                    onRemove={(e, index) => removeMediaHandler(e, composerLocation, index)}
                    onReorder={(from, to) => reorderMediaHandler(composerLocation, from, to)}
                />
            </div>}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-muted">
                <p>
                    <strong>Media limit:</strong> {MAX_POST_MEDIA_ITEMS} files, {Math.round(MAX_POST_MEDIA_BYTES_RPC / 1000)} KB each
                    <HoverInfo label="Images, video and sound are prepared before upload. The desktop RPC bridge accepts up to five media files of 900 KB each after preparation and stores them through your own node IPFS path before referencing the CIDs on-chain." />
                </p>
                <p>
                    <strong>Posting model:</strong> RPC + on-chain reference
                    <HoverInfo label="When enabled in the RPC posting dialog, text and local media add dna_storeToIpfs transactions before the contract call. Existing IPFS media is referenced directly." />
                </p>
                <p className={activeSocialContract.legacy ? 'text-amber-700' : ''}>
                    <strong>Contract:</strong> {activeSocialContract.shortLabel}
                    <HoverInfo label={`Calls are sent to ${activeSocialContract.address}. Use the advanced contract target control above to switch back to the current contract.`} widthClass="w-80" />
                </p>
                <p>
                    <strong>Current max-fee:</strong>{' '}
                    {mainComposerCostEstimateLoading
                        ? 'estimating…'
                        : mainComposerCostEstimate
                            ? `${mainComposerCostEstimate.most.toString()} iDNA`
                            : mainComposerCostEstimateError || 'start typing or attach media'}
                    <HoverInfo label={mainFeeTooltipText} widthClass="w-80" />
                </p>
                {mainComposerCostEstimateError && !mainComposerCostEstimateLoading && (
                    <p className="text-danger">{mainComposerCostEstimateError}</p>
                )}
            </div>
            <div className="mt-3 border-t border-line pt-2">
                <ComposerToolbarComponent
                    attachmentCount={mainPostMediaAttachments.length}
                    maxAttachments={MAX_POST_MEDIA_ITEMS}
                    onAddImage={(e) => !mainComposerDisabled && handleOpenAddMediaModal(e, composerLocation, 'post')}
                    onRemoveImage={(e) => !mainComposerDisabled && removeMediaHandler(e, composerLocation)}
                    copyTxId={`post-copytx-${composerLocation}`}
                    onCopyTx={() => !mainComposerDisabled && copyPostTxHandler(composerLocation, undefined, composerChannelId)}
                    submitText={submittingPost === composerLocation ? 'Posting...' : 'Post'}
                    onSubmit={(e) => makePostsWith === 'rpc' ? handleOpenRpcMakePostModal(e, composerLocation, undefined, composerChannelId) : submitPostHandler(composerLocation, undefined, composerChannelId)}
                    submitDisabled={mainComposerDisabled}
                    hint="Your post will take time to display due to blockchain acceptance."
                />
                {proposalMode && proposalPrefillText && <button type="button" className="mt-2 text-[13px] text-accent hover:underline" disabled={mainComposerDisabled} onClick={() => setMainDraftText(proposalPrefillText)}>Restore template</button>}
            </div>
        </div>
        {proposalMode && visiblePostIds.length === 0 && (
            <div className="my-4 rounded-md border border-line bg-surface px-4 py-3 text-[13px] text-ink-muted">
                No tagged IdenaDAO proposals are visible yet. Publish a post that includes {proposalTag} to seed this governance feed.
            </div>
        )}
        {topic && visiblePostIds.length === 0 && (
            <p className="px-8 py-6 text-center text-[15px] text-ink-muted">No posts found in {getDisplayTopic(topic)} yet. Write the first one or scan more past blocks.</p>
        )}
        <div className="text-center my-3">
            <p>Current Block: #{currentBlockCaptured ? currentBlockCaptured : (nodeAvailable ? 'Loading...' : '')}</p>
            {!nodeAvailable && <p className="text-[11px] text-danger">Blocks are not being captured. Please update your node.</p>}
        </div>
        <PageHeaderComponent sticky={false}>
            <SortPostsByComponent sortPostsBy={sortPostsBy} setBrowserStateHistorySettings={setBrowserStateHistorySettings} />
        </PageHeaderComponent>
        <ul>
            {pagedPostIds.map((postId) => (
                <li key={postId}>
                    <PostComponent
                        uniqueKey={postId}
                        postId={postId}
                        postsRef={postsRef}
                        postersRef={postersRef}
                        replyPostsTreeRef={replyPostsTreeRef}
                        deOrphanedReplyPostsTreeRef={deOrphanedReplyPostsTreeRef}
                        discussPrefix={discussPrefix}
                        SET_NEW_POSTS_ADDED_DELAY={SET_NEW_POSTS_ADDED_DELAY}
                        inputPostDisabled={inputPostDisabled}
                        submitting={submitting}
                        copyPostTxHandler={copyPostTxHandler}
                        submitPostHandler={submitPostHandler}
                        submitLikeHandler={submitLikeHandler}
                        submittingPost={submittingPost}
                        submittingLike={submittingLike}
                        submittingTip={submittingTip}
                        browserStateHistoryRef={browserStateHistoryRef}
                        setBrowserStateHistorySettings={setBrowserStateHistorySettings}
                        handleOpenLikesModal={handleOpenLikesModal}
                        handleOpenTipsModal={handleOpenTipsModal}
                        handleOpenSendTipModal={handleOpenSendTipModal}
                        handleOpenAddMediaModal={handleOpenAddMediaModal}
                        handleOpenRpcMakePostModal={handleOpenRpcMakePostModal}
                        handleExpandImageModal={handleExpandImageModal}
                        retryPostMediaHandler={retryPostMediaHandler}
                        postTipsRef={postTipsRef}
                        postMediaAttachmentsRef={postMediaAttachmentsRef}
                        makePostsWith={makePostsWith}
                        activeContractAddress={activeContractAddress}
                    />
                </li>
            ))}
        </ul>
        {hasMore && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
    </>);
}

export default LatestPosts;
