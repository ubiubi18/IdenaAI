import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../App.exports';
import ConversationComponent from './ConversationComponent';

const renderConversation = (
    conversations: Record<string, Conversation>,
    messages: Record<string, any> = {},
    posters: Record<string, any> = {},
    replyPostsTree: Record<string, string> = {},
    deOrphanedReplyPostsTree: Record<string, string> = {},
) => renderToStaticMarkup(
    <MemoryRouter initialEntries={['/conversation/missing']}>
        <ConversationComponent
            conversationKey="missing"
            postersAddress="0x0000000000000000000000000000000000000001"
            replyPostsTreeRef={{ current: replyPostsTree }}
            deOrphanedReplyPostsTreeRef={{ current: deOrphanedReplyPostsTree }}
            postersRef={{ current: posters }}
            conversationsRef={{ current: conversations }}
            messagesRef={{ current: messages }}
            messageReadStatusRef={{ current: new Map() }}
            unreadMessagesThisVisitRef={{ current: new Map() }}
            postMediaAttachmentsRef={{ current: {} }}
            browserStateHistoryRef={{ current: {} }}
            setBrowserStateHistorySettings={vi.fn()}
            inputPostDisabled={false}
            submitting={false}
            messageSettingsInvalid={false}
            copyMessageTxHandler={vi.fn()}
            submitMessageHandler={vi.fn()}
            submitMessageLikeHandler={vi.fn()}
            makePostsWith="rpc"
            handleOpenRpcSendMessageModal={vi.fn()}
            SET_NEW_POSTS_ADDED_DELAY={20}
            handleOpenLikesModal={vi.fn()}
            handleSubmitPubkeyModal={vi.fn()}
            handleOpenAddMediaModal={vi.fn()}
            handleExpandImageModal={vi.fn()}
            retryMessageMediaHandler={vi.fn()}
            submittingMessage=""
            submittingLike=""
            messagePrefix="message:"
            isConversationOutlet={true}
        />
    </MemoryRouter>,
);

describe('ConversationComponent route hydration', () => {
    it('renders an unavailable state instead of throwing for an unknown route key', () => {
        const markup = renderConversation({});

        expect(markup).toContain('conversation is not available yet');
        expect(markup).toContain('role="status"');
    });

    it('renders a loading state while participant details are unresolved', () => {
        const sender = '0x0000000000000000000000000000000000000001';
        const recipient = '0x0000000000000000000000000000000000000002';
        const markup = renderConversation(
            { missing: { participants: [sender, recipient], messages: ['1'] } },
            {
                1: {
                    messageId: '1',
                    participants: [sender, recipient],
                },
            },
        );

        expect(markup).toContain('participant details are still loading');
        expect(markup).toContain('role="status"');
    });

    it('keeps message reactions out of the timeline while counting them on their parent', () => {
        const sender = '0x0000000000000000000000000000000000000001';
        const recipient = '0x0000000000000000000000000000000000000002';
        const messageDetails = { stake: 1, state: 'Human', age: 2 };
        const markup = renderConversation(
            { missing: { participants: [sender, recipient], messages: ['1', '2'] } },
            {
                1: {
                    timestamp: 1,
                    txHash: 'visible-message-transaction',
                    messageId: '1',
                    sender,
                    participants: [sender, recipient],
                    conversationKey: 'missing',
                    channelId: '',
                    message: 'visible parent message',
                    replyToMessageId: '',
                    tags: [],
                    textPassword: '',
                    mediaPassword: '',
                    sendersDetails_atTimeOfMessage: messageDetails,
                    isLike: false,
                    orphaned: false,
                },
                2: {
                    timestamp: 2,
                    txHash: 'reaction-only-transaction',
                    messageId: '2',
                    sender: recipient,
                    participants: [sender, recipient],
                    conversationKey: 'missing',
                    channelId: '',
                    message: '❤️',
                    replyToMessageId: '1',
                    tags: [],
                    textPassword: '',
                    mediaPassword: '',
                    sendersDetails_atTimeOfMessage: messageDetails,
                    isLike: true,
                    orphaned: false,
                },
            },
            {
                [recipient]: {
                    address: recipient,
                    age: 2,
                    pubkey: 'recipient-public-key',
                    stake: '1',
                    state: 'Human',
                },
            },
            { 'message:1-0': '2' },
        );

        expect(markup).toContain('Messages (1)');
        expect(markup).toContain('visible parent message');
        expect(markup).toContain('visible-message-transaction');
        expect(markup).not.toContain('reaction-only-transaction');
        expect(markup).toMatch(/<button[^>]*>1<\/button>/);
    });

    it('renders old flip delivery messages as text, without market actions', () => {
        const author = `0x${'a'.repeat(40)}`;
        const currentBuyer = '0x0000000000000000000000000000000000000001';
        const envelope = (buyer: string, contract = 'c'.repeat(40)) => `{"format":"fod.direct-delivery","version":2,"network":"idena","contract":"${contract}","author":"${'a'.repeat(40)}","offerId":"${'d'.repeat(64)}","orderId":1,"orderNonce":1,"buyer":"${buyer}","deliveryKey":"04${'e'.repeat(128)}","ciphertext":"${'f'.repeat(438)}"}`;
        const message = {
            timestamp: 1,
            txHash: 'synthetic-transaction',
            messageId: '1',
            sender: author,
            participants: [author, currentBuyer],
            message: envelope(currentBuyer.slice(2)),
            replyToMessageId: '',
            sendersDetails_atTimeOfMessage: { stake: 1, state: 'Human', age: 2 },
            isLike: false,
        };
        const posters = { [author]: { address: author, age: 2, pubkey: 'synthetic-key', stake: '1', state: 'Human' } };

        const conversation = { missing: { participants: [author, currentBuyer], messages: ['1'] } };
        const markup = renderConversation(conversation, { 1: message }, posters);
        expect(markup).toContain('fod.direct-delivery');
        expect(markup).not.toContain('Check flip keys');
        expect(markup).not.toContain('Copy flip delivery');
        expect(markup).not.toContain('Save flip delivery');
        expect(markup).not.toContain('Save keys or confirm payment');
    });
});
