import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { useAppContext } from './AppContext';

vi.mock('react-modal', () => ({
    default: Object.assign(() => null, { setAppElement: () => {} }),
}));

const storage = { getItem: () => null, removeItem: () => {}, setItem: () => {} };
vi.stubGlobal('localStorage', storage);
vi.stubGlobal('sessionStorage', storage);
vi.stubGlobal('window', {
    parent: {},
    location: { href: 'http://localhost/' },
    localStorage: storage,
    sessionStorage: storage,
});
const savedConsole = { log: console.log, warn: console.warn, error: console.error };
const { default: App } = await import('./App');
Object.assign(console, savedConsole);
afterAll(() => vi.unstubAllGlobals());

function PostTipsConsumer() {
    const { postTipsRef } = useAppContext();
    // Feed and post routes read this shared ref as soon as a post arrives.
    const tips = postTipsRef.current['new-post'] ?? { totalAmount: 0, tips: [] };
    return <p>Post tips: {tips.totalAmount}</p>;
}

describe('social app route context', () => {
    it('provides post-tip state to the feed through the app context', () => {
        const markup = renderToStaticMarkup(
            <MemoryRouter>
                <Routes>
                    <Route element={<App />}>
                        <Route index element={<PostTipsConsumer />} />
                    </Route>
                </Routes>
            </MemoryRouter>,
        );
        expect(markup).toContain('Post tips: 0');
    });

    it('provides post tip state to the settings route while synchronization is pending', () => {
        const markup = renderToStaticMarkup(
            <MemoryRouter initialEntries={['/settings']}>
                <Routes>
                    <Route element={<App />}>
                        <Route path="settings" element={<PostTipsConsumer />} />
                    </Route>
                </Routes>
            </MemoryRouter>,
        );
        expect(markup).toContain('Post tips: 0');
    });
});
