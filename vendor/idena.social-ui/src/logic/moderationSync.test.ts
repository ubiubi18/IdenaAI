import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTransactionBan } from './moderation';
import { clearModeration, loadModeration, syncModeration } from './moderationSync';

const indexer = vi.hoisted(() => ({
    addressTxs: vi.fn(),
    txEvents: vi.fn(),
}));

vi.mock('./asyncUtils', async (importOriginal) => ({
    ...await importOriginal<typeof import('./asyncUtils')>(),
    getAddressTxsWithIdenaIndexerApi: indexer.addressTxs,
    getTxEventsWithIdenaIndexerApi: indexer.txEvents,
}));

const contractTx = {
    hash: `0x${'ab'.repeat(32)}`,
    type: 'CallContract',
    timestamp: '2026-11-25T12:00:00Z',
    txReceipt: { success: true, method: 'banTransaction' },
};
const bannedHash = `0x${'cd'.repeat(32)}`;
const moderator = `0x${'ef'.repeat(20)}`;

beforeEach(async () => {
    indexer.addressTxs.mockReset();
    indexer.txEvents.mockReset();
    await clearModeration();
    await loadModeration();
});

describe('moderation history replay', () => {
    it('keeps known bans when the indexer omits the stored head', async () => {
        indexer.addressTxs.mockResolvedValueOnce({ result: [contractTx] });
        indexer.txEvents.mockResolvedValueOnce({
            result: [{ eventName: 'banTransaction', data: [bannedHash, moderator, '0x0100', '0x'] }],
        });
        expect((await syncModeration('https://indexer.example')).error).toBeUndefined();
        expect(getTransactionBan(bannedHash)).toBeDefined();

        indexer.addressTxs.mockResolvedValueOnce({ result: [] });
        expect((await syncModeration('https://indexer.example')).error).toBeInstanceOf(Error);
        expect(getTransactionBan(bannedHash)).toBeDefined();
    });

    it('stops a repeated continuation cursor before rendering', async () => {
        indexer.addressTxs.mockResolvedValue({ result: [], continuationToken: 'repeat' });
        expect((await syncModeration('https://indexer.example')).error).toBeInstanceOf(Error);
        expect(indexer.addressTxs).toHaveBeenCalledTimes(2);
    });

    it('rejects a truncated moderation event page', async () => {
        indexer.addressTxs.mockResolvedValueOnce({ result: [contractTx] });
        indexer.txEvents.mockResolvedValueOnce({ result: [], continuationToken: 'more' });
        expect((await syncModeration('https://indexer.example')).error).toBeInstanceOf(Error);
        expect(getTransactionBan(bannedHash)).toBeUndefined();
    });
});
