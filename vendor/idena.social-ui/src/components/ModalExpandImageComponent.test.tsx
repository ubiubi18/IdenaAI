import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ModalExpandImageComponent from './ModalExpandImageComponent';

vi.mock('../logic/objectUrls', () => ({ useObjectUrl: () => 'blob:preview' }));

const renderImage = (file: File, cid = '') => renderToStaticMarkup(
    <ModalExpandImageComponent modalExpandImageRef={{ current: { items: [{ file, cid }], index: 0 } }} />,
);

describe('ModalExpandImageComponent', () => {
    it('previews inline SVG without opening its blob as a document', () => {
        const svg = new File(['<svg><script>alert(1)</script></svg>'], 'post.svg', { type: 'image/svg+xml' });
        const markup = renderImage(svg);

        expect(markup).toContain('<img');
        expect(markup).toContain('src="blob:preview"');
        expect(markup).not.toContain('<a ');
    });

    it('previews ordinary inline images without opening their blob', () => {
        const image = new File(['image'], 'post.png', { type: 'image/png' });
        const markup = renderImage(image);

        expect(markup).toContain('src="blob:preview"');
        expect(markup).not.toContain('<a ');
    });

    it('keeps the gateway link for an IPFS image', () => {
        const image = new File(['image'], 'post.png', { type: 'image/png' });
        const markup = renderImage(image, 'bafyexample');

        expect(markup).toContain('href="https://ipfs.idena.io/ipfs/bafyexample"');
        expect(markup).toContain('src="blob:preview"');
    });
});
