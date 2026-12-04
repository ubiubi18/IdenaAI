import {keccak256} from 'js-sha3';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {getAddressTxsWithIdenaIndexerApi, processMessage, type Poster} from './asyncUtils';
import {likeEmoji} from './utils';

const sender = '0x0000000000000000000000000000000000000001';
const recipient = '0x0000000000000000000000000000000000000002';

const toHex = (value: string) =>
    `0x${Array.from(new TextEncoder().encode(value), byte => byte.toString(16).padStart(2, '0')).join('')}`;

const poster = (address: string): Poster => ({
    address,
    age: 1,
    pubkey: '',
    stake: '0',
    state: 'Human',
});

describe('bounded moderation indexer responses', () => {
    it('rejects a response body above the requested limit', async () => {
        const originalFetch = globalThis.fetch;
        vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('{"result":[]}'));
                controller.close();
            },
        }))));
        try {
            const response = await getAddressTxsWithIdenaIndexerApi('https://indexer.example', sender, 100, undefined, 4);
            expect(response.error).toBeInstanceOf(Error);
        } finally {
            vi.stubGlobal('fetch', originalFetch);
        }
    });
});

describe('desktop direct-message processing', () => {
    beforeAll(() => {
        vi.stubGlobal(
            'DOMParser',
            class {
                parseFromString(value: string) {
                    return {body: {textContent: value}};
                }
            },
        );
    });

    afterAll(() => {
        vi.unstubAllGlobals();
    });

    it('uses the host bridge without exposing manual key credentials', async () => {
        const plaintext = JSON.stringify([
            [sender, recipient],
            '',
            'hello from the verified host bridge',
            '',
            '',
            [],
            [],
            '',
            [],
        ]);
        const messageHash = keccak256(plaintext);
        const senderCiphertext = 'c2VuZGVyIGNpcGhlcnRleHQ=';
        const recipientCiphertext = 'cmVjaXBpZW50IGNpcGhlcnRleHQ=';
        const decryptWithHost = vi.fn().mockResolvedValue({
            plaintext,
            role: 'recipient',
            ciphertextIndexes: [1],
        });
        const rpcClient = vi.fn();
        const messagesRef = {current: {}};
        const postersRef = {
            current: {
                [sender]: poster(sender),
                [recipient]: poster(recipient),
            },
        };

        const result = await processMessage(
            {
                txHash: `0x${'11'.repeat(32)}`,
                eventArgs: [
                    sender,
                    '0x01000000',
                    toHex(`${senderCiphertext},${recipientCiphertext}`),
                    toHex(messageHash),
                    toHex('true'),
                ],
                eventArgs2nd: [sender, '0x', '0x01000000', '0x01000000'],
                method: 'sendMessage',
                timestamp: 1,
            },
            '',
            '',
            recipient,
            messagesRef,
            '',
            postersRef,
            {current: rpcClient},
            [],
            {current: 'rpc'},
            {current: 'https://api.idena.io'},
            decryptWithHost,
        );

        expect(decryptWithHost).toHaveBeenCalledWith({
            txHash: `0x${'11'.repeat(32)}`,
            messageHash,
            senderCiphertext,
            recipientCiphertext,
            ciphertexts: [senderCiphertext, recipientCiphertext],
        });
        expect(result.continued).toBeUndefined();
        expect(result.newMessage).toMatchObject({
            sender,
            participants: [sender, recipient],
            conversationKey: keccak256([sender, recipient].sort().join('-')),
            txHash: `0x${'11'.repeat(32)}`,
        });
        await expect(result.messagePromise).resolves.toEqual({
            id: '1',
            message: 'hello from the verified host bridge',
        });
        expect(rpcClient).not.toHaveBeenCalled();
    });

    it('maps a verified group ciphertext to the matching participant', async () => {
        const thirdParticipant = '0x0000000000000000000000000000000000000003';
        const participants = [sender, recipient, thirdParticipant];
        const plaintext = JSON.stringify([
            participants,
            '',
            'hello group',
            '',
            '',
            [],
            [],
            '',
            [],
        ]);
        const messageHash = keccak256(plaintext);
        const ciphertexts = ['YQ==', 'Yg==', 'Yw=='];
        const decryptWithHost = vi.fn().mockResolvedValue({
            plaintext,
            role: 'recipient',
            ciphertextIndexes: [2],
        });

        const result = await processMessage(
            {
                txHash: `0x${'44'.repeat(32)}`,
                eventArgs: [
                    sender,
                    '0x01000000',
                    toHex(ciphertexts.join(',')),
                    toHex(messageHash),
                    toHex('true'),
                ],
                eventArgs2nd: [sender, '0x', '0x01000000', '0x01000000'],
                method: 'sendMessage',
                timestamp: 1,
            },
            '',
            '',
            thirdParticipant,
            {current: {}},
            '',
            {current: Object.fromEntries(participants.map(address => [address, poster(address)]))},
            {current: vi.fn()},
            [],
            {current: 'rpc'},
            {current: 'https://api.idena.io'},
            decryptWithHost,
        );

        expect(decryptWithHost).toHaveBeenCalledWith({
            txHash: `0x${'44'.repeat(32)}`,
            messageHash,
            senderCiphertext: ciphertexts[0],
            recipientCiphertext: ciphertexts[1],
            ciphertexts,
        });
        expect(result.continued).toBeUndefined();
        expect(result.newMessage).toMatchObject({
            sender,
            participants: [...participants].sort(),
            conversationKey: keccak256([...participants].sort().join('-')),
        });
    });

    it('drops a message when host verification rejects it', async () => {
        const decryptWithHost = vi.fn().mockRejectedValue(new Error('unverified'));

        const result = await processMessage(
            {
                txHash: `0x${'22'.repeat(32)}`,
                eventArgs: [
                    sender,
                    '0x01000000',
                    toHex(
                        'YQ==,Yg==',
                    ),
                    toHex(keccak256('untrusted')),
                    toHex('true'),
                ],
                eventArgs2nd: [sender, '0x', '0x01000000', '0x01000000'],
                method: 'sendMessage',
                timestamp: 1,
            },
            '',
            '',
            recipient,
            {current: {}},
            '',
            {current: {[sender]: poster(sender), [recipient]: poster(recipient)}},
            {current: vi.fn()},
            [],
            {current: 'rpc'},
            {current: 'https://api.idena.io'},
            decryptWithHost,
        );

        expect(result).toEqual({continued: true});
    });

    it('fails closed when a verified host payload has an invalid message schema', async () => {
        const plaintext = JSON.stringify({participants: [sender, recipient]});
        const decryptWithHost = vi.fn().mockResolvedValue({
            plaintext,
            role: 'recipient',
        });

        const result = await processMessage(
            {
                txHash: `0x${'33'.repeat(32)}`,
                eventArgs: [
                    sender,
                    '0x01000000',
                    toHex('YQ==,Yg=='),
                    toHex(keccak256(plaintext)),
                    toHex('true'),
                ],
                eventArgs2nd: [sender, '0x', '0x01000000', '0x01000000'],
                method: 'sendMessage',
                timestamp: 1,
            },
            '',
            '',
            recipient,
            {current: {}},
            '',
            {current: {[sender]: poster(sender), [recipient]: poster(recipient)}},
            {current: vi.fn()},
            [],
            {current: 'rpc'},
            {current: 'https://api.idena.io'},
            decryptWithHost,
        );

        expect(result).toEqual({continued: true});
    });

    it('classifies a reply heart as a non-orphaned message reaction', async () => {
        const plaintext = JSON.stringify([
            [sender, recipient],
            '',
            likeEmoji,
            '',
            '1',
            [],
            [],
            '',
            [],
        ]);
        const messageHash = keccak256(plaintext);
        const ciphertexts = ['YQ==', 'Yg=='];
        const decryptWithHost = vi.fn().mockResolvedValue({
            plaintext,
            role: 'recipient',
            ciphertextIndexes: [1],
        });

        const result = await processMessage(
            {
                txHash: `0x${'55'.repeat(32)}`,
                eventArgs: [
                    sender,
                    '0x02000000',
                    toHex(ciphertexts.join(',')),
                    toHex(messageHash),
                    toHex('true'),
                ],
                eventArgs2nd: [sender, '0x', '0x01000000', '0x01000000'],
                method: 'sendMessage',
                timestamp: 2,
            },
            '',
            '',
            recipient,
            {current: {}},
            '',
            {current: {[sender]: poster(sender), [recipient]: poster(recipient)}},
            {current: vi.fn()},
            [],
            {current: 'rpc'},
            {current: 'https://api.idena.io'},
            decryptWithHost,
        );

        expect(result.continued).toBeUndefined();
        expect(result.newMessage).toMatchObject({
            messageId: '2',
            replyToMessageId: '1',
            isLike: true,
            orphaned: false,
        });
        await expect(result.messagePromise).resolves.toEqual({
            id: '2',
            message: likeEmoji,
        });
    });
});
