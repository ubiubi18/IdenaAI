import { beforeEach, describe, expect, it, vi } from 'vitest';
import Settings from './Settings';

const state = vi.hoisted(() => ({
    embedded: false,
    editing: false,
    context: {
        findPostsWith: 'indexer-api',
        loginMethod: 'none',
        indexerApiUrl: 'https://fixture.invalid',
        applyIndexerApiUrl: vi.fn(),
    },
}));

vi.mock('./AppContext', () => ({ useAppContext: () => state.context }));
vi.mock('./logic/desktopBootstrap', () => ({ isEmbeddedDesktopFrame: () => state.embedded }));
vi.mock('react', async importOriginal => {
    const react = await importOriginal<typeof import('react')>();
    return {
        ...react,
        useState: (initial: unknown) => [
            initial === true ? !state.editing : typeof initial === 'function' ? initial() : initial,
            vi.fn(),
        ],
    };
});

function find(node: unknown, match: (type: unknown, props: Record<string, unknown>) => boolean): Record<string, unknown> | undefined {
    if (Array.isArray(node)) {
        for (const child of node) {
            const found = find(child, match);
            if (found) return found;
        }
    } else if (node && typeof node === 'object' && 'props' in node && 'type' in node) {
        const props = node.props as Record<string, unknown>;
        if (match(node.type, props)) return props;
        return find(props.children, match);
    }
}

describe('social settings ownership', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.embedded = false;
        state.editing = false;
    });

    it('does not expose node, indexing or login controls in the desktop frame', () => {
        state.embedded = true;
        const markup = Settings();
        expect(find(markup, (_, props) => props.to === '/login')).toBeUndefined();
        expect(find(markup, (_, props) => props.name === 'findPostsWith')).toBeUndefined();
        expect(find(markup, (_, props) => props.id === 'theme-dark')).toBeDefined();
    });

    it('lets the standalone user apply their chosen indexer without changing desktop credentials', () => {
        state.editing = true;
        const markup = Settings();
        expect(find(markup, (_, props) => props.to === '/login')).toBeDefined();
        const apply = find(markup, (type, props) => type === 'button' && props.children === 'Apply');
        expect(apply).toBeDefined();
        (apply!.onClick as () => void)();
        expect(state.context.applyIndexerApiUrl).toHaveBeenCalledWith(state.context.indexerApiUrl);
    });
});
